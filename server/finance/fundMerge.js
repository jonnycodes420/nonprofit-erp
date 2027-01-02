// server/finance/fundMerge.js · TRUTH-3 item 5. FUNDS ARE A MANAGED LIST.
//
// The fleet (W-1107-Fundraising-09) found "General" beside "General
// Operating" and "Building" beside "Building Fund" as separate lines on every
// screen. The rule (the way established CRMs keep a designation list): an
// admin merges near-duplicate funds. She picks the fund to keep, sees what
// will move (gifts, gift lines, ledger rows, giving pages, recurring gifts,
// grants and the rest), and confirms. The retired funds keep their rows in
// fin_funds (retired_at), their names become the keeper's aliases, and every
// moved row is remembered in fund_merges, so Undo puts each one back exactly.
// FIX-264: a gift split between these funds is one part afterwards, and Undo splits it again (server/core/splitFunds.js). Two budgets
// for one account and year, or two open asks to one person, stop the merge with a sentence that says which.
// FIX-170: a fund is also named inside a page's form, a waiting draft, a portal card and more (server/core/fundPlaces.js), and those move
// and come back with the rest. What still names a merged fund afterwards is read as the one kept (server/core/keptFund.js).
// The audit row is the middleware's (middleware/auditTrail.js); this module
// only says what it was (req.audit.*).
//
//   GET  /finance/funds/near-duplicates             pairs whose names are one fund in different words
//   POST /finance/funds/merge/preview  { keeperId, mergeIds }   what will move, counted
//   POST /finance/funds/merge          { keeperId, mergeIds }   do it; returns { mergeId }
//   POST /finance/funds/merge/:id/undo                          put everything back
//
// fundKey() is the rule for "the same fund in other words" (case, spacing,
// punctuation, and the words "fund" and "operating"); imports ask before
// creating a fund whose key matches an existing one (closeFund()).
"use strict";
const express = require("express");
const { newId } = require("../shared/newId");
const SPLITS = require("../core/splitFunds");   // FIX-264: a gift split between the funds
const SAYS = require("./fundMergeSplits");   // …what a merge says about it, and what stops one
const PLACES = require("../core/fundPlaces");   // FIX-170: every place a fund is named, one list
const { REFS } = PLACES;
const GIFT_ROWS = new Set(["gifts", "gift_fund_lines", "fin_transactions"]);   // one gift to her, so counted as gifts (splitFunds.changedParts)
const { hasMajorGifts } = require("../auth/roleRules");
const { budgetYearName } = require("./budgetYear");

const routers = { r1: express.Router() };

// "General Operating Fund", "general", "General  Operating" → "general".
// NUMBERS-11 item 3 (W-1128-Finance-02, "fund names still appear in two spellings"): a word and its plural are
// one word ("Scholarship Fund" and "Scholarships", "Youth Program" and "Youth Programs"), so the pair is offered
// as a merge. Never merged by this: she confirms each one (imports ask, closeFund()).
const singular = w => (w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w);
function fundKey(name) {
  return String(name || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\b(fund|funds|operating|operations|the)\b/g, " ").replace(/\s+/g, " ").trim()
    .split(" ").map(singular).join(" ");
}

// The live (not retired) fund whose name is this one in other words, or null.
async function closeFund(query, orgId, name) {
  const k = fundKey(name);
  if (!k) return null;
  const rows = await query("SELECT id, name FROM fin_funds WHERE org_id = ? AND retired_at IS NULL", [orgId]);
  return rows.find(r => fundKey(r.name) === k && String(r.name).trim().toLowerCase() !== String(name).trim().toLowerCase()) || null;
}

async function liveFunds(query, orgId, ids) {
  return query("SELECT * FROM fin_funds WHERE org_id = ? AND id = ANY(?::text[]) AND retired_at IS NULL", [orgId, ids]);
}

