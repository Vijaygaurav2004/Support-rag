# Tech-Support Ticket Scrape & KB Update — Findings

**Date:** 2026-08-11
**Scope:** All Helper TECH_SUPPORT tickets (issue group id=4)
**Volume:** 6,523 conversation threads scraped (0 errors, 61.9 MB), 3,903 with a staff reply.

## How it was scraped
- Helper API schema had changed since the last run: `issueGroupId` no longer accepts `null` (must be a number), and pagination uses the response's `nextCursor`. Issue groups are listed via `mailbox.issueGroups.list`; total counts via `mailbox.conversations.count`.
- Group map: 1=LOGISTICS, 2=RETURNS_REPLACEMENTS, 3=ORDER_MANAGEMENT, **4=TECH_SUPPORT**, 5=SUBSCRIPTION, 6=FAQ, 7=MARKETING_COLLAB, 8=CAMPAIGN_RESPONSE, 9=Referrals, 10=CHARGEBACKS, 11=NO_SUPPORT_NEEDED. (Whole inbox ≈ 77k; TECH_SUPPORT = 6,521.)
- Added `fast-scrape.js` (parallel, 10-way) — full run in ~15 min vs ~2.5 hrs sequential. Same output format as `scrape.js`.

## What the tickets revealed (verified against real staff replies)

| Finding | Evidence | KB action |
|---|---|---|
| **Cloud retention = 30 days** (free/Core; Pro = unlimited) | Some 2026 staff msgs mentioned 90 days, but user confirmed 30 days is correct/current. On-device recordings are kept and re-importable regardless. | KB kept/reverted to 30 days |
| **Pocket Web app is the primary sync/export tool** | `app.heypocket.com` in 293 staff msgs — USB-C sync "most reliable, fastest for large backlogs"; view/manage/export from computer | Rewrote USB Web Sync section to point at app.heypocket.com |
| **Standard pairing/setup video** | `youtube.com/shorts/zIL_gVTDQTU` in 329 staff msgs ("attached a video if any steps are unclear") | Added to pairing pattern + links |
| **New docs/download domain** | `docs.heypocketai.com` in 167 staff msgs (app updates, platform info) | Added as canonical download link |
| **Re-import via "Look up Device Files" is the front-line fix** for stuck/missing transcripts & summaries | Recurring staff workaround; stuck jobs are usually temporary transcription-provider issues, re-run in ~10 min | New dedicated pattern; strengthened transcript/summary guidance |
| **Order tracking page** | `heypocket.com/pages/order-tracking` in 114 staff msgs | Added to links |
| **Trustpilot review request** for happy customers | 44 staff msgs ("if this felt like a 5-star experience…") | Added to Positive/Resolved pattern |
| **MCP server for developers** | `public.heypocketai.com/mcp` — `claude mcp add pocket … Bearer pk_…` | Added a short advanced-user note |
| Overheating is NOT a common defect | Only 4 genuine threads, all iOS-sync-related after iOS updates (raw "hot" keyword was mostly false positives like hotmail) | No alarmist section added |

## Helper KB sync (kb-explorer)
Pulled Helper's own KB via `mailbox.faqs.list` (206 entries). Added ~24 tech topics that were missing from our KB into a new file `rag/knowledge/pocket-tech-kb-additions.txt`: recording modes (slider up/down), pause/resume + White=paused LED, Combine Conversations, no audio trim/split, Word Dictionary, Summary settings, Meeting Briefings, Train-Your-Pocket 7-day challenge, upload external audio, PDF-as-context, Apple Reminders, Google Calendar (Gmail-only), calendar auth failures, firmware-stuck-at-0%, queued-for-upload, slow summarization, missing recordings, incorrect duration after sync, choppy audio, dark mode availability, web/desktop access, developer API/MCP/webhooks, org invites, Gemini/models/storage.

**Cloud retention:** resolved to **30 days** (free/Core; Pro = unlimited) per user confirmation. Some 2026 staff replies said 90 days, but 30 is current — KB uses 30 throughout.

## Files updated
- `rag/knowledge/pocket-product-info.txt`
- `rag/knowledge/pocket-internal-support-guide.txt`
- `rag/knowledge/pocket-support-patterns.txt`
- `rag/knowledge/pocket-company-faqs.txt` (cloud-retention figures)

## Data
- `support_data_tech.json` — raw tech scrape (6,523 threads)
- `support_data.json` — merged corpus (9,381 threads; 6,519 tech added). Pre-merge backup: `support_data.premerge-2862.json`

## Re-index outcome
- `OPENAI_API_KEY` was invalid (401); user supplied a working key → set in `.env`.
- `npm run index` rebuilt `rag/vector-index.json`: **6,758 documents** (6,566 conversation Q&A with staff replies + 192 KB chunks), 404 MB. Verified: new facts (app.heypocket.com, re-import, pairing video) are embedded and retrievable via local semantic search.
- **Local RAG is fully updated** — with `USE_LOCAL_INDEX=true`, `node rag/server.js` serves the new knowledge now.

## Remaining step (BLOCKED — production only)
`node rag/migrate-upload.js` fails: the RAG Supabase project `ngerupjwiqyfaoqkapqs.supabase.co` **no longer resolves (DNS ENOTFOUND)** — the project appears deleted/renamed. This is a pre-existing infra issue, unrelated to the scrape. The deployed (Vercel) assistant reads from Supabase, so it won't reflect the update until this is fixed.

To finish production:
1. Point `.env` `SUPABASE_URL` / `SUPABASE_ANON_KEY` at a live RAG Supabase project (with `support_documents` table + pgvector `match_documents` RPC — see `rag/migrate-to-supabase.js` for schema).
2. Run `node rag/migrate-upload.js` (upserts all 6,758 docs).
3. Ensure the Vercel deployment's env vars match.
