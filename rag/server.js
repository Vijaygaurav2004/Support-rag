const express = require("express");
const path = require("path");
const fs = require("fs");
const { query, answerQuestion, getDocumentCount } = require("./rag-engine");

require("./env");

const app = express();
const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, "public");

app.use(express.json({ limit: "10mb" }));

// ── Rate limiting (in-memory, per-IP, resets on cold start) ─────────────────
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 20;
const rateLimitMap = new Map();

function rateLimit(req, res, next) {
  const ip = req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || req.ip || "unknown";
  const now = Date.now();
  const windowStart = now - RATE_LIMIT_WINDOW_MS;

  let entry = rateLimitMap.get(ip);
  if (!entry) {
    entry = { timestamps: [] };
    rateLimitMap.set(ip, entry);
  }

  entry.timestamps = entry.timestamps.filter(t => t > windowStart);
  if (entry.timestamps.length >= RATE_LIMIT_MAX_REQUESTS) {
    return res.status(429).json({ error: "Too many requests. Please try again later." });
  }
  entry.timestamps.push(now);
  next();
}

// Periodic cleanup of stale entries
setInterval(() => {
  const cutoff = Date.now() - RATE_LIMIT_WINDOW_MS * 2;
  for (const [ip, entry] of rateLimitMap) {
    if (entry.timestamps.every(t => t < cutoff)) {
      rateLimitMap.delete(ip);
    }
  }
}, RATE_LIMIT_WINDOW_MS * 5);

// Health check with alerting
app.get("/api/health", async (req, res) => {
  try {
    const count = await getDocumentCount();
    const healthy = count > 0;
    if (!healthy) {
      console.warn("HEALTH ALERT: 0 documents indexed — vector store may be empty or unreachable");
    }
    res.json({ status: healthy ? "ok" : "degraded", documents: count });
  } catch (err) {
    console.error("Health check error:", err.message);
    res.json({ status: "error", documents: 0, error: err.message });
  }
});

// Main query endpoint
app.post("/api/query", rateLimit, async (req, res) => {
  try {
    const { message, instructions } = req.body;
    if (!message || message.trim().length < 5) {
      return res.status(400).json({ error: "Message too short" });
    }

    console.log(`\nQuery: ${message.substring(0, 100)}...`);
    if (instructions) console.log(`  Instructions: ${instructions.substring(0, 80)}...`);
    const startTime = Date.now();

    const result = await query(message, instructions);

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`Response generated in ${elapsed}s`);

    res.json(result);
  } catch (err) {
    console.error("Error:", err.message);
    res.status(500).json({ error: err.message });
  }
});

// Quick answer endpoint
app.post("/api/answer", rateLimit, async (req, res) => {
  try {
    const { message, instructions } = req.body;
    if (!message || message.trim().length < 5) {
      return res.status(400).json({ error: "Message too short" });
    }

    console.log(`\nAnswer: ${message.substring(0, 100)}...`);
    if (instructions) console.log(`  Instructions: ${instructions.substring(0, 80)}...`);
    const startTime = Date.now();

    const result = await answerQuestion(message, instructions);

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`Answer generated in ${elapsed}s`);

    res.json(result);
  } catch (err) {
    console.error("Error:", err.message);
    res.status(500).json({ error: err.message });
  }
});

// Serve the frontend HTML directly (works in both local and serverless)
app.get("/", (req, res) => {
  const htmlPath = path.join(PUBLIC_DIR, "index.html");
  try {
    const html = fs.readFileSync(htmlPath, "utf-8");
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(html);
  } catch (err) {
    res.status(500).send("Error loading page: " + err.message);
  }
});

// Local development: start the server
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`\n======================================`);
    console.log(`  Pocket Support Assistant is running!`);
    console.log(`  Open: http://localhost:${PORT}`);
    console.log(`======================================\n`);
  });
}

// Export for Vercel serverless
module.exports = app;