// What a merge would move: { counts: { table: n }, words: "12 gifts and 2 giving pages", total }. A page is one page, whether its fund,
// its form, its draft and its cards name the fund, or only one of them.
async function preview(query, orgId, mergeIds) {
  const counts = await PLACES.countNamed(query, orgId, mergeIds);
  const [o] = await query("SELECT COUNT(*)::int AS n FROM orgs WHERE id = ? AND default_fund_id = ANY(?::text[])", [orgId, mergeIds]).catch(() => [{ n: 0 }]);
  counts.orgs = Number(o && o.n) || 0;
  const giftCents = await require("../../shared/numbers/fundLines").giftCentsOnFunds(query, orgId, mergeIds);
  const words = PLACES.inWords(counts, counts.orgs ? ["the default fund"] : []) || "nothing";
  return { counts, giftCents, words, total: Object.values(counts).reduce((a, b) => a + b, 0) };
}

function check(body) {
  const keeperId = String((body && body.keeperId) || "");
  const mergeIds = [...new Set((Array.isArray(body && body.mergeIds) ? body.mergeIds : []).map(String))].filter(id => id && id !== keeperId).slice(0, 20);
  return { keeperId, mergeIds };
}

// The merge itself, inside the caller's transaction: the route's, or
// scripts/ops/demo-tidy.js's (DEMO-TIDY-1), so both merge funds one way.
// L = { orgId, keeper, merged, keeperId, mergeIds }; who = { id, name }.
async function mergeInTx(client, L, who, id, { queryTx, runTx }) {
  const moved = {}, split = {}, all = [L.keeperId, ...L.mergeIds];
  if (!(await SPLITS.holdFunds(client, L.orgId, all, queryTx))) throw Object.assign(new Error("one of these funds was merged meanwhile"), { code: "FUNDS_CHANGED" });
  await SPLITS.holdGifts(client, L.orgId, { funds: L.mergeIds }, queryTx);
  const joined = await SPLITS.joinParts(client, L, { queryTx, runTx });   // before the loop reads its rows: their Undo is their own
  await PLACES.holdPages(client, L.orgId, { queryTx });   // after the gifts, always: funds, the merge, gifts, pages
  for (const r of REFS) {
    // Which merged fund each row named, read inside the transaction, so Undo puts each back on its own fund.
    let rows;
    await runTx(client, "SAVEPOINT fund_ref");
    try {
      rows = await queryTx(client, `SELECT ${r.key}::text AS k, ${r.col} AS f${r.table === "gift_fund_lines" ? ", gift_id" : ""} FROM ${r.table} WHERE org_id = ? AND ${r.col} = ANY(?::text[]) FOR UPDATE`, [L.orgId, L.mergeIds]);
      await runTx(client, "RELEASE SAVEPOINT fund_ref");
    } catch (e) { await runTx(client, "ROLLBACK TO SAVEPOINT fund_ref"); if (PLACES.MISSING.has(e.code)) continue; throw e; }
    if (!rows.length) continue;
    split[r.table] = {};
    for (const x of rows) (split[r.table][x.f] = split[r.table][x.f] || []).push(x.k);
    if (r.table === "gift_fund_lines") split.of = Object.fromEntries(rows.map(x => [x.k, x.gift_id]));   // which gift each part is on: saving a split writes new rows
    moved[r.table] = rows.length;
    await runTx(client, `UPDATE ${r.table} SET ${r.col} = ? WHERE org_id = ? AND ${r.col} = ANY(?::text[])`, [L.keeperId, L.orgId, L.mergeIds]);
  }
  const inside = await PLACES.moveInside(client, L, { queryTx, runTx });
  await PLACES.freshLines(client, L.orgId, { runTx });
  const [o] = await queryTx(client, "SELECT default_fund_id FROM orgs WHERE id = ?", [L.orgId]);
  if (o && L.mergeIds.includes(o.default_fund_id)) {
    moved.orgs = [o.default_fund_id];
    await runTx(client, "UPDATE orgs SET default_fund_id = ? WHERE id = ?", [L.keeperId, L.orgId]);
  }
  const prior = Array.isArray(L.keeper.aliases) ? L.keeper.aliases : [];
  const aliases = [...new Set([...prior, ...L.merged.map(f => f.name)])].slice(0, 25);
  await runTx(client, "UPDATE fin_funds SET aliases = ?::jsonb WHERE id = ? AND org_id = ?", [JSON.stringify(aliases), L.keeperId, L.orgId]);
  await runTx(client, "UPDATE fin_funds SET retired_at = NOW(), retired_by = ?, retired_by_name = ? WHERE org_id = ? AND id = ANY(?::text[])",
    [who.id, who.name, L.orgId, L.mergeIds]);
  await runTx(client, `INSERT INTO fund_merges (id, org_id, keeper_id, merged_ids, funds, moved, created_by, created_by_name)
                       VALUES (?, ?, ?, ?::jsonb, ?::jsonb, ?::jsonb, ?, ?)`,
    [id, L.orgId, L.keeperId, JSON.stringify(L.mergeIds), JSON.stringify({ keeper: L.keeper, merged: L.merged, split, joined, ...(inside.length ? { inside } : {}) }), JSON.stringify(moved), who.id, who.name]);
  return { moved };
}

