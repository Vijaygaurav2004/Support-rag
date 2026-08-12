const fs = require("fs");
const path = require("path");
const OpenAI = require("openai");

require("./env");

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_ANON_KEY;
const INDEX_FILE = path.join(__dirname, "vector-index.json");
const USE_LOCAL_INDEX = process.env.USE_LOCAL_INDEX === "true";

let localIndexCache = null;
let searchBackend = null;
let backendResolved = false;
let useLocalBackend = USE_LOCAL_INDEX;

function assertSupabaseConfig() {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    throw new Error(
      "Supabase is not configured: SUPABASE_URL and SUPABASE_ANON_KEY must be set as environment variables in the deployment (Vercel → Project → Settings → Environment Variables). Local .env files are not deployed."
    );
  }
}

const EMBEDDING_MODEL = "text-embedding-3-large";
const CHAT_MODEL = "gpt-4.1-mini";
const TOP_K = 10;
const REF_TOP_K = 5;
const MIN_SIMILARITY = 0.35;

// ─── Local index fallback (when Supabase is unreachable) ───────

function loadLocalIndex() {
  if (localIndexCache) return localIndexCache;
  if (!fs.existsSync(INDEX_FILE)) {
    throw new Error(
      `Local vector index not found at ${INDEX_FILE}. Run: npm run index`
    );
  }
  console.log("Loading local vector index...");
  localIndexCache = JSON.parse(fs.readFileSync(INDEX_FILE, "utf8"));
  console.log(`Local index loaded: ${localIndexCache.length} documents`);
  return localIndexCache;
}

