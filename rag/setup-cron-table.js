#!/usr/bin/env node

/**
 * Creates the cron_runs table in Supabase for tracking auto-draft cron execution history.
 *
 * Run once: node rag/setup-cron-table.js
 *
 * The table stores each cron run's stats (drafted, skipped, errors, duration)
 * for observability and debugging.
 */

require("./env");

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_ANON_KEY;

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error("SUPABASE_URL and SUPABASE_ANON_KEY must be set in .env");
  process.exit(1);
}

const CREATE_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS cron_runs (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  processed INTEGER NOT NULL DEFAULT 0,
  drafted INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  low_confidence_count INTEGER NOT NULL DEFAULT 0,
  duration_seconds REAL NOT NULL DEFAULT 0,
  run_source TEXT NOT NULL DEFAULT 'unknown'
);

ALTER TABLE cron_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow insert from anon" ON cron_runs
  FOR INSERT TO anon WITH CHECK (true);

CREATE POLICY "Allow read from anon" ON cron_runs
  FOR SELECT TO anon USING (true);
`;

console.log("Run the following SQL in your Supabase SQL Editor:");
console.log("(Project: " + SUPABASE_URL + ")\n");
console.log("─".repeat(60));
console.log(CREATE_TABLE_SQL);
console.log("─".repeat(60));
console.log("\nAfter running the SQL, the auto-draft cron will automatically log runs to this table.");
