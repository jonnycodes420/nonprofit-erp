// server/outreach/campaignMerge.js · LETTERS-1 item 4. EACH CAMPAIGN ONCE, BY NAME.
//
// A pilot customer saw one campaign on the Campaigns page and two in Add a
// gift's picker, one of them "ANNU". Reproduced on staging (356dc03): typing
// "ANNU" beside an existing "Annual Fund" offered "+ New campaign: 'ANNU'", one
// click made it, and a campaign made from a gift has no goal, so the Campaigns
// page (goal above zero only) never showed it while the picker (every row not
// archived) always did. Nothing on the page could finish, delete or merge it.
//
//   GET  /campaign-tidy/drafts                 campaigns with no goal yet: Draft on the page, Finish or Delete
//   GET  /campaign-tidy/duplicates             groups of campaigns that share a name (case and spacing ignored)
//   POST /campaign-tidy/merge  { keepId, mergeIds }   gifts and everything else move to the one kept
//   POST /campaign-tidy/merge/:id/undo         put every row back and the merged campaigns with them
//
// A merged campaign is retired the way removal.js retires a campaign (the
// retire columns, kept on every past report), so nothing is lost and Undo is
// one press. Every moved row is remembered in campaign_merges.
// campaignKey() is the rule for "one name": case and spacing ignored.
// FIX-124: a gift that only says a merged campaign's name moves with the rest (detail.named), and the words the merge wrote over are
// kept (detail.words), so Undo gives back every gift as it was: with its ID or with only its words.
//
// FIX-170 · A campaign is also named inside a page's waiting draft, a card, a journey, a group and an impact update, and by another
// campaign (server/core/fundPlaces.js). Those move with the rest and come back with Undo, where nobody changed them since. What still
// names a merged campaign afterwards, a payment link above all, is read as the one kept (server/core/keptFund.js). Only one page can be a
// campaign's own page: the kept campaign keeps its own, and the other stays online at its address as an ordinary giving page.
// ORDER OF LOCKS: the campaigns' turn, the emails' turn, the campaigns, the merge, pledges, gifts, pages, everything else.
"use strict";
const express = require("express");
const { newId } = require("../shared/newId");
const routers = { r1: express.Router() };

const PLACES = require("../core/fundPlaces");   // FIX-170: every place a campaign is named, one list
const SPLITS = require("../core/splitFunds");
const REFS = PLACES.CAMPAIGN_REFS, K = PLACES.CAMPAIGN_MERGE;
const BY_NAME = require("../money/campaignByName");
const { campaignKey, KEY_SQL, EMAIL_ONLY } = BY_NAME;   // FIX-124: one rule for a name
const { CAMPAIGN_GIFT_OWN } = require("../money/campaignMatch");
// A draft: a campaign with no goal yet. Its goal and dates are set on Fundraising.
const DRAFT = c => `(COALESCE(${c}.goal_amount, 0) <= 0)`;

async function giftCounts(query, orgId, ids) {
  if (!ids.length) return new Map();
  const { GIFT } = require("../../shared/numbers/money");
  const rows = await query(`SELECT c.id, COUNT(*)::int AS n FROM campaigns c JOIN gifts g ON g.org_id = c.org_id AND ${CAMPAIGN_GIFT_OWN("g", "c")} WHERE c.org_id = ? AND c.id = ANY(?::text[]) AND ${GIFT("g")} GROUP BY c.id`, [orgId, ids]);
  return new Map(rows.map(r => [r.id, Number(r.n) || 0]));
}

const parsed = v => (typeof v === "string" ? JSON.parse(v) : v);

