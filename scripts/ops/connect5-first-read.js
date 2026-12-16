#!/usr/bin/env node
// CONNECT-5 · GIVING SOURCES WHOSE FIRST READ WAS MADE BY THE OLD RULES.
//
// Before CONNECT-5 a first read could leave money out and still mark the history as read: PayPal's stopped after three
// empty months, a payment naming only a customer was dropped in Stripe and Givebutter, a gift with any of it given back
// was dropped whole, and money given back was never taken off a gift. A later check only reads the last few days, so
// those stay missing. Counted here, for each provider:
//   to_reread     history read before --before (the day this build reached that database). --apply clears
//                 `backfilled_at`, so the source offers its preview again. Payments already here are recognised by
//                 their id and never added twice. The source reads nothing new until a person presses Import.
//   maybe_twice   pairs of live gifts of one person, the same cents, at most two days apart, one from a source or a
//                 giving page and the other typed or from a file. Counted only: whether two are one is a person's to say.
// No gift, person or question is touched, and nothing is imported by this script.
//
// Dry run by default, in one READ ONLY transaction. --apply needs --before, runs in one transaction, by
// `system:connect-5`, with one audit row for each source, through prodGuard.writerDbUrl (a remote database also needs
// --i-know-this-is-prod). Prints counts only. Skips org_creo and org_b72demo. Once a source is imported again its date is
// after --before, so a second run leaves it alone. Jonathan runs it (docs/needs-jonathan/CONNECT-5.md); never at deploy.
//
// Usage:
//   node scripts/ops/connect5-first-read.js [--before=YYYY-MM-DD] [--org=<org_id>] [--provider=paypal]     # dry run
//   node scripts/ops/connect5-first-read.js --before=YYYY-MM-DD --apply [--i-know-this-is-prod]
"use strict";
const crypto = require("crypto");
const { Pool } = require("pg");
const { NOT_CREDIT } = require("../../server/money/creditTypes");

const SKIP_ORGS = ["org_creo", "org_b72demo"];
const ACTOR = { id: "system:connect-5", name: "Steward (first read of a giving source)" };
const REASON = "Its history was read by older rules that could leave payments out, so it is offered for review again.";
const arg = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };

const FIND = `SELECT s.id, s.org_id, s.provider FROM giving_sources s
 WHERE s.status <> 'disconnected' AND s.backfilled_at IS NOT NULL AND s.provider IN ('paypal','stripe','givebutter','zeffy','square')
   AND ($1::date IS NULL OR s.backfilled_at < $1::date) AND NOT (s.org_id = ANY($2))
   AND ($3::text IS NULL OR s.org_id = $3) AND ($4::text IS NULL OR s.provider = $4)
 ORDER BY s.provider, s.org_id, s.id`;
const TWICE = `SELECT COUNT(*)::int AS n FROM gifts a JOIN gifts b ON b.org_id = a.org_id AND b.donor_id = a.donor_id AND b.id <> a.id
   AND ROUND(b.amount * 100) = ROUND(a.amount * 100) AND ABS(LEFT(b.date, 10)::date - LEFT(a.date, 10)::date) <= 2
 WHERE (a.giving_source_id IS NOT NULL OR a.stripe_payment_id IS NOT NULL) AND b.giving_source_id IS NULL AND b.stripe_payment_id IS NULL
   AND a.amount > 0 AND a.refund_of IS NULL AND b.refund_of IS NULL AND ${NOT_CREDIT("a")} AND ${NOT_CREDIT("b")}
   AND LEFT(a.date, 10) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND LEFT(b.date, 10) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   AND NOT (a.org_id = ANY($1)) AND ($2::text IS NULL OR a.org_id = $2)`;

async function scan(client, { before = null, org = null, provider = null } = {}) {
  return { to_reread: (await client.query(FIND, [before, SKIP_ORGS, org, provider])).rows,
    maybe_twice: (await client.query(TWICE, [SKIP_ORGS, org])).rows[0].n };
}

async function repair(client, rows) {
  for (const r of rows) {
    await client.query("UPDATE giving_sources SET backfilled_at = NULL, updated_at = NOW() WHERE id = $1 AND org_id = $2", [r.id, r.org_id]);
    await client.query(
      `INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, entity_id, changes, summary, record_count, request_path)
       VALUES ($1,$2,$3,$4,'system','updated','giving_source',$5,$6,$7,1,$3)`,
      ["al_" + crypto.randomBytes(10).toString("hex"), r.org_id, ACTOR.id, ACTOR.name, r.id, JSON.stringify({ reason: REASON }), REASON]);
  }
}

async function main() {
  const apply = process.argv.includes("--apply"), before = arg("before");
  if (before && !/^\d{4}-\d{2}-\d{2}$/.test(before)) { console.error("--before is a day: YYYY-MM-DD."); process.exit(2); }
  if (apply && !before) { console.error("--apply needs --before=YYYY-MM-DD, the day CONNECT-5 reached this database."); process.exit(2); }
  if (apply) process.env.DATABASE_URL = require("../lib/prodGuard").writerDbUrl();
  if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const local = /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" || local ? false : { rejectUnauthorized: false } });
  const client = await pool.connect();
  try {
    await client.query(apply ? "BEGIN" : "BEGIN READ ONLY");   // a dry run writes nothing, and its transaction can't
    const found = await scan(client, { before, org: arg("org"), provider: arg("provider") });
    if (apply) await repair(client, found.to_reread);
    await client.query(apply ? "COMMIT" : "ROLLBACK");
    const by = {};
    for (const r of found.to_reread) by[r.provider] = (by[r.provider] || 0) + 1;
    const line = `to_reread ${found.to_reread.length}${found.to_reread.length ? ` (${Object.entries(by).map(([k, n]) => `${k} ${n}`).join(", ")})` : ""}, maybe_twice ${found.maybe_twice}`;
    console.log(apply ? `applied: ${line} (maybe_twice was counted, not changed). No gift was touched.` : `dry run: ${line}. Nothing was changed.`);
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; }
  finally { client.release(); await pool.end(); }
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { scan, repair };
