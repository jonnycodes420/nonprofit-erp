// shared/numbers/mayAsk.js · HONEST-15 items 1 and 2. MAY THIS PERSON BE ASKED TODAY?
//
// Home asked a donor for a second gift 15 days after the first while the same page said the first gift was
// still waiting for a thank-you. Every asking move had its own rule for who it took, and none read whether
// the person had been thanked. One answer now, read by every move, card, briefing and draft that asks:
//
//   "check"   HONEST-16: a gift of theirs was saved through "Save anyway?" and nobody has confirmed its amount
//             (giftCheck.js). Nothing asks, and nothing thanks them for an amount that may be a slip of the keys.
//   "thank"   a gift of theirs waits to be thanked (thankBacklog.js WAITING, the number Home and the
//             Acknowledgments page count). The thank-you is their move, and nothing asks.
//   "coming"  FIX-92: a gift of theirs is on its way: saved with a day that hasn't come (scheduled.js SCHEDULED). It needs
//             no thank-you until its day, and nobody is asked for more while it is coming. A proposal's ask waits
//             (nextMove.js askHeld); a step a person wrote stands.
//   "marked"  FIX-159: they are marked do not ask for money. It is never "yet". "marked_home": somebody else in their household is.
//             The three above still come first, with the mark said beside them (FIX-290: heldFor's `marks`, holdWords.js), and a pledge is still collected: asking for a promise to be kept isn't an ask.
//   "wait"    a first-time donor (one gift, nothing stated from before Steward), thanked, whose first gift
//             is under SECOND_ASK_DAYS old. One short note on what the gift did, and no ask.
//   "asked"   FIX-85: an ask is on record inside the last SECOND_ASK_DAYS (ASKS below). Nothing asks again until those
//             days are up; a pledge still collects, and a step or a proposal a person wrote still leads.
//   null      they may be asked.
//
// OWED is the gift that holds the ask: one WAITING counts (dated since the org started with Steward), or one from
// before that day with a thank-you draft open (FIX-63: kept in "From before you used Steward" until it is sent or cleared), because then Steward itself is asking for it. Other older
// gifts are history: Home and Acknowledgments wait for no thanks for them, and neither does this.
// The profile's "thank them" line (server/insights/afterMove.js) reads OWED too, so it never stands beside an ask.
//
// The answer is the household's: a couple is asked together, so one member's unthanked gift holds the ask.
// The year-end appeal that goes to everyone is a campaign, not a personal move, and does not read this.
//
// askHold is pure: the caller passes the org's own today. heldFor, holdsFor and owedFor below are the reads.
"use strict";
const { lazy } = require("../../server/shared/lazy");   // FIX-304: each is looked up once, when it is first needed
const thankBacklog = lazy(() => require("./thankBacklog"));
const orgTime = lazy(() => require("./orgTime"));
const scheduled = lazy(() => require("./scheduled"));
const money = lazy(() => require("./money"));
const giftCount = lazy(() => require("./giftCount"));
const giftCheck = lazy(() => require("./giftCheck"));
const stewardStart = lazy(() => require("./stewardStart"));
const W = require("./holdWords"), { SECOND_ASK_DAYS, HOLD_WORDS } = W;   // FIX-290: every sentence about a held person

const dayNo = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || "")); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 : null; };