async function mergeInTx(client, L, who, id, { queryTx, runTx }) {
  const q = (s, a) => queryTx(client, s, a), split = {}, moved = {}, links = {};
  await SPLITS.campaignTurn(q, L.orgId);
  await require("./campaignPeople").turn(q, L.orgId);   // FIX-181: before the first lock
  // A gift saved at this moment waits here for the whole merge, then finds its campaign put away and follows it (keptFund.savedGift).
  const live = await q("SELECT id FROM campaigns WHERE org_id = ? AND id = ANY(?::text[]) AND retired_at IS NULL ORDER BY id FOR UPDATE", [L.orgId, [L.keepId, ...L.mergeIds]]);
  if (live.length !== L.mergeIds.length + 1) throw Object.assign(new Error("one of these campaigns was merged meanwhile"), { code: "CAMPAIGNS_CHANGED" });
  for (const t of ["pledges"]) await q(`SELECT 1 FROM ${t} WHERE org_id = ? AND campaign_id = ANY(?::text[]) ORDER BY id FOR UPDATE`, [L.orgId, L.mergeIds]);
  await BY_NAME.holdMerging(q, L);
  await PLACES.holdPages(client, L.orgId, { queryTx });
  const pages = await PLACES.onePageEach(client, L, { queryTx, runTx });
  // FIX-124: the gifts, the ones that only say a merged campaign's name too. Asked again: one saved since the first look (a gift's row waits
  // for no campaign) is held now, so its words and its ID move together. One saved after this follows by itself (keptFund.savedGift).
  const held = await BY_NAME.holdMerging(q, L);
  const lost = await BY_NAME.lostToDates(q, L.orgId, L.keepId, L.mergeIds, held.all);
  if (lost) throw Object.assign(new Error("gifts outside the kept campaign's dates"), { code: "OUTSIDE_DATES", sentence: lost });
  const more = await BY_NAME.newlyCounted(q, L.orgId, L.keep, L.mergeIds, held.all);
  if (Object.keys(held.split).length) split.gifts = held.split;
  for (const r of REFS) {
    if (r.table === "gifts") continue;
    let rows;
    await runTx(client, "SAVEPOINT cmp_ref");
    try {
      rows = await queryTx(client, `SELECT id::text AS k, campaign_id AS c FROM ${r.table} WHERE org_id = ? AND campaign_id = ANY(?::text[]) FOR UPDATE`, [L.orgId, L.mergeIds]);
      await runTx(client, "RELEASE SAVEPOINT cmp_ref");
    } catch (e) { await runTx(client, "ROLLBACK TO SAVEPOINT cmp_ref"); if (e.code === "42P01" || e.code === "42703") continue; throw e; }
    if (!rows.length) continue;
    split[r.table] = {};
    for (const x of rows) (split[r.table][x.c] = split[r.table][x.c] || []).push(x.k);
    moved[r.table] = rows.length;
    await runTx(client, `UPDATE ${r.table} SET campaign_id = ? WHERE org_id = ? AND campaign_id = ANY(?::text[])`, [L.keepId, L.orgId, L.mergeIds]);
  }
  if (held.all.length) { await BY_NAME.mergeGifts((x, a) => runTx(client, x, a), L.orgId, L.keep, held); moved.gifts = held.all.length; }
  // Another campaign compared with the merged one, or part of it, is so with the kept one now. The kept one is never either to itself.
  for (const col of PLACES.CAMPAIGN_LINKS) {
    const rows = await q(`SELECT id AS k, ${col} AS c FROM campaigns WHERE org_id = ? AND ${col} = ANY(?::text[]) ORDER BY id FOR NO KEY UPDATE`, [L.orgId, L.mergeIds]);
    if (!rows.length) continue;
    links[col] = {};
    for (const x of rows) (links[col][x.c] = links[col][x.c] || []).push(x.k);
    await runTx(client, `UPDATE campaigns SET ${col} = NULLIF(?::text, id) WHERE org_id = ? AND id = ANY(?::text[])`, [L.keepId, L.orgId, rows.map(x => x.k)]);
  }
  const inside = await PLACES.moveInside(client, { orgId: L.orgId, keeperId: L.keepId, mergeIds: L.mergeIds }, { queryTx, runTx });
  await PLACES.freshLines(client, L.orgId, { runTx }, [L.keepId, ...L.mergeIds]);
  // Retired as removal.js retires a campaign: kept on every past report, never offered again.
  await runTx(client, "UPDATE campaigns SET retired_at = NOW(), retired_by = ?, retired_by_name = ? WHERE org_id = ? AND id = ANY(?::text[]) AND retired_at IS NULL",
    [who.id, who.name, L.orgId, L.mergeIds]);
  await runTx(client, `INSERT INTO campaign_merges (id, org_id, keep_id, merged_ids, detail, moved, created_by, created_by_name)
                       VALUES (?, ?, ?, ?::jsonb, ?::jsonb, ?::jsonb, ?, ?)`,
    [id, L.orgId, L.keepId, JSON.stringify(L.mergeIds), JSON.stringify({ keep: { id: L.keep.id, name: L.keep.name }, merged: L.merged.map(c => ({ id: c.id, name: c.name })), split,
      ...(Object.keys(links).length ? { links } : {}), ...(pages.length ? { pages } : {}), ...(inside.length ? { inside } : {}),
      named: held.named, words: held.words }),
     JSON.stringify(moved), who.id, who.name]);
  // FIX-181: a retired email doesn't go out. It keeps its words, people and time, as a draft, and Undo leaves it one.
  const stopped = await require("./campaignPeople").toDrafts((s, a) => queryTx(client, s, a), L.orgId, L.mergeIds);
  return { moved, stopped, more };
}

