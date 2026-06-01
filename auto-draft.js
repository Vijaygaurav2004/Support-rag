#!/usr/bin/env node

/**
 * auto-draft.js — Automatically generate RAG-powered drafts for open support threads
 *
 * Fetches open conversations from Helper Pocket (/mine), generates draft
 * responses using the RAG engine, and saves them via the saveDraft API.
 *
 * Usage:
 *   node auto-draft.js                # Process all open threads assigned to you
 *   node auto-draft.js --dry-run      # Show what would be drafted, but don't save
 *   node auto-draft.js --limit 2      # Only process first 2 threads
 *   node auto-draft.js --verbose      # Show full draft text in output
 *   node auto-draft.js --all          # Process all open threads (not just /mine)
 */

const fs = require("fs");
const path = require("path");

// Load .env
const envPath = path.join(__dirname, ".env");
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, "utf-8").split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.substring(0, eqIdx).trim();
    const value = trimmed.substring(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[key]) process.env[key] = value;
  }
}

// ── Configuration ──────────────────────────────────────────────────────────────

const HELPER_BASE = "https://helper-pocket.vercel.app";
const RAG_BASE = process.env.RAG_URL || "https://support-rag-fdaa.vercel.app";
const HELPER_SUPABASE_URL = process.env.HELPER_SUPABASE_URL || "https://smgunprpxxaujgixaxlq.supabase.co";
const HELPER_SUPABASE_ANON_KEY = process.env.HELPER_SUPABASE_ANON_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNtZ3VucHJweHhhdWpnaXhheGxxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njc0MjcxNzUsImV4cCI6MjA4MzAwMzE3NX0.Q3AJ_f54PtybxRB9jI0fUTq7rt39Zof_iL9tev7FzXE";
const HELPER_SUPABASE_REF = HELPER_SUPABASE_URL.match(/https:\/\/([^.]+)/)?.[1] || "smgunprpxxaujgixaxlq";
const COOKIE_NAME = `sb-${HELPER_SUPABASE_REF}-auth-token`;
const REQUEST_DELAY_MS = 500;
const MAX_RETRIES = 3;

// ── Parse CLI args ─────────────────────────────────────────────────────────────

function parseCLIArgs() {
  const args = process.argv.slice(2);
  const opts = {
    dryRun: args.includes("--dry-run"),
    verbose: args.includes("--verbose"),
    processAll: args.includes("--all"),
    limitCount: null,
  };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--limit" && args[i + 1]) {
      opts.limitCount = parseInt(args[i + 1], 10);
      i++;
    }
  }
  return opts;
}

// Module-level defaults (overridden by main(options) when called from cron)
let dryRun = false;
let verbose = false;
let processAll = false;
let limitCount = null;

// ── Auth ───────────────────────────────────────────────────────────────────────

let currentAccessToken = null;
let currentCookieHeader = null;

