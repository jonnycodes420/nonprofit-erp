// server/money/campaignByName.js · FIX-124. WHICH CAMPAIGN A NAME MEANS, AND THE GIFTS THAT ONLY SAY ONE.
//
// A gift says its campaign by ID, or only in words ("Winter Warmth"), and the words don't change when the campaign's name does.
// So a gift is given the ID where it is saved, by the one lookup here, and one that still has only the words is given it before
// the campaign is renamed, merged or removed. campaignMatch.js says which gifts count; nothing here adds up a total of its own.
//
//   campaignKey, KEY_SQL           one name: capitals and spacing don't matter
//   EMAIL_ONLY, TAKES_GIFTS               SQL: a campaign that is only an email; one that can be given to now
//   campaignNamed(query, org, s)   { id } the campaign that name means, { id: null }, or { id: null, many } when two do: nobody guesses
//   resolver(query, org)           the same for a whole file: name -> id or null, every campaign read once
//   tie(io, org, id, name, how)    gives `id` to the gifts that only say exactly `name`. Answers { ids, left }
//   renamed(io, org, id, now, change)  both halves of a rename, either side of `change`. Answers { result, tied, sentence }
//   made(io, org, id, name)        a campaign was just made: the gifts already given to that name are its own
//
//   giftsIn, hasGifts              how many gifts are this campaign's at all, its dates aside: what Remove and Delete ask
//   holdMerging, mergeGifts, unmergeGifts   a merge's gifts, and its Undo
//   tieEvent(io, org, event, name) the same for an event about to be renamed
//
// A live campaign comes before a retired one and before one that is only an email. A name whose campaign was merged away is the one
// it was merged into, unless a live one has the name now.
// `tie` takes exactly the name, no looser: those are the gifts the total counts already, so no total moves. It writes the ID and
// nothing else. The words stay, because the move-over sheet she signed reads them, and nothing is drafted, started or sent.
"use strict";
const { CAMPAIGN } = require("../shared/followMerges");
const { CAMPAIGN_GIFT_MATCH, CAMPAIGN_GIFT_OWN, IN_ITS_DATES, itsDates } = require("./campaignMatch");
const SUMS = require("../../shared/numbers/campaignGifts");
const { formatCents } = require("./cents");

const campaignKey = name => String(name || "").toLowerCase().replace(/\s+/g, " ").trim();
const KEY_SQL = c => `LOWER(BTRIM(REGEXP_REPLACE(${c}, '\\s+', ' ', 'g')))`;
// A campaign that is only an email (Communications): it was sent or is going, and it has no goal.
const EMAIL_ONLY = c => `(COALESCE(${c}.goal_amount, 0) <= 0 AND COALESCE(${c}.status, '') IN ('sent', 'sending', 'scheduled'))`;
const TAKES_GIFTS = c => `(${c}.retired_at IS NULL AND NOT ${EMAIL_ONLY(c)})`;

const ROWS = `SELECT c.id, c.name, c.retired_at IS NOT NULL AS retired, ${TAKES_GIFTS("c")} AS live FROM ${CAMPAIGN.things} c WHERE c.org_id = ?`;
const mergedAway = (query, orgId, rows) => (rows.some(r => r.retired) ? require("../core/keptFund").awayMap(query, orgId) : new Map());

function choose(rows, away) {
  const live = rows.filter(r => r.live), merged = rows.filter(r => r.retired && away.has(r.id));
  const from = live.length ? live : merged.length ? merged : rows, ids = [...new Set(from.map(r => away.get(r.id) || r.id))];
  return ids.length === 1 ? { id: ids[0] } : { id: null, many: ids.length > 1 };
}