// Answers what was changed since and so stays as it is, [[n, [one, many]]], or null when somebody else's Undo was first.
// Throws code MERGED_ON when the kept campaign was itself merged after this: that merge comes off first.
async function undoInTx(client, orgId, { id }, who, { queryTx, runTx }) {
  const q = (s, a) => queryTx(client, s, a);
  await SPLITS.campaignTurn(q, orgId);
  await require("./campaignPeople").turn(q, orgId);
  await q(`SELECT c.id FROM campaigns c JOIN campaign_merges m ON m.id = ? AND m.org_id = c.org_id AND (c.id = m.keep_id OR m.merged_ids @> to_jsonb(c.id)) WHERE c.org_id = ? ORDER BY c.id FOR UPDATE OF c`, [id, orgId]);
  const all = await q(`SELECT *, created_at::text AS at FROM campaign_merges WHERE org_id = ? AND undone_at IS NULL
     AND (id = ? OR keep_id = (SELECT keep_id FROM campaign_merges WHERE id = ? AND org_id = ?)) ORDER BY id FOR UPDATE`, [orgId, id, id, orgId]);
  const m = all.find(x => x.id === id);
  if (!m) return null;
  const [on] = await q(`SELECT a.name AS was, b.name AS now FROM campaign_merges l JOIN campaigns a ON a.id = ? JOIN campaigns b ON b.id = l.keep_id
     WHERE l.org_id = ? AND l.undone_at IS NULL AND l.id <> ? AND l.merged_ids @> to_jsonb(a.id) AND a.retired_at IS NOT NULL ORDER BY l.created_at DESC LIMIT 1`, [m.keep_id, orgId, m.id]);
  if (on) throw Object.assign(new Error("the kept campaign was merged after this"), { code: "MERGED_ON", sentence: `${on.was} was merged into ${on.now} after this. Undo that merge first.` });
  const detail = parsed(m.detail) || {}, split = detail.split || {}, ids = parsed(m.merged_ids);
  const later = all.filter(x => x.at > m.at).sort((a, b) => (a.at < b.at ? -1 : 1));
  const listed = t => Object.values(split[t] || {}).flat();
  for (const t of ["pledges", "gifts"]) await q(`SELECT 1 FROM ${t} WHERE org_id = ? AND id = ANY(?::text[]) ORDER BY id FOR UPDATE`, [orgId, t === "gifts" ? [...listed(t), ...Object.values(detail.named || {}).flat()] : listed(t)]);
  await PLACES.holdPages(client, orgId, { queryTx });
  // Moved to another campaign since, and that one merged into the same kept one after this: it is the later merge's row, and comes back with it.
  const laters = f => new Set(later.flatMap(x => Object.values(f(parsed(x.detail) || {}) || {}).flat()));
  const laterGifts = laters(d => [...Object.values((d.split || {}).gifts || {}), ...Object.values(d.named || {})]);
  const stay = new Map(), wentBack = new Map(), into = (to, t, k) => (to.get(t) || to.set(t, new Set()).get(t)).add(k);
  for (const r of REFS) {
    const not = r.table === "gifts" ? laterGifts : laters(d => (d.split || {})[r.table]);
    for (const [cid, listedKeys] of Object.entries(split[r.table] || {})) {
      const keys = listedKeys.filter(k => !not.has(k));
      for (const k of listedKeys) if (not.has(k)) into(stay, r.table, k);
      if (!keys.length) continue;
      for (const x of await q(`SELECT id::text AS k, campaign_id AS c FROM ${r.table} WHERE org_id = ? AND id::text = ANY(?::text[])`, [orgId, keys])) into(x.c === m.keep_id ? wentBack : stay, r.table, x.k);
      await runTx(client, `UPDATE ${r.table} SET campaign_id = ? WHERE org_id = ? AND id::text = ANY(?::text[]) AND campaign_id = ?`, [cid, orgId, keys, m.keep_id]);
    }
  }
  const gifts = await BY_NAME.unmergeGifts({ query: q, run: (x, a) => runTx(client, x, a) }, orgId, { keepId: m.keep_id, ids, detail, later: laterGifts });
  for (const k of gifts.back) into(wentBack, "gifts", k);
  for (const k of gifts.stayed) into(stay, "gifts", k);
  await PLACES.pagesAgain(client, orgId, detail.pages, ids, { runTx });
  for (const col of PLACES.CAMPAIGN_LINKS) {
    const not = laters(d => (d.links || {})[col]);
    for (const [cid, keys] of Object.entries((detail.links || {})[col] || {}))
      await runTx(client, `UPDATE campaigns SET ${col} = ? WHERE org_id = ? AND id = ANY(?::text[]) AND ${col} IS NOT DISTINCT FROM NULLIF(?::text, id)`, [cid, orgId, keys.filter(k => !not.has(k)), m.keep_id]);
  }
  const inside = await PLACES.moveBack(client, orgId, detail.inside, later, { queryTx, runTx }, K);
  await PLACES.freshLines(client, orgId, { runTx }, [m.keep_id, ...ids]);
  for (const [t, keys] of inside.left) for (const k of keys) into(stay, t, k);
  for (const [t, keys] of inside.gone) for (const k of keys) if (!(wentBack.get(t) || new Set()).has(k) && !(inside.back.get(t) || new Set()).has(k)) into(stay, t, k);
  await runTx(client, "UPDATE campaigns SET retired_at = NULL, retired_by = NULL, retired_by_name = NULL WHERE org_id = ? AND id = ANY(?::text[])", [orgId, ids]);
  await runTx(client, "UPDATE campaign_merges SET undone_at = NOW(), undone_by = ?, undone_by_name = ? WHERE id = ? AND org_id = ?", [who.id, who.name, m.id, orgId]);
  return [...stay].map(([t, keys]) => [keys.size, [...REFS, ...PLACES.INSIDE].find(r => r.table === t).words]);
}

