#!/usr/bin/env node
/**
 * fast-scrape.js — Parallel scraper for Helper (HeyPocket) conversations.
 * Same output format as scrape.js but fetches threads concurrently.
 *
 * Usage: node fast-scrape.js --issueGroupId 4 --output support_data_tech.json [--concurrency 10]
 */
const fs = require("fs");
const path = require("path");

const BASE_URL = "https://helper-pocket.vercel.app";
const AUTH_FILE = path.join(__dirname, "auth.json");
const PAGE_SIZE = 25;

// ── env (for Helper Supabase auth refresh) ──
const envPath = path.join(__dirname, ".env");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf-8").split("\n")) {
    const t = line.trim(); if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("="); if (i === -1) continue;
    const k = t.slice(0, i).trim(); const v = t.slice(i + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[k]) process.env[k] = v;
  }
}
const HELPER_SUPABASE_URL = process.env.HELPER_SUPABASE_URL || "https://smgunprpxxaujgixaxlq.supabase.co";
const HELPER_SUPABASE_ANON_KEY = process.env.HELPER_SUPABASE_ANON_KEY;
const HELPER_SUPABASE_REF = HELPER_SUPABASE_URL.match(/https:\/\/([^.]+)/)?.[1] || "smgunprpxxaujgixaxlq";
const COOKIE_NAME = `sb-${HELPER_SUPABASE_REF}-auth-token`;

// ── args ──
const args = process.argv.slice(2);
let issueGroupId = null, outputFile = "support_data_tech.json", concurrency = 10, limitCount = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--issueGroupId") issueGroupId = parseInt(args[++i], 10);
  else if (args[i] === "--output") outputFile = args[++i];
  else if (args[i] === "--concurrency") concurrency = parseInt(args[++i], 10);
  else if (args[i] === "--limit") limitCount = parseInt(args[++i], 10);
}

let currentCookieHeader = null;