async function campaignNamed(query, orgId, text) {
  const key = campaignKey(text);
  if (!key) return { id: null };
  const rows = (await query(`${ROWS} AND (${KEY_SQL("c.name")} = ? OR c.name = ?)`, [orgId, key, String(text)])).filter(r => campaignKey(r.name) === key);
  return choose(rows, await mergedAway(query, orgId, rows));
}
async function resolver(query, orgId) {
  const rows = await query(ROWS, [orgId]), away = await mergedAway(query, orgId, rows), by = new Map();
  for (const r of rows) { const k = campaignKey(r.name); if (k) (by.get(k) || by.set(k, []).get(k)).push(r); }
  const nameOf = new Map(rows.map(r => [r.id, r.name])), idOf = text => { const own = by.get(campaignKey(text)); return own ? choose(own, away).id : null; };
  // What the gift says: the file's own word, or the kept campaign's name where the word is a merged one's. A gift never names two campaigns.
  idOf.says = text => { const id = idOf(text); return id && !by.get(campaignKey(text)).some(r => r.id === id) ? nameOf.get(id) : text; };
  return idOf;
}

// io = { query, run } on the caller's transaction. `how.unless`: SQL for a campaign `o` of that very name whose gifts these stay.
const ONLY_SAYS = "g.org_id = ? AND g.campaign_id IS NULL AND g.campaign = ?";
async function tie({ query, run }, orgId, id, name, { unless = TAKES_GIFTS("o") } = {}) {
  if (!name) return { ids: [] };
  const [other] = await query(`SELECT 1 FROM ${CAMPAIGN.things} o WHERE o.org_id = ? AND o.name = ? AND o.id <> ? AND ${unless} LIMIT 1`, [orgId, name, id]);
  if (other) return { ids: [], left: await counted(query, orgId, id, name) };
  // All of them held first, by id, as a merge holds them: each one written also touches its person.
  const ids = (await query(`SELECT g.id FROM gifts g WHERE ${ONLY_SAYS} ORDER BY g.id FOR UPDATE`, [orgId, name])).map(r => r.id);
  if (!ids.length) return { ids };
  await run("UPDATE gifts SET campaign_id = ? WHERE org_id = ? AND id = ANY(?::text[]) AND campaign_id IS NULL", [id, orgId, ids]);
  await refundsWith(run, orgId, ids);   // one saved while these were waited for
  await inBooks(run, orgId, ids, null, { id });
  // A group kept by campaign may gain them, and they did nothing today: no journey starts for it (fundPlaces.js).
  await require("../core/fundPlaces").freshLines(null, orgId, { runTx: (_, s, p) => run(s, p) }, [id]);
  return { ids };
}
// One that went to QuickBooks already isn't a changed gift for it, and is never sent again.
// Money keeps what went, and registers here (server/qbo/changed.js, by server/boot/signalReaders.js).
const KEEPERS = [], whenTied = fn => { KEEPERS.push(fn); };
const inBooks = async (run, orgId, ids, from, to) => { if (ids.length) for (const told of KEEPERS) await told(run, orgId, ids, from, to); };
// How many gifts, and how much, count toward the campaign: the ones that only say `name`, or the ones in `ids`.
async function counted(query, orgId, id, name, ids = null) {
  const which = ids ? "g.id = ANY(?::text[])" : "g.campaign_id IS NULL AND g.campaign = ?";
  const [r] = await query(SUMS.THESE(CAMPAIGN.things, which, CAMPAIGN_GIFT_MATCH("g", "c")), [id, orgId, ids || name]);
  return { n: r.n, cents: +r.cents };
}
// The same when there may be no gift among them: only a refund (the sum is below $0), or a gift refunded since.
const rowWords = (r, one, many) => { const c = +r.cents; return r.n ? sumWords({ n: r.n, cents: c }, one, many) : `${r.rows} ${c < 0 ? "refund" : "refunded gift"}${r.rows === 1 ? "" : "s"} (${formatCents(Math.abs(c))}) ${r.rows === 1 ? one : many}`; };
const sumWords = (c, one, many) => `${c.n === 1 ? "1 gift" : `${c.n} gifts`} (${formatCents(c.cents)}) ${c.n === 1 ? one : many}`;

