/**
 * Vercel Cron endpoint for auto-drafting
 *
 * Triggered every 30 minutes by Vercel Cron.
 * Fetches open threads, generates RAG drafts, saves them.
 *
 * Protected by CRON_SECRET to prevent unauthorized access.
 */

const { main } = require("../../auto-draft");

// @vercel/node handler format
module.exports = async function handler(req, res) {
  // Only allow GET (cron uses GET)
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  // Verify cron secret (Vercel sends this automatically for cron jobs)
  const authHeader = req.headers["authorization"];
  const cronSecret = process.env.CRON_SECRET;

  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  console.log(`[${new Date().toISOString()}] Auto-draft cron triggered`);

  try {
    const result = await main();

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
