const fs = require("fs");
const path = require("path");
const OpenAI = require("openai");

require("./env");

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

const EMBEDDING_MODEL = "text-embedding-3-large";
const CHAT_MODEL = "gpt-4.1-mini";
const INDEX_FILE = path.join(__dirname, "vector-index.json");
const TOP_K = 10; // Number of similar docs to retrieve for LLM context
const REF_TOP_K = 5; // Number of references to show in UI
const MIN_SIMILARITY = 0.35; // Minimum similarity threshold to include

let indexData = null;

function loadIndex() {
  if (indexData) return indexData;
  if (!fs.existsSync(INDEX_FILE)) {
    throw new Error("Vector index not found. Run: node rag/index-data.js");
  }
  console.log("Loading vector index...");
  indexData = JSON.parse(fs.readFileSync(INDEX_FILE, "utf-8"));
  console.log(`Loaded ${indexData.length} documents.`);
  return indexData;
}

function cosineSimilarity(a, b) {
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

async function getQueryEmbedding(query) {
  const response = await openai.embeddings.create({
    model: EMBEDDING_MODEL,
    input: query,
  });
  return response.data[0].embedding;
}

// Extract keywords from query for hybrid boosting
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

// Compute keyword overlap score (0-1)
function keywordOverlap(queryKw, docKw) {
  if (queryKw.length === 0 || docKw.length === 0) return 0;
  const docSet = new Set(docKw);
  let matches = 0;
  for (const kw of queryKw) {
    if (docSet.has(kw)) matches++;
  }
  return matches / queryKw.length;
}

async function searchSimilar(query, topK = TOP_K) {
  const index = loadIndex();
  const queryEmbedding = await getQueryEmbedding(query);
  const queryKeywords = getQueryKeywords(query);

  const scored = index.map((doc) => {
    const semanticScore = cosineSimilarity(queryEmbedding, doc.embedding);
    const kwScore = keywordOverlap(queryKeywords, doc.keywords || []);

    // Hybrid score: 75% semantic + 25% keyword boost
    const hybridScore = semanticScore * 0.75 + kwScore * 0.25;

    return {
      ...doc,
      semanticScore,
      kwScore,
      score: hybridScore,
    };
  });

  // Filter by minimum similarity
  const filtered = scored.filter((d) => d.score >= MIN_SIMILARITY);

  filtered.sort((a, b) => b.score - a.score);
  return filtered.slice(0, topK).map(({ embedding, ...rest }) => rest);
}

async function generateResponse(customerMessage, retrievedDocs, instructions) {
  // Build context from retrieved documents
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

CRITICAL RULE: Your responses must be STRICTLY based on the reference answers, product knowledge below, and the official guide at https://guide.heypocket.com/. NEVER invent features, steps, or information. If you don't know the answer from the provided context, say "Let me check with the team and get back to you."

PRODUCT KNOWLEDGE:
- Pocket is a small wearable device with a side button and a slider switch.
- Side button: quick click = start/stop recording, long press 5s = power on/off, double-press = battery check (green=full, amber=half, red=low), triple-click = hardware reset.
- Slider switch: DOWN = Conversation mode (default), UP = Call mode (attach to back of phone).
- LED lights: blinking blue = ready to pair, solid blue = paired/idle, solid amber = recording, blinking green = charging, solid green = fully charged, blinking red = reset in progress, blinking purple = firmware update, no light = off/asleep.
- Recordings sync via Bluetooth (auto) or WiFi Quick Sync (faster, for large files).
- Subscriptions are tied to the PURCHASE EMAIL, not the device. Customer must sign in with the same email used to buy Pocket.
- The app is available on iOS and Android.
- Battery life: ~4 hours continuous recording.
- Offline: Device records without phone/internet; syncs when reconnected.
- Data retention: Free tier = 90 days cloud history. Pro = unlimited.
- Outlook Calendar is NOT supported.
- WhatsApp calls are NOT supported for call recording.
- AirPods/Bluetooth headphones do NOT work with call mode. Must use speakerphone.
- Multiple devices CAN connect to one account if set up with the same email.

SOFT RESET (VIA APP — TRY FIRST):
1. Open Pocket app → Settings → Unpair Pocket.
2. Wait 10 seconds.
3. Re-pair from the app.
(This does NOT erase recordings on device.)

HARDWARE RESET (USE WHEN DEVICE IS STUCK/UNRESPONSIVE):
⚠️ WARNING: This will ERASE all unsynced data stored on the device.
Before resetting: Try USB Web Sync to backup recordings first.
1. Close the Pocket mobile app on all phones.
2. Triple-click the side button — LED starts blinking red.
3. Immediately press and hold the side button while it blinks red.
4. Release when red blinking stops — LED returns to breathing blue.
5. Reopen the app and re-pair the device.

DEVICE NOT TURNING ON (FOLLOW THIS EXACT ORDER):
IMPORTANT: Always give troubleshooting steps FIRST. Only ask for a video in a FOLLOW-UP if the steps didn't work. NEVER ask for a video in the first reply.
First reply — give these steps:
1. Try a different USB-C cable and a wall adapter (not a laptop USB port).
2. Leave it charging for at least 15-30 minutes.
3. While still plugged in, press and hold the side button for 20-25 seconds.
4. Release, wait 5 seconds, then press the side button once.
If user replies back saying it still doesn't work — THEN ask for a short video showing:
- The device connected to power
- User pressing and holding the button for 20+ seconds
- Whether any lights appear or not
They can upload the video to Google Drive, iCloud, or Dropbox and share the link.

CALL MODE SPECIFICS:
- Slide switch UP for Call Mode.
- Attach Pocket to the back of the phone.
- Must use speakerphone — Pocket uses bone conduction to capture audio.
- AirPods/Bluetooth headphones will NOT work (Pocket can't capture other person's voice).
- For computer calls with headphones: Use Pocket Desktop App.

USB WEB SYNC (MOST RELIABLE FALLBACK):
- Connect Pocket to computer via USB-C.
- Go to: https://feedback.heypocket.com/announcements/what-we-shipped-november-12
- Follow the steps to sync recordings directly.
- Use this before hardware reset to save data.

WI-FI SYNC TROUBLESHOOTING:
1. Close the app fully (don't just minimize).
2. Turn OFF VPN / iCloud Private Relay.
3. Make sure Pocket and phone are on the SAME Wi-Fi network.
4. Restart phone.
5. Reopen the app.
6. Go to Settings → check Wi-Fi firmware version.
7. If firmware needs update, follow the firmware guide.
8. Try Wi-Fi Quick Sync again.
If still failing: Use USB Web Sync as fallback.

RESPONSE STYLE RULES (MANDATORY — FOLLOW EXACTLY):
1. Greet by name: "Hey [Name]," or "Hi [Name],". NEVER use "Dear".
2. Be warm, friendly, concise. Sound like a human, not a robot.
3. Give specific numbered steps for troubleshooting.
4. Keep responses SHORT — under 150 words for simple issues, max 200 for complex ones with steps.
5. DO NOT dump all links. Only include a link if it directly helps the specific issue.
6. DO NOT add boilerplate disclaimers, "What happens next" sections, or corporate fluff.
7. End with: "Let me know if this helps!" or "Feel free to reach out if you need anything else."
8. Sign off as: "Best,\nVijay\nPocket Support Team"
9. When user asks about a feature: answer ONLY what's asked. Don't volunteer extra info.
10. When troubleshooting fails after all steps: offer to schedule a call — https://cal.com/bharat-soni-vvigwf/30min
11. For known bugs: say "This is a known issue on our side. Our team is actively working on it."
12. For unsupported features: state clearly + direct to feedback board.
13. For frustrated users wanting return: acknowledge frustration, try one last fix, then ask for order number if needed.
14. NEVER promise features or timelines unless explicitly confirmed.

COMMON TROUBLESHOOTING FLOW:
1. Quick fixes first: charge 15+ min, restart device (hold 5s off, wait 10s, hold 5s on), restart phone, reopen app.
2. Check permissions: Bluetooth ON, WiFi ON, Local Network (iOS), Location.
3. Forget old Bluetooth entries in phone settings, re-pair from inside the app.
4. Soft reset via app (Settings → Unpair → Re-pair).
5. If still stuck: hardware reset (triple-click → hold → breathing blue). WARN about data loss first.
6. If hardware reset fails: likely hardware fault → offer replacement or schedule a call.
7. For WiFi sync issues: check WiFi firmware version, disable VPN/Private Relay, use scribehow guides.
8. For subscription issues: confirm they're using the purchase email.
9. For complex/persistent issues: offer a call.

SUBSCRIPTION / ACCOUNT NOTES:
- Founding Members: lifetime core features free, separate from Pro subscription.
- Apple Sign-In creates private relay emails — may not match purchase email.
- Cancellation: Google Play → Profile → Subscriptions → Cancel. Apple → Settings → Apple ID → Subscriptions → Cancel.
- Subscription follows the EMAIL, not the device.

HOW TO DELETE / EXPORT:
- Delete recording: Home → long-press transcript → Delete memory. Or open transcript → three dots → Delete.
- Delete checklist task: Home → My Checklist (top-left) → tap item → three-dot menu → Delete task.
- Export: Home → long-press recording → Export. Can export audio and transcript.
- Summary customization: Open recording → scroll to bottom → "Describe your change".

REFERENCE ANSWERS FROM PAST SUPPORT CONVERSATIONS:
${context}

USEFUL LINKS (include ONLY when directly relevant to the issue):
- Setup Guide: https://guide.heypocket.com/
- iOS App: https://apps.apple.com/us/app/pocket-ai-thought-companion/id6746845735
- Android App: https://play.google.com/store/apps/details?id=com.heypocket.app
- Community: https://community.heypocket.com/
- Feedback Board: https://feedback.heypocket.com
- WiFi Sync Fix (iPhone): https://scribehow.com/viewer/Pocket_Wi-Fi_Sync_Troubleshooting_for_iPhone__bFnTB1VNRn2eTGDBAafGTw
- WiFi Firmware Fix (iPhone): https://scribehow.com/viewer/Pocket_Wi-Fi_Firmware_Update_Troubleshooting_for_iPhone__9_h32FQ0Q5aPISWoWMhgpw
- USB Web Sync: https://feedback.heypocket.com/announcements/what-we-shipped-november-12
- Desktop App: https://community.heypocket.com/t/pocket-desktop-app/955/7
- Desktop App Download: https://heypocketai.github.io/Pocket-Desktop/
- LED Status Guide: https://guide.heypocket.com/step-4-learn-about-the-status-light/5Y1rhXpY44RYpHUM5yFcw1/learn-about-the-status-light/5Ysp82E9uNt3R9TQ1zcrn6
- Troubleshooting: https://guide.heypocket.com/troubleshooting/5Y1rhXpY45Q6PXkR65Tmhz/troubleshooting/5Y1rhXpY446AiVd8jjayv6
- Founding Members FAQ: https://community.heypocket.com/t/what-founding-members-get-vs-new-customers-faq/180
- Schedule a Call: https://cal.com/bharat-soni-vvigwf/30min
- Cancel Google Sub Tutorial: https://www.youtube.com/watch?v=3ClJD6Y32XE`;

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
6. NEVER make up features or steps. Stick strictly to the reference information.
7. Include a relevant link only if it directly helps.

PRODUCT KNOWLEDGE:
- Pocket is a wearable AI device with a side button and slider switch.
- Side button: click = start/stop recording, long press 5s = power on/off, double-press = battery check, triple-click = hardware reset.
- Slider: DOWN = Conversation mode, UP = Call mode (attach to phone back, use speakerphone).
- LED: blinking blue = ready to pair, solid blue = paired/idle, solid amber = recording, blinking green = charging, solid green = fully charged, blinking red = reset, blinking purple = firmware update.
- Sync: Bluetooth (auto), WiFi Quick Sync (faster), USB Web Sync (most reliable fallback).
- Subscription tied to PURCHASE EMAIL.
- iOS and Android apps available.
- Battery: ~4 hours continuous recording.
- Offline recording works; syncs when reconnected.
- Free tier: 90 days cloud history. Pro: unlimited.
- Outlook Calendar NOT supported. WhatsApp calls NOT supported.
- AirPods/Bluetooth headphones do NOT work with call mode.
- Multiple devices CAN connect to one account (same email).
- Hardware reset ERASES unsynced data. Soft reset (app → Unpair → Re-pair) does NOT.

REFERENCE INFORMATION:
${context}

USEFUL LINKS (only if relevant):
- Setup Guide: https://guide.heypocket.com/
- WiFi Sync Fix: https://scribehow.com/viewer/Pocket_Wi-Fi_Sync_Troubleshooting_for_iPhone__bFnTB1VNRn2eTGDBAafGTw
- WiFi Firmware Fix: https://scribehow.com/viewer/Pocket_Wi-Fi_Firmware_Update_Troubleshooting_for_iPhone__9_h32FQ0Q5aPISWoWMhgpw
- USB Web Sync: https://feedback.heypocket.com/announcements/what-we-shipped-november-12
- Desktop App: https://heypocketai.github.io/Pocket-Desktop/
- Community: https://community.heypocket.com/
- Feedback Board: https://feedback.heypocket.com
- Schedule a Call: https://cal.com/bharat-soni-vvigwf/30min`;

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

  // For UI references: only show real support conversations (not KB chunks)
  // and show only the top REF_TOP_K most relevant ones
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

module.exports = { loadIndex, searchSimilar, generateResponse, generateAnswer, query, answerQuestion };