// person: { unconfirmed: n gifts whose amount nobody confirmed, waiting: n gifts not yet thanked, gifts: n gifts counted, firstGift: "YYYY-MM-DD", coming: the day of the
// soonest gift on its way, or null, stated: true when a file stated giving from before Steward, lastAsk: "YYYY-MM-DD" of the newest ask on record,
// marked: they are marked do not ask for money, markedHome: somebody in their household is }
function askHold(person, today) {
  const p = person || {};
  if (Number(p.unconfirmed) > 0) return "check";
  if (Number(p.waiting) > 0) return "thank";
  if (p.coming) return "coming";
  if (p.marked) return "marked";
  if (p.markedHome) return "marked_home";
  const first = dayNo(p.firstGift), now = dayNo(today);
  if (Number(p.gifts) === 1 && !p.stated && first != null && now != null && now - first < SECOND_ASK_DAYS) return "wait";
  const asked = dayNo(p.lastAsk);
  if (asked != null && now != null && now >= asked && now - asked < SECOND_ASK_DAYS) return "asked";
  return null;
}
const isMarked = hold => hold === "marked" || hold === "marked_home" || hold === "quiet";
const mayAsk = (person, today) => askHold(person, today) === null;

// The step for somebody marked, wherever a step is suggested, and why nothing asks.
const MARKED_STEP = "share some news or thank them";
const markedWhy = hold => (hold === "quiet" ? HOLD_WORDS.quiet : hold === "marked_home" ? "Someone in their household is marked do not ask for money, so Steward suggests no ask." : "They are marked do not ask for money, so Steward suggests no ask.");
// The impact note's reason, said on the move and on the profile's Next line.
// FIX-85: it doesn't say "thanked": a gift from before the org started with Steward waits for no thanks and may have none on record.
const NOTE_WHY = `Their first gift is under ${SECOND_ASK_DAYS} days old. One short note on what it did keeps them close; the ask for a second gift comes after ${SECOND_ASK_DAYS} days.`;
// engagement.suggestedAsk's shape, so every screen that shows an ask can show this instead.
const noAskYet = (hold, mark = null) => ({ askCents: null, noAsk: true, hold, mark, sentence: W.holdWords(hold, mark), monthly: false });

// ── THE ONE READ ───────────────────────────────────────────────────────────
// SQL: gift `g` of person `d` is owed a thank-you. Two bound values: the start day (WAITING's `since`), then the org id.
function OWED(g = "g", d = "d") {
  const { WAITING, DRAFTED_IDS, EVER } = thankBacklog();
  return `(${WAITING(g, d)} OR (${g}.id IN (${DRAFTED_IDS}) AND ${WAITING(g, d, `'${EVER}'`)}))`;
}

// SQL: every ask on record, as (id: the donor, on_day). An ask logged on the person, a proposal that reached Asked (its line
// on the timeline, server/majorGifts/plans.js logProposalLine, carries the org's day it moved), and a proposal made at
// Asked. Two bound values, the org id twice. Nothing dated ahead is an ask yet; askHold compares the days.
const ASKS = `(SELECT i.donor_id AS id, LEFT(i.date::text, 10) AS on_day FROM interactions i
     WHERE i.org_id = ? AND i.is_sample IS NOT TRUE
       AND (i.type IN ('ask','solicitation') OR (i.type = 'proposal' AND (i.note LIKE 'Proposal opened:%, Asked' OR i.note LIKE 'Proposal % → Asked:%')))
   UNION ALL
   ${require("./pipeline").ASKED_PROPOSALS})`;
// donorId -> the day of their newest ask up to `today`, for every person in the org who has one (the worker's build).
async function lastAsks(query, orgId, today) {
  const rows = await query(`SELECT a.id, MAX(a.on_day) AS on_day FROM ${ASKS} a WHERE a.on_day <= ? GROUP BY a.id`, [orgId, orgId, today]);
  return new Map(rows.map(r => [r.id, r.on_day]));
}

// Why nobody is suggesting another ask, with the day of the one on record: "An ask is on record from Dec 2, 2026. …"
async function askedWhy(query, orgId, ids, today) {
  const [r] = await query(`SELECT MAX(a.on_day) AS on_day FROM ${ASKS} a WHERE a.on_day <= ? AND a.id = ANY(?::text[])`, [orgId, orgId, String(today).slice(0, 10), ids]);
  const day = r && r.on_day, say = d => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  if (!day) return HOLD_WORDS.asked;
  return `An ask is on record from ${say(day)}. Follow up on that one; Steward suggests no new ask before ${say(orgTime().addDays(day, SECOND_ASK_DAYS))}.`;
}

