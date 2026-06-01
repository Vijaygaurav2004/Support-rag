#!/usr/bin/env node

/**
 * scrape.js — Scrape all support conversations from Helper (HeyPocket)
 *
 * Authenticates using cookies from auth.json, fetches conversations via
 * the tRPC API, and writes them to support_data.json in the format
 * expected by index-data.js.
 *
 * Usage:
 *   node scrape.js                        # Full scrape (all conversations)
 *   node scrape.js --since 7              # Only conversations updated in last 7 days
 *   node scrape.js --status open           # Only open conversations (default: all)
 *   node scrape.js --limit 3               # Test with only 3 conversations
 *   node scrape.js --issueGroupId 1        # Filter by issue group ID
 *   node scrape.js --issueGroupId 1 --limit 3 --output test_data.json
 */

const fs = require("fs");
const path = require("path");

// ── Configuration ──────────────────────────────────────────────────────────────

const BASE_URL = "https://helper-pocket.vercel.app";
const AUTH_FILE = path.join(__dirname, "auth.json");
const OUTPUT_FILE = path.join(__dirname, "support_data.json");
const PAGE_SIZE = 25; // Helper returns 25 conversations per page
const REQUEST_DELAY_MS = 200; // Delay between API calls to avoid rate limiting
const MAX_RETRIES = 3;

// Load .env for Supabase config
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

// Helper Pocket's Supabase project (for auth refresh)
const HELPER_SUPABASE_URL = process.env.HELPER_SUPABASE_URL || "https://smgunprpxxaujgixaxlq.supabase.co";
const HELPER_SUPABASE_ANON_KEY = process.env.HELPER_SUPABASE_ANON_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNtZ3VucHJweHhhdWpnaXhheGxxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njc0MjcxNzUsImV4cCI6MjA4MzAwMzE3NX0.Q3AJ_f54PtybxRB9jI0fUTq7rt39Zof_iL9tev7FzXE";
const HELPER_SUPABASE_REF = HELPER_SUPABASE_URL.match(/https:\/\/([^.]+)/)?.[1] || "smgunprpxxaujgixaxlq";
const COOKIE_NAME = `sb-${HELPER_SUPABASE_REF}-auth-token`;

// Mutable cookie header (gets updated on token refresh)
let currentCookieHeader = null;

// ── Parse CLI args ─────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
let sinceDays = null;
let statusFilter = null; // null = all statuses
let limitCount = null; // null = no limit
let issueGroupId = null; // null = all groups
let outputFile = null; // null = default OUTPUT_FILE

for (let i = 0; i < args.length; i++) {
  if (args[i] === "--since" && args[i + 1]) {
    sinceDays = parseInt(args[i + 1], 10);
    i++;
  } else if (args[i] === "--status" && args[i + 1]) {
    statusFilter = args[i + 1];
    i++;
  } else if (args[i] === "--limit" && args[i + 1]) {
    limitCount = parseInt(args[i + 1], 10);
    i++;
  } else if (args[i] === "--issueGroupId" && args[i + 1]) {
    issueGroupId = parseInt(args[i + 1], 10);
    i++;
  } else if (args[i] === "--output" && args[i + 1]) {
    outputFile = args[i + 1];
    i++;
  } else if (args[i] === "--help") {
    console.log(`
Usage: node scrape.js [options]

Options:
  --since <days>       Only fetch conversations updated in the last N days
  --status <status>    Filter by status: open, closed, spam (default: all)
  --limit <count>      Limit to N conversations (for testing)
  --issueGroupId <id>  Filter by issue group ID (e.g. 1 for FAQ/General)
  --output <file>      Output file path (default: support_data.json)
  --help               Show this help message
`);
    process.exit(0);
  }
}

// ── Load auth cookies ──────────────────────────────────────────────────────────

function loadAuthCookie() {
  if (!fs.existsSync(AUTH_FILE)) {
    console.error("❌ auth.json not found. Export your browser cookies first.");
    console.error("   See README for instructions.");
    process.exit(1);
  }

  const auth = JSON.parse(fs.readFileSync(AUTH_FILE, "utf-8"));
  const cookies = auth.cookies || [];

  // Build cookie string from all cookies for the Helper domain
  const helperCookies = cookies.filter(
    (c) =>
      c.domain === "helper-pocket.vercel.app" ||
      c.domain === ".helper-pocket.vercel.app"
  );

  if (helperCookies.length === 0) {
    console.error("❌ No Helper cookies found in auth.json.");
    console.error("   Make sure auth.json contains cookies for helper-pocket.vercel.app");
    process.exit(1);
  }

  return helperCookies.map((c) => `${c.name}=${c.value}`).join("; ");
}