// Another campaign that isn't only an email has the name, live or put away: its gifts count toward both today, and go on doing so.
const ANY_OTHER = `NOT ${EMAIL_ONLY("o")}`;
async function renamed(io, orgId, id, now, change) {
  // Its row first, as a merge takes it. By its key only, so a gift being saved to it doesn't wait.
  const [at] = now ? await io.query(`SELECT name FROM ${CAMPAIGN.things} WHERE id = ? AND org_id = ? FOR NO KEY UPDATE`, [id, orgId]) : [], was = at && at.name;
  if (!at || was === now) return { result: await change(), tied: 0, sentence: null };
  const old = await tie(io, orgId, id, was), result = await change();
  const [c] = await io.query(`SELECT ${TAKES_GIFTS("c")} AS live FROM ${CAMPAIGN.things} c WHERE c.id = ? AND c.org_id = ?`, [id, orgId]);
  const said = c && c.live ? await tie(io, orgId, id, now, { unless: ANY_OTHER }) : { ids: [] }, out = [];
  if (old.left && old.left.n) out.push(`${sumWords(old.left, `that only says ${was} stays`, `that only say ${was} stay`)} with the other campaign called ${was}.`);
  const more = said.ids.length ? await counted(io.query, orgId, id, null, said.ids) : { n: 0 };
  if (more.n) out.push(`${sumWords(more, `that already said ${now} now counts`, `that already said ${now} now count`)} toward it.`);
  return { result, tied: old.ids.length + said.ids.length, sentence: out.join(" ") || null };
}
// Never for an email: a gift that says "Year-end" belongs to the goal, not to the newsletter called Year-end.
const made = (io, orgId, id, name) => tie(io, orgId, id, name, { unless: ANY_OTHER });

// Any gift at all that is this campaign's, inside its dates or not: it is never deleted.
const giftsIn = async (query, orgId, id) => (await query(SUMS.ANY_OF(CAMPAIGN.things, CAMPAIGN_GIFT_OWN("g", "c")), [id, orgId]))[0].n;
const hasGifts = async (query, orgId, id) => (await giftsIn(query, orgId, id)) > 0;

// The one audit row of a rename carries how many gifts were given the ID, beside the campaign as it is now.
const forLog = r => (r ? { ...(r.tied ? { gifts_tied: r.tied } : {}), ...(r.sentence ? { gifts_note: r.sentence } : {}) } : {});
async function onAudit(req, query, id, r) {
  if (!req.audit || !r || !(r.tied || r.sentence)) return;
  const [row] = await query(`SELECT * FROM ${CAMPAIGN.things} WHERE id = ? AND org_id = ?`, [id, req.user.orgId]);
  if (row) req.audit.after({ ...row, ...forLog(r) });
}

// A gift's refunds count where the gift does. `from`: only the ones on that campaign, for an Undo.
const refundsWith = (run, orgId, giftIds, from = null) => run(`UPDATE gifts r SET campaign_id = g.campaign_id, campaign = g.campaign FROM gifts g
   WHERE r.org_id = ? AND r.refund_of = ANY(?::text[]) AND g.id = r.refund_of AND g.org_id = r.org_id AND (?::text IS NULL OR (r.campaign_id = ? AND g.campaign_id IS DISTINCT FROM r.campaign_id))
     AND (r.campaign_id IS DISTINCT FROM g.campaign_id OR r.campaign IS DISTINCT FROM g.campaign)`, [orgId, giftIds, from, from]);