async function refreshToken() {
  const authFile = path.join(__dirname, "auth.json");
  let refreshTokenFromCookie = null;

  // Try auth.json cookie first (works for local dev)
  if (fs.existsSync(authFile)) {
    try {
      const auth = JSON.parse(fs.readFileSync(authFile, "utf-8"));
      const cookie = auth.cookies?.find(c => c.name === COOKIE_NAME);
      if (cookie) {
        currentCookieHeader = `${COOKIE_NAME}=${cookie.value}`;
        const decoded = Buffer.from(cookie.value.replace("base64-", ""), "base64").toString();
        const session = JSON.parse(decoded);
        currentAccessToken = session.access_token;
        refreshTokenFromCookie = session.refresh_token;

        const expiresAt = session.expires_at * 1000;
        if (Date.now() < expiresAt - 300000) {
          console.log("✅ Auth loaded from auth.json");
          return;
        }
        console.log(`⚠️  auth.json token expired (expired ${new Date(expiresAt).toISOString()}), trying refresh...`);
      }
    } catch (err) {
      console.warn(`⚠️  Failed to parse auth.json: ${err.message}`);
    }
  }

  // Determine which refresh token to use (env var takes priority, then cookie)
  const refreshTokenValue = process.env.SUPABASE_REFRESH_TOKEN || refreshTokenFromCookie;
  if (!refreshTokenValue) {
    const msg = "No SUPABASE_REFRESH_TOKEN env var and no valid auth.json cookie found.";
    console.error(`❌ ${msg}`);
    throw new Error(msg);
  }

  console.log(`🔄 Refreshing Supabase token via ${HELPER_SUPABASE_URL}...`);
  const response = await fetch(`${HELPER_SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: HELPER_SUPABASE_ANON_KEY,
    },
    body: JSON.stringify({ refresh_token: refreshTokenValue }),
  });

  if (!response.ok) {
    const body = await response.text();
    const msg = `Token refresh failed: HTTP ${response.status} - ${body}`;
    console.error(`❌ ${msg}`);
    throw new Error(msg);
  }

  const session = await response.json();
  currentAccessToken = session.access_token;
  const newCookieValue = "base64-" + Buffer.from(JSON.stringify(session)).toString("base64");
  currentCookieHeader = `${COOKIE_NAME}=${newCookieValue}`;

  // Persist the new refresh token for subsequent runs
  if (session.refresh_token) {
    process.env.SUPABASE_REFRESH_TOKEN = session.refresh_token;
    console.log(`   🔑 New refresh token stored in memory (update Vercel env if running in cron)`);

    // Update auth.json for local dev
    try {
      const auth = fs.existsSync(authFile) ? JSON.parse(fs.readFileSync(authFile, "utf-8")) : { cookies: [] };
      const existingCookie = auth.cookies?.find(c => c.name === COOKIE_NAME);
      if (existingCookie) {
        existingCookie.value = newCookieValue;
      } else {
        auth.cookies = auth.cookies || [];
        auth.cookies.push({ name: COOKIE_NAME, value: newCookieValue, domain: "helper-pocket.vercel.app" });
      }
      fs.writeFileSync(authFile, JSON.stringify(auth, null, 2));
    } catch { /* non-critical on serverless */ }
  }

  const expiresAt = new Date(session.expires_at * 1000).toISOString();
  console.log(`✅ Token refreshed! Expires: ${expiresAt}`);
}

// ── API helpers ────────────────────────────────────────────────────────────────

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function helperFetch(url, options = {}) {
  const headers = {
    cookie: currentCookieHeader,
    "x-trpc-source": "nextjs-react",
    accept: "*/*",
    ...(options.headers || {}),
  };

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const response = await fetch(url, { ...options, headers });

      if (response.status === 401 || response.status === 403) {
        if (attempt < MAX_RETRIES) {
          console.warn("⚠️  Auth expired, refreshing...");
          await refreshToken();
          headers.cookie = currentCookieHeader;
          continue;
        }
        throw new Error("Authentication failed after retry");
      }

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      return await response.json();
    } catch (err) {
      if (attempt === MAX_RETRIES) throw err;
      const wait = attempt * 1000;
      console.warn(`   ⚠️  Attempt ${attempt} failed: ${err.message}. Retrying in ${wait}ms...`);
      await sleep(wait);
    }
  }
}

// ── Fetch open threads ─────────────────────────────────────────────────────────

async function fetchOpenThreads() {
  const category = processAll ? "all" : "mine";
  console.log(`\n📋 Fetching open threads (category: ${category})...`);

  const input = {
    json: {
      status: ["open"],
      sort: null,
      category: category,
      search: null,
      assignee: null,
      createdAfter: null,
      createdBefore: null,
      repliedBy: null,
      customer: null,
      issueGroupId: null,
      isClassified: null,
      isAssigned: null,
      assignedToAI: null,
      hasUnreadMessages: null,
      displayUnreadBehavior: false,
      direction: "forward",
    },
    meta: {
      values: {
        sort: ["undefined"],
        search: ["undefined"],
        assignee: ["undefined"],
        createdAfter: ["undefined"],
        createdBefore: ["undefined"],
        repliedBy: ["undefined"],
        customer: ["undefined"],
        issueGroupId: ["undefined"],
        isClassified: ["undefined"],
        isAssigned: ["undefined"],
        assignedToAI: ["undefined"],
        hasUnreadMessages: ["undefined"],
      },
    },
  };

  const allThreads = [];
  let cursor = null;
  let page = 0;

  while (true) {
    page++;
    if (cursor) input.json.cursor = cursor;

    const url = `${HELPER_BASE}/api/trpc/lambda/mailbox.conversations.list?input=${encodeURIComponent(JSON.stringify(input))}`;
    const data = await helperFetch(url);

    const conversations = data?.result?.data?.json?.conversations || [];
    for (const c of conversations) {
      allThreads.push({
        slug: c.slug,
        subject: c.subject || "(no subject)",
        emailFrom: c.emailFrom || "",
        status: c.status,
        assignedTo: c.assignedToClerkId || null,
      });
    }

    console.log(`   Page ${page}: ${conversations.length} threads (total: ${allThreads.length})`);

    if (conversations.length < 25) break;
    cursor = String(page * 25);

    if (limitCount && allThreads.length >= limitCount) {
      allThreads.length = limitCount;
      break;
    }

    await sleep(REQUEST_DELAY_MS);
  }

  return allThreads;
}

// ── Fetch full conversation ────────────────────────────────────────────────────

async function fetchConversation(slug) {
  const input = { json: { conversationSlug: slug } };
  const url = `${HELPER_BASE}/api/trpc/lambda/mailbox.conversations.get?input=${encodeURIComponent(JSON.stringify(input))}`;
  const data = await helperFetch(url);
  return data?.result?.data?.json || null;
}

// ── Check existing draft ───────────────────────────────────────────────────────

async function getExistingDraft(slug) {
  try {
    const input = { json: { conversationSlug: slug } };
    const url = `${HELPER_BASE}/api/trpc/lambda/mailbox.conversations.getDraft?input=${encodeURIComponent(JSON.stringify(input))}`;
    const data = await helperFetch(url);
    const draft = data?.result?.data?.json;
    if (draft && draft.body && draft.body.trim().length > 0) {
      return draft;
    }
    return null;
  } catch {
    return null;
  }
}

// ── Save draft ─────────────────────────────────────────────────────────────────

async function saveDraft(slug, htmlMessage, toEmail) {
  const url = `${HELPER_BASE}/api/trpc/lambda/mailbox.conversations.saveDraft`;

  const body = {
    json: {
      conversationSlug: slug,
      message: htmlMessage,
      to: toEmail,
      cc: null,
      bcc: null,
      version: 0,
    },
  };

  const response = await helperFetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });

  return response;
}

// ── Generate draft via RAG ─────────────────────────────────────────────────────

const MIN_CONFIDENCE_THRESHOLD = 0.35;

async function generateDraft(customerMessage) {
  const response = await fetch(`${RAG_BASE}/api/query`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message: customerMessage,
      instructions: null,
    }),
  });

  if (!response.ok) {
    throw new Error(`RAG API error: HTTP ${response.status}`);
  }

  const result = await response.json();

  // Auto-escalation: check if top reference score is above confidence threshold
  const topScore = result.references?.[0]?.score ?? 0;
  if (topScore < MIN_CONFIDENCE_THRESHOLD) {
    return { draftText: null, lowConfidence: true, topScore };
  }

  return { draftText: result.draftResponse, lowConfidence: false, topScore };
}

// ── Convert plain text to simple HTML ──────────────────────────────────────────

function textToHtml(text) {
  return text
    .split("\n\n")
    .map((para) => `<p>${para.replace(/\n/g, "<br>")}</p>`)
    .join("");
}

// ── Extract conversation context ────────────────────────────────────────────

function htmlToPlainText(html) {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function getLatestCustomerMessage(conversation) {
  if (!conversation || !conversation.messages) return null;

  const messages = conversation.messages
    .filter((m) => m.type === "message" && m.body)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  if (messages.length > 0 && messages[0].role === "staff") {
    return { isStaffReply: true, text: null, context: null };
  }

  // Find the latest customer message
  let latestCustomerText = null;
  for (const m of messages) {
    if (m.role === "user" || m.role === "customer") {
      latestCustomerText = htmlToPlainText(m.body);
      break;
    }
  }

  if (!latestCustomerText) return null;

  // Build conversation context from last 3 messages (newest first, then reversed)
  const recentMessages = messages.slice(0, 3).reverse();
  const contextParts = recentMessages.map((m) => {
    const role = (m.role === "staff") ? "Staff" : "Customer";
    const text = htmlToPlainText(m.body);
    return `${role}: ${text.substring(0, 500)}`;
  });

  return {
    isStaffReply: false,
    text: latestCustomerText,
    context: contextParts.length > 1 ? contextParts.join("\n\n") : null,
  };
}

// ── Notifications ──────────────────────────────────────────────────────────────

async function sendEmailNotification(summary) {
  const resendKey = process.env.RESEND_API_KEY;
  const notifyEmail = process.env.NOTIFY_EMAIL;

  if (!resendKey || !notifyEmail) {
    console.log("   📧 Email notification skipped (RESEND_API_KEY or NOTIFY_EMAIL not set)");
    return;
  }

  try {
    const draftedList = summary.results
      .filter(r => r.action === "drafted")
      .map(r => `  • ${r.subject} (${r.chars} chars)`)
      .join("\n");

    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${resendKey}`,
      },
      body: JSON.stringify({
        from: "Pocket Auto-Draft <onboarding@resend.dev>",
        to: notifyEmail,
        subject: `🤖 Auto-Draft: ${summary.drafted} drafts generated`,
        html: `
          <h2>🤖 Auto-Draft Summary</h2>
          <p><strong>Time:</strong> ${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</p>
          <p><strong>Drafted:</strong> ${summary.drafted} | <strong>Skipped:</strong> ${summary.skipped} | <strong>Errors:</strong> ${summary.errors}</p>
          <p><strong>Duration:</strong> ${summary.elapsed}s</p>
          <h3>Drafted Threads:</h3>
          <pre>${draftedList || "None"}</pre>
          <p><a href="https://helper-pocket.vercel.app/mine">Open Helper Pocket →</a></p>
        `,
      }),
    });

    if (response.ok) {
      console.log(`   📧 Email notification sent to ${notifyEmail}`);
    } else {
      console.warn(`   ⚠️  Email failed: HTTP ${response.status}`);
    }
  } catch (err) {
    console.warn(`   ⚠️  Email notification error: ${err.message}`);
  }
}