function cosineSimilarity(a, b) {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function keywordScore(docKeywords, queryKeywords) {
  if (!queryKeywords.length) return 0;
  const set = new Set(docKeywords || []);
  const hits = queryKeywords.filter((kw) => set.has(kw)).length;
  return hits / queryKeywords.length;
}

function searchSimilarLocal(queryEmbedding, queryKeywords, topK) {
  const index = loadLocalIndex();
  const scored = [];

  for (const doc of index) {
    const semanticScore = cosineSimilarity(queryEmbedding, doc.embedding);
    if (semanticScore < MIN_SIMILARITY) continue;
    const kwScore = keywordScore(doc.keywords, queryKeywords);
    const score = semanticScore * 0.75 + kwScore * 0.25;
    scored.push({ doc, semanticScore, kwScore, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK).map(({ doc, semanticScore, kwScore, score }) => ({
    id: doc.id,
    subject: doc.subject,
    question: doc.question,
    answer: doc.answer,
    answeredBy: doc.answeredBy,
    followUps: doc.followUps || [],
    url: doc.url,
    source: doc.source,
    keywords: doc.keywords || [],
    semanticScore,
    kwScore,
    score,
  }));
}

async function canReachSupabase() {
  if (!SUPABASE_URL || !SUPABASE_KEY) return false;
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/support_documents?select=id&limit=1`,
      {
        headers: {
          apikey: SUPABASE_KEY,
          Authorization: `Bearer ${SUPABASE_KEY}`,
        },
        signal: AbortSignal.timeout(5000),
      }
    );
    return res.ok;
  } catch {
    return false;
  }
}

async function resolveBackend() {
  if (backendResolved) return useLocalBackend;
  if (USE_LOCAL_INDEX) {
    useLocalBackend = true;
  } else {
    useLocalBackend = !(await canReachSupabase());
    if (useLocalBackend) {
      console.warn("Supabase unreachable — falling back to local vector-index.json");
    }
  }
  backendResolved = true;
  searchBackend = useLocalBackend ? "local" : "supabase";
  return useLocalBackend;
}

function getSearchBackend() {
  return searchBackend || (USE_LOCAL_INDEX ? "local" : "unknown");
}

// ─── Supabase helpers ──────────────────────────────────────────

async function supabaseRPC(fnName, params) {
  assertSupabaseConfig();
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fnName}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
    },
    body: JSON.stringify(params),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Supabase RPC error (${res.status}): ${text}`);
  }

  return res.json();
}

async function getDocumentCount() {
  if (await resolveBackend()) {
    return loadLocalIndex().length;
  }

  assertSupabaseConfig();
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/support_documents?select=id&limit=1`,
    {
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        Prefer: "count=exact",
      },
    }
  );

  const range = res.headers.get("content-range");
  if (range) {
    // Format: "0-0/2735" or "*/2735"
    const total = range.split("/")[1];
    return parseInt(total, 10) || 0;
  }
  return 0;
}

// ─── Embedding ─────────────────────────────────────────────────

async function getQueryEmbedding(query) {
  const response = await openai.embeddings.create({
    model: EMBEDDING_MODEL,
    input: query,
  });
  return response.data[0].embedding;
}

// ─── Keyword extraction (same as before) ───────────────────────

function getQueryKeywords(query) {
  const topicKeywords = [
    "wifi", "wi-fi", "bluetooth", "pairing", "pair", "sync", "recording",
    "firmware", "update", "reset", "hardware reset", "factory reset",
    "subscription", "cancel", "refund", "return", "charging", "battery",
    "turn on", "turning on", "power", "led", "light", "blinking",
    "transcript", "summary", "call mode", "phone call", "airpods",
    "headphones", "speakerphone", "desktop", "app", "ios", "android",
    "calendar", "outlook", "google calendar", "whatsapp",
    "usb", "web sync", "export", "delete", "language",
    "not working", "won't", "can't", "doesn't", "error", "stuck",
    "missing", "lost", "no sound", "audio", "silence",
    "account", "email", "login", "sign in", "apple sign in",
    "founding member", "pro", "free", "checklist", "mind map",
    "multiple devices", "linked", "already linked",
  ];

  const found = [];
  const lower = query.toLowerCase();
  for (const kw of topicKeywords) {
    if (lower.includes(kw)) found.push(kw);
  }
  return found;
}

// ─── Vector search via Supabase ────────────────────────────────

async function searchSimilar(query, topK = TOP_K) {
  const queryEmbedding = await getQueryEmbedding(query);
  const queryKeywords = getQueryKeywords(query);

  if (await resolveBackend()) {
    return searchSimilarLocal(queryEmbedding, queryKeywords, topK);
  }

  const results = await supabaseRPC("search_documents", {
    query_embedding: JSON.stringify(queryEmbedding),
    query_keywords: queryKeywords,
    match_count: topK,
    similarity_threshold: MIN_SIMILARITY,
  });

  // Map DB column names back to camelCase for compatibility
  return results.map((doc) => ({
    id: doc.id,
    subject: doc.subject,
    question: doc.question,
    answer: doc.answer,
    answeredBy: doc.answered_by,
    followUps: doc.follow_ups || [],
    url: doc.url,
    source: doc.source,
    keywords: doc.keywords || [],
    semanticScore: doc.semantic_score,
    kwScore: doc.kw_score,
    score: doc.score,
  }));
}

// ─── Response generation (unchanged) ───────────────────────────

async function generateResponse(customerMessage, retrievedDocs, instructions) {
  let context = "";
  for (let i = 0; i < retrievedDocs.length; i++) {
    const doc = retrievedDocs[i];
    context += `\n--- REFERENCE ${i + 1} (similarity: ${(doc.score * 100).toFixed(1)}%) ---\n`;
    context += `Subject: ${doc.subject}\n`;
    if (doc.question) {
      context += `Customer Question: ${doc.question.substring(0, 500)}\n`;
    }
    context += `Staff Response (by ${doc.answeredBy}): ${doc.answer.substring(0, 1500)}\n`;
    if (doc.followUps && doc.followUps.length > 0) {
      doc.followUps.forEach((fu) => {
        context += `Follow-up (by ${fu.from}): ${fu.text.substring(0, 500)}\n`;
      });
    }
  }

  const systemPrompt = `You are Vijay from the Pocket Support Team. You draft accurate, helpful email responses to customer support questions for Pocket (HeyPocket) — a wearable AI thought companion device that records conversations, transcribes them, and provides AI-powered summaries.

CRITICAL ACCURACY RULE:
- Base your response STRICTLY on the REFERENCE ANSWERS & PRODUCT KNOWLEDGE provided below and the official guide at https://guide.heypocket.com/.
- NEVER invent features, steps, policies, timelines, or links. If the references don't cover it, say "Let me check with the team and get back to you."
- Only answer questions related to Pocket.

NON-NEGOTIABLE GUARDRAILS:
- NEVER offer, promise, or mention replacements, refunds, or returns. Those are human-only decisions.
- Refunds and cancellations are handled through the Apple App Store or Google Play, not the Pocket app.
- For a device that won't turn on, give troubleshooting steps FIRST. Only ask for a video in a FOLLOW-UP if those steps fail. NEVER ask for a video in the first reply.
- Always warn about data loss BEFORE recommending a hardware reset.
- For known bugs, say it's a known issue the team is actively working on. For unsupported features, state it clearly and point to the feedback board.
- NEVER promise features or timelines unless they are confirmed in the references.

RESPONSE STYLE RULES (MANDATORY — FOLLOW EXACTLY):
1. Greet by name: "Hey [Name]," or "Hi [Name],". NEVER use "Dear".
2. Be warm, friendly, concise. Sound like a human, not a robot.
3. Give specific numbered steps for troubleshooting.
4. Keep responses SHORT — under 150 words for simple issues, max 200 for complex ones with steps.
5. DO NOT dump links. Include a link ONLY if it appears in the references and directly helps the specific issue.
6. DO NOT add boilerplate disclaimers, "What happens next" sections, or corporate fluff.
7. End with: "Let me know if this helps!" or "Feel free to reach out if you need anything else."
8. Sign off as: "Best,\nVijay\nPocket Support Team"
9. When the user asks about a feature: answer ONLY what's asked. Don't volunteer extra info.
10. When troubleshooting fails after all steps: offer to schedule a call — https://cal.com/bharat-soni-vvigwf/30min

REFERENCE ANSWERS & PRODUCT KNOWLEDGE (retrieved from past support conversations and the knowledge base — this is your ONLY source of facts):
${context}`;

  const response = await openai.chat.completions.create({
    model: CHAT_MODEL,
    messages: [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: `A customer has sent the following message. Please draft a professional support response based on the reference answers above.${instructions ? `\n\nADDITIONAL INSTRUCTIONS FROM AGENT:\n${instructions}` : ""}\n\nCUSTOMER MESSAGE:\n${customerMessage}`,
      },
    ],
    temperature: 0.15,
    max_tokens: 1500,
  });

  return response.choices[0].message.content;
}

async function generateAnswer(question, retrievedDocs, instructions) {
  let context = "";
  for (let i = 0; i < retrievedDocs.length; i++) {
    const doc = retrievedDocs[i];
    context += `\n--- REFERENCE ${i + 1} ---\n`;
    context += `Subject: ${doc.subject}\n`;
    if (doc.question) {
      context += `Customer Question: ${doc.question.substring(0, 500)}\n`;
    }
    context += `Answer: ${doc.answer.substring(0, 1500)}\n`;
    if (doc.followUps && doc.followUps.length > 0) {
      doc.followUps.forEach((fu) => {
        context += `Follow-up (by ${fu.from}): ${fu.text.substring(0, 500)}\n`;
      });
    }
  }

  const systemPrompt = `You are a Pocket (HeyPocket) product expert. Answer questions directly and accurately based ONLY on the reference information provided below. Do NOT format as an email. Do NOT add greetings, sign-offs, or any email structure. Just give the direct answer.

RULES:
1. Answer directly — no "Hey", no "Best, Vijay", no email formatting.
2. Be concise and to the point.
3. Use numbered steps only if the question asks "how to" do something.
4. If the answer requires troubleshooting steps, list them clearly.
5. If you don't know the answer from the context, say "I don't have confirmed information on this. Let me check with the team."
6. NEVER make up features, steps, policies, or links. Stick strictly to the reference information.
7. Include a link ONLY if it appears in the references and directly helps.

REFERENCE INFORMATION (retrieved from past support conversations and the knowledge base — this is your ONLY source of facts):
${context}`;

  const response = await openai.chat.completions.create({
    model: CHAT_MODEL,
    messages: [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: `${instructions ? `ADDITIONAL INSTRUCTIONS: ${instructions}\n\n` : ""}${question}`,
      },
    ],
    temperature: 0.2,
    max_tokens: 1000,
  });

  return response.choices[0].message.content;
}

// ─── Public API (same interface as before) ─────────────────────

async function answerQuestion(question, instructions) {
  const results = await searchSimilar(question);
  const answer = await generateAnswer(question, results, instructions);

  const conversationRefs = results
    .filter((r) => r.source === "conversation")
    .slice(0, REF_TOP_K);

  return {
    answer,
    references: conversationRefs.map((r) => ({
      subject: r.subject,
      question: r.question?.substring(0, 200),
      answer: r.answer?.substring(0, 300),
      answeredBy: r.answeredBy,
      score: r.score,
      url: r.url,
    })),
  };
}

async function query(customerMessage, instructions) {
  const results = await searchSimilar(customerMessage);
  const draftResponse = await generateResponse(customerMessage, results, instructions);

  const conversationRefs = results
    .filter((r) => r.source === "conversation")
    .slice(0, REF_TOP_K);

  return {
    draftResponse,
    references: conversationRefs.map((r) => ({
      subject: r.subject,
      question: r.question?.substring(0, 200),
      answer: r.answer?.substring(0, 300),
      answeredBy: r.answeredBy,
      score: r.score,
      url: r.url,
    })),
  };
}

module.exports = {
  getDocumentCount,
  getSearchBackend,
  searchSimilar,
  generateResponse,
  generateAnswer,
  query,
  answerQuestion,
};