// ── A merge of campaigns (server/outreach/campaignMerge.js) ─────────────────────────────────────────────────────
// Every gift it will write, held at once, by id: those with a merged campaign's ID, and those that only say its
// name: there is nothing to guess, unless a third campaign that can still be given to has that very name.
// -> { all: [id], split: { campaign id: [gift id] } by ID, named: the same by name, words: [[what it said, [gift id]]] }
async function holdMerging(q, { orgId, keepId, mergeIds, merged }) {
  const taken = (await q(`SELECT DISTINCT o.name FROM ${CAMPAIGN.things} o WHERE o.org_id = ? AND NOT (o.id = ANY(?::text[])) AND ${TAKES_GIFTS("o")}`, [orgId, [keepId, ...mergeIds]])).map(r => r.name);
  const says = new Map(merged.filter(c => c.name && !taken.includes(c.name)).map(c => [c.name, c.id]).reverse()), split = {}, named = {}, words = new Map();
  // An event's gifts that only say its name are given the event first: the merge writes over those words. As in eventSave.js, never a guess
  // between two events with one name.
  for (const e of await require("../core/eventName").byWords(q, orgId, merged.map(c => c.name)))
    await tieEvent({ query: q, run: q }, orgId, e.id, e.name);
  const held = await q(`SELECT id, campaign_id AS c, campaign AS says FROM gifts WHERE org_id = ? AND (campaign_id = ANY(?::text[]) OR (campaign_id IS NULL AND campaign = ANY(?::text[]))) ORDER BY id FOR UPDATE`,
    [orgId, mergeIds, [...says.keys()]]);
  for (const g of held) {
    const at = g.c ? split : named, c = g.c || says.get(g.says);
    (at[c] = at[c] || []).push(g.id);
    (words.get(g.says) || words.set(g.says, []).get(g.says)).push(g.id);
  }
  return { all: held.map(g => g.id), split, named, words: [...words] };
}
// A gift counts toward a campaign only inside its dates. One that counts toward a merged campaign today, and is dated outside the kept one's,
// would count toward neither: the sentence that says so, and the merge is not made. Null when every gift goes on counting.
async function lostToDates(query, orgId, keepId, mergeIds, ids) {
  const [k] = ids.length ? await query(`SELECT name, start_date, end_date FROM ${CAMPAIGN.things} WHERE id = ? AND org_id = ?`, [keepId, orgId]) : [];
  if (!k || (!k.start_date && !k.end_date)) return null;
  const counts = `g.id = ANY(?::text[]) AND EXISTS (SELECT 1 FROM ${CAMPAIGN.things} w WHERE w.org_id = g.org_id AND w.id = ANY(?::text[]) AND ${CAMPAIGN_GIFT_MATCH("g", "w")})`;
  const [r] = await query(SUMS.THESE(CAMPAIGN.things, counts, `NOT (${IN_ITS_DATES("g", "c")})`), [keepId, orgId, ids, mergeIds]);
  if (!r.n && !+r.cents) return null;
  const one = (r.n || r.rows) === 1, them = one ? "it" : "them";
  return `${k.name} ${itsDates(k)}, and ${rowWords(r, "is", "are")} dated outside that, so a merge would stop ${them} counting. Change the dates of ${k.name} to take ${them} in, then merge again. Nothing was changed.`;
}
// The other way round: what a merged campaign's own dates left out, and the kept one's take in. The merge says so. Asked before the gifts move.
async function newlyCounted(query, orgId, keep, mergeIds, ids) {
  if (!ids.length) return "";
  const left = `g.id = ANY(?::text[]) AND NOT EXISTS (SELECT 1 FROM ${CAMPAIGN.things} w WHERE w.org_id = g.org_id AND w.id = ANY(?::text[]) AND ${CAMPAIGN_GIFT_MATCH("g", "w")})`;
  const [r] = await query(SUMS.THESE(CAMPAIGN.things, left, IN_ITS_DATES("g", "c")), [keep.id, orgId, ids, mergeIds]);
  return r.n || +r.cents ? ` ${rowWords(r, "that earlier dates left out now counts", "that earlier dates left out now count")} toward "${keep.name}".` : "";
}
// The campaign's name travels with a gift that moved. One that was the kept campaign's already keeps its words.
async function mergeGifts(run, orgId, keep, { all, named }) {
  await run("UPDATE gifts SET campaign_id = ?, campaign = ? WHERE org_id = ? AND id = ANY(?::text[])", [keep.id, keep.name, orgId, all]);
  await inBooks(run, orgId, Object.values(named).flat(), null, keep);
}