async function sendPhoneNotification(summary) {
  const twilioSid = process.env.TWILIO_ACCOUNT_SID;
  const twilioAuth = process.env.TWILIO_AUTH_TOKEN;
  const twilioFrom = process.env.TWILIO_PHONE_FROM;
  const twilioTo = process.env.TWILIO_PHONE_TO;

  if (!twilioSid || !twilioAuth || !twilioFrom || !twilioTo) {
    console.log("   📞 Phone notification skipped (Twilio env vars not set)");
    return;
  }

  try {
    const message = `Hello Vijay. This is your Pocket support auto draft report. I generated ${summary.drafted} draft responses for open support threads. ${summary.skipped} threads were skipped because they already had drafts or staff replies. Please check helper pocket to review the drafts. Thank you.`;

    const url = `https://api.twilio.com/2010-04-01/Accounts/${twilioSid}/Calls.json`;
    const auth = Buffer.from(`${twilioSid}:${twilioAuth}`).toString("base64");

    const twiml = `<Response><Say voice="alice">${message}</Say></Response>`;

    const params = new URLSearchParams();
    params.append("To", twilioTo);
    params.append("From", twilioFrom);
    params.append("Twiml", twiml);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
      signal: controller.signal,
    });

    clearTimeout(timeout);

    if (response.ok) {
      const data = await response.json();
      console.log(`   📞 Phone call initiated to ${twilioTo} (SID: ${data.sid})`);
    } else {
      const body = await response.text();
      console.warn(`   ⚠️  Phone call failed: HTTP ${response.status} - ${body}`);
    }
  } catch (err) {
    console.warn(`   ⚠️  Phone notification error: ${err.message}`);
  }
}

