#!/usr/bin/env node
// scripts/ops/honest7-walk-gifts.js · HONEST-7 item 6. FOR JONATHAN; NOTHING RUNS AT DEPLOY.
//
// Fleet (4 to 5 Dec): "Import undo left $25 gifts on a person." On staging those $25 gifts were not an import's: they
// were the staging walk's step 4 ("record a gift", notes "staging walk <sha>", no import), one a night, never taken
// back. The walk now deletes its own gift (scripts/ci/staging-walk.js step 4). This lists what is already there:
//   1. the walk's own gifts left in org_stagewalk (notes "staging walk …", no import, written by the walk account)
//   2. any gift whose import was undone (imports.reversed_at set) that is still on file, in any org: Undo's own
//      leftovers, if there are any (on 5 Dec there were none on staging)
// It prints ids, amounts and dates only (no names). It changes NOTHING without --apply. --apply removes list 1 only,
// through the app (DELETE /gifts/:id as the walk account, a receipt the gift drew voided first, which sends nothing),
// so the person's totals, the ledger and the audit row are the app's own. List 2 is for Jonathan to read: it is
// never removed by this script. The API base is resolved through scripts/lib/prodGuard's writerBase (a remote
// target needs --i-know-this-is-prod) and must answer env "staging" or be local. org_creo is never touched.
//
//   DATABASE_URL=… node scripts/ops/honest7-walk-gifts.js
//   DATABASE_URL=… BASE=… WALK_EMAIL=… WALK_PASSWORD=… node scripts/ops/honest7-walk-gifts.js --apply [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");

const WALK_ORG = "org_stagewalk";
const WALK_GIFTS = `
  SELECT g.id, g.org_id, g.amount, LEFT(g.date, 10) AS date
    FROM gifts g
   WHERE g.org_id = $1 AND g.import_id IS NULL AND g.notes LIKE 'staging walk %'
     AND COALESCE(g.created_by_name, '') ILIKE '%walk account%'
   ORDER BY g.date, g.id`;
const UNDO_LEFTOVERS = `
  SELECT g.id, g.org_id, g.amount, LEFT(g.date, 10) AS date, g.import_id
    FROM gifts g JOIN imports i ON i.id = g.import_id AND i.org_id = g.org_id
   WHERE i.reversed_at IS NOT NULL AND g.org_id <> 'org_creo'
   ORDER BY g.org_id, g.import_id, g.id`;

async function call(base, method, p, token, body) {
  const r = await fetch(base + p, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await r.json(); } catch (_) { /* an empty answer */ }
  return { status: r.status, body: json };
}

async function main() {
  const apply = process.argv.includes("--apply");
  const url = process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  let walk = [], left = [];
  try {
    walk = (await pool.query(WALK_GIFTS, [WALK_ORG])).rows;
    left = (await pool.query(UNDO_LEFTOVERS)).rows;
  } finally { await pool.end(); }
  const sum = rows => rows.reduce((s, r) => s + Math.round(Number(r.amount) * 100), 0) / 100;
  console.log(`1. the staging walk's own gifts in ${WALK_ORG}: ${walk.length} ($${sum(walk).toFixed(2)})`);
  for (const r of walk) console.log(`   ${r.id}  $${Number(r.amount).toFixed(2)}  ${r.date}`);
  console.log(`2. gifts still on file from an import that was undone: ${left.length}`);
  for (const r of left) console.log(`   ${r.id}  ${r.org_id}  import ${r.import_id}  $${Number(r.amount).toFixed(2)}  ${r.date}`);
  if (!apply) { console.log("dry run: nothing changed; --apply removes list 1 through the app"); return; }

  const base = require("../lib/prodGuard").writerBase("http://localhost:5601");
  const health = await call(base, "GET", "/health");
  const local = /localhost|127\.0\.0\.1/.test(base);
  if (!local && !(health.body && health.body.env === "staging")) { console.error(`${base} does not answer env "staging"; refusing.`); process.exit(2); }
  const login = await call(base, "POST", "/auth/login", null, { email: process.env.WALK_EMAIL, password: process.env.WALK_PASSWORD });
  const token = login.body && login.body.token;
  if (!token || !login.body.org || login.body.org.id !== WALK_ORG) { console.error("WALK_EMAIL/WALK_PASSWORD must sign in to the walk org."); process.exit(2); }
  let removed = 0;
  for (const r of walk) {
    let del = await call(base, "DELETE", `/gifts/${encodeURIComponent(r.id)}`, token);
    if (del.status === 409 && del.body && del.body.error === "receipt_active") {
      for (const rid of del.body.receiptIds || []) await call(base, "POST", `/receipts/${encodeURIComponent(rid)}/void`, token, { reason: "HONEST-7: the staging walk's own gift" });
      del = await call(base, "DELETE", `/gifts/${encodeURIComponent(r.id)}`, token);
    }
    if (del.status === 200 || del.status === 204) removed++;
    else console.log(`   ${r.id} not removed: ${del.status} ${del.body && del.body.error ? del.body.error : ""}`);
  }
  console.log(`removed ${removed} of ${walk.length}`);
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { WALK_GIFTS, UNDO_LEFTOVERS };
