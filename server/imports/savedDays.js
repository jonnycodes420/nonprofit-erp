// server/core/savedDays.js · FIX-210. WHICH DAY DOES A SAVED GIFT CARRY?
//
// Since FIX-210 an import saves the organization's day and says so on itself (summary_json.giftDays). Every import before
// it saved the day its file writes. Gifts on two evenings in a row differ only by that, so one with no ID is never matched on
// "either day": the import it came from says which.
//   · from an import with the mark: the row's own day (`date`);
//   · from an import without it: the day the row writes (`fileDay`, or `date` when they are one);
//   · from no import (typed, or a connected company): either, because nothing says.
// FIX-212: a gift whose day somebody put right since (server/donors/moveGift.js) carries the organization's day, whatever its import
// saved. Its import lists it (summary_json.orgDayGifts), or its file would bring it in again.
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
  return new Set((ids.length ? await query("SELECT x.id FROM imports i CROSS JOIN LATERAL jsonb_array_elements_text(i.summary_json->'orgDayGifts') AS x(id) WHERE i.org_id = ? AND i.id = ANY(?::text[]) AND jsonb_typeof(i.summary_json->'orgDayGifts') = 'array'", [orgId, ids]) : []).map(r => r.id));
}
// gifts: rows of `gifts`. Those with no ID of their own, still on the day their file wrote.
async function fileDayGifts(query, orgId, gifts) {
  const list = gifts.filter(g => g.import_id && !g.external_id);
  if (!list.length) return [];
  const marked = await orgDayImports(query, orgId, list), right = await putRight(query, orgId, list);
  return list.filter(g => !marked.has(g.import_id) && !right.has(g.id));
}
// Each import's list is written once however many of its gifts moved.
async function nowOnItsDay(query, orgId, gifts) {
  const by = new Map();
  for (const g of await fileDayGifts(query, orgId, gifts)) by.has(g.import_id) ? by.get(g.import_id).push(g.id) : by.set(g.import_id, [g.id]);
  for (const [id, ids] of [...by].sort()) await query(`UPDATE imports SET summary_json = COALESCE(summary_json, '{}'::jsonb) || jsonb_build_object('orgDayGifts', COALESCE(summary_json->'orgDayGifts', '[]'::jsonb) || ?::jsonb)
      WHERE id = ? AND org_id = ? RETURNING id`, [JSON.stringify(ids), id, orgId]);
}
// An Undo put them back on the day their file wrote.
async function onItsFilesDayAgain(query, orgId, gifts) {
  const ids = gifts.map(g => g.id), imports = [...new Set(gifts.map(g => g.import_id).filter(Boolean))].sort();
  for (const id of imports) await query(`UPDATE imports SET summary_json = summary_json || jsonb_build_object('orgDayGifts', COALESCE((SELECT jsonb_agg(x) FROM jsonb_array_elements_text(summary_json->'orgDayGifts') AS t(x) WHERE NOT x = ANY(?::text[])), '[]'::jsonb))
      WHERE id = ? AND org_id = ? AND jsonb_typeof(summary_json->'orgDayGifts') = 'array' RETURNING id`, [ids, id, orgId]);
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

require("../core/savedGiftFacts").register({ days: { fileDayGifts, nowOnItsDay, onItsFilesDayAgain } });   // FIX-212: moving a gift tells its import
module.exports = { ORG_DAYS, orgDayImports, putRight, fileDayGifts, nowOnItsDay, onItsFilesDayAgain, savedDays, matchRows };
