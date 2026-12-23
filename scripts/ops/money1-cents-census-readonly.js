#!/usr/bin/env node
// MONEY-1 item 3 · GIFTS STORED AS A WHOLE DOLLAR WHILE THEIR SOURCE SHOWS CENTS, COUNTED BY ORG.
//
// Before MONEY-1, Atlas, a voice memo and a meeting note read "$6,345.50" as $6,345, and a workbook's gift sheet
// rounded every amount to the dollar ($6,345.50 → $6,346). New rows are read to the cent now; rows already stored
// keep the old amount. This lists, per org (ids and counts, never names), the gifts stored as a whole dollar while
// something Steward kept beside them shows the cents:
//   1. a receipt issued for the gift whose amount has cents (and is within a dollar of the gift)
//   2. the gift's own note naming an amount with cents within a dollar of it
//   3. what she said to Atlas (atlas_actions.question) naming an amount with cents within a dollar of a gift
//      recorded for that person within a day after
//   4. a spreadsheet import, not undone, whose file total had cents while every gift it wrote is a whole dollar
//      (a suspect, not a proof: listed, never repaired by script; the import is undone and run again)
// 1 to 3 are repaired by scripts/ops/money1-cents-repair.js (a dry run unless --apply). 4 is a person's call.
//
// READ ONLY. The session is set read-only before the SELECTs; it never writes and has no --apply.
//
//   DATABASE_URL=… node scripts/ops/money1-cents-census-readonly.js
// Staging (the main checkout, linked to Railway):
//   railway run --environment staging --service web -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/money1-cents-census-readonly.js'
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const AMOUNT = require("../../shared/numbers/amount");   // the one reader, so the census reads a source as the app now does

// Within a dollar, cents on one side and none on the other: the shape the old readers left.
const near = (src, stored) => src != null && src % 100 !== 0 && stored % 100 === 0 && Math.abs(src - stored) < 100 && Math.sign(src) === Math.sign(stored);

// Every gift a source shows cents for: [{ kind, gift_id, org_id, donor_id, stored, source }] (cents).
async function findGifts(c, orgId = null) {
  const out = [];
  const safe = (label, p) => p.catch(e => { console.log(`  (${label}: could not read: ${e.message})`); return { rows: [] }; });
  const receipts = await safe("receipts", c.query(
    `SELECT g.id AS gift_id, g.org_id, g.donor_id, ROUND(g.amount*100)::bigint AS stored, ROUND(r.amount*100)::bigint AS source
       FROM gifts g JOIN receipts r ON r.gift_id = g.id AND r.org_id = g.org_id
      WHERE r.voided_at IS NULL AND g.amount = TRUNC(g.amount) AND r.amount <> TRUNC(r.amount) AND ABS(r.amount - g.amount) < 1
        AND ($1::text IS NULL OR g.org_id = $1)`, [orgId]));
  for (const r of receipts.rows) out.push({ kind: "receipt", ...r, stored: Number(r.stored), source: Number(r.source) });
  const notes = await safe("notes", c.query(
    `SELECT g.id AS gift_id, g.org_id, g.donor_id, ROUND(g.amount*100)::bigint AS stored, g.notes
       FROM gifts g WHERE g.amount = TRUNC(g.amount) AND g.amount <> 0 AND g.notes ~ '[0-9]\\.[0-9]{2}' AND ($1::text IS NULL OR g.org_id = $1)`, [orgId]));
  for (const r of notes.rows) {
    const hit = AMOUNT.amountInText(r.notes);
    if (hit && near(hit.cents, Number(r.stored))) out.push({ kind: "note", gift_id: r.gift_id, org_id: r.org_id, donor_id: r.donor_id, stored: Number(r.stored), source: hit.cents });
  }
  const said = await safe("atlas", c.query(
    `SELECT DISTINCT ON (g.id) g.id AS gift_id, g.org_id, g.donor_id, ROUND(g.amount*100)::bigint AS stored, a.question
       FROM atlas_actions a JOIN gifts g ON g.org_id = a.org_id AND g.donor_id = a.donor_id
        AND g.created_at >= a.created_at AND g.created_at < a.created_at + INTERVAL '1 day'
      WHERE a.question ~ '[0-9]\\.[0-9]{2}' AND g.amount = TRUNC(g.amount) AND g.amount <> 0 AND ($1::text IS NULL OR g.org_id = $1)
      ORDER BY g.id, a.created_at DESC`, [orgId]));
  for (const r of said.rows) {
    const hit = AMOUNT.amountInText(r.question);
    if (hit && near(hit.cents, Number(r.stored))) out.push({ kind: "atlas", gift_id: r.gift_id, org_id: r.org_id, donor_id: r.donor_id, stored: Number(r.stored), source: hit.cents });
  }
  return out;
}