async function sendWhatsAppNotification(summary) {
  const twilioSid = process.env.TWILIO_ACCOUNT_SID;
  const twilioAuth = process.env.TWILIO_AUTH_TOKEN;
  const whatsappFrom = process.env.TWILIO_WHATSAPP_FROM || "whatsapp:+14155238886"; // Twilio sandbox default
  const whatsappTo = process.env.TWILIO_WHATSAPP_TO;

  if (!twilioSid || !twilioAuth || !whatsappTo) {
    console.log("   💬 WhatsApp notification skipped (TWILIO_WHATSAPP_TO not set)");
    return;
  }

  try {
    const draftedList = summary.results
      .filter(r => r.action === "drafted")
      .map(r => `  • ${r.subject}`)
      .join("\n");

    const message = `🤖 *Auto-Draft Report*\n\n` +
      `📝 *Drafted:* ${summary.drafted}\n` +
      `⏭️ *Skipped:* ${summary.skipped}\n` +
      `❌ *Errors:* ${summary.errors}\n` +
      `⏱️ *Time:* ${summary.elapsed}s\n\n` +
      (draftedList ? `*Threads drafted:*\n${draftedList}\n\n` : "") +
      `👉 Review: https://helper-pocket.vercel.app/mine`;

    const url = `https://api.twilio.com/2010-04-01/Accounts/${twilioSid}/Messages.json`;
    const auth = Buffer.from(`${twilioSid}:${twilioAuth}`).toString("base64");

    const params = new URLSearchParams();
    params.append("To", whatsappTo.startsWith("whatsapp:") ? whatsappTo : `whatsapp:${whatsappTo}`);
    params.append("From", whatsappFrom.startsWith("whatsapp:") ? whatsappFrom : `whatsapp:${whatsappFrom}`);
    params.append("Body", message);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
      signal: controller.signal,
    });

    clearTimeout(timeout);

    if (response.ok) {
      const data = await response.json();
      console.log(`   💬 WhatsApp notification sent to ${whatsappTo} (SID: ${data.sid})`);
    } else {
      const body = await response.text();
      console.warn(`   ⚠️  WhatsApp failed: HTTP ${response.status} - ${body}`);
    }
  } catch (err) {
    console.warn(`   ⚠️  WhatsApp notification error: ${err.message}`);
  }
}

