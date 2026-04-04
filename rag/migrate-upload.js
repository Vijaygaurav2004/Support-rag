/**
 * Upload vector-index.json data to Supabase (table must already exist)
 * Run: node rag/migrate-upload.js
 */
const fs = require("fs");
const path = require("path");
require("./env");

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_ANON_KEY;
const INDEX_FILE = path.join(__dirname, "vector-index.json");
const BATCH_SIZE = 20;

async function main() {
  console.log("📦 Loading vector-index.json...");
  const data = JSON.parse(fs.readFileSync(INDEX_FILE, "utf-8"));
  console.log(`   Found ${data.length} documents to upload.\n`);

  let uploaded = 0;
  let errors = 0;
  const startTime = Date.now();

  for (let i = 0; i < data.length; i += BATCH_SIZE) {
    const batch = data.slice(i, i + BATCH_SIZE);

    const rows = batch.map((doc) => ({
      id: doc.id,
      subject: doc.subject || null,
      question: doc.question || null,
      answer: doc.answer,
      answered_by: doc.answeredBy || "staff",
      follow_ups: doc.followUps || [],
      url: doc.url || null,
      source: doc.source || "conversation",
      keywords: doc.keywords || [],
      embedding: JSON.stringify(doc.embedding),
    }));

    try {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/support_documents`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: SUPABASE_KEY,
          Authorization: `Bearer ${SUPABASE_KEY}`,
          Prefer: "resolution=merge-duplicates",
        },
        body: JSON.stringify(rows),
      });

      if (!res.ok) {
        const errText = await res.text();
        if (errors < 3) {
          console.error(`\n❌ Batch ${Math.floor(i / BATCH_SIZE) + 1} failed: ${errText.substring(0, 300)}`);
        }
        errors += batch.length;
      } else {
        uploaded += batch.length;
      }
    } catch (err) {
      if (errors < 3) {
        console.error(`\n❌ Network error: ${err.message}`);
      }
      errors += batch.length;
    }

    // Log progress periodically
    if ((i + batch.length) % 100 === 0 || i + batch.length >= data.length) {
      const pct = (((i + batch.length) / data.length) * 100).toFixed(1);
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
      console.log(`   ${pct}% — ${uploaded} uploaded, ${errors} errors (${elapsed}s)`);
    }
  }

  const totalTime = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`\n✅ Done! Uploaded: ${uploaded}, Errors: ${errors}, Time: ${totalTime}s`);
}

main().catch((err) => {
  console.error("Fatal:", err.message);
  process.exit(1);
});