// Undo, once the gifts with an ID are back (the merge's own list): the ones that only said a name, and every one's words, where the gift
// still says what the merge wrote. Answers the ids it took back and the ones that were moved since, which stay.
async function unmergeGifts({ query, run }, orgId, { keepId, ids, detail, later }) {
  const wrote = (detail.keep || {}).name || "", back = [], stayed = [];
  const said = new Map((detail.words || []).flatMap(([was, gifts]) => gifts.map(k => [k, was])));
  for (const c of detail.merged || []) {
    const mine = list => (list || []).filter(k => !later.has(k)), by = new Map();
    const only = mine((detail.named || {})[c.id]), keys = [...mine(((detail.split || {}).gifts || {})[c.id]), ...only];
    stayed.push(...((detail.named || {})[c.id] || []).filter(k => later.has(k)));
    if (!keys.length) continue;
    for (const x of only.length ? await query("SELECT id, campaign_id AS c FROM gifts WHERE org_id = ? AND id = ANY(?::text[])", [orgId, only]) : []) (x.c === keepId ? back : stayed).push(x.id);
    await run("UPDATE gifts SET campaign_id = ? WHERE org_id = ? AND id = ANY(?::text[]) AND campaign_id = ?", [c.id, orgId, only, keepId]);
    // One the merge didn't list (put back since, or a merge from before FIX-124): the campaign's name.
    for (const k of keys) { const was = said.has(k) ? said.get(k) : c.name; if (was !== wrote) (by.get(was) || by.set(was, []).get(was)).push(k); }
    for (const [was, ks] of by) await run("UPDATE gifts SET campaign = ? WHERE org_id = ? AND id = ANY(?::text[]) AND campaign_id = ? AND campaign = ?", [was, orgId, ks, c.id, wrote]);
    // Only words again, as it was, as long as those words still mean this campaign and no other. If not, it keeps the ID.
    await run(`UPDATE gifts g SET campaign_id = NULL FROM ${CAMPAIGN.things} c WHERE c.id = ? AND c.org_id = g.org_id AND g.org_id = ? AND g.id = ANY(?::text[]) AND g.campaign_id = c.id AND g.campaign = c.name AND c.name = ?
      AND NOT EXISTS (SELECT 1 FROM ${CAMPAIGN.things} o WHERE o.org_id = c.org_id AND o.id <> c.id AND o.name = c.name AND NOT (o.id = ANY(?::text[])))`, [c.id, orgId, only, c.name, [...(c.name === wrote ? [keepId] : []), ...ids]]);
    const now = only.length ? await query("SELECT id, campaign_id AS c FROM gifts WHERE org_id = ? AND id = ANY(?::text[])", [orgId, only]) : [];
    await refundsWith(run, orgId, keys, keepId);   // FIX-170: one made while the two were one
    for (const to of [null, c]) await inBooks(run, orgId, now.filter(x => x.c === (to && to.id)).map(x => x.id), { id: keepId }, to);
  }
  return { back, stayed };
}

// ── An event (server/events/eventSave.js) ───────────────────────────────────────────────────────────────────────
// A gift that only says an event's name counts for it while the event has that name (shared/numbers/events.js EVENT_GIFT_MATCH). Given the
// event before the name goes. Which campaign it counts toward doesn't change.
async function tieEvent({ query, run }, orgId, eventId, name) {
  const ids = (await query("SELECT id FROM gifts WHERE org_id = ? AND event_id IS NULL AND campaign = ? ORDER BY id FOR UPDATE", [orgId, name])).map(g => g.id);
  if (ids.length) await run("UPDATE gifts SET event_id = ? WHERE org_id = ? AND id = ANY(?::text[]) AND event_id IS NULL", [eventId, orgId, ids]);
}

module.exports = { campaignKey, KEY_SQL, EMAIL_ONLY, TAKES_GIFTS, campaignNamed, resolver, tie, renamed, made, giftsIn, hasGifts, forLog, onAudit, holdMerging, lostToDates, newlyCounted, mergeGifts, unmergeGifts, refundsWith, tieEvent, whenTied };
