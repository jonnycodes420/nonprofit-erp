// server/core/keptFund.js · FIX-170. THE FUND A MERGED FUND IS NOW.
//
// Youth choir was merged into Garden beds. Whatever still names Youth choir means Garden beds: a donor who was already paying, a
// page opened before the merge, a draft, an older version put back, a gift sent through the API. Every door that saves a fund, or
// offers one to a donor, asks here first. Only merges that still stand count, inside one organization, followed one after another
// (Choir into Garden, Garden into Meals: Meals). A fund that was put away and never merged is left alone, since there is no other to
// guess, and an id that isn't the organization's comes back as it was, for the caller to refuse as it always has.
//
//   awayMap(query, orgId)            Map: a merged fund's id -> the id of the fund kept
//   keptFund(query, orgId, id)       one id
//   ownFund(query, orgId, id)        the same, or null when the id isn't this organization's: one question, for a door a person waits at
//   keptIds(away, ids)               a list, each fund once, in its order
//   keptLines(away, lines)           a split: [{ fundId, amount }], parts of one fund now joined
//   remap(away, doc)                 { doc, changes }: a page's settings, a card, a saved filter. Every place in it that names a merged fund
//   unmap(doc, changes)              { doc, back, left }: put back, where it still says what the merge wrote
//   rowOnKept(query, orgId, row)     a giving page or donor portal row, with its fund, form, drafts and cards on the kept funds
//   holdFor(query, orgId)            inside a transaction: no fund is merged until it ends
//   giftOnKept(query, o)             what recordGift was asked to save, with its fund and its parts on the kept funds
//   savedGift(query, orgId, giftId, funds)  { gift, followed }: recordGift's read of the gift it just saved, settle() in the same question
//   settle(orgId, giftId, funds)     after a gift is saved by itself: if one of its funds was merged at that same moment, it follows
//
// JSON is walked by value: a fund's id is long and random, so a string equal to it is the fund. A block is found again by its own
// `id`, never its position, so a card she moved since is still found. A list that names funds is one place: both its order and
// the double it loses come back together. A text that is itself JSON (a group's report rule is saved so) is read, and is one place too.
"use strict";
const DB = require("../db/query");
const { noMergeNow, joinParts, refundsFollow } = require("./splitFunds");
const { cents } = require("../../shared/numbers/fundLines");

const holdFor = (query, orgId) => noMergeNow(query, orgId);

async function awayMap(query, orgId) {
  const rows = await query(`SELECT f.id AS was, m.keeper_id AS now FROM fund_merges m
      JOIN fin_funds f ON f.org_id = m.org_id AND f.retired_at IS NOT NULL AND m.merged_ids @> to_jsonb(f.id)
     WHERE m.org_id = ? AND m.undone_at IS NULL ORDER BY m.created_at`, [orgId]);
  const next = new Map(rows.map(r => [r.was, r.now])), out = new Map();
  for (const was of next.keys()) {
    const seen = new Set(); let at = was;
    while (next.has(at) && !seen.has(at)) { seen.add(at); at = next.get(at); }
    if (at !== was) out.set(was, at);
  }
  return out;
}
const keptFund = async (query, orgId, id) => (id ? (await awayMap(query, orgId)).get(id) || id : id);
async function ownFund(query, orgId, id) {
  const [f] = id ? await query("SELECT id, retired_at FROM fin_funds WHERE id = ? AND org_id = ?", [id, orgId]) : [];
  return f ? (f.retired_at ? keptFund(query, orgId, id) : f.id) : null;
}
const keptIds = (away, ids) => [...new Set((ids || []).map(id => away.get(id) || id))];

function keptLines(away, lines) {
  if (!lines.some(l => away.has(l.fundId))) return lines;
  const by = new Map(), out = [];
  for (const l of lines) {
    const fundId = away.get(l.fundId) || l.fundId, had = by.get(fundId);
    if (!had) { const n = { ...l, fundId }; by.set(fundId, n); out.push(n); continue; }
    if (l.amount !== undefined) had.amount = (cents(had.amount) + cents(l.amount)) / 100;
    if (l.cents !== undefined) had.cents += l.cents;
  }
  return out;
}

