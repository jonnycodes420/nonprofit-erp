#!/usr/bin/env node
// scripts/ops/money3-audit-backfill.js · MONEY-3 item 5. FOR JONATHAN; NOTHING RUNS AT DEPLOY.
//
// Fleet (8 to 9 Dec): "Pre-build online gifts (W1, W17, W18, W76, W93) were NOT backfilled." MONEY-2 made every new
// online gift write its audit row and its Finance posting; MONEY-3 makes that row findable by the donor's name and the
// gift's reference, and gives the person the webhook created a row of their own. This writes the same rows for what
// came in before:
//   1. Online gifts (a Stripe payment id, or written by system:stripe-webhook) with no audit row: the row recordGift
//      writes today (server/money/giftAuditFields.js), dated when the gift was recorded, actor the door that wrote it,
//      `changes.backfilled_by: system:money3-audit-backfill`.
//   2. People a system door created (created_by 'system:…') with no audit row of their own: "Added a person to Steward
//      (<door>)", dated when they were created.
//   3. Online gifts whose ledger rows are on the books but in no posting (post_batch_id IS NULL): one posting per gift,
//      the one-gift posting recordGift makes today, so Finance's Recent postings lists it with the one undo state.
// Left out: org_creo, demo orgs (org_kind 'demo', which takes in the demo's 'pi_demo_' seeded gifts, written by
// scripts/ci/seed-demo.js and never by a webhook), and any gift already carrying a row. Ids and counts only: no names.
// The audit log is append-only: this only INSERTs. A second run finds nothing left to write.
// It changes NOTHING without --apply. --apply writes through scripts/lib/prodGuard's writerDbUrl (a remote database
// needs --i-know-this-is-prod).
//
//   DATABASE_URL=… node scripts/ops/money3-audit-backfill.js [--org=org_stagewalk]
//   DATABASE_URL=… node scripts/ops/money3-audit-backfill.js --apply [--org=…] [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");
const { giftAuditFields, donorCreatedFields } = require("../../server/money/giftAuditFields");
const { newId } = require("../../server/shared/newId");

const BY = "system:money3-audit-backfill";
const DOOR_NAMES = { "system:stripe-webhook": "Stripe (online)" };
const KEPT_OUT = `t.org_id <> 'org_creo' AND COALESCE(o.org_kind, '') <> 'demo' AND COALESCE(t.created_by, '') <> 'system:test'`;
// Written by a door (a person's gift had its request's row), online (Stripe's id), never the demo's seeded ids.
const ONLINE = `t.created_by LIKE 'system:%' AND (t.stripe_payment_id IS NOT NULL AND t.stripe_payment_id NOT LIKE 'pi_demo_%' OR t.created_by = 'system:stripe-webhook')`;

const who = (id, name) => ({ id: String(id), name: name || DOOR_NAMES[id] || "Steward" });
const doorOf = id => String(id || "").replace(/^system:/, "").replace(/-/g, "_");

async function insertRow(pool, f, at) {
  await pool.query(
    `INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, entity_id, entity_label,
                                changes, before_fields, after_fields, summary, record_count, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,NULL,$11::jsonb,$12,$13,$14)`,
    [newId("al"), f.orgId, f.actorId, f.actorName, f.actorKind, f.action, f.entityType, f.entityId, f.entityLabel,
     JSON.stringify({ ...f.changes, backfilled_by: BY }), f.after ? JSON.stringify(f.after) : null, f.summary, f.recordCount, at]);
}

// The three lists, read-only. Exported so tests/fix11-audit-trail.test.js reads what a run would write.
async function plan(pool, { org = null } = {}) {
  const orgSql = org ? " AND t.org_id = $1" : "", args = org ? [org] : [];
  const gifts = (await pool.query(
    `SELECT t.org_id, t.id, t.donor_id, t.amount::float AS amount, LEFT(t.date, 10) AS date, t.created_at, t.created_by, t.created_by_name,
            COALESCE(t.stripe_payment_id, t.external_id) AS reference
       FROM gifts t JOIN orgs o ON o.id = t.org_id
      WHERE ${ONLINE} AND ${KEPT_OUT}${orgSql}
        AND NOT EXISTS (SELECT 1 FROM fin_audit_log l WHERE l.org_id = t.org_id AND l.entity_id = t.id)
      ORDER BY t.org_id, t.created_at`, args)).rows;
  const people = (await pool.query(
    `SELECT t.org_id, t.id, t.created_at, t.created_by, t.created_by_name
       FROM donors t JOIN orgs o ON o.id = t.org_id
      WHERE t.created_by LIKE 'system:stripe%' AND ${KEPT_OUT}${orgSql}
        AND NOT EXISTS (SELECT 1 FROM fin_audit_log l WHERE l.org_id = t.org_id AND l.entity_id = t.id)
      ORDER BY t.org_id, t.created_at`, args)).rows;
  const postings = (await pool.query(
    `SELECT t.org_id, t.id, t.created_by, t.created_by_name, MIN(f.created_at) AS at, COUNT(f.id)::int AS rows
       FROM gifts t JOIN orgs o ON o.id = t.org_id
       JOIN fin_transactions f ON f.org_id = t.org_id AND f.gift_id = t.id AND f.post_batch_id IS NULL
      WHERE ${ONLINE} AND ${KEPT_OUT}${orgSql}
      GROUP BY t.org_id, t.id, t.created_by, t.created_by_name ORDER BY t.org_id, MIN(f.created_at)`, args)).rows;
  return { gifts, people, postings };
}

