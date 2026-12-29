// server/imports/savedDays.js · FIX-210. WHICH DAY DOES A SAVED GIFT CARRY?
//
// Since FIX-210 an import saves the organization's day and says so on itself (summary_json.giftDays). Every import before
// it saved the day its file writes. Gifts on two evenings in a row differ only by that, so one with no ID is never matched on
// "either day": the import it came from says which.
//   · from an import with the mark: the row's own day (`date`);
//   · from an import without it: the day the row writes (`fileDay`, or `date` when they are one);
//   · from no import (typed, or a connected company): either, because nothing says.
// Whoever later moves a saved gift's day by itself (FIX-212) must say so here too, or its file brings it in again.
"use strict";
const day = d => (d ? String(d).slice(0, 10) : null);
const ORG_DAYS = "organization";
const written = row => day(row.fileDay || row.date);

// held: [{ import_id }] -> Set of the imports among them that say they saved the organization's day
async function orgDayImports(query, orgId, held) {
  const ids = [...new Set(held.map(h => h.import_id).filter(Boolean))];
  return new Set((ids.length ? await query("SELECT id FROM imports WHERE org_id = ? AND id = ANY(?::text[]) AND summary_json->>'giftDays' = ?", [orgId, ids, ORG_DAYS]) : []).map(r => r.id));
}

// held: [{ import_id }] -> (row, held) => the days of the row this gift may be saved on, its own first
async function savedDays(query, orgId, held) {
  const marked = await orgDayImports(query, orgId, held);
  return (row, h) => (h.import_id ? [marked.has(h.import_id) ? day(row.date) : written(row)] : [...new Set([day(row.date), written(row)])]);
}

// Rows with no ID against the saved gifts of one person and amount. A row can be a gift of a marked import on its own day, or one of
// an unmarked import on its written day, and each saved gift is one row. Taking the first that fits can leave a later row
// with nothing, and it would come in twice, so a row already placed makes room when it has another place (a maximum matching).
//   rows: [row]   org, file: Map(day -> how many are saved)   -> Map(row -> the day it is saved on)
function matchRows(rows, org, file) {
  const slots = new Map(), slot = (kind, d, n) => { const k = kind + d; if (!slots.has(k)) slots.set(k, { day: d, n: n || 0, rows: [] }); return slots.get(k); };
  const places = new Map(rows.map(r => [r, [slot("f", written(r), file.get(written(r))), slot("o", day(r.date), org.get(day(r.date)))]]));
  const place = (r, seen) => {
    for (const x of places.get(r)) {
      if (!x.n || seen.has(x)) continue;
      seen.add(x);
      if (x.rows.length < x.n) { x.rows.push(r); return true; }
      const i = x.rows.findIndex(other => place(other, seen));
      if (i >= 0) { x.rows[i] = r; return true; }
    }
    return false;
  };
  // a row whose two days are one goes first: where two rows fit one saved gift, it is the one with no other day to give
  for (const r of [...rows].sort((a, b) => !!a.fileDay - !!b.fileDay)) place(r, new Set());
  return new Map([...slots.values()].flatMap(x => x.rows.map(r => [r, x.day])));
}

module.exports = { ORG_DAYS, orgDayImports, savedDays, matchRows };
