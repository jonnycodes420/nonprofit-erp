// server/imports/earlierTwins.js · IMPORT-15. A GIFT AN EARLIER FILE BROUGHT IN IS NOT BROUGHT IN AGAIN BY THE WORKBOOK OR GIFT HISTORY.
//
// The everyday reader counts a file's rows with no gift ID against the gifts earlier imports wrote (knownGifts.js, "twins with no
// ID"). The column-mapped doors knew a repeat only by its gift ID, and "Same gift?" leaves other files' gifts to each door's own
// rules, so a gift brought in by a spreadsheet and then by a workbook was there twice, unasked. This is the same count here:
//   · the same person, day and amount, one saved gift for one row: three equal rows when two are here is one more gift;
//   · only gifts a DIFFERENT import brought in, so equal rows of one file, in one part or many, are each a gift;
//   · a gift an earlier import has still to write (import_recent_work) is here too;
//   · a credit is never taken for a gift, nor a gift for a credit, and a refund row is matched with a refund.
// A row with a gift ID is known by its ID. A gift somebody typed, or a company sent, is asked about after this (sameGiftFile.js).
"use strict";
const { isCredit } = require("../money/creditTypes"), { toCents } = require("../money/cents"), { OTHER_IMPORTS } = require("../core/importedGifts"), SD = require("./savedDays");
const day = d => (d ? String(d).slice(0, 10) : null);
const keyOf = (donorId, cents, credit) => `${donorId}|${cents}|${credit ? "credit" : "gift"}`;

// gifts: the door's own list, changed in place. ledger: each row taken out is counted as "gift_already_here". -> the rows taken out, with
// `runs`: the earlier imports that have gifts of these people still to write, for the caller to start again in case one stopped.
async function takeOut(query, { orgId, importId, gifts, ledger = null, look = false }) {
  if (!(importId || look)) return [];
  const mine = gifts.filter(g => !g.externalId && g.donorId && g.date && toCents(g.amount));
  if (!mine.length) return [];
  const donors = [...new Set(mine.map(g => g.donorId))];
  // one statement, so a gift being written meanwhile is read once: waiting, or saved
  const saved = await query(
    `${OTHER_IMPORTS}
     UNION ALL SELECT NULL AS id, w.gift->>'donorId' AS donor_id, w.gift->>'amount' AS amount, w.gift->>'date' AS date, w.gift->>'type' AS type, w.import_id
       FROM import_recent_work w JOIN import_recent_jobs j ON j.import_id = w.import_id AND j.org_id = w.org_id AND j.status <> 'cancelled'
      WHERE w.org_id=? AND w.import_id <> ? AND w.gift->>'donorId' = ANY(?::text[]) AND COALESCE(w.gift->>'externalId', '') = ''`,
    [orgId, donors, importId || "", orgId, importId || "", donors]);
  if (!saved.length) return [];
  const marked = await SD.orgDayImports(query, orgId, saved), right = await SD.putRight(query, orgId, saved.filter(r => r.id)), hold = new Map(), rows = new Map();
  for (const r of saved) {
    const k = keyOf(r.donor_id, toCents(r.amount), isCredit(r.type)), h = hold.get(k) || { org: new Map(), file: new Map() }, m = marked.has(r.import_id) || right.has(r.id) ? h.org : h.file;
    m.set(day(r.date), (m.get(day(r.date)) || 0) + 1); hold.set(k, h);
  }
  for (const g of mine) { const k = keyOf(g.donorId, toCents(g.amount), isCredit(g.type)); if (hold.has(k)) rows.has(k) ? rows.get(k).push(g) : rows.set(k, [g]); }
  const out = new Set();
  for (const [k, l] of rows) for (const g of SD.matchRows(l, hold.get(k).org, hold.get(k).file).keys()) out.add(g);
  if (!out.size) return [];
  gifts.splice(0, gifts.length, ...gifts.filter(g => !out.has(g)));
  if (ledger) for (const g of out) ledger.skipped("gift_already_here", g.amount);
  return Object.assign([...out], { runs: [...new Set(saved.filter(r => !r.id).map(r => r.import_id))] });
}
module.exports = { takeOut };