// Undo, inside the caller's transaction. `id`: the merge. Answers { left, own, since }: the split gifts changed since, left as they are (split
// between these funds, or with another one too), and everything else that was changed since and so stays, as [n, [one, many]]. Or null when
// somebody else's Undo was first. Throws code MERGED_ON when the kept fund was itself merged after this: that merge comes off first.
async function undoInTx(client, orgId, { id }, who, { queryTx, runTx }) {
  const m = await SPLITS.holdMerge(client, orgId, id, queryTx);
  if (!m) return null;
  const on = await PLACES.mergedOn(client, orgId, m, { queryTx });
  if (on) throw Object.assign(new Error("the kept fund was merged after this"), { code: "MERGED_ON", sentence: `${on.was} was merged into ${on.now} after this. Undo that merge first.` });
  const funds = typeof m.funds === "string" ? JSON.parse(m.funds) : m.funds;
  const moved = typeof m.moved === "string" ? JSON.parse(m.moved) : m.moved;
  const split = (funds && funds.split) || {};
  const joined = (funds && funds.joined) || [], ids = typeof m.merged_ids === "string" ? JSON.parse(m.merged_ids) : m.merged_ids;
  const books = Object.values(split.fin_transactions || {}).flat(), ofBooks = await SPLITS.booksOf(client, orgId, books, { queryTx });
  await SPLITS.holdGifts(client, orgId, { gifts: [...new Set([...Object.values(split.gifts || {}).flat(), ...joined.map(j => j.gift), ...ofBooks])], lines: Object.values(split.gift_fund_lines || {}).flat() }, queryTx);
  const since = await SPLITS.joinedSince(client, orgId, m, { split, joined }, { queryTx });
  const { left, stayed } = await SPLITS.splitAgain(client, orgId, { merged_ids: ids }, joined, since.rows, { queryTx, runTx });
  const own = await SPLITS.ownFundStays(client, orgId, split, m.keeper_id, since.rows, { queryTx });
  await PLACES.holdPages(client, orgId, { queryTx });
  const seen = await SPLITS.changedParts(client, orgId, split, { rows: since.rows, own: own.rows, joined }, m.keeper_id, { queryTx });   // before anything goes back
  const stay = new Map([["gifts", seen.gifts], ["fin_transactions", seen.books]]), wentBack = new Map();
  for (const r of REFS) {
    const s = split[r.table] || {}, there = new Set(), back = new Set();
    for (const [fundId, all] of Object.entries(s)) {
      const keys = all.filter(k => !since.rows.has(k) && !own.rows.has(k));
      if (!keys.length) continue;
      if (!GIFT_ROWS.has(r.table)) for (const x of await queryTx(client, `SELECT ${r.key}::text AS k, ${r.col} AS f FROM ${r.table} WHERE org_id = ? AND ${r.key} = ANY(?::text[])`, [orgId, keys])) (x.f === m.keeper_id ? back : there).add(x.k);
      await runTx(client, `UPDATE ${r.table} SET ${r.col} = ? WHERE org_id = ? AND ${r.key} = ANY(?::text[]) AND ${r.col} = ?`, [fundId, orgId, keys, m.keeper_id]);
    }
    if (there.size) stay.set(r.table, there);
    if (back.size) wentBack.set(r.table, back);
  }
  await SPLITS.booksFollow(client, orgId, { gifts: Object.values(split.gifts || {}).flat(), books, funds: [m.keeper_id, ...ids] }, { runTx });
  // FIX-227: and every refund on its gift's fund, whichever of the two this Undo had to leave where it is
  await SPLITS.refundsFollow((s, p) => queryTx(client, s, p), (s, p) => runTx(client, s, p), orgId, [...Object.values(split.gifts || {}).flat(), ...joined.map(j => j.gift), ...Object.values(split.of || {})]);
  const inside = await PLACES.moveBack(client, orgId, funds.inside, m.later, { queryTx, runTx });
  await PLACES.freshLines(client, orgId, { runTx });
  const into = (t, k) => (stay.get(t) || stay.set(t, new Set()).get(t)).add(k);
  for (const [t, keys] of inside.left) for (const k of keys) into(t, k);
  for (const [t, keys] of inside.gone) for (const k of keys) if (!(wentBack.get(t) || new Set()).has(k) && !(inside.back.get(t) || new Set()).has(k)) into(t, k);
  if (moved.orgs && moved.orgs.length) await runTx(client, "UPDATE orgs SET default_fund_id = ? WHERE id = ? AND default_fund_id = ?", [moved.orgs[0], orgId, m.keeper_id]);
  await PLACES.dropNames(client, orgId, m, funds, { queryTx, runTx });
  await runTx(client, "UPDATE fin_funds SET retired_at = NULL, retired_by = NULL, retired_by_name = NULL WHERE org_id = ? AND id = ANY(?::text[])", [orgId, ids]);
  // `stayed`: what this Undo couldn't split again still holds money of both, so an older merge's Undo must leave it alone as well
  await runTx(client, "UPDATE fund_merges SET undone_at = NOW(), undone_by = ?, undone_by_name = ?, funds = funds || ?::jsonb WHERE id = ? AND org_id = ?",
    [who.id, who.name, JSON.stringify(stayed.length ? { stayed } : {}), m.id, orgId]);
  const by = new Map();
  for (const [t, keys] of stay) if (keys.size) { const w = PLACES.wordsFor(t), had = by.get(w[1]) || [0, w]; had[0] += keys.size; by.set(w[1], had); }
  return { left, own: own.gifts + since.gifts + seen.split, since: [...by.values()] };
}

