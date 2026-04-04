/**
 * Migration script: Upload vector-index.json to Supabase pgvector
 * 
 * This script:
 * 1. Enables the pgvector extension
 * 2. Creates the support_documents table
 * 3. Creates the vector search RPC function
 * 4. Uploads all documents in batches
 * 
 * Run: node rag/migrate-to-supabase.js
 */

const fs = require("fs");
const path = require("path");

require("./env");

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_ANON_KEY;
const INDEX_FILE = path.join(__dirname, "vector-index.json");
const BATCH_SIZE = 20; // Supabase REST API has body size limits

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error("❌ SUPABASE_URL and SUPABASE_ANON_KEY must be set in .env");
  process.exit(1);
}

async function supabaseSQL(sql) {
  // Use the Supabase REST RPC endpoint to run raw SQL
  // We need to use the service_role key or run SQL via the SQL editor
  // For REST API, we'll use the rpc endpoint
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
    },
    body: JSON.stringify({ query: sql }),
  });
  return res;
}

async function setupDatabase() {
  console.log("\n🔧 Setting up database...");
  console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  
  // We'll use the Supabase REST API to create the table
  // First, let's try to drop and recreate
  
  console.log("\n📋 Please run the following SQL in your Supabase SQL Editor:");
  console.log("   (Dashboard → SQL Editor → New Query → Paste & Run)\n");
  
  const sql = `
-- 1. Enable pgvector extension
CREATE EXTENSION IF NOT EXISTS vector;

-- 2. Drop existing table if re-running migration
DROP TABLE IF EXISTS support_documents;

-- 3. Create the documents table
CREATE TABLE support_documents (
  id INTEGER PRIMARY KEY,
  subject TEXT,
  question TEXT,
  answer TEXT NOT NULL,
  answered_by TEXT,
  follow_ups JSONB DEFAULT '[]'::jsonb,
  url TEXT,
  source TEXT NOT NULL,
  keywords TEXT[] DEFAULT '{}',
  embedding vector(3072) NOT NULL
);

-- 4. Create index for fast similarity search
CREATE INDEX support_documents_embedding_idx ON support_documents 
  USING ivfflat (embedding vector_cosine_ops) WITH (lists = 50);

-- 5. Create the vector search function
CREATE OR REPLACE FUNCTION search_documents(
  query_embedding vector(3072),
  query_keywords TEXT[] DEFAULT '{}',
  match_count INTEGER DEFAULT 10,
  similarity_threshold FLOAT DEFAULT 0.35
)
RETURNS TABLE (
  id INTEGER,
  subject TEXT,
  question TEXT,
  answer TEXT,
  answered_by TEXT,
  follow_ups JSONB,
  url TEXT,
  source TEXT,
  keywords TEXT[],
  semantic_score FLOAT,
  kw_score FLOAT,
  score FLOAT
)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  SELECT
    sd.id,
    sd.subject,
    sd.question,
    sd.answer,
    sd.answered_by,
    sd.follow_ups,
    sd.url,
    sd.source,
    sd.keywords,
    (1 - (sd.embedding <=> query_embedding))::FLOAT AS semantic_score,
    CASE 
      WHEN array_length(query_keywords, 1) IS NULL OR array_length(query_keywords, 1) = 0 THEN 0.0
      ELSE (
        SELECT COUNT(*)::FLOAT / array_length(query_keywords, 1)
        FROM unnest(query_keywords) qk
        WHERE qk = ANY(sd.keywords)
      )
    END AS kw_score,
    (
      (1 - (sd.embedding <=> query_embedding)) * 0.75 +
      CASE 
        WHEN array_length(query_keywords, 1) IS NULL OR array_length(query_keywords, 1) = 0 THEN 0.0
        ELSE (
          SELECT COUNT(*)::FLOAT / array_length(query_keywords, 1)
          FROM unnest(query_keywords) qk
          WHERE qk = ANY(sd.keywords)
        ) * 0.25
      END
    )::FLOAT AS score
  FROM support_documents sd
  WHERE (1 - (sd.embedding <=> query_embedding)) >= similarity_threshold
  ORDER BY score DESC
  LIMIT match_count;
END;
$$;

-- 6. Enable Row Level Security but allow public read
ALTER TABLE support_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Allow public read" ON support_documents FOR SELECT USING (true);
`;

  console.log(sql);
  console.log("\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  console.log("After running the SQL above, press Enter to continue with data upload...");
  
  // Wait for user input
  await new Promise((resolve) => {
    process.stdin.resume();
    process.stdin.once("data", resolve);
  });
  process.stdin.pause();
}

async function uploadDocuments() {
  console.log("\n📦 Loading vector-index.json...");
  const data = JSON.parse(fs.readFileSync(INDEX_FILE, "utf-8"));
  console.log(`   Found ${data.length} documents to upload.`);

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
        console.error(`\n❌ Batch ${Math.floor(i / BATCH_SIZE) + 1} failed: ${errText}`);
        errors += batch.length;
      } else {
        uploaded += batch.length;
      }
    } catch (err) {
      console.error(`\n❌ Batch ${Math.floor(i / BATCH_SIZE) + 1} error: ${err.message}`);
      errors += batch.length;
    }

    // Progress
    const pct = (((i + batch.length) / data.length) * 100).toFixed(1);
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
    process.stdout.write(`\r   Uploading: ${pct}% (${uploaded}/${data.length}) — ${elapsed}s elapsed`);
  }

  const totalTime = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`\n\n✅ Upload complete!`);
  console.log(`   Uploaded: ${uploaded} documents`);
  if (errors > 0) console.log(`   Errors: ${errors} documents`);
  console.log(`   Time: ${totalTime}s`);
}

async function verifyUpload() {
  console.log("\n🔍 Verifying upload...");
  
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/support_documents?select=id&limit=1`,
    {
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        Prefer: "count=exact",
      },
    }
  );

  const count = res.headers.get("content-range");
  console.log(`   Documents in Supabase: ${count}`);
  
  if (res.ok) {
    console.log("\n🎉 Migration successful! You can now update rag-engine.js to use Supabase.");
  } else {
    console.error("\n⚠️  Could not verify. Check Supabase dashboard manually.");
  }
}

async function main() {
  console.log("╔══════════════════════════════════════════════════════╗");
  console.log("║  Migrate vector-index.json → Supabase pgvector      ║");
  console.log("╚══════════════════════════════════════════════════════╝");
  
  await setupDatabase();
  await uploadDocuments();
  await verifyUpload();
}

main().catch((err) => {
  console.error("\n❌ Fatal error:", err.message);
  process.exit(1);
});
