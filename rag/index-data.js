const fs = require("fs");
const path = require("path");
const OpenAI = require("openai");

// Load env
require("./env");

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

const EMBEDDING_MODEL = "text-embedding-3-large";
const BATCH_SIZE = 50; // OpenAI allows up to 2048 inputs per request
const INDEX_FILE = path.join(__dirname, "vector-index.json");

async function getEmbeddings(texts) {
  const response = await openai.embeddings.create({
    model: EMBEDDING_MODEL,
    input: texts,
  });
  return response.data.map((d) => d.embedding);
}

// Extract key topic keywords from text for hybrid search boosting
function extractKeywords(text) {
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
  const lower = text.toLowerCase();
  for (const kw of topicKeywords) {
    if (lower.includes(kw)) found.push(kw);
  }
  return found;
}

function buildDocuments() {
  // Load scraped support data
  const supportDataPath = path.join(__dirname, "..", "support_data.json");
  if (!fs.existsSync(supportDataPath)) {
    console.error("support_data.json not found. Run 'node scrape.js' first.");
    process.exit(1);
  }
  const supportData = JSON.parse(fs.readFileSync(supportDataPath, "utf-8"));

  const docs = [];

  for (const thread of supportData) {
    if (!thread.conversation || thread.conversation.length === 0) continue;

    const customerMsgs = thread.conversation.filter((m) => m.role === "customer");
    const staffMsgs = thread.conversation.filter(
      (m) => m.role === "staff" && m.sender !== "Helper agent" && m.sender !== "hey@heypocket.com"
    );

    if (staffMsgs.length === 0) continue;

    const question = customerMsgs[0]?.text || "";
    const subject = thread.subject || "";

    // Clean question
    let cleanQ = question
      .replace(/---[\s\S]*$/, "")
      .replace(/Confidentiality Notice[\s\S]*$/, "")
      .replace(/Sent from my [\s\S]*$/, "")
      .trim();
    if (cleanQ.length < 10) continue;

    // Clean staff reply
    let cleanA = staffMsgs[0].text
      .replace(/What happens next[\s\S]*$/, "")
      .replace(/Best regards[\s\S]*Pocket Support Team[\s\S]*$/, "")
      .replace(/\nhey@heypocket\.com[\s\S]*$/, "")
      .replace(/\n© Pocket[\s\S]*$/, "")
      .replace(/^\d+[mhd]\s*\n/g, "")
      .replace(/^\d+d\s+\d+h\s*\n/g, "")
      .trim();
    if (cleanA.length < 10) continue;

    // Build follow-up Q&A pairs too
    const followUps = [];
    for (let i = 1; i < staffMsgs.length; i++) {
      let fuText = staffMsgs[i].text
        .replace(/What happens next[\s\S]*$/, "")
        .replace(/Best regards[\s\S]*$/, "")
        .replace(/\nhey@heypocket\.com[\s\S]*$/, "")
        .replace(/^\d+[mhd]\s*\n/g, "")
        .trim();
      if (fuText.length > 10) {
        followUps.push({ from: staffMsgs[i].sender, text: fuText });
      }
    }

    // Embed subject + question + answer keywords for much better retrieval
    const embeddingText = `Subject: ${subject}\nCustomer Question: ${cleanQ}\nStaff Answer: ${cleanA}`.substring(0, 8000);

    // Extract key topics for keyword matching
    const allText = `${subject} ${cleanQ} ${cleanA}`.toLowerCase();
    const keywords = extractKeywords(allText);

    docs.push({
      id: docs.length,
      subject,
      question: cleanQ.substring(0, 2000),
      answer: cleanA.substring(0, 3000),
      answeredBy: staffMsgs[0].sender,
      followUps: followUps.slice(0, 3),
      url: thread.url,
      source: "conversation",
      keywords,
      embeddingText,
    });
  }

  // Also load any custom knowledge base files from rag/knowledge/ folder
  const kbDir = path.join(__dirname, "knowledge");
  if (fs.existsSync(kbDir)) {
    const files = fs.readdirSync(kbDir).filter((f) => f.endsWith(".txt") || f.endsWith(".md"));
    for (const file of files) {
      if (file === "README.txt") continue;
      const content = fs.readFileSync(path.join(kbDir, file), "utf-8");

      // Split by section headers (lines in ALL CAPS, starting with ##, or PATTERN: headers)
      const sections = content.split(/\n(?=[A-Z][A-Z \/():\-]+\n|## |PATTERN: )/).filter((c) => c.trim().length > 30);

      // Group small sections together (target ~500-1500 chars per chunk)
      let currentChunk = "";
      let currentTitle = "";
      for (const section of sections) {
        const firstLine = section.split("\n")[0].trim();
        if (currentChunk.length + section.length < 1500) {
          if (!currentTitle) currentTitle = firstLine;
          currentChunk += "\n\n" + section;
        } else {
          if (currentChunk.trim().length > 30) {
            const chunkText = currentChunk.trim();
            docs.push({
              id: docs.length,
              subject: `[KB] ${currentTitle || file}`,
              question: "",
              answer: chunkText.substring(0, 3000),
              answeredBy: "Knowledge Base",
              followUps: [],
              url: "https://guide.heypocket.com/",
              source: "kb",
              keywords: extractKeywords(chunkText),
              embeddingText: chunkText.substring(0, 8000),
            });
          }
          currentChunk = section;
          currentTitle = firstLine;
        }
      }
      // Don't forget the last chunk
      if (currentChunk.trim().length > 30) {
        const chunkText = currentChunk.trim();
        docs.push({
          id: docs.length,
          subject: `[KB] ${currentTitle || file}`,
          question: "",
          answer: chunkText.substring(0, 3000),
          answeredBy: "Knowledge Base",
          followUps: [],
          url: "https://guide.heypocket.com/",
          source: "kb",
          keywords: extractKeywords(chunkText),
          embeddingText: chunkText.substring(0, 8000),
        });
      }
    }
  }

  return docs;
}

async function main() {
  console.log("Building documents from support data...");
  const docs = buildDocuments();
  console.log(`Built ${docs.length} documents to index.\n`);

  if (docs.length === 0) {
    console.error("No documents to index.");
    process.exit(1);
  }

  console.log(`Generating embeddings using ${EMBEDDING_MODEL}...`);
  console.log(`Processing in batches of ${BATCH_SIZE}...\n`);

  const allEmbeddings = [];
  for (let i = 0; i < docs.length; i += BATCH_SIZE) {
    const batch = docs.slice(i, i + BATCH_SIZE);
    const texts = batch.map((d) => d.embeddingText);

    process.stdout.write(`  Batch ${Math.floor(i / BATCH_SIZE) + 1}/${Math.ceil(docs.length / BATCH_SIZE)} (${texts.length} docs)...`);

    const embeddings = await getEmbeddings(texts);
    allEmbeddings.push(...embeddings);

    console.log(" done");
  }

  // Build the index
  const index = docs.map((doc, i) => ({
    id: doc.id,
    subject: doc.subject,
    question: doc.question,
    answer: doc.answer,
    answeredBy: doc.answeredBy,
    followUps: doc.followUps,
    url: doc.url,
    source: doc.source || "conversation",
    keywords: doc.keywords || [],
    embedding: allEmbeddings[i],
  }));

  fs.writeFileSync(INDEX_FILE, JSON.stringify(index));
  const sizeMB = (fs.statSync(INDEX_FILE).size / 1024 / 1024).toFixed(1);

  console.log(`\nIndex saved: ${INDEX_FILE}`);
  console.log(`  ${index.length} documents indexed`);
  console.log(`  File size: ${sizeMB} MB`);
  console.log(`\nDone! You can now run: node rag/server.js`);
}

main().catch((err) => {
  console.error("Error:", err.message);
  process.exit(1);
});