function mount(ctx) {
  const { query, requireAuth, requireAdmin, checkWriteAccess, wrap, actor, orgTz } = ctx;
  const { withTransaction, runTx, queryTx } = require("../../db");
  const app = routers.r1;
  const admin = requireAdmin || ((req, res, next) => next());
  const gate = checkWriteAccess || ((req, res, next) => next());

  // FIX-264: somebody added a split, a budget or an ask between the look and the save. Once more from the start,
  // where load() says why it can't if there is a reason to give. Nothing is ever left half merged: the whole of it is one transaction.
  const NOT_NOW = "Somebody is changing a gift, a budget or an ask in these funds right now, so nothing was changed. Try again in a moment.";
  async function twice(res, step) {
    for (let go = 1; ; go++) {
      try { return await step(); }
      catch (e) {
        if (!SAYS.clashed(e)) throw e;
        if (go === 2) { res.status(409).json({ error: "changed", sentence: NOT_NOW }); return null; }
        await new Promise(r => setTimeout(r, 250));
      }
    }
  }

  async function load(req, res) {
    const orgId = req.user.orgId;
    const { keeperId, mergeIds } = check(req.body);
    if (!keeperId || !mergeIds.length) { res.status(400).json({ error: "pick_funds", sentence: "Pick the fund to keep and at least one fund to merge into it." }); return null; }
    const [keeper] = await liveFunds(query, orgId, [keeperId]);
    const merged = await liveFunds(query, orgId, mergeIds);
    if (!keeper || merged.length !== mergeIds.length) { res.status(404).json({ error: "fund_not_found", sentence: "One of those funds is not one of yours, or was already merged." }); return null; }
    if (merged.some(f => !!f.restricted !== !!keeper.restricted)) {
      res.status(409).json({ error: "restriction_differs", sentence: `${keeper.name} is ${keeper.restricted ? "restricted" : "unrestricted"}, and ${merged.find(f => !!f.restricted !== !!keeper.restricted).name} is not. Restricted and unrestricted money are never merged.` });
      return null;
    }
    const L = { orgId, keeper, merged, keeperId, mergeIds };
    const org = await orgTz(orgId);   // ORG_TZ_SEAM_OK
    const why = await SAYS.blocked(query, L, { seesAsks: hasMajorGifts(req.user), budgetYear: (year, basis) => budgetYearName(year, basis, org) });
    if (why) { res.status(409).json({ error: "cannot_merge_yet", sentence: why }); return null; }
    return L;
  }

  // Pairs of live funds whose names are one fund in other words.
  app.get("/finance/funds/near-duplicates", requireAuth, wrap(async (req, res) => {
    // NUMBERS-11 item 3: each group is offered once as a merge, with the fund to keep (the one most gifts name,
    // then the oldest) and the ones to fold into it; the merge itself waits for her preview and confirm.
    const rows = await query(
      `SELECT f.id, f.name, f.restricted, f.description, (SELECT COUNT(*) FROM gifts g WHERE g.org_id = f.org_id AND g.fund_id = f.id)::int AS gifts
         FROM fin_funds f WHERE f.org_id = ? AND f.retired_at IS NULL ORDER BY f.created_at, f.id`, [req.user.orgId]);
    const by = new Map();
    for (const r of rows) { const k = fundKey(r.name); if (!k) continue; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
    const groups = [...by.values()].filter(g => g.length > 1).map(g => {
      const keeper = g.reduce((a, b) => (b.gifts > a.gifts ? b : a), g[0]);
      return { funds: g, keeperId: keeper.id, mergeIds: g.filter(f => f.id !== keeper.id).map(f => f.id),
        sentence: `${[...new Set(g.map(f => `"${f.name}"`))].join(" and ")} look like one fund${new Set(g.map(f => f.name)).size < g.length ? " (two of them share a name)" : ""}.` };
    });
    // SCOPE-1 item 3: an imported code that is short for another fund's name ("GEN" for "General Operating") is offered
    // too, keeping the named fund. Only offered: the preview says what moves, and she confirms (shared/numbers/fundScope.js).
    const FS = require("../../shared/numbers/fundScope");
    const grouped = new Set(groups.flatMap(g => g.funds.map(f => f.id)));
    for (const c of rows.filter(r => FS.isImportedCode(r) && !grouped.has(r.id))) {
      const named = rows.filter(r => r.id !== c.id && !FS.isImportedCode(r) && !!r.restricted === !!c.restricted && FS.codeFor(c.name, r.name));
      if (named.length !== 1) continue;   // short for one fund only; two candidates is a guess
      groups.push({ funds: [named[0], c], keeperId: named[0].id, mergeIds: [c.id], code: true,
        sentence: `"${FS.displayName(c)}" looks like short for "${named[0].name}". Merge it to call it one fund.` });
    }
    res.json({ groups, definition: "Two funds are one fund in other words when their names match after case, spacing, punctuation, a plural \"s\" and the words \"Fund\" and \"Operating\" are set aside." });
  }));

  app.post("/finance/funds/merge/preview", requireAuth, admin, wrap(async (req, res) => {
    const L = await load(req, res); if (!L) return;
    const p = await preview(query, L.orgId, L.mergeIds);
    const splitGifts = await SPLITS.splitCount(query, L.orgId, [L.keeperId, ...L.mergeIds]);
    res.json({ keeper: { id: L.keeper.id, name: L.keeper.name }, merging: L.merged.map(f => ({ id: f.id, name: f.name })), ...p, splitGifts,
      sentence: `${L.merged.map(f => f.name).join(" and ")} will merge into ${L.keeper.name}: ${p.words} will move.${SAYS.becomesOne(splitGifts)} You can undo it.` });
  }));

  app.post("/finance/funds/merge", requireAuth, admin, gate, wrap(async (req, res) => {
    const who = actor(req);
    const id = newId("fm");
    const done = await twice(res, async () => {
      const L = await load(req, res); if (!L) return null;
      const p = await preview(query, L.orgId, L.mergeIds);
      await withTransaction(client => mergeInTx(client, L, who, id, { queryTx, runTx }));
      return { L, p };
    });
    if (!done) return;   // answered already, with why
    const { L, p } = done;
    req.audit && req.audit.entity("fund", L.keeperId, L.keeper.name);
    req.audit && req.audit.action(`merged ${L.merged.map(f => f.name).join(", ")} into ${L.keeper.name}`);
    req.audit && req.audit.before({ funds: L.merged.map(f => ({ id: f.id, name: f.name })), counts: p.counts });
    req.audit && req.audit.after({ keeper: L.keeper.id, mergeId: id });
    res.json({ ok: true, mergeId: id, moved: p.counts, sentence: `Merged ${L.merged.map(f => f.name).join(" and ")} into ${L.keeper.name}: ${p.words} moved.`, undo: `/finance/funds/merge/${id}/undo` });
  }));

  app.post("/finance/funds/merge/:id/undo", requireAuth, admin, gate, wrap(async (req, res) => {
    const orgId = req.user.orgId;
    const [m] = await query("SELECT * FROM fund_merges WHERE id = ? AND org_id = ?", [String(req.params.id), orgId]);
    if (!m) return res.status(404).json({ error: "not_found", sentence: "That merge is not one of yours." });
    const ALREADY = { error: "already_undone", sentence: "That merge was already undone." };
    if (m.undone_at) return res.status(409).json(ALREADY);
    const funds = typeof m.funds === "string" ? JSON.parse(m.funds) : m.funds;
    const who = actor(req);
    const done = await twice(res, async () => (await withTransaction(client => undoInTx(client, orgId, m, who, { queryTx, runTx }))
      .catch(e => { if (e.code === "MERGED_ON") return { first: e.sentence }; throw e; })) || { gone: true });
    if (!done) return;   // answered already, with why
    if (done.first) return res.status(409).json({ error: "merged_after", sentence: done.first });
    if (done.gone) return res.status(409).json(ALREADY);
    req.audit && req.audit.entity("fund", m.keeper_id, (funds.keeper && funds.keeper.name) || "a fund");
    req.audit && req.audit.action("undid a fund merge");
    res.json({ ok: true, sentence: `Undone: ${((funds.merged || []).map(f => f.name)).join(" and ")} ${((funds.merged || []).length === 1) ? "is" : "are"} back${done.left || done.own || done.since.length ? `. ${SAYS.stayed(done.left, done.own, done.since)}` : ", with every row that moved."}` });
  }));

  return { fundKey, closeFund: (orgId, name) => closeFund(query, orgId, name) };
}

module.exports = { routers, mount, fundKey, closeFund, preview, mergeInTx, undoInTx, liveFunds, REFS };