// FIX-92 item 3. SQL: gift `g` is on its way: kept money (money.js KEPT) whose day has not come.
const COMING_ON = (g = "g") => scheduled().RECEIVED_ON(g);
const COMING = (g = "g") => `(${money().KEPT(g)} AND ${scheduled().SCHEDULED(g)})`;
// donorId -> the day of their soonest gift on its way, for every person in the org who has one (the worker's build).
async function comingGifts(query, orgId) {
  const rows = await query(`SELECT g.donor_id AS id, MIN(${COMING_ON("g")}) AS on_day FROM gifts g
      WHERE g.org_id = ? AND COALESCE(g.is_sample, false) = false AND ${COMING("g")} GROUP BY g.donor_id`, [orgId]);
  return new Map(rows.map(r => [r.id, r.on_day]));
}

// donorId -> "check" | "thank" | "coming" | "marked" | "marked_home" | "wait" | "asked", for the people held today (a person who may be asked is not in the map).
// `since` is the day the org started with Steward (reportHooks.thanksSince): an imported gift from before it
// is history and waits for no thanks. A deceased member's gifts hold nobody.
// FIX-232: `apart` is a Set of people read on their own, not with their household, because whoever is looking may not see
// everybody in it (server/auth/portfolio.js). Their own reasons are said as ever. When only the household holds the ask it
// stays held as "quiet", which names no reason.
// FIX-290: the map carries `marks` (id -> "marked" | "marked_home"), the mark beside whatever the reason is. Read it with
// holdWords.js markOf. For somebody read on their own it is their own mark or none.
async function heldFor(query, orgId, donorIds, today, since, apart = null) {
  const home = await heldAs(query, orgId, donorIds, today, since, false);
  const ids = apart ? [...home.keys()].filter(id => apart.has(id)) : [];
  if (!ids.length) return home;
  const own = await heldAs(query, orgId, ids, today, since, true);
  for (const id of ids) { home.marks.delete(id); if (own.marks.has(id)) home.marks.set(id, own.marks.get(id)); }
  for (const id of ids) { const h = own.get(id); home.set(id, h && (h !== "asked" || home.get(id) === "asked") ? h : "quiet"); }
  return home;
}
async function heldAs(query, orgId, donorIds, today, since, alone) {
  const ids = [...new Set((donorIds || []).filter(Boolean).map(String))];
  const out = Object.assign(new Map(), { marks: new Map() });
  if (!ids.length) return out;
  const { COUNTED } = giftCount(), { UNCONFIRMED } = giftCheck();
  const rows = await query(
    `WITH asked AS (SELECT id, ${alone ? "NULL::text" : "NULLIF(household_id, '')"} AS hh FROM donors WHERE org_id = ? AND id = ANY(?::text[])),
          unit AS (SELECT a.id AS asked_id, d.id, d.deceased, d.imported_import_id, d.imported_total, d.do_not_solicit
                     FROM asked a JOIN donors d ON d.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL
                      AND (d.id = a.id OR (a.hh IS NOT NULL AND d.household_id = a.hh)))
     SELECT u.asked_id AS id,
            COUNT(g.id) FILTER (WHERE ${COUNTED("g")})::int AS gifts,
            COUNT(g.id) FILTER (WHERE u.deceased IS NOT TRUE AND ${OWED("g", "gd")})::int AS waiting,
            COUNT(g.id) FILTER (WHERE ${UNCONFIRMED("g")})::int AS unconfirmed,
            MIN(${COMING_ON("g")}) FILTER (WHERE ${COMING("g")}) AS coming,
            MIN(LEFT(g.date::text, 10)) FILTER (WHERE ${COUNTED("g")}) AS first,
            BOOL_OR(u.imported_import_id IS NOT NULL AND COALESCE(u.imported_total, 0) > 0) AS stated,
            BOOL_OR(u.do_not_solicit AND u.id = u.asked_id) AS marked, BOOL_OR(u.do_not_solicit) AS marked_home,
            MAX(k.on_day) AS last_ask
       FROM unit u
       LEFT JOIN (SELECT a.id, MAX(a.on_day) AS on_day FROM ${ASKS} a WHERE a.on_day <= ? AND a.id IN (SELECT id FROM unit) GROUP BY a.id) k ON k.id = u.id
       LEFT JOIN donors gd ON gd.id = u.id AND gd.org_id = ?
       LEFT JOIN gifts g ON g.donor_id = u.id AND g.org_id = gd.org_id AND COALESCE(g.is_sample, false) = false
      GROUP BY u.asked_id`, [orgId, ids, orgId, since, orgId, orgId, orgId, String(today).slice(0, 10), orgId]);
  for (const r of rows) {
    const h = askHold({ unconfirmed: r.unconfirmed, waiting: r.waiting, coming: r.coming, gifts: r.gifts, firstGift: r.first, stated: r.stated === true, lastAsk: r.last_ask, marked: r.marked === true, markedHome: r.marked_home === true }, today);
    if (h) out.set(r.id, h);
    if (h && (r.marked === true || r.marked_home === true)) out.marks.set(r.id, r.marked === true ? "marked" : "marked_home");
  }
  return out;
}

