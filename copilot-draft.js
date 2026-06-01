#!/usr/bin/env node

/**
 * copilot-draft.js — Trigger Helper Pocket's built-in Copilot "draft reply"
 * for every open thread assigned to you (assignedToAI=false).
 *
 * Usage:
 *   node copilot-draft.js                # Process all threads in /mine
 *   node copilot-draft.js --limit 5      # Only first 5 threads
 *   node copilot-draft.js --dry-run      # List threads but don't call Copilot
 *   node copilot-draft.js --all          # All open threads (not just /mine)
 */

const fs = require("fs");
const path = require("path");

// Load .env
const envPath = path.join(__dirname, ".env");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf-8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.substring(0, eqIdx).trim();
    const value = trimmed.substring(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[key]) process.env[key] = value;
  }
}

// ── Config ─────────────────────────────────────────────────────────────────────

const HELPER_BASE = "https://helper-pocket.vercel.app";
const HELPER_SUPABASE_URL = process.env.HELPER_SUPABASE_URL || "https://smgunprpxxaujgixaxlq.supabase.co";
const HELPER_SUPABASE_ANON_KEY = process.env.HELPER_SUPABASE_ANON_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNtZ3VucHJweHhhdWpnaXhheGxxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njc0MjcxNzUsImV4cCI6MjA4MzAwMzE3NX0.Q3AJ_f54PtybxRB9jI0fUTq7rt39Zof_iL9tev7FzXE";
const HELPER_SUPABASE_REF = HELPER_SUPABASE_URL.match(/https:\/\/([^.]+)/)?.[1] || "smgunprpxxaujgixaxlq";
const COOKIE_NAME = `sb-${HELPER_SUPABASE_REF}-auth-token`;

const REQUEST_DELAY_MS = 1500; // Be gentle between threads
const COPILOT_TIMEOUT_MS = 90000; // 90s max per thread for streaming

// ── CLI args ───────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const processAll = args.includes("--all");
let limitCount = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--limit" && args[i + 1]) {
    limitCount = parseInt(args[i + 1], 10);
    i++;
  }
}

// ── Auth ───────────────────────────────────────────────────────────────────────

let currentCookieHeader = null;

async function refreshToken() {
  const authFile = path.join(__dirname, "auth.json");
  let refreshTokenFromCookie = null;

  if (fs.existsSync(authFile)) {
    try {
      const auth = JSON.parse(fs.readFileSync(authFile, "utf-8"));
      const cookie = auth.cookies?.find(c => c.name === COOKIE_NAME);
      if (cookie) {
        currentCookieHeader = `${COOKIE_NAME}=${cookie.value}`;
        const decoded = Buffer.from(cookie.value.replace("base64-", ""), "base64").toString();
        const session = JSON.parse(decoded);
        refreshTokenFromCookie = session.refresh_token;

        const expiresAt = session.expires_at * 1000;
        if (Date.now() < expiresAt - 300000) {
          console.log("✅ Auth loaded from auth.json");
          return;
        }
        console.log(`⚠️  auth.json token expired, trying refresh...`);
      }
    } catch (err) {
      console.warn(`⚠️  Failed to parse auth.json: ${err.message}`);
    }
  }

  const refreshTokenValue = process.env.SUPABASE_REFRESH_TOKEN || refreshTokenFromCookie;
  if (!refreshTokenValue) {
    throw new Error("No SUPABASE_REFRESH_TOKEN env var and no valid auth.json found.");
  }

  console.log(`🔄 Refreshing Supabase token...`);
  const response = await fetch(`${HELPER_SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: HELPER_SUPABASE_ANON_KEY },
    body: JSON.stringify({ refresh_token: refreshTokenValue }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Token refresh failed: HTTP ${response.status} - ${body}`);
  }

  const session = await response.json();
  const newCookieValue = "base64-" + Buffer.from(JSON.stringify(session)).toString("base64");
  currentCookieHeader = `${COOKIE_NAME}=${newCookieValue}`;

  if (session.refresh_token) {
    process.env.SUPABASE_REFRESH_TOKEN = session.refresh_token;
    try {
      const auth = fs.existsSync(authFile) ? JSON.parse(fs.readFileSync(authFile, "utf-8")) : { cookies: [] };
      const existing = auth.cookies?.find(c => c.name === COOKIE_NAME);
      if (existing) existing.value = newCookieValue;
      else auth.cookies.push({ name: COOKIE_NAME, value: newCookieValue, domain: "helper-pocket.vercel.app" });
      fs.writeFileSync(authFile, JSON.stringify(auth, null, 2));
    } catch { /* non-critical */ }
  }

  console.log(`✅ Token refreshed! Expires: ${new Date(session.expires_at * 1000).toISOString()}`);
}

// ── API helpers ────────────────────────────────────────────────────────────────

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function commonHeaders(extra = {}) {
  return {
    cookie: currentCookieHeader,
    "content-type": "application/json",
    "x-trpc-source": "nextjs-react",
    accept: "*/*",
    origin: HELPER_BASE,
    referer: `${HELPER_BASE}/`,
    ...extra,
  };
}