// One posting per gift, the way giftAudit.afterGift posts a live gift. A gift's ledger rows foot to the gift
// (a debit and a credit), so the posting's cents are the gift's own amount.
async function postOne(pool, p, giftCents) {
  const batchId = newId("lpb");
  const w = who(p.created_by, p.created_by_name);
  const tagged = await pool.query(`UPDATE fin_transactions SET post_batch_id = $1 WHERE org_id = $2 AND gift_id = $3 AND post_batch_id IS NULL RETURNING id`, [batchId, p.org_id, p.id]);
  if (!tagged.rowCount) return false;
  await pool.query(
    `INSERT INTO ledger_post_batches (id, org_id, groups, gift_count, cents, created_by, created_by_name, created_at)
     VALUES ($1,$2,$3::jsonb,$4,$5,$6,$7,$8)`,
    [batchId, p.org_id, JSON.stringify([{ key: `live:${doorOf(p.created_by)}`, label: w.name, rows: 1, cents: giftCents }]), giftCents < 0 ? 0 : 1, giftCents, w.id, w.name, p.at]);
  return true;
}

async function run(pool, { apply = false, org = null, log = console.log } = {}) {
  const { gifts, people, postings } = await plan(pool, { org });
  for (const g of gifts) log(`1. gift · ${g.org_id} ${g.id}: recorded ${new Date(g.created_at).toISOString().slice(0, 10)} with no audit row.`);
  if (!gifts.length) log("1. online gifts: every one has its audit row.");
  for (const d of people) log(`2. person · ${d.org_id} ${d.id}: created by ${d.created_by} ${new Date(d.created_at).toISOString().slice(0, 10)} with no audit row.`);
  if (!people.length) log("2. people a system door created: every one has its row.");
  for (const p of postings) log(`3. posting · ${p.org_id} ${p.id}: ${p.rows} ledger row(s) on the books, in no posting.`);
  if (!postings.length) log("3. online gifts on the books: every one is in a posting.");
  let wrote = { gifts: 0, people: 0, postings: 0 };
  if (apply) {
    for (const d of people) { await insertRow(pool, donorCreatedFields({ orgId: d.org_id, donorId: d.id, who: who(d.created_by, d.created_by_name) }), d.created_at); wrote.people++; }
    for (const g of gifts) {
      await insertRow(pool, giftAuditFields({ orgId: g.org_id, giftId: g.id, donorId: g.donor_id, amount: g.amount, date: g.date,
        door: doorOf(g.created_by), reference: g.reference, who: who(g.created_by, g.created_by_name) }), g.created_at);
      wrote.gifts++;
    }
    for (const p of postings) {
      const [gift] = (await pool.query(`SELECT ROUND(amount * 100)::bigint AS c FROM gifts WHERE id = $1 AND org_id = $2`, [p.id, p.org_id])).rows;
      if (await postOne(pool, p, Number(gift ? gift.c : 0))) wrote.postings++;
    }
  }
  log(`\n${apply ? "Applied" : "Dry run, nothing written"}: ${gifts.length} gift row(s), ${people.length} person row(s), ${postings.length} posting(s).${apply ? ` Wrote ${wrote.gifts}, ${wrote.people}, ${wrote.postings}.` : " Add --apply to write them."}`);
  return { gifts: gifts.length, people: people.length, postings: postings.length, wrote };
}

async function main() {
  const apply = process.argv.includes("--apply");
  const orgArg = process.argv.find(a => a.startsWith("--org="));
  const url = apply ? require("../lib/prodGuard").writerDbUrl() : process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  try { await run(pool, { apply, org: orgArg ? orgArg.slice(6) : null }); } finally { await pool.end(); }
}
if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
module.exports = { plan, run };
