// server/core/savedDays.js · FIX-210. WHICH DAY DOES A SAVED GIFT CARRY?
//
// Since FIX-210 an import saves the organization's day and says so on itself (summary_json.giftDays). Every import before
// it saved the day its file writes. Gifts on two evenings in a row differ only by that, so one with no ID is never matched on
// "either day": the import it came from says which.
//   · from an import with the mark: the row's own day (`date`);
//   · from an import without it: the day the row writes (`fileDay`, or `date` when they are one);
//   · from no import (typed, or a connected company): either, because nothing says.
// FIX-212: a gift whose day somebody put right since (server/donors/moveGift.js) carries the organization's day, whatever its import
// saved. Its import lists it with the day its file wrote (summary_json.orgDayGifts, { gift: day }), or its file would bring it in again.
"use strict";
const day = d => (d ? String(d).slice(0, 10) : null);
const ORG_DAYS = "organization";
const written = row => day(row.fileDay || row.date);

// held: [{ import_id }] -> Set of the imports among them that say they saved the organization's day
async function orgDayImports(query, orgId, held) {
  const ids = [...new Set(held.map(h => h.import_id).filter(Boolean))];
  return new Set((ids.length ? await query("SELECT id FROM imports WHERE org_id = ? AND id = ANY(?::text[]) AND summary_json->>'giftDays' = ?", [orgId, ids, ORG_DAYS]) : []).map(r => r.id));
}

// The gifts of these imports that carry the organization's day though their import saved the written one -> Set of ids
async function putRight(query, orgId, held) {
  const ids = [...new Set(held.map(h => h.import_id).filter(Boolean))];
  return new Set((ids.length ? await query("SELECT x.id FROM imports i CROSS JOIN LATERAL jsonb_object_keys(CASE WHEN jsonb_typeof(i.summary_json->'orgDayGifts') = 'object' THEN i.summary_json->'orgDayGifts' ELSE '{}'::jsonb END) AS x(id) WHERE i.org_id = ? AND i.id = ANY(?::text[])", [orgId, ids]) : []).map(r => r.id));
}
// Saved gifts whose day changed: [{ gift, was, now }]. The first change keeps the day the file wrote beside the gift, and a gift
// that goes back to that day, typed or by an Undo, is off the list again: its file finds it there. Each import's row is held to
// the end of the transaction, so an import that moved many calls this last (moveGift.js tellImports).
async function dayChanged(query, orgId, moved) {
  const list = moved.filter(m => m.gift.import_id && !m.gift.external_id && day(m.was) !== day(m.now));
  if (!list.length) return;
  const marked = await orgDayImports(query, orgId, list.map(m => m.gift)), by = new Map();
  for (const m of list) if (!marked.has(m.gift.import_id)) by.has(m.gift.import_id) ? by.get(m.gift.import_id).push(m) : by.set(m.gift.import_id, [m]);
  for (const [id, ms] of [...by].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const [imp] = await query("SELECT summary_json->'orgDayGifts' AS days FROM imports WHERE id = ? AND org_id = ? FOR NO KEY UPDATE", [id, orgId]);
    if (!imp) continue;
    const days = { ...(imp.days || {}) };
    for (const { gift, was, now } of ms) if (!(gift.id in days)) days[gift.id] = day(was); else if (days[gift.id] === day(now)) delete days[gift.id];
    await query("UPDATE imports SET summary_json = COALESCE(summary_json, '{}'::jsonb) || jsonb_build_object('orgDayGifts', ?::jsonb) WHERE id = ? AND org_id = ? RETURNING id", [JSON.stringify(days), id, orgId]);
  }
}

// held: [{ id, import_id }] -> (row, held) => the days of the row this gift may be saved on, its own first
async function savedDays(query, orgId, held) {
  const marked = await orgDayImports(query, orgId, held), right = await putRight(query, orgId, held);
  return (row, h) => (h.import_id ? [marked.has(h.import_id) || right.has(h.id) ? day(row.date) : written(row)] : [...new Set([day(row.date), written(row)])]);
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

require("../core/savedGiftFacts").register({ days: { dayChanged } });   // FIX-212: moving a gift tells its import
module.exports = { ORG_DAYS, orgDayImports, putRight, dayChanged, savedDays, matchRows };
