#!/usr/bin/env node
// SAFE-2 item 3 · UNSENT THANK-YOU DRAFTS THAT MISCOUNT THE GIFTS BEFORE THEM.
//
// Before SAFE-2 a thank-you's "That makes N gifts from you" counted every gift
// on the person's record, later ones too (a first $24,000 gift read "That makes
// 6 gifts"). New drafts count from shared/numbers/giftCount.js giftsUpTo: gifts
// dated on or before the thanked gift. This lists the unsent drafts whose stored
// sentence disagrees with that count.
//
// Dry run by default: prints org ids, draft ids and the two counts, never a name
// or the letter's words. --apply rewrites only that sentence: the right number
// when there were 5 or more gifts before, otherwise the sentence is taken out
// (the letter never claimed a count it did not have). One audit row per org
// holds each draft's words before; --undo=<audit id> puts them back.
// Skips org_creo and org_b72demo (only their own scripts write them).
//
// Usage:
//   node scripts/ops/safe2-thankyou-counts.js                  # dry run, every org
//   node scripts/ops/safe2-thankyou-counts.js --org=<org_id>
//   node scripts/ops/safe2-thankyou-counts.js --apply [--i-know-this-is-prod]
//   node scripts/ops/safe2-thankyou-counts.js --undo=<audit id> [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");
const crypto = require("crypto");
const { COUNTED } = require("../../shared/numbers/giftCount");

const ACTOR = { id: "system:scripts/ops/safe2-thankyou-counts", name: "Fix: thank-you gift counts", kind: "system" };
const SKIP_ORGS = ["org_creo", "org_b72demo"];
const SCRIPT = "scripts/ops/safe2-thankyou-counts.js";
const SENT_RE = / That makes (\d+) gifts from you, and giving again and again is its own kind of message\./;

function fixed(body, before) {
  if (before >= 5) return body.replace(SENT_RE, ` That makes ${before + 1} gifts from you, and giving again and again is its own kind of message.`);
  return body.replace(SENT_RE, "");
}

async function scan(client, orgId = null) {
  const { rows } = await client.query(
    `SELECT t.id, t.org_id, t.body,
            (SELECT COUNT(*)::int FROM gifts o WHERE o.org_id = g.org_id AND o.donor_id = g.donor_id AND o.id <> g.id
               AND o.date IS NOT NULL AND LEFT(o.date, 10) <= LEFT(g.date, 10) AND ${COUNTED("o")}) AS before
       FROM thank_you_drafts t JOIN gifts g ON g.id = t.gift_id AND g.org_id = t.org_id
      WHERE t.sent_at IS NULL AND t.skipped_at IS NULL AND g.date IS NOT NULL
        AND t.body LIKE '%That makes % gifts from you%'
        AND NOT (t.org_id = ANY($1::text[])) AND ($2::text IS NULL OR t.org_id = $2)
      ORDER BY t.org_id, t.id`, [SKIP_ORGS, orgId]);
  const orgs = new Map();
  for (const r of rows) {
    const m = SENT_RE.exec(r.body || "");
    if (!m) continue;
    const said = Number(m[1]), right = r.before + 1;
    if (said === right && r.before >= 5) continue;
    if (!orgs.has(r.org_id)) orgs.set(r.org_id, { orgId: r.org_id, changes: [] });
    orgs.get(r.org_id).changes.push({ id: r.id, said, right, before: r.body, after: fixed(r.body, r.before) });
  }
  return [...orgs.values()];
}

async function audit(client, orgId, action, ids, before, after, summary) {
  const id = "al_" + crypto.randomUUID().replace(/-/g, "").slice(0, 20);
  await client.query(
    `INSERT INTO fin_audit_log
       (id, org_id, user_id, user_name, actor_kind, action, entity_type, entity_id,
        changes, before_fields, after_fields, summary, record_count, request_method, request_path)
     VALUES ($1,$2,$3,$4,$5,$6,'draft',NULL,$7,$8,$9,$10,$11,'SCRIPT',$12)`,
    [id, orgId, ACTOR.id, ACTOR.name, ACTOR.kind, action, JSON.stringify({ ids }),
     JSON.stringify(before), JSON.stringify(after), summary, ids.length, SCRIPT]);
  return id;
}