// What recordGift is asked to save, on the funds kept: its fund, and its parts (one part left is no split at all). `o.fundLines`: checked already.
async function giftOnKept(query, o) {
  if (DB.inAmbientTransaction()) await holdFor(query, o.orgId);
  const ids = [o.fundId, ...(o.fundLines || []).map(l => l.fundId)].filter(Boolean);
  if (!ids.length) return o;
  const own = await query("SELECT id, retired_at FROM fin_funds WHERE org_id = ? AND id = ANY(?::text[])", [o.orgId, ids]);
  if (!own.some(f => f.retired_at)) return { ...o, fundOwned: own.some(f => f.id === o.fundId) };   // recordGift needn't ask again whose fund it is
  const away = await awayMap(query, o.orgId);
  if (!o.fundLines) return { ...o, fundId: away.get(o.fundId) || o.fundId };
  const parts = keptLines(away, o.fundLines).sort((a, b) => b.cents - a.cents || a.fundId.localeCompare(b.fundId));   // normalLines' order: the largest is the gift's own fund
  return { ...o, fundLines: parts.length > 1 ? parts : null, fundId: parts[0].fundId };
}

// One text for one value, whatever order Postgres gave its keys back in.
const text = v => JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(k => [k, x[k]])) : x));
const same = (a, b) => text(a) === text(b);
const isObject = v => !!v && typeof v === "object" && !Array.isArray(v);
// A list of ids, or of { kind, id }: the funds are the list itself.
const listsFunds = (away, v) => v.some(x => (typeof x === "string" ? away.has(x) : isObject(x) && typeof x.id === "string" && away.has(x.id)));

// '{"kind":"tab","query":{"fundId":"…"}}' with its fund on the kept one, written back as text.
function inText(away, v) {
  if (!/^\s*[[{]/.test(v) || ![...away.keys()].some(id => v.includes(id))) return v;
  try { const r = remap(away, JSON.parse(v)); return r.changes.length ? JSON.stringify(r.doc) : v; } catch { return v; }   // her own words that start with a bracket
}
function remap(away, doc) {
  const changes = [];
  const on = x => (typeof x === "string" ? away.get(x) || x : isObject(x) && away.has(x.id) ? { ...x, id: away.get(x.id) } : x);
  const walk = (v, path) => {
    if (typeof v === "string") { const now = away.get(v) || inText(away, v); if (now !== v) changes.push({ path, was: v, now }); return now; }
    if (Array.isArray(v)) {
      if (listsFunds(away, v)) {
        const seen = new Set(), now = v.map(on).filter(x => !seen.has(text(x)) && seen.add(text(x)));
        changes.push({ path, was: v, now }); return now;
      }
      return v.map((x, i) => walk(x, [...path, isObject(x) && typeof x.id === "string" ? { id: x.id } : i]));
    }
    return isObject(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, [...path, k])])) : v;
  };
  return { doc: away.size && doc ? walk(doc, []) : doc, changes };
}

function unmap(doc, changes) {
  const copy = doc === null || doc === undefined ? doc : JSON.parse(JSON.stringify(doc));
  let root = { doc: copy }, back = 0, left = 0;
  for (const c of changes) {
    let at = root, step = "doc";
    for (const p of c.path) {
      at = at && typeof at === "object" ? at[step] : undefined;
      step = isObject(p) ? (Array.isArray(at) ? at.findIndex(x => isObject(x) && x.id === p.id) : -1) : p;
    }
    if (at && typeof at === "object" && at[step] !== undefined && text(at[step]) === text(c.now)) { at[step] = c.was; back++; } else left++;
  }
  return { doc: root.doc, back, left };
}

// Pages merged away before this was built, and one saved at the very moment of a merge, still name the old fund. They are read right.
const PAGE_DOCS = ["form_config", "draft_settings", "draft", "published"];
async function rowOnKept(query, orgId, row, away = null) {
  if (!row) return row;
  const map = away || await awayMap(query, orgId);
  if (!map.size) return row;
  const out = { ...row };
  if (map.has(row.fund_id)) out.fund_id = map.get(row.fund_id);
  for (const c of PAGE_DOCS) if (row[c]) out[c] = remap(map, row[c]).doc;
  return out;
}