// ── WHO IS HELD RIGHT NOW ─────────────────────────────────────────────────
// The stored Insights answer can be minutes old. A thank-you marked or a gift that came in since then changes who may
// be asked, so every read that shows an ask checks the rows themselves, with the day the org started with Steward as
// the first day a gift waits for thanks (reportHooks.thanksSince, Home's own).
const sinceOf = (query, orgId) => stewardStart().stewardStartFor(query, orgId);   // reportHooks.thanksSince reads the same function
async function dayOf(query, orgId) {
  const [o] = await query("SELECT timezone FROM orgs WHERE id = ?", [orgId]);
  return orgTime().orgToday(o || {});   // ORG_TZ_SEAM_OK
}

// donorId -> why they are held (askHold above)
async function holdsFor(query, orgId, donorIds, today = null, apart = null) {
  const ids = [...new Set((donorIds || []).filter(Boolean))];
  if (!ids.length) return new Map();
  const [since, day] = await Promise.all([sinceOf(query, orgId), today || dayOf(query, orgId)]);
  return heldFor(query, orgId, ids, day, since, apart);
}

// donorId -> { hold, mark, since, gifts: [{ id, donorId, giver, greet, cents, given, date, mark: the giver's }] }: the same people, with the gifts that wait
// (the household's, newest first) for the words of the thank-you.
async function owedFor(query, orgId, donorIds, today = null, apart = null) {
  const held = await holdsFor(query, orgId, donorIds, today, apart);
  const since = await sinceOf(query, orgId);
  const out = new Map([...held].map(([id, hold]) => [id, { hold, mark: W.markOf(held, id), since, gifts: [] }]));   // gifts: only for "thank"
  const ids = [...held].filter(([, h]) => h === "thank").map(([id]) => id);
  if (!ids.length) return out;
  const { AMOUNT } = thankBacklog(), PW = require("../../server/core/propertyWords");   // FIX-301: `given`, what stock or goods are called
  const G = await import("../greeting.js");
  const rows = await query(
    `SELECT a.id AS asked_id, g.id, g.donor_id, d.name, d.kind, d.salutation, d.contact_name, d.spouse_name, d.email, d.do_not_solicit AS marked, LEFT(g.date::text, 10) AS date, ROUND(${AMOUNT("g")} * 100)::float8 AS cents, ${PW.PROPERTY("g")} AS property
       FROM donors a
       JOIN donors d ON d.org_id = a.org_id AND d.deceased IS NOT TRUE AND (d.id = a.id OR (NULLIF(a.household_id, '') IS NOT NULL AND d.household_id = a.household_id))
       JOIN gifts g ON g.donor_id = d.id AND g.org_id = d.org_id
      WHERE a.org_id = ? AND a.id = ANY(?::text[]) AND d.erased_at IS NULL AND ${OWED("g", "d")}
      ORDER BY g.date DESC, g.created_at DESC, g.id DESC`, [orgId, ids, since, orgId]);
  await require("../../server/core/livingSpouse").greetable(orgId, rows, { id: "donor_id" });   // FIX-302
  for (const r of rows) if (r.donor_id === r.asked_id || !(apart && apart.has(r.asked_id))) out.get(r.asked_id).gifts.push({ id: r.id, donorId: r.donor_id, giver: r.name, cents: r.cents, given: PW.named(r.property), date: r.date, mark: W.markOfGiver(out.get(r.asked_id).mark, r.donor_id === r.asked_id, r.marked === true),
    greet: G.greetingLine({ name: r.name, kind: r.kind, salutation: r.salutation, contactName: r.contact_name, spouseName: r.spouse_name }, { word: "Hi", punct: "" }) });
  for (const [id, o] of out) if (o.hold === "thank" && !o.gifts.length) out.delete(id);
  return out;
}