async function sendNotification(summary) {
  console.log("\n📬 Sending notifications...");
  await sendEmailNotification(summary);

  // WhatsApp notification every run
  await sendWhatsAppNotification(summary);

  // Phone calls only every 3 hours (IST)
  const istHour = parseInt(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata", hour: "numeric", hour12: false }), 10);
  if (istHour % 3 === 0) {
    await sendPhoneNotification(summary);
  } else {
    console.log(`   📞 Phone call skipped (only every 3 hours IST — current IST hour: ${istHour}, next at ${Math.ceil((istHour + 1) / 3) * 3}:00)`);
  }
}

// ── Cron run logging ────────────────────────────────────────────────────────────

async function logCronRun(runData) {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseKey) return;

  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/cron_runs`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        Prefer: "return=minimal",
      },
      body: JSON.stringify({
        processed: runData.processed,
        drafted: runData.drafted,
        skipped: runData.skipped,
        errors: runData.errors,
        duration_seconds: parseFloat(runData.elapsed),
        low_confidence_count: runData.lowConfidenceCount || 0,
        run_source: runData.source || "unknown",
      }),
    });

    if (response.ok) {
      console.log("   📊 Cron run logged to Supabase");
    } else {
      console.warn(`   ⚠️  Cron run logging failed: HTTP ${response.status}`);
    }
  } catch (err) {
    console.warn(`   ⚠️  Cron run logging error: ${err.message}`);
  }
}

// ── Main ───────────────────────────────────────────────────────────────────────

async function main(options = {}) {
  // When called from cron, override module-level CLI defaults
  dryRun = options.dryRun ?? dryRun;
  verbose = options.verbose ?? verbose;
  processAll = options.processAll ?? processAll;
  limitCount = options.limitCount ?? limitCount;

  const startTime = Date.now();

  console.log("🤖 Auto-Draft: RAG-Powered Draft Generator");
  console.log("═".repeat(50));
  if (dryRun) console.log("⚠️  DRY RUN MODE — no drafts will be saved\n");

  // 1. Authenticate
  await refreshToken();

  // 2. Fetch open threads
  const threads = await fetchOpenThreads();
  console.log(`\n📊 Found ${threads.length} open threads to process`);

  if (threads.length === 0) {
    console.log("✅ No open threads — nothing to do!");
    return { processed: 0, drafted: 0, skipped: 0, errors: 0 };
  }

  // 3. Process each thread
  let drafted = 0;
  let skipped = 0;
  let errors = 0;
  const results = [];

  for (let i = 0; i < threads.length; i++) {
    const thread = threads[i];
    const progress = `[${i + 1}/${threads.length}]`;
    const shortSubject = (thread.subject || "").substring(0, 45).padEnd(45);

    process.stdout.write(`\n   ${progress} ${shortSubject}`);

    try {
      // 3a. Check for existing draft
      const existingDraft = await getExistingDraft(thread.slug);
      if (existingDraft) {
        console.log(" ⏭️  has draft");
        skipped++;
        results.push({ slug: thread.slug, subject: thread.subject, action: "skipped_has_draft" });
        await sleep(REQUEST_DELAY_MS);
        continue;
      }

      // 3b. Fetch full conversation
      const conversation = await fetchConversation(thread.slug);
      if (!conversation) {
        console.log(" ⏭️  no data");
        skipped++;
        results.push({ slug: thread.slug, subject: thread.subject, action: "skipped_no_data" });
        await sleep(REQUEST_DELAY_MS);
        continue;
      }

      // 3c. Get latest customer message
      const customerMsg = getLatestCustomerMessage(conversation);
      if (!customerMsg || customerMsg.isStaffReply) {
        console.log(" ⏭️  staff replied");
        skipped++;
        results.push({ slug: thread.slug, subject: thread.subject, action: "skipped_staff_replied" });
        await sleep(REQUEST_DELAY_MS);
        continue;
      }

      if (!customerMsg.text || customerMsg.text.length < 5) {
        console.log(" ⏭️  empty msg");
        skipped++;
        results.push({ slug: thread.slug, subject: thread.subject, action: "skipped_empty" });
        await sleep(REQUEST_DELAY_MS);
        continue;
      }

      // 3d. Generate draft via RAG (with conversation context for better results)
      let queryMessage = `Subject: ${thread.subject}\n\nCustomer (${thread.emailFrom}): ${customerMsg.text}`;
      if (customerMsg.context) {
        queryMessage = `Subject: ${thread.subject}\n\n--- Recent conversation ---\n${customerMsg.context}\n--- End conversation ---`;
      }
      const draft = await generateDraft(queryMessage);

      // Auto-escalation: skip if RAG confidence is too low
      if (draft.lowConfidence) {
        console.log(` ⚠️  low confidence (${(draft.topScore * 100).toFixed(0)}%) — needs human`);
        skipped++;
        results.push({ slug: thread.slug, subject: thread.subject, action: "skipped_low_confidence", score: draft.topScore });
        await sleep(REQUEST_DELAY_MS);
        continue;
      }

      if (!draft.draftText || draft.draftText.length < 10) {
        console.log(" ❌ empty draft");
        errors++;
        results.push({ slug: thread.slug, subject: thread.subject, action: "error_empty_draft" });
        await sleep(REQUEST_DELAY_MS);
        continue;
      }

      // 3e. Save draft (or just log in dry-run mode)
      if (dryRun) {
        console.log(` ✅ would draft (${draft.draftText.length} chars, ${(draft.topScore * 100).toFixed(0)}% confidence)`);
        if (verbose) {
          console.log(`\n      --- DRAFT ---`);
          console.log(`      ${draft.draftText.substring(0, 200).replace(/\n/g, "\n      ")}...`);
          console.log(`      --- END ---`);
        }
      } else {
        const htmlDraft = textToHtml(draft.draftText);
        await saveDraft(thread.slug, htmlDraft, conversation.emailFrom || thread.emailFrom);
        console.log(` ✅ drafted (${draft.draftText.length} chars, ${(draft.topScore * 100).toFixed(0)}% confidence)`);
      }

      drafted++;
      results.push({
        slug: thread.slug,
        subject: thread.subject,
        action: dryRun ? "would_draft" : "drafted",
        chars: draft.draftText.length,
        confidence: draft.topScore,
      });

    } catch (err) {
      console.log(` ❌ ${err.message}`);
      errors++;
      results.push({ slug: thread.slug, subject: thread.subject, action: "error", error: err.message });
    }

    await sleep(REQUEST_DELAY_MS);
  }

  // 4. Summary
  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`\n\n${"═".repeat(50)}`);
  console.log(`✅ Auto-Draft Complete (${elapsed}s)`);
  console.log(`   📝 Drafted: ${drafted}`);
  console.log(`   ⏭️  Skipped: ${skipped}`);
  console.log(`   ❌ Errors:  ${errors}`);
  if (dryRun) console.log(`   ⚠️  (Dry run — no drafts were actually saved)`);

  // 5. Send notification (only if drafts were generated and not dry-run)
  if (!dryRun && drafted > 0) {
    await sendNotification({ drafted, skipped, errors, elapsed, results });
  }

  // 6. Log cron run for observability
  const lowConfidenceCount = results.filter(r => r.action === "skipped_low_confidence").length;
  if (!dryRun) {
    await logCronRun({
      processed: threads.length,
      drafted,
      skipped,
      errors,
      elapsed,
      lowConfidenceCount,
      source: options.source || (require.main === module ? "cli" : "cron"),
    });
  }

  return { processed: threads.length, drafted, skipped, errors, results };
}

// ── Run (CLI or export for serverless) ─────────────────────────────────────────

if (require.main === module) {
  const cliOpts = parseCLIArgs();
  main(cliOpts).catch((err) => {
    console.error("\n❌ Fatal error:", err.message);
    process.exit(1);
  });
}

module.exports = { main };