async function run({ client, apply = false, orgId = null, log = console.log }) {
  const list = await scan(client, orgId);
  const out = { orgs: list.map(o => ({ orgId: o.orgId, count: o.changes.length, drafts: o.changes.map(c => ({ id: c.id, said: c.said, right: c.right })) })), changed: 0, audits: [] };
  if (!list.length) log("Every unsent thank-you counts the gifts before it. Nothing to change.");
  for (const o of list) {
    log(`  ${o.orgId}: ${o.changes.length} draft(s) ${apply ? "fixed" : "would change"}`);
    for (const c of o.changes) log(`    ${c.id}: says ${c.said} gifts, ${c.right - 1 >= 5 ? `should say ${c.right}` : `had ${c.right - 1} before (the sentence comes out)`}`);
    if (!apply) continue;
    await client.query("BEGIN");
    try {
      let n = 0;
      for (const c of o.changes) {
        const r = await client.query(`UPDATE thank_you_drafts SET body = $3 WHERE org_id = $1 AND id = $2 AND sent_at IS NULL AND skipped_at IS NULL`, [o.orgId, c.id, c.after]);
        n += r.rowCount;
      }
      const aid = await audit(client, o.orgId, "updated", o.changes.map(c => c.id),
        { drafts: o.changes.map(c => ({ id: c.id, body: c.before })) }, { drafts: o.changes.map(c => ({ id: c.id, body: c.after })) },
        `Corrected the gift count in ${n} unsent thank-you draft(s) (SAFE-2). Undo: node ${SCRIPT} --undo=<this audit id>.`);
      await client.query("COMMIT");
      log(`    saved ${n}, audit ${aid}`);
      out.changed += n; out.audits.push(aid);
    } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; }
  }
  log(`\n${list.length} org(s), ${list.reduce((s, o) => s + o.changes.length, 0)} draft(s) ${apply ? "fixed" : "would change"}.`);
  return out;
}

async function undo({ client, auditId, log = console.log }) {
  const { rows: [a] } = await client.query(
    `SELECT org_id, before_fields FROM fin_audit_log WHERE id = $1 AND request_path = $2 AND action = 'updated'`, [auditId, SCRIPT]);
  if (!a) throw new Error(`No ${SCRIPT} change with audit id ${auditId}`);
  const drafts = (a.before_fields && a.before_fields.drafts) || [];
  await client.query("BEGIN");
  try {
    const ids = [];
    for (const d of drafts) {
      const r = await client.query(`UPDATE thank_you_drafts SET body = $3 WHERE org_id = $1 AND id = $2 AND sent_at IS NULL AND skipped_at IS NULL`, [a.org_id, d.id, d.body]);
      if (r.rowCount) ids.push(d.id);
    }
    await audit(client, a.org_id, "restored", ids, {}, { from_audit: auditId }, `Put back ${ids.length} draft(s) changed by ${SCRIPT} (audit ${auditId}).`);
    await client.query("COMMIT");
    log(`${a.org_id}: put back ${ids.length} of ${drafts.length} draft(s).`);
    return { restored: ids.length };
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; }
}

async function main() {
  const { writerDbUrl } = require("../lib/prodGuard");
  const APPLY = process.argv.includes("--apply");
  const undoId = (process.argv.find(a => a.startsWith("--undo=")) || "").slice(7) || null;
  const writes = APPLY || !!undoId;
  const DB_URL = writes ? writerDbUrl() : (process.env.DATABASE_URL || writerDbUrl());
  const orgArg = (process.argv.find(a => a.startsWith("--org=")) || "").slice(6) || null;
  const pool = new Pool({ connectionString: DB_URL,
    ssl: process.env.DB_SSL === "disable" || /localhost|127\.0\.0\.1/.test(DB_URL) ? false : { rejectUnauthorized: false } });
  const client = await pool.connect();
  let code = 0;
  try {
    if (undoId) { console.log("MODE: UNDO\n"); await undo({ client, auditId: undoId }); }
    else {
      console.log(APPLY ? "MODE: APPLY (rewrites the count sentence; one audit row per org)\n" : "MODE: DRY RUN (nothing is written; add --apply to save)\n");
      await run({ client, apply: APPLY, orgId: orgArg });
    }
  } catch (e) { console.error(e.message); code = 1; }
  finally { client.release(); await pool.end(); }
  process.exit(code);
}

if (require.main === module) main();
module.exports = { run, undo, scan, SKIP_ORGS };