// Somebody saved a page or a gift half way through: once more from the start. Nothing is ever left half merged.
async function again(step) {
  for (let go = 1; ; go++) {
    try { return await step(); }
    catch (e) { if (go === 4 || !["40P01", "23505"].includes(e.code)) throw e; await new Promise(r => setTimeout(r, 150 * go)); }
  }
}

// Merge, for the route and for scripts/ops/campaign-duplicates.js: one path.
async function mergeCampaigns({ query, withTransaction, queryTx, runTx }, orgId, keepId, mergeIds, who) {
  const ids = [...new Set(mergeIds.map(String))].filter(x => x && x !== keepId).slice(0, 20);
  if (!keepId || !ids.length) return { status: 400, body: { error: "pick_campaigns", sentence: "Pick the campaign to keep and at least one to merge into it." } };
  const rows = await query("SELECT id, name, goal_amount, created_at FROM campaigns WHERE org_id = ? AND id = ANY(?::text[]) AND retired_at IS NULL", [orgId, [keepId, ...ids]]);
  const keep = rows.find(r => r.id === keepId), merged = rows.filter(r => ids.includes(r.id));
  const gone = { status: 404, body: { error: "not_found", sentence: "One of those campaigns is not one of yours, or was already merged." } };
  if (!keep || merged.length !== ids.length) return gone;
  const id = newId("cmg");
  const done = await again(() => withTransaction(client => mergeInTx(client, { orgId, keep, merged, keepId, mergeIds: ids }, who, id, { queryTx, runTx })))
    .catch(e => { if (e.code === "CAMPAIGNS_CHANGED") return null; if (e.code === "OUTSIDE_DATES") return { no: e.sentence }; throw e; });
  if (!done) return gone;
  if (done.no) return { status: 409, body: { error: "outside_dates", sentence: done.no } };
  const { moved, stopped, more } = done;
  const giftsMoved = moved.gifts || 0;
  return { status: 200, body: { mergeId: id, keep: { id: keep.id, name: keep.name }, merged: merged.map(c => ({ id: c.id, name: c.name })), moved,
    sentence: `Merged ${merged.map(c => `"${c.name}"`).join(", ")} into "${keep.name}". ${giftsMoved} ${giftsMoved === 1 ? "gift" : "gifts"} moved; the merged ${merged.length === 1 ? "campaign is" : "campaigns are"} retired, kept on past reports.${more}${stopped.length ? ` ${stopped.map(c => c.name).join(", ")} ${stopped.length === 1 ? "was scheduled, so it" : "were scheduled, so they"} won't go out.` : ""}`,
    undo: { method: "POST", path: `/campaign-tidy/merge/${id}/undo` } } };
}