// A gift saved by itself (a card payment, a typed gift) never waits for a merge before it is saved: the donor has paid. So the merge may
// have read its gifts a moment too early to see it. Asked once the gift is in, this waits for that merge, and takes the gift, its
// parts and its books line to the fund kept. It joins no merge's Undo list: it was given while the two were one.
async function settle(orgId, giftId, funds) {
  const ids = [...new Set((funds || []).filter(Boolean))];
  if (!ids.length || DB.inAmbientTransaction()) return null;   // in a transaction, holdFor() came first
  const put = await DB.query("SELECT id, retired_at FROM fin_funds WHERE org_id = ? AND id = ANY(?::text[]) ORDER BY id FOR SHARE", [orgId, ids]);
  return put.some(f => f.retired_at) ? followNow(orgId, giftId) : null;
}
// The gift as it was saved, on the fund kept. One question where recordGift asked for the gift and settle() asked for its funds.
async function savedGift(query, orgId, giftId, funds) {
  const ids = [...new Set((funds || []).filter(Boolean))];
  if (!ids.length || DB.inAmbientTransaction()) return { gift: (await query("SELECT * FROM gifts WHERE id=?", [giftId]))[0], followed: null };
  const [row] = await DB.query(`WITH f AS MATERIALIZED (SELECT retired_at FROM fin_funds WHERE org_id = ? AND id = ANY(?::text[]) ORDER BY id FOR SHARE)
    SELECT g.*, EXISTS (SELECT 1 FROM f WHERE retired_at IS NOT NULL) AS funds_put_away FROM gifts g WHERE g.id = ?`, [orgId, ids, giftId]);
  if (!row) return { gift: undefined, followed: null };
  const { funds_put_away: away, ...gift } = row, followed = away ? await followNow(orgId, giftId) : null;
  return { gift: followed || gift, followed };
}
async function followNow(orgId, giftId) {
  for (let go = 1; ; go++) {
    try { return await DB.inOneStep(() => follow(orgId, giftId)); }
    catch (e) {
      if (go < 4 && (e.code === "40P01" || e.code === "23505")) { await new Promise(r => setTimeout(r, 100 * go)); continue; }
      console.error("[gift] following a merged fund:", giftId, e.message); return null;   // it is saved, and never lost for this
    }
  }
}
const IO = { queryTx: (_, s, p) => DB.query(s, p), runTx: (_, s, p) => DB.run(s, p) };   // splitFunds' two, on whatever transaction this is in
async function follow(orgId, giftId) {
  await noMergeNow(DB.query, orgId);
  const away = await awayMap(DB.query, orgId);
  const [g] = await DB.query("SELECT id FROM gifts WHERE org_id = ? AND id = ? FOR UPDATE", [orgId, giftId]);
  if (!g || !away.size) return null;
  const by = new Map(); for (const [was, now] of away) by.set(now, [...(by.get(now) || []), was]);
  for (const [keeperId, mergeIds] of by) {
    await joinParts(null, { orgId, keeperId, mergeIds }, IO, [giftId]);
    for (const [table, key] of [["gifts", "id"], ["gift_fund_lines", "gift_id"], ["fin_transactions", "gift_id"]])
      await DB.run(`UPDATE ${table} SET fund_id = ? WHERE org_id = ? AND ${key} = ? AND fund_id = ANY(?::text[])`, [keeperId, orgId, giftId, mergeIds]);
  }
  await refundsFollow(DB.query, DB.run, orgId, [giftId]);
  return (await DB.query("SELECT * FROM gifts WHERE org_id = ? AND id = ?", [orgId, giftId]))[0] || null;
}

module.exports = { same, awayMap, keptFund, ownFund, keptIds, keptLines, remap, unmap, rowOnKept, holdFor, giftOnKept, savedGift, settle };
