#!/usr/bin/env node
// YEAREND-2 · YEAR-END STATEMENTS MADE WITH NO REAL EIN.
//
// A statement is a tax paper, and one printed with "EIN: Not set" is no use to a donor. From YEAREND-2 none can be made
// that way, and one already on file can't be opened by staff, printed or sent. This finds the ones from before, by what is
// printed on each (shared/receiptsReady.js einProblem: blank, not nine digits, or an example), and counts per org:
//   run <id>      a run on record with at least one such statement. --apply marks the run void.
//   no run <year> such statements in no run on record: made one at a time, or by the button before YEAREND-1, which kept none.
// --apply voids the statements themselves too, the ones that never went out. One already emailed or mailed is the copy the
// donor holds: it is counted and left standing, so the next run replaces it and says which statement it corrects.
// Money is never touched, nothing is deleted, nothing is sent.
//
// Dry run by default, in one READ ONLY transaction. --apply is one transaction, by `system:yearend-2`, one audit row per
// org, through prodGuard.writerDbUrl (a remote database also needs --i-know-this-is-prod). Prints org ids, run ids and
// counts, never a name. Skips org_creo and org_b72demo. A second run finds nothing to void. Never at deploy.
//
//   node scripts/ops/yearend2-no-ein.js [--org=<org_id>] [--apply [--i-know-this-is-prod]]
"use strict";
const crypto = require("crypto");
const { Pool } = require("pg");
const { einProblem } = require("../../shared/receiptsReady.js");

const SKIP_ORGS = ["org_creo", "org_b72demo"];
const ACTOR = { id: "system:yearend-2", name: "Steward (year-end statements)" };
const REASON = "Made with no real EIN on it, so it was never sent. Make it again.";
const RUN_REASON = "This run is void: its statements were made with no real EIN on them.";
const arg = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };

// { runs: [{ org_id, id, tax_year, statements, unsent, gone }], loose: [{ org_id, tax_year, ... }], void: [{ org_id, id }] }
async function scan(client, orgId = null) {
  const papers = (await client.query(`SELECT r.org_id, r.id, r.tax_year, r.snapshot ->> 'orgEin' AS ein, (r.sent_at IS NOT NULL OR r.mailed_at IS NOT NULL) AS gone, (r.voided_at IS NOT NULL) AS voided,
        ARRAY(SELECT i.run_id FROM statement_run_items i WHERE i.receipt_id = r.id AND i.org_id = r.org_id) AS run_ids
      FROM receipts r WHERE NOT (r.org_id = ANY($1)) AND ($2::text IS NULL OR r.org_id = $2) AND r.type IN ('year_end','household_year_end') ORDER BY 1, 2`, [SKIP_ORGS, orgId])).rows
    .filter(r => einProblem(r.ein));
  const live = new Map((await client.query(`SELECT id, org_id, tax_year FROM statement_runs WHERE status <> 'void' AND id = ANY($1::text[]) ORDER BY org_id, created_at`,
    [[...new Set(papers.flatMap(p => p.run_ids))]])).rows.map(r => [r.id, { ...r, statements: 0, unsent: 0, gone: 0 }]));
  const loose = new Map();
  const tally = (t, p) => { t.statements++; if (p.gone) t.gone++; else if (!p.voided) t.unsent++; };
  for (const p of papers) {
    for (const id of p.run_ids) if (live.has(id)) tally(live.get(id), p);
    if (p.run_ids.length || p.voided) continue;
    const k = `${p.org_id} ${p.tax_year}`;
    if (!loose.has(k)) loose.set(k, { org_id: p.org_id, tax_year: p.tax_year, statements: 0, unsent: 0, gone: 0 });
    tally(loose.get(k), p);
  }
  return { runs: [...live.values()], loose: [...loose.values()], void: papers.filter(p => !p.voided && !p.gone).map(p => ({ org_id: p.org_id, id: p.id })) };
}

async function repair(client, found) {
  const orgs = new Set([...found.runs, ...found.void].map(x => x.org_id));
  for (const orgId of orgs) {
    const ids = found.void.filter(x => x.org_id === orgId).map(x => x.id), runs = found.runs.filter(x => x.org_id === orgId).map(x => x.id);
    if (ids.length) await client.query(`UPDATE receipts SET voided_at = NOW(), void_reason = $3 WHERE org_id = $1 AND id = ANY($2::text[]) AND voided_at IS NULL AND sent_at IS NULL AND mailed_at IS NULL`, [orgId, ids, REASON]);
    if (runs.length) await client.query(`UPDATE statement_runs SET status = 'void', error = $3, finished_at = COALESCE(finished_at, NOW()) WHERE org_id = $1 AND id = ANY($2::text[])`, [orgId, runs, RUN_REASON]);
    await client.query(
      `INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, entity_id, changes, summary, record_count, request_path)
       VALUES ($1,$2,$3,$4,'system','voided','receipt',NULL,$5,$6,$7,$3)`,
      ["al_" + crypto.randomBytes(10).toString("hex"), orgId, ACTOR.id, ACTOR.name, JSON.stringify({ reason: REASON, runs, ids }),
       `${ids.length} unsent year-end ${ids.length === 1 ? "statement" : "statements"} and ${runs.length} ${runs.length === 1 ? "run" : "runs"} voided: made with no real EIN.`, ids.length]);
  }
}

async function main() {
  const apply = process.argv.includes("--apply");
  if (apply) process.env.DATABASE_URL = require("../lib/prodGuard").writerDbUrl();
  if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const local = /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" || local ? false : { rejectUnauthorized: false } });
  const client = await pool.connect();
  try {
    await client.query(apply ? "BEGIN" : "BEGIN READ ONLY");
    const found = await scan(client, arg("org"));
    const say = x => `${x.statements} with no real EIN (${x.unsent} unsent and standing, ${x.gone} already gone to a donor)`;
    for (const r of found.runs) console.log(`${r.org_id} run ${r.id} ${r.tax_year}: ${say(r)}`);
    for (const l of found.loose) console.log(`${l.org_id} no run ${l.tax_year}: ${say(l)}`);
    if (apply) await repair(client, found);
    await client.query(apply ? "COMMIT" : "ROLLBACK");
    const line = `${found.runs.length} ${found.runs.length === 1 ? "run" : "runs"} and ${found.void.length} unsent ${found.void.length === 1 ? "statement" : "statements"}`;
    console.log(apply ? `applied: ${line} voided. Money was not touched and nothing was sent.` : `dry run: ${line} to void. Nothing was changed. Run with --apply to void them.`);
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; }
  finally { client.release(); await pool.end(); }
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { scan, repair };
