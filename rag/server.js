const express = require("express");
const path = require("path");
const fs = require("fs");
const { query, answerQuestion, loadIndex } = require("./rag-engine");

require("./env");

const app = express();
const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, "public");

app.use(express.json({ limit: "10mb" }));

// Health check
app.get("/api/health", (req, res) => {
  try {
    res.json({ status: "ok", documents: loadIndex().length });
  } catch (err) {
    res.json({ status: "ok", documents: 0 });
  }
});

// Main query endpoint
app.post("/api/query", async (req, res) => {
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
app.post("/api/answer", async (req, res) => {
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
  try {
    loadIndex();
  } catch (err) {
    console.error(err.message);
    console.error("Run 'npm run index' first to build the index.");
    process.exit(1);
  }

  app.listen(PORT, () => {
    console.log(`\n======================================`);
    console.log(`  Pocket Support Assistant is running!`);
    console.log(`  Open: http://localhost:${PORT}`);
    console.log(`======================================\n`);
  });
}

// Export for Vercel serverless
module.exports = app;
