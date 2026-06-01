/**
 * Vercel Cron endpoint for auto-drafting
 *
 * Triggered every 30 minutes by Vercel Cron.
 * Fetches open threads, generates RAG drafts, saves them.
 *
 * Protected by CRON_SECRET (mandatory) to prevent unauthorized access.
 */

const { main } = require("../../auto-draft");

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.error("CRON_SECRET is not configured — refusing to run without auth");
    return res.status(500).json({ error: "CRON_SECRET not configured" });
  }

  const authHeader = req.headers["authorization"];
  if (authHeader !== `Bearer ${cronSecret}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  console.log(`[${new Date().toISOString()}] Auto-draft cron triggered`);

  try {
    const result = await main({
      dryRun: false,
      verbose: false,
      processAll: false,
      limitCount: null,
    });

    res.status(200).json({
      success: true,
      timestamp: new Date().toISOString(),
      ...result,
    });
  } catch (err) {
    console.error("Auto-draft cron error:", err.message);
    res.status(500).json({
      success: false,
      error: err.message,
      timestamp: new Date().toISOString(),
    });
  }
};
