#!/usr/bin/env node
// SAFE-8 item 2 · WHAT STILL WAITS ON AN ERASED PERSON IN ATLAS, FROM BEFORE SAFE-8.
//
// Fleet (13 to 14 Dec): "The Atlas waiting queue holds two erased-person disambiguation questions naming three erased
// records ($5/$0/$0)." From SAFE-8 no screen shows them (server/atlas/erasedQuestions.js reads every request and bell
// line without the erased people). The rows themselves are still there. For each org this counts:
//   atlas_questions   Atlas requests still asking a question (voice_memos, status needs_answers) whose choices name
//                     an erased person: --apply dismisses the request (she can ask again; nothing in it ran)
//   atlas_lines       bell lines still waiting (atlas_actions, waits, state waiting) about an erased person:
//                     --apply discards the line (it waits no more; nothing it proposed ran)
// Tasks, drafts, journeys and the rest are scripts/ops/safe7-erased-leftovers.js's (run it too). The money is never
// touched.
//
// Dry run by default, in one READ ONLY transaction. --apply closes every row in one transaction, through
// prodGuard.writerDbUrl (a remote database also needs --i-know-this-is-prod). Prints org ids, row ids and counts,
// never a name. Skips org_creo and org_b72demo. Never at deploy.
//
// Usage:
//   node scripts/ops/safe8-erased-queues.js                          # every org, dry run
//   node scripts/ops/safe8-erased-queues.js --org=<org_id>
//   node scripts/ops/safe8-erased-queues.js --org=<org_id> --apply [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");

const SKIP_ORGS = ["org_creo", "org_b72demo"];
const arg = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
const apply = process.argv.includes("--apply");
if (apply) process.env.DATABASE_URL = require("../lib/prodGuard").writerDbUrl();

// Requests whose questions offer an erased person: the choice ids in read.atlas.questions[].options[].id.
const QUESTIONS = `
  SELECT m.org_id, m.id FROM voice_memos m
   WHERE m.status = 'needs_answers' AND m.source LIKE 'atlas%' AND NOT (m.org_id = ANY($1)) AND ($2::text IS NULL OR m.org_id = $2)
     AND EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(m.read::jsonb #> '{atlas,questions}', '[]'::jsonb)) q,
                              jsonb_array_elements(COALESCE(q -> 'options', '[]'::jsonb)) o
                  JOIN donors d ON d.id = o ->> 'id' AND d.org_id = m.org_id
                 WHERE d.erased_at IS NOT NULL)
   ORDER BY m.org_id, m.id`;
const LINES = `
  SELECT a.org_id, a.id FROM atlas_actions a JOIN donors d ON d.id = a.donor_id AND d.org_id = a.org_id
   WHERE a.waits = true AND a.state = 'waiting' AND d.erased_at IS NOT NULL
     AND NOT (a.org_id = ANY($1)) AND ($2::text IS NULL OR a.org_id = $2)
   ORDER BY a.org_id, a.id`;

async function scan(client, orgId = null) {
  const q = (await client.query(QUESTIONS, [SKIP_ORGS, orgId])).rows;
  const l = (await client.query(LINES, [SKIP_ORGS, orgId])).rows;
  return { atlas_questions: q, atlas_lines: l };
}

async function main() {
  if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const local = /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" || local ? false : { rejectUnauthorized: false } });
  const client = await pool.connect();
  try {
    await client.query(apply ? "BEGIN" : "BEGIN READ ONLY");   // a dry run writes nothing, and its transaction can't
    const found = await scan(client, arg("org"));
    for (const [k, rows] of Object.entries(found)) for (const r of rows) console.log(`${r.org_id} ${k} ${r.id}`);
    const line = `atlas_questions ${found.atlas_questions.length}, atlas_lines ${found.atlas_lines.length}`;
    if (!apply) {
      await client.query("ROLLBACK");
      console.log(`dry run: ${line}. Nothing was changed. Run with --apply to close them.`);
      return;
    }
    for (const r of found.atlas_questions) await client.query(`UPDATE voice_memos SET status = 'dismissed' WHERE org_id = $1 AND id = $2 AND status = 'needs_answers'`, [r.org_id, r.id]);
    for (const r of found.atlas_lines) await client.query(`UPDATE atlas_actions SET state = 'discarded', waits = false, updated_at = NOW() WHERE org_id = $1 AND id = $2 AND state = 'waiting'`, [r.org_id, r.id]);
    await client.query("COMMIT");
    console.log(`applied: closed ${line}. The money was not touched.`);
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; }
  finally { client.release(); await pool.end(); }
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { scan, QUESTIONS, LINES };