// Imports whose file had cents while every gift they wrote is whole: a suspect, by org.
async function suspectImports(c, orgId = null) {
  return (await c.query(
    `SELECT i.org_id, COUNT(DISTINCT i.id)::int AS imports, COUNT(g.id)::int AS gifts
       FROM imports i JOIN gifts g ON g.org_id = i.org_id AND g.import_id = i.id
      WHERE i.reversed_at IS NULL AND i.dollars_in <> TRUNC(i.dollars_in) AND ($1::text IS NULL OR i.org_id = $1)
        AND NOT EXISTS (SELECT 1 FROM gifts x WHERE x.org_id = i.org_id AND x.import_id = i.id AND x.amount <> TRUNC(x.amount))
      GROUP BY i.org_id ORDER BY i.org_id`, [orgId]).catch(e => ({ rows: [{ org_id: "(could not read)", imports: e.message, gifts: "" }] }))).rows;
}

// One gift, one source: two sources that disagree are left for a person.
function byGift(found) {
  const m = new Map();
  for (const f of found) {
    const was = m.get(f.gift_id);
    if (!was) m.set(f.gift_id, { ...f, kinds: [f.kind] });
    else { was.kinds.push(f.kind); if (was.source !== f.source) was.disagree = true; }
  }
  return [...m.values()];
}

async function main() {
  const DB_URL = process.env.DATABASE_URL;
  if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}`);
    console.log("MODE: READ ONLY (no writes)\n");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const gifts = byGift(await findGifts(c));
    const orgs = new Map();
    for (const g of gifts) {
      const o = orgs.get(g.org_id) || { gifts: 0, receipt: 0, note: 0, atlas: 0, disagree: 0, cents: 0 };
      o.gifts++; for (const k of g.kinds) o[k]++; if (g.disagree) o.disagree++; o.cents += g.source - g.stored;
      orgs.set(g.org_id, o);
    }
    console.log("1-3. Gifts stored as a whole dollar whose receipt, note or Atlas sentence shows cents:");
    if (!orgs.size) console.log("  none");
    for (const [id, o] of [...orgs.entries()].sort()) {
      console.log(`  ${id}  gifts ${o.gifts} (receipt ${o.receipt}, note ${o.note}, atlas ${o.atlas}; sources disagree ${o.disagree}), net ${(o.cents / 100).toFixed(2)} dollars`);
    }
    console.log("\n4. Imports not undone whose file total had cents while every gift they wrote is a whole dollar (suspects):");
    const sus = await suspectImports(c);
    if (!sus.length) console.log("  none");
    for (const r of sus) console.log(`  ${r.org_id}  imports ${r.imports}, gifts ${r.gifts}`);
    console.log("\nNothing was changed. 1-3 are repaired by scripts/ops/money1-cents-repair.js (a dry run unless --apply);");
    console.log("an import in 4 is undone and imported again, which now reads every amount to the cent.");
  } finally { c.release(); await pool.end(); }
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { findGifts, byGift, suspectImports, near };