// ── Token refresh ──────────────────────────────────────────────────────────────

function getRefreshTokenFromCookie(cookieHeader) {
  try {
    const regex = new RegExp(`${COOKIE_NAME}=(base64-[^;]+)`);
    const match = cookieHeader.match(regex);
    if (!match) return null;
    const decoded = Buffer.from(match[1].replace('base64-', ''), 'base64').toString();
    const parsed = JSON.parse(decoded);
    return parsed.refresh_token;
  } catch {
    return null;
  }
}

async function refreshSupabaseToken(cookieHeader) {
  const refreshToken = getRefreshTokenFromCookie(cookieHeader);
  if (!refreshToken) {
    console.error("❌ Could not extract refresh token from cookie.");
    return null;
  }

  console.log("\n🔄 Refreshing Supabase token...");

  try {
    const response = await fetch(`${HELPER_SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": HELPER_SUPABASE_ANON_KEY,
      },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });

    if (!response.ok) {
      console.error(`❌ Token refresh failed: HTTP ${response.status}`);
      return null;
    }

    const newSession = await response.json();
    const newCookieValue = "base64-" + Buffer.from(JSON.stringify(newSession)).toString('base64');

    // Update auth.json with new token
    const auth = JSON.parse(fs.readFileSync(AUTH_FILE, "utf-8"));
    const helperCookie = auth.cookies.find(c => c.name === COOKIE_NAME);
    if (helperCookie) {
      helperCookie.value = newCookieValue;
      fs.writeFileSync(AUTH_FILE, JSON.stringify(auth, null, 2));
    }

    const newCookieHeader = `${COOKIE_NAME}=${newCookieValue}`;
    const expiresAt = new Date(newSession.expires_at * 1000).toISOString();
    console.log(`✅ Token refreshed! New expiry: ${expiresAt}`);
    return newCookieHeader;
  } catch (err) {
    console.error(`❌ Token refresh error: ${err.message}`);
    return null;
  }
}

// ── HTML to plain text ─────────────────────────────────────────────────────────

function htmlToText(html) {
  if (!html) return "";

  let text = html;

  // Replace <br>, <br/>, <br /> with newlines
  text = text.replace(/<br\s*\/?>/gi, "\n");

  // Replace block-level elements with newlines
  text = text.replace(/<\/(p|div|h[1-6]|li|tr|blockquote)>/gi, "\n");
  text = text.replace(/<(p|div|h[1-6]|li|tr|blockquote)[^>]*>/gi, "\n");

  // Replace <a href="URL">text</a> with text (URL)
  text = text.replace(/<a[^>]+href=["']([^"']+)["'][^>]*>([^<]*)<\/a>/gi, "$2 ($1)");

  // Remove all remaining HTML tags
  text = text.replace(/<[^>]+>/g, "");

  // Decode common HTML entities
  text = text.replace(/&amp;/g, "&");
  text = text.replace(/&lt;/g, "<");
  text = text.replace(/&gt;/g, ">");
  text = text.replace(/&quot;/g, '"');
  text = text.replace(/&#39;/g, "'");
  text = text.replace(/&nbsp;/g, " ");
  text = text.replace(/&#x27;/g, "'");
  text = text.replace(/&#x2F;/g, "/");
  text = text.replace(/&rsquo;/g, "'");
  text = text.replace(/&lsquo;/g, "'");
  text = text.replace(/&rdquo;/g, '"');
  text = text.replace(/&ldquo;/g, '"');
  text = text.replace(/&mdash;/g, "—");
  text = text.replace(/&ndash;/g, "–");
  text = text.replace(/&hellip;/g, "…");

  // Clean up excessive whitespace
  text = text.replace(/[ \t]+/g, " ");
  text = text.replace(/\n{3,}/g, "\n\n");
  text = text.trim();

  return text;
}

// ── API helpers ────────────────────────────────────────────────────────────────

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(url, options, retries = MAX_RETRIES) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      // Always use the latest cookie header
      options.headers.cookie = currentCookieHeader;
      const response = await fetch(url, options);

      if (response.status === 401 || response.status === 403) {
        console.warn("\n⚠️  Auth expired, attempting token refresh...");
        const newCookie = await refreshSupabaseToken(currentCookieHeader);
        if (newCookie) {
          currentCookieHeader = newCookie;
          options.headers.cookie = newCookie;
          // Retry immediately with new token
          const retryResponse = await fetch(url, options);
          if (retryResponse.ok) {
            return await retryResponse.json();
          }
        }
        console.error("❌ Authentication failed even after refresh. Cookies may have fully expired.");
        console.error("   Re-export your browser cookies to auth.json and try again.");
        process.exit(1);
      }

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      return await response.json();
    } catch (err) {
      if (attempt === retries) throw err;
      const waitTime = attempt * 1000;
      console.warn(`   ⚠️  Attempt ${attempt} failed: ${err.message}. Retrying in ${waitTime}ms...`);
      await sleep(waitTime);
    }
  }
}

// ── Fetch conversation list (paginated) ────────────────────────────────────────

async function fetchConversationSlugs(cookieHeader, status) {
  const slugs = [];
  let cursor = null;
  let page = 0;

  console.log(`\n📋 Fetching conversation list (status: ${status || "all"}, issueGroupId: ${issueGroupId || "all"})...`);

  while (true) {
    page++;
    // SuperJSON format: null fields with meta.values "undefined" markers
    const allStatuses = ["open", "waiting_on_customer", "closed", "spam", "check_back_later", "ignored"];
    const input = {
      json: {
        status: status ? [status] : allStatuses,
        sort: null,
        category: "all",
        search: null,
        assignee: null,
        createdAfter: null,
        createdBefore: null,
        repliedBy: null,
        customer: null,
        issueGroupId: issueGroupId || null,
        isClassified: null,
        isAssigned: null,
        assignedToAI: null,
        hasUnreadMessages: null,
        displayUnreadBehavior: false,
        direction: "forward",
      },
      meta: {
        values: {
          assignee: ["undefined"],
          createdAfter: ["undefined"],
          createdBefore: ["undefined"],
          repliedBy: ["undefined"],
          customer: ["undefined"],
          isClassified: ["undefined"],
          isAssigned: ["undefined"],
          assignedToAI: ["undefined"],
          hasUnreadMessages: ["undefined"],
        },
      },
    };

    if (cursor) {
      input.json.cursor = cursor;
    }

    const url = `${BASE_URL}/api/trpc/lambda/mailbox.conversations.list?input=${encodeURIComponent(JSON.stringify(input))}`;

    process.stdout.write(`   Page ${page}...`);
    const data = await fetchWithRetry(url, {
      method: "GET",
      headers: {
        cookie: cookieHeader,
        "x-trpc-source": "nextjs-react",
        accept: "*/*",
      },
    });

    const conversations = data?.result?.data?.json?.conversations || [];

    if (conversations.length === 0) {
      console.log(" done (no more results)");
      break;
    }

    for (const conv of conversations) {
      // Apply date filter if --since is set
      if (sinceDays) {
        const updatedAt = new Date(conv.updatedAt || conv.createdAt);
        const cutoff = new Date(Date.now() - sinceDays * 24 * 60 * 60 * 1000);
        if (updatedAt < cutoff) continue;
      }

      slugs.push({
        slug: conv.slug,
        subject: conv.subject,
        emailFrom: conv.emailFrom,
        status: conv.status,
        createdAt: conv.createdAt,
      });
    }

    console.log(` found ${conversations.length} conversations (total: ${slugs.length})`);

    // If we've hit the limit, stop early
    if (limitCount && slugs.length >= limitCount) {
      slugs.length = limitCount; // Trim to exact limit
      break;
    }

    // Check if we got a full page — if not, we've reached the end
    if (conversations.length < PAGE_SIZE) break;

    // Move cursor forward
    cursor = String((page) * PAGE_SIZE);
    await sleep(REQUEST_DELAY_MS);
  }

  return slugs;
}

// ── Fetch a single conversation's full thread ──────────────────────────────────

async function fetchConversation(cookieHeader, slug) {
  const input = {
    json: {
      conversationSlug: slug,
    },
  };

  const url = `${BASE_URL}/api/trpc/lambda/mailbox.conversations.get?input=${encodeURIComponent(JSON.stringify(input))}`;

  const data = await fetchWithRetry(url, {
    method: "GET",
    headers: {
      cookie: cookieHeader,
      "x-trpc-source": "nextjs-react",
      accept: "*/*",
    },
  });

  return data?.result?.data?.json || null;
}

// ── Transform conversation to output format ────────────────────────────────────

function transformConversation(raw) {
  if (!raw || !raw.messages) return null;

  const messages = raw.messages
    .filter((m) => m.type === "message" && m.body)
    .map((m) => {
      // Determine sender name
      // API uses role="user" for customer messages, role="staff" for staff
      let senderName = "";
      if (m.sender && m.sender.name) {
        senderName = m.sender.name;
      } else if (m.sender && m.sender.email) {
        senderName = m.sender.email;
      } else if (m.role === "user" || m.role === "customer") {
        senderName = raw.emailFrom || "customer";
      } else {
        senderName = "staff";
      }

      return {
        sender: senderName,
        role: m.role === "staff" ? "staff" : "customer",
        text: htmlToText(m.body),
      };
    })
    .filter((m) => m.text.length > 0);

  if (messages.length === 0) return null;

  return {
    url: `${BASE_URL}/conversations?id=${raw.slug}`,
    subject: raw.subject || "",
    customerEmail: raw.emailFrom || "",
    conversation: messages,
    totalMessages: messages.length,
  };
}

// ── Main ───────────────────────────────────────────────────────────────────────

async function main() {
  console.log("🔧 Pocket Support Conversation Scraper");
  console.log("═".repeat(50));

  // Load auth
  currentCookieHeader = loadAuthCookie();
  console.log("✅ Auth cookies loaded from auth.json");

  // Fetch all conversation slugs (single call fetches all statuses via SuperJSON)
  const allSlugs = [];
  const slugs = await fetchConversationSlugs(currentCookieHeader, statusFilter);
  allSlugs.push(...slugs);

  // Deduplicate by slug
  const uniqueSlugs = [...new Map(allSlugs.map((s) => [s.slug, s])).values()];

  console.log(`\n📊 Total unique conversations to fetch: ${uniqueSlugs.length}`);

  if (uniqueSlugs.length === 0) {
    console.log("No conversations found. Exiting.");
    process.exit(0);
  }

  // Fetch full conversation threads
  console.log("\n📥 Fetching full conversation threads...\n");

  const results = [];
  let errors = 0;
  const startTime = Date.now();

  for (let i = 0; i < uniqueSlugs.length; i++) {
    const { slug, subject } = uniqueSlugs[i];
    const progress = `[${i + 1}/${uniqueSlugs.length}]`;

    process.stdout.write(`   ${progress} ${(subject || "").substring(0, 50).padEnd(50)}...`);

    try {
      const raw = await fetchConversation(currentCookieHeader, slug);
      const transformed = transformConversation(raw);

      if (transformed) {
        results.push(transformed);
        console.log(` ✅ ${transformed.conversation.length} msgs`);
      } else {
        console.log(" ⏭️  skipped (no messages)");
      }
    } catch (err) {
      console.log(` ❌ ${err.message}`);
      errors++;
    }

    // Show ETA every 100 conversations
    if ((i + 1) % 100 === 0) {
      const elapsed = (Date.now() - startTime) / 1000;
      const rate = (i + 1) / elapsed;
      const remaining = (uniqueSlugs.length - i - 1) / rate;
      const minutes = Math.floor(remaining / 60);
      const seconds = Math.floor(remaining % 60);
      console.log(`   ⏱️  ETA: ~${minutes}m ${seconds}s remaining (${rate.toFixed(1)} convs/sec)`);
    }

    // Auto-save every 500 conversations to prevent data loss 
    if ((i + 1) % 500 === 0) {
      const tempOutput = outputFile ? path.resolve(outputFile) : OUTPUT_FILE;
      fs.writeFileSync(tempOutput, JSON.stringify(results, null, 2));
      console.log(`   💾 Auto-saved progress: ${results.length} conversations`);
    }

    await sleep(REQUEST_DELAY_MS);
  }

  // Write output
  const finalOutput = outputFile ? path.resolve(outputFile) : OUTPUT_FILE;

  console.log(`\n${"═".repeat(50)}`);
  console.log(`✅ Scraped: ${results.length} conversations`);
  if (errors > 0) console.log(`❌ Errors: ${errors}`);

  // Backup existing file (only for the default output)
  if (!outputFile && fs.existsSync(finalOutput)) {
    const backupFile = finalOutput.replace(".json", `.backup-${Date.now()}.json`);
    fs.copyFileSync(finalOutput, backupFile);
    console.log(`📦 Backed up existing data to: ${path.basename(backupFile)}`);
  }

  fs.writeFileSync(finalOutput, JSON.stringify(results, null, 2));
  const sizeMB = (fs.statSync(finalOutput).size / 1024 / 1024).toFixed(1);
  console.log(`💾 Saved to: ${finalOutput}`);
  console.log(`   ${results.length} conversations, ${sizeMB} MB`);
  console.log(`\nNext step: Run 'npm run index' to rebuild the vector index.`);
}

main().catch((err) => {
  console.error("\n❌ Fatal error:", err.message);
  process.exit(1);
});