// donorId -> the id of that person's own newest gift owed a thank-you: the gift a thank-you step names.
async function newestOwed(query, orgId, donorIds) {
  const ids = [...new Set((donorIds || []).filter(Boolean))];
  if (!ids.length) return new Map();
  const rows = await query(
    `SELECT DISTINCT ON (g.donor_id) g.donor_id, g.id FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND g.donor_id = ANY(?::text[]) AND ${OWED("g", "d")}
      ORDER BY g.donor_id, g.date DESC, g.created_at DESC, g.id DESC`, [orgId, ids, await sinceOf(query, orgId), orgId]);
  return new Map(rows.map(r => [r.donor_id, r.id]));
}

// FIX-285. These people's gifts owed a thank-you, newest first: [{ id, donorId, date, at: when it was saved, cents after refunds, imported, renewal: a monthly plan's own charge }].
async function allOwed(query, orgId, donorIds) {
  const ids = [...new Set([].concat(donorIds || []).filter(Boolean))];
  if (!ids.length) return [];
  const { AMOUNT } = thankBacklog();
  return query(
    `SELECT g.id, g.donor_id AS "donorId", LEFT(g.date::text, 10) AS date, g.created_at::text AS at, ROUND(${AMOUNT("g")} * 100)::float8 AS cents, g.import_id IS NOT NULL AS imported, g.recurring_subscription_id IS NOT NULL AS renewal
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND g.donor_id = ANY(?::text[]) AND ${OWED("g", "d")} ORDER BY g.date DESC, g.created_at DESC, g.id DESC`, [orgId, ids, await sinceOf(query, orgId), orgId]);
}

// { cents: gift id -> what it is worth after refunds, since }, for every gift in the org that waits to be thanked (the worker's build).
async function waitingGifts(query, orgId) {
  const { AMOUNT } = thankBacklog(), since = await sinceOf(query, orgId);
  const rows = await query(
    `SELECT g.id, ROUND(${AMOUNT("g")} * 100)::float8 AS cents FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND COALESCE(g.is_sample, false) = false AND ${OWED("g", "d")}`, [orgId, since, orgId]);
  return { cents: new Map(rows.map(r => [r.id, r.cents])), since };
}

module.exports = { OWED, ASKS, COMING, comingGifts, lastAsks, askedWhy, newestOwed, allOwed, waitingGifts, SECOND_ASK_DAYS, askHold, mayAsk, isMarked, markedWhy, MARKED_STEP, noAskYet, HOLD_WORDS, NOTE_WHY, heldFor, holdsFor, owedFor };