async function helperGet(url) {
  const res = await fetch(url, { headers: commonHeaders() });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText} — ${url}`);
  return res.json();
}

// ── Fetch threads ──────────────────────────────────────────────────────────────

async function fetchThreads() {
  const category = processAll ? "all" : "mine";
  console.log(`\n📋 Fetching open threads (category: ${category})...`);

  const allThreads = [];
  let page = 0;

  while (true) {
    page++;
    const input = {
      json: {
        status: ["open"],
        sort: "newest",
        category,
        search: null,
        assignee: null,
        createdAfter: null,
        createdBefore: null,
        repliedBy: null,
        customer: null,
        issueGroupId: null,
        isClassified: null,
        isAssigned: null,
        assignedToAI: false,
        hasUnreadMessages: null,
        displayUnreadBehavior: false,
        direction: "forward",
        cursor: page > 1 ? String((page - 1) * 25) : undefined,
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
          hasUnreadMessages: ["undefined"],
        },
      },
    };

    const url = `${HELPER_BASE}/api/trpc/lambda/mailbox.conversations.list?input=${encodeURIComponent(JSON.stringify(input))}`;
    const data = await helperGet(url);
    const conversations = data?.result?.data?.json?.conversations || [];

    for (const c of conversations) {
      allThreads.push({ slug: c.slug, subject: c.subject || "(no subject)", emailFrom: c.emailFrom || "" });
    }

    console.log(`   Page ${page}: ${conversations.length} threads (total: ${allThreads.length})`);

    if (conversations.length < 25) break;
    if (limitCount && allThreads.length >= limitCount) { allThreads.length = limitCount; break; }
    await sleep(500);
  }

  return allThreads;
}

// ── Check for existing draft ───────────────────────────────────────────────────

async function hasDraft(slug) {
  try {
    const input = { json: { conversationSlug: slug } };
    const url = `${HELPER_BASE}/api/trpc/lambda/mailbox.conversations.getDraft?input=${encodeURIComponent(JSON.stringify(input))}`;
    const data = await helperGet(url);
    const draft = data?.result?.data?.json;
    return !!(draft && draft.body && draft.body.trim().length > 0);
  } catch {
    return false;
  }
}

// ── Trigger Copilot "draft reply" via streaming endpoint ───────────────────────

async function triggerCopilot(slug) {
  const url = `${HELPER_BASE}/api/mailbox/conversations/${slug}/copilot/stream`;

  const body = JSON.stringify({ message: "draft reply" });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), COPILOT_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: commonHeaders({ accept: "text/event-stream, */*" }),
      body,
      signal: controller.signal,
    });

    clearTimeout(timeout);

    if (res.status === 401 || res.status === 403) {
      await refreshToken();
      // Retry once
      const res2 = await fetch(url, {
        method: "POST",
        headers: commonHeaders({ accept: "text/event-stream, */*" }),
        body,
      });
      if (!res2.ok) throw new Error(`HTTP ${res2.status} after token refresh`);
      await consumeStream(res2);
      return true;
    }

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`HTTP ${res.status} — ${text.substring(0, 200)}`);
    }

    await consumeStream(res);
    return true;
  } catch (err) {
    clearTimeout(timeout);
    if (err.name === "AbortError") throw new Error(`Timed out after ${COPILOT_TIMEOUT_MS / 1000}s`);
    throw err;
  }
}

async function consumeStream(res) {
  // Read the streaming response to completion (SSE or plain stream)
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.length;
    // Print a progress dot every ~4KB received
    if (received % 4096 < (value.length || 1)) process.stdout.write(".");
  }
}

// ── Main ───────────────────────────────────────────────────────────────────────

async function main() {
  console.log("🤖 Copilot Draft Trigger");
  console.log("═".repeat(50));
  if (dryRun) console.log("⚠️  DRY RUN — Copilot will NOT be triggered\n");

  await refreshToken();

  const threads = await fetchThreads();
  console.log(`\n📊 Found ${threads.length} threads to process\n`);

  if (threads.length === 0) {
    console.log("✅ Nothing to do!");
    return;
  }

  let triggered = 0, skipped = 0, errors = 0;

  for (let i = 0; i < threads.length; i++) {
    const { slug, subject } = threads[i];
    const progress = `[${i + 1}/${threads.length}]`;
    const shortSubject = subject.substring(0, 45).padEnd(45);

    process.stdout.write(`\n   ${progress} ${shortSubject} `);

    if (dryRun) {
      console.log("⏭️  (dry run)");
      continue;
    }

    try {
      // Skip threads that already have a draft
      const already = await hasDraft(slug);
      if (already) {
        console.log("⏭️  has draft");
        skipped++;
        await sleep(300);
        continue;
      }

      await triggerCopilot(slug);
      console.log(" ✅");
      triggered++;
    } catch (err) {
      console.log(` ❌ ${err.message}`);
      errors++;
    }

    await sleep(REQUEST_DELAY_MS);
  }

  console.log(`\n\n${"═".repeat(50)}`);
  console.log(`✅ Done!`);
  console.log(`   🤖 Triggered: ${triggered}`);
  console.log(`   ⏭️  Skipped:   ${skipped}`);
  console.log(`   ❌ Errors:    ${errors}`);
}

main().catch(err => {
  console.error("\n❌ Fatal:", err.message);
  process.exit(1);
});