function mount(ctx) {
  const { query, requireAuth, requireAdmin, checkWriteAccess, wrap, actor } = ctx;
  const { withTransaction, runTx, queryTx } = require("../../db");
  const app = routers.r1;
  const who = req => ({ id: actor(req).id, name: actor(req).name });

  app.get("/campaign-tidy/drafts", requireAuth, wrap(async (req, res) => {
    const orgId = req.user.orgId;
    const rows = await query(
      `SELECT c.id, c.name, c.created_at, c.created_by_name FROM campaigns c
        WHERE c.org_id = ? AND c.retired_at IS NULL AND ${DRAFT("c")} AND NOT ${EMAIL_ONLY("c")}
          AND COALESCE(c.subject, '') = '' AND c.is_sample IS NOT TRUE
        ORDER BY c.created_at DESC LIMIT 200`, [orgId]);
    const counts = await giftCounts(query, orgId, rows.map(r => r.id));
    res.json({
      drafts: rows.map(r => ({ id: r.id, name: r.name, createdAt: r.created_at, createdBy: r.created_by_name || null, gifts: counts.get(r.id) || 0 })),
      sentence: "A draft is a campaign with no goal yet, often one made from Add a gift. Finish it by giving it a goal, merge it into the campaign it meant, or delete it.",
    });
  }));

  app.get("/campaign-tidy/duplicates", requireAuth, wrap(async (req, res) => {
    const orgId = req.user.orgId;
    const rows = await query(
      `SELECT c.id, c.name, c.created_at, ${DRAFT("c")} AS draft, ${KEY_SQL("c.name")} AS k FROM campaigns c
        WHERE c.org_id = ? AND c.retired_at IS NULL AND NOT ${EMAIL_ONLY("c")}
          AND ${KEY_SQL("c.name")} IN (SELECT ${KEY_SQL("x.name")} FROM campaigns x WHERE x.org_id = ? AND x.retired_at IS NULL GROUP BY 1 HAVING COUNT(*) > 1)
        ORDER BY k, draft, c.created_at`, [orgId, orgId]);
    const counts = await giftCounts(query, orgId, rows.map(r => r.id));
    const groups = new Map();
    for (const r of rows) (groups.get(r.k) || groups.set(r.k, []).get(r.k)).push({ id: r.id, name: r.name, draft: !!r.draft, createdAt: r.created_at, gifts: counts.get(r.id) || 0 });
    res.json({ groups: [...groups.values()].map(list => ({ keep: list[0].id, campaigns: list })) });
  }));

  app.post("/campaign-tidy/merge", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
    const keepId = String(req.body?.keepId || "");
    const mergeIds = Array.isArray(req.body?.mergeIds) ? req.body.mergeIds : [];
    const r = await mergeCampaigns({ query, withTransaction, queryTx, runTx }, req.user.orgId, keepId, mergeIds, who(req));
    if (r.status === 200 && req.audit) {
      req.audit.entity("campaign", r.body.keep.id, r.body.keep.name);
      req.audit.action(`merged ${r.body.merged.map(c => c.name).join(", ")} into ${r.body.keep.name}`);
      req.audit.after({ mergeId: r.body.mergeId, moved: r.body.moved });
    }
    res.status(r.status).json(r.body);
  }));

  app.post("/campaign-tidy/merge/:id/undo", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
    const orgId = req.user.orgId;
    const [m] = await query("SELECT * FROM campaign_merges WHERE id = ? AND org_id = ?", [req.params.id, orgId]);
    if (!m) return res.status(404).json({ error: "not_found", sentence: "That merge is not on file." });
    const before = { error: "already_undone", sentence: "That merge was already undone." };
    if (m.undone_at) return res.status(409).json(before);
    let since;
    try { since = await again(() => withTransaction(client => undoInTx(client, orgId, m, who(req), { queryTx, runTx }))); }
    catch (e) { if (e.code === "MERGED_ON") return res.status(409).json({ error: "merged_on", sentence: e.sentence }); throw e; }
    if (!since) return res.status(409).json(before);
    if (req.audit) { req.audit.entity("campaign", m.keep_id, "a campaign"); req.audit.action("undid a campaign merge"); }
    res.json({ ok: true, sentence: !since.length ? "The merge is undone: every row is back on its own campaign."
      : `The merge is undone. ${PLACES.list(since.map(([n, words]) => PLACES.plural(n, words)))} ${since.reduce((a, [n]) => a + n, 0) === 1 ? "has changed since, so it stays as it is" : "have changed since, so they stay as they are"}.` });
  }));
}

module.exports = { routers, mount, mergeCampaigns, campaignKey, KEY_SQL, EMAIL_ONLY, DRAFT, REFS };
