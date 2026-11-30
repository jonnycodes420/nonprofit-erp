#!/usr/bin/env node
// LEDGER-1 item 4 — stored text that still names a gift's OLD amount or date.
//
// A thank-you draft is written once, when the gift is recorded. If the gift was edited later (its
// amount, its date), the stored words kept the old figure. Since LEDGER-1 every screen restates the
// gift clause from the gift row when it shows the draft (shared/numbers/giftText.js), so nothing on
// screen reads the old figure; this LISTS the stored rows that still carry one, so the count of
// them is known. It never edits a draft, and a repair is not needed for anything a person sees.
//
// READ ONLY. Usage:
//   DATABASE_URL=… node scripts/ops/ledger1-stale-gift-text.js [--org=org_x]
"use strict";

const orgArg = (process.argv.find(a => a.startsWith("--org=")) || "").split("=")[1] || null;

async function main() {
  const { query } = require("../../db");
  const GT = require("../../shared/numbers/giftText");
  const rows = await query(
    `SELECT t.id, t.org_id, t.body, g.amount::float AS amount, g.date::text AS date,
            (SELECT array_agg(ag.amount::float ORDER BY ag.created_at, ag.id) FROM gifts ag WHERE ag.org_id = t.org_id AND ag.id = ANY(t.also_gift_ids)) AS also
       FROM thank_you_drafts t JOIN gifts g ON g.id = t.gift_id AND g.org_id = t.org_id
      WHERE t.sent_at IS NULL ${orgArg ? "AND t.org_id = ?" : ""} ORDER BY t.org_id, t.created_at`, orgArg ? [orgArg] : []);
  let n = 0;
  for (const r of rows) {
    const cents = [r.amount, ...(r.also || [])].map(a => Math.round(Number(a) * 100));
    const stale = GT.staleFigures(r.body, { cents, date: r.date ? r.date.slice(0, 10) : null });
    if (!stale.length) continue;
    n++;
    console.log(`  ${r.org_id}  ${r.id}: stored text says ${stale.join(", ")}; the gift row says ${cents.map(GT.usd).join(" and ")}${r.date ? ` on ${GT.longDay(r.date)}` : ""}`);
  }
  console.log(`\n${n} unsent thank-you draft(s) store an old gift figure (of ${rows.length}). Each is restated from its gift row when shown.`);
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