function loadAuthCookie() {
  const auth = JSON.parse(fs.readFileSync(AUTH_FILE, "utf-8"));
  const c = (auth.cookies || []).find((x) => x.name === COOKIE_NAME) || (auth.cookies || [])[0];
  if (!c) { console.error("No cookie in auth.json"); process.exit(1); }
  return `${c.name}=${c.value}`;
}
function getRefreshToken(cookieHeader) {
  try {
    const m = cookieHeader.match(new RegExp(`${COOKIE_NAME}=(base64-[^;]+)`));
    if (!m) return null;
    return JSON.parse(Buffer.from(m[1].replace("base64-", ""), "base64").toString()).refresh_token;
  } catch { return null; }
}
async function refreshToken() {
  const rt = getRefreshToken(currentCookieHeader);
  if (!rt) return null;
  const r = await fetch(`${HELPER_SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST", headers: { "Content-Type": "application/json", apikey: HELPER_SUPABASE_ANON_KEY },
    body: JSON.stringify({ refresh_token: rt }),
  });
  if (!r.ok) { console.error(`  token refresh failed HTTP ${r.status}`); return null; }
  const s = await r.json();
  const val = "base64-" + Buffer.from(JSON.stringify(s)).toString("base64");
  const auth = JSON.parse(fs.readFileSync(AUTH_FILE, "utf-8"));
  let cc = auth.cookies.find((c) => c.name === COOKIE_NAME);
  if (!cc) { cc = { name: COOKIE_NAME, domain: "helper-pocket.vercel.app", path: "/" }; auth.cookies.push(cc); }
  cc.value = val;
  fs.writeFileSync(AUTH_FILE, JSON.stringify(auth, null, 2));
  currentCookieHeader = `${COOKIE_NAME}=${val}`;
  console.log(`  token refreshed, new expiry ${new Date(s.expires_at * 1000).toISOString()}`);
  return currentCookieHeader;
}

let refreshing = null; // single-flight refresh
async function apiGet(pathName, input, attempt = 0) {
  const url = `${BASE_URL}/api/trpc/lambda/${pathName}?input=${encodeURIComponent(JSON.stringify(input))}`;
  let res;
  try {
    res = await fetch(url, { headers: { cookie: currentCookieHeader, "x-trpc-source": "nextjs-react", accept: "*/*" } });
  } catch (e) {
    if (attempt < 4) { await sleep(500 * (attempt + 1)); return apiGet(pathName, input, attempt + 1); }
    throw e;
  }
  if (res.status === 401 || res.status === 403) {
    if (!refreshing) refreshing = refreshToken().finally(() => { refreshing = null; });
    await refreshing;
    if (attempt < 5) return apiGet(pathName, input, attempt + 1);
    throw new Error("auth failed after refresh");
  }
  if (res.status === 429 || res.status >= 500) {
    if (attempt < 5) { await sleep(600 * (attempt + 1)); return apiGet(pathName, input, attempt + 1); }
    throw new Error(`HTTP ${res.status}`);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const allStatuses = ["open", "waiting_on_customer", "closed", "spam", "check_back_later", "ignored"];
function listInput(cursor) {
  const json = {
    status: allStatuses, sort: null, category: "all", search: null, assignee: null,
    createdAfter: null, createdBefore: null, repliedBy: null, customer: null,
    issueGroupId, isClassified: null, isAssigned: null, assignedToAI: null,
    hasUnreadMessages: null, displayUnreadBehavior: false, direction: "forward",
  };
  if (cursor != null) json.cursor = cursor;
  return { json, meta: { values: { assignee: ["undefined"], createdAfter: ["undefined"], createdBefore: ["undefined"], repliedBy: ["undefined"], customer: ["undefined"], isClassified: ["undefined"], isAssigned: ["undefined"], assignedToAI: ["undefined"], hasUnreadMessages: ["undefined"] } } };
}

function htmlToText(html) {
  if (!html) return "";
  let t = html.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|h[1-6]|li|tr|blockquote)>/gi, "\n").replace(/<(p|div|h[1-6]|li|tr|blockquote)[^>]*>/gi, "\n");
  t = t.replace(/<a[^>]+href=["']([^"']+)["'][^>]*>([^<]*)<\/a>/gi, "$2 ($1)").replace(/<[^>]+>/g, "");
  const ent = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " ", "&#x27;": "'", "&#x2F;": "/", "&rsquo;": "'", "&lsquo;": "'", "&rdquo;": '"', "&ldquo;": '"', "&mdash;": "—", "&ndash;": "–", "&hellip;": "…" };
  for (const [k, v] of Object.entries(ent)) t = t.replace(new RegExp(k, "g"), v);
  return t.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}
function transform(raw) {
  if (!raw || !raw.messages) return null;
  const messages = raw.messages.filter((m) => m.type === "message" && m.body).map((m) => {
    let sender = m.sender?.name || m.sender?.email || (m.role === "user" || m.role === "customer" ? raw.emailFrom || "customer" : "staff");
    return { sender, role: m.role === "staff" ? "staff" : "customer", text: htmlToText(m.body) };
  }).filter((m) => m.text.length > 0);
  if (!messages.length) return null;
  return { url: `${BASE_URL}/conversations?id=${raw.slug}`, subject: raw.subject || "", customerEmail: raw.emailFrom || "", conversation: messages, totalMessages: messages.length };
}

async function main() {
  const t0 = Date.now();
  currentCookieHeader = loadAuthCookie();
  console.log(`fast-scrape: issueGroupId=${issueGroupId} concurrency=${concurrency}`);

  // 1) List all slugs
  console.log("Listing conversations...");
  const slugs = [];
  let cursor = null, page = 0;
  while (true) {
    page++;
    const data = await apiGet("mailbox.conversations.list", listInput(cursor));
    const convs = data?.result?.data?.json?.conversations || [];
    const next = data?.result?.data?.json?.nextCursor;
    if (!convs.length) break;
    for (const c of convs) slugs.push(c.slug);
    if (limitCount && slugs.length >= limitCount) { slugs.length = limitCount; break; }
    if (convs.length < PAGE_SIZE || next == null) break;
    cursor = next;
    if (page % 20 === 0) console.log(`  listed ${slugs.length}...`);
  }
  const unique = [...new Set(slugs)];
  console.log(`Total unique slugs: ${unique.length} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);

  // 2) Fetch threads with a concurrency pool
  const results = new Array(unique.length).fill(null);
  let done = 0, errors = 0, nextIdx = 0;
  const tFetch = Date.now();
  async function worker() {
    while (true) {
      const i = nextIdx++;
      if (i >= unique.length) return;
      try {
        const raw = await apiGet("mailbox.conversations.get", { json: { conversationSlug: unique[i] } });
        results[i] = transform(raw?.result?.data?.json || null);
      } catch (e) { errors++; }
      done++;
      if (done % 250 === 0) {
        const el = (Date.now() - tFetch) / 1000;
        const rate = done / el;
        const eta = Math.round((unique.length - done) / rate);
        console.log(`  fetched ${done}/${unique.length}  (${rate.toFixed(1)}/s, ETA ${Math.floor(eta / 60)}m${eta % 60}s, errors ${errors})`);
        fs.writeFileSync(outputFile, JSON.stringify(results.filter(Boolean), null, 2));
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));

  const final = results.filter(Boolean);
  fs.writeFileSync(outputFile, JSON.stringify(final, null, 2));
  const mb = (fs.statSync(outputFile).size / 1048576).toFixed(1);
  console.log(`\nDONE: ${final.length} conversations, ${errors} errors, ${mb} MB`);
  console.log(`Saved to: ${path.resolve(outputFile)}`);
  console.log(`Total time: ${((Date.now() - t0) / 1000 / 60).toFixed(1)} min`);
}
main().catch((e) => { console.error("Fatal:", e.message); process.exit(1); });
