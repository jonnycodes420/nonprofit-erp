// shared/numbers/thankBacklog.js · NUMBERS-9 item 6 (W-1125-Finance-T7, third night). WAITING TO BE THANKED.
//
// The fleet read four answers to one question: the Report builder's Thanked = No (107 rows), Home's
// "gifts not yet thanked", the Acknowledgments backlog, and Home's thank-you card ("4 thank-yous
// ready", with no count of the gifts behind them). Each read thanks.js AWAITING, but each chose its own
// gifts and its own window: sample gifts in or out, a deleted person in or out, from the day the org
// started with Steward or the last 90 or 730 days. One definition now:
//
//   A gift is WAITING TO BE THANKED when it is a gift (above $0, not refunded in full, not a credit)
//   with no thank-you logged (thanks.js AWAITING), it is real (not sample data, from a person who is
//   not sample data and not deleted), it has a date, and that date is on or after the day the org
//   started with Steward (`since`, reportHooks.thanksSince: the first import, else the org's start;
//   anything older is history an import brought in).
//
// A draft does not take a gift out: a drafted thank-you still waits until it is marked sent. `drafted`
// says how many of the waiting gifts have a draft ready, so a screen that lists drafts can say how
// many of the gifts it is not showing.
//
// Screens that show part of the backlog say which part in their sentence: Acknowledgments' backlog is
// the waiting gifts older than her N days; Home's dashboard list is the largest five of the last 90
// days. The Report builder's Thanked = No is this rule over whatever dates the report picks.
"use strict";
const NO_FUND = require("../giftWords.js").NO_FUND_LABEL;   // FIX-90 item 4: a gift with no fund, in one word everywhere
const { AWAITING } = require("./thanks");
const { KEPT } = require("./giftCount");
// IMPORT-11: a gift dated after today (TRUTH-6, scheduled.js) waits for no thanks until its day:
// the rail read "No draft yet" for a gift that had not come in.
// NUMBERS-10: a gift dated after today with no scheduled_on (an older row, or one written straight to the
// table) waits for no thanks either, so Home's tile and the backlog report, which ends today, give one count.
const { DUE, ORG_TODAY } = require("./scheduled");
const { HELD, HELD_DRAFTS, IS_HELD } = require("./sameThanks");   // FIX-73: a copy of a gift on a second record of the same person gets no second thank-you

// SQL: gift `g` of person `d` is one the backlog looks at: real, its person on file, dated from `since` (a bound
// placeholder) to the org's today. FIX-94: the one copy of these tests, read by WAITING and by OWED below.
const IN_VIEW = (g, d, since) =>
  `${g}.is_sample IS NOT TRUE AND ${d}.is_sample IS NOT TRUE AND ${d}.deleted_at IS NULL AND ${d}.erased_at IS NULL
    AND ${g}.date IS NOT NULL AND ${g}.date >= ${since} AND ${g}.date <= ${ORG_TODAY(g)} AND ${DUE(g)}`;
// SQL: gift `g` of person `d` waits to be thanked; `since` is a bound placeholder for the start day.
const WAITING = (g = "g", d = "d", since = "?") => `(${AWAITING(g)} AND ${IN_VIEW(g, d, since)})`;
// SQL: gift `g` is owed a thank-you, given or not (FIX-94: shared/numbers/thankLine.js). Each one is THANKED or it is
// WAITING, never both and never neither, because AWAITING is KEPT and not THANKED.
const OWED = (g = "g", d = "d", since = "?") => `(${KEPT(g)} AND ${IN_VIEW(g, d, since)})`;

// MONEY-3 item 3 · WHAT A WAITING GIFT IS WORTH: the gift as it is now, after its refunds (refunds.js NET_AMOUNT).
// Fleet (8 to 9 Dec): "Acknowledgments header total is gross ($27,105.70) while every draft row nets." A draft
// thanks for what is left after a refund (MONEY-2 item 3), so the backlog's dollars, its rows and the figure that
// opens them read the same net amount. A gift refunded in full already waits for no thanks (thanks.js AWAITING).
const AMOUNT = (g = "g") => require("./refunds").NET_AMOUNT(g);

// SQL: an org's open drafts (not sent, not skipped), `where` naming the org: the one reading of the table for both forms below.
const drafts = where => `FROM thank_you_drafts td WHERE ${where}`;
const openDrafts = where => `${drafts(where)} AND td.sent_at IS NULL AND td.skipped_at IS NULL`;
// SQL: gift `g` has a thank-you draft ready.
const DRAFTED = (g = "g") =>
  `EXISTS (SELECT 1 ${openDrafts(`td.org_id = ${g}.org_id AND (td.gift_id = ${g}.id OR ${g}.id = ANY(td.also_gift_ids))`)})`;   // ONE-MOVE-1: a gift folded into the day's one draft is drafted

// SQL: the same gifts as one set, for `g.id IN (…)` over a whole org: one bound org id, read once, not once per gift (HONEST-15:
// 60,000 imported gifts and 500 drafts took 3.9 s the other way).
// FIX-126: each id once (DISTINCT over the rows of an inner read). The database guesses ten gifts for every draft, and past some
// thousands of drafts it thought the set too big to keep in memory and read it again for every gift: 20,000 drafts passed the
// 10 s limit with fresh statistics too.
const DRAFTED_IDS = `SELECT DISTINCT dg.id FROM (SELECT unnest(td.gift_id || td.also_gift_ids) AS id ${openDrafts("td.org_id = ?")}) dg`;

// IMPORT-14 item 5: a thank-you draft is READY when its gift still waits (WAITING of any date, EVER): a
// draft for a scheduled gift whose day has not come, a refunded gift, sample data or a thanked gift is not
// ready. Home's headline counted every open draft ("139 thank-yous ready") while its own detail line and
// the Reports backlog said 132 gifts: the extra seven were drafts for scheduled December gifts. The card's
// list and its headline both read this.
// FIX-126: `held` is how a second copy is found. Left out, by the row in hand (one person's drafts). A read about a whole
// organization opens with `WITH ${HELD_DRAFTS}` and passes IS_HELD(t, g) (sameThanks.js): the same answer, found in one pass.
// SQL: the rest of that rule, for a draft set aside or not (server/outreach/skippedThanks.js SKIPPED).
const UNSENT = (t = "td", g = "g", d = "d", held = HELD(t, g, d)) =>
  `(${t}.sent_at IS NULL AND ${d}.deceased IS NOT TRUE AND ${d}.do_not_contact IS NOT TRUE AND ${WAITING(g, d, "'0001-01-01'")}
    AND NOT ${held})`;   // FIX-73: nor a draft to someone marked do not contact, nor a second one for the same gift
const OPEN_DRAFT = (t = "td", g = "g", d = "d", held = HELD(t, g, d)) => `(${t}.skipped_at IS NULL AND ${UNSENT(t, g, d, held)})`;

// FIX-63 item 5: ready also means the gift is dated on or after the day the org started with Steward (`since`, a bound
// placeholder after the gift's own): nobody owes a thank-you today for a gift from 2016. BEFORE is the rest of the open
// drafts, kept in a section of their own (server/outreach/beforeSteward.js).
const READY = (t = "td", g = "g", d = "d", held = HELD(t, g, d)) => `(${OPEN_DRAFT(t, g, d, held)} AND ${g}.date >= ?)`;
const BEFORE = (t = "td", g = "g", d = "d", held = HELD(t, g, d)) => `(${OPEN_DRAFT(t, g, d, held)} AND ${g}.date < ?)`;

// SQL: every draft with its gift and its person.
const DRAFTS_OF = () => `FROM thank_you_drafts td ${OF_DRAFT("td", "g", "d")}`;
// FIX-86 item 1: `before` is the gifts named by the drafts kept under "From before you used Steward" (BEFORE), as { n, cents }.
// They are never part of `n` (a ten-year-old gift never leads the queue), and no screen may say everyone is thanked while
// they wait: beforeWords is the one sentence for them.
const beforeGifts = (and = "", held = HELD("td", "g", "d")) => `SELECT DISTINCT n.id, ROUND(${AMOUNT("n")} * 100)::bigint AS cents
      ${DRAFTS_OF()} ${NAMED("td", "n", "d")} WHERE td.org_id = ? AND ${BEFORE("td", "g", "d", held)} ${and}`;
// { n, cents, drafted, ready, since } for one org: THE QUEUE'S GIFTS AND DOLLARS. The thank-you list's headline and sentence,
// Home's rail, the Dashboard tile and Atlas all read this (FIX-70 item 2); none of them adds up the drafts it shows. `ready` is the drafts READY (the headline's number).
async function backlog(query, orgId, since) {
  const [r] = await query(
    `WITH ${HELD_DRAFTS}
     SELECT COUNT(*)::int AS n, COALESCE(SUM(ROUND(${AMOUNT("g")} * 100)), 0)::bigint AS cents,
            COUNT(*) FILTER (WHERE g.id IN (${DRAFTED_IDS}) AND d.do_not_contact IS NOT TRUE)::int AS drafted,
            COUNT(*) FILTER (WHERE d.do_not_contact IS TRUE)::int AS dnc,
            (SELECT COUNT(*)::int ${DRAFTS_OF()}
              WHERE td.org_id = ? AND ${READY("td", "g", "d", IS_HELD("td", "g"))}) AS ready,
            (SELECT COUNT(DISTINCT n.id)::int ${DRAFTS_OF()} ${NAMED("td", "n", "d")}
              WHERE td.org_id = ? AND td.sent_at IS NULL AND td.skipped_at IS NULL AND ${WAITING("n", "d")}
                AND d.do_not_contact IS NOT TRUE AND ${IS_HELD("td", "g")}) AS held,
            (SELECT json_build_object('n', COUNT(*), 'cents', COALESCE(SUM(b.cents), 0)) FROM (${beforeGifts("", IS_HELD("td", "g"))}) b) AS before
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND ${WAITING("g", "d")}`, [orgId, orgId, orgId, since, orgId, since, orgId, since, orgId, since]);
  // FIX-73: the gifts no draft is listed for and none will be: a copy on a look-alike record, or from someone marked do not contact
  const held = Number(r && r.held) || 0, aside = held + (Number(r && r.dnc) || 0);
  return { n: Number(r && r.n) || 0, cents: Number(r && r.cents) || 0, drafted: Math.max(0, (Number(r && r.drafted) || 0) - held), ready: Number(r && r.ready) || 0, aside, since,
    before: { n: Number(r && r.before && r.before.n) || 0, cents: Number(r && r.before && r.before.cents) || 0 } };
}

// How many gifts wait, of the people one person may see: `visible` is server/auth/portfolio.js visibleSql over "d" (FIX-232).
async function waitingCount(query, orgId, since, visible) {
  const [r] = await query(`SELECT COUNT(*)::int AS n FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id WHERE g.org_id = ? AND ${WAITING("g", "d")}${visible.sql}`, [orgId, since, ...visible.args]);
  return Number(r.n) || 0;
}

// Acknowledgments' backlog: the waiting gifts dated on or before `cutoff` (her N days), oldest first,
// the first 500 listed, and how many there are in all.
async function waitingOlderThan(query, orgId, since, cutoff) {
  const rows = await query(
    `SELECT g.id, ${AMOUNT("g")} AS amount, g.date, g.donor_id, d.name, d.address, d.city, d.state, d.zip, d.deceased, d.do_not_contact, d.do_not_mail, d.address_unmailable, f.name AS fund
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
       LEFT JOIN fin_funds f ON f.id = g.fund_id
      WHERE g.org_id = ? AND ${WAITING("g", "d")} AND g.date <= ?
      ORDER BY g.date ASC, d.name LIMIT 500`, [orgId, since, cutoff]);
  const older = rows.length < 500 ? rows.length : (await query(
    `SELECT COUNT(*)::int AS n FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND ${WAITING("g", "d")} AND g.date <= ?`, [orgId, since, cutoff]))[0].n;
  return { rows, older };
}

// POLISH-14 item 6: the Acknowledgment backlog report's page: the waiting gifts dated from..to,
// oldest first, `limit` of them from `offset` (no limit: the whole range, for its CSV and PDF).
async function waitingBetween(query, orgId, from, to, { limit = null, offset = 0 } = {}) {
  return query(
    `SELECT g.id, ${AMOUNT("g")} AS amount, g.date, g.donor_id, d.name, f.name AS fund, g.anonymous
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
       LEFT JOIN fin_funds f ON f.id = g.fund_id AND f.org_id = g.org_id
      WHERE g.org_id = ? AND ${WAITING("g", "d")} AND g.date <= ?
      ORDER BY g.date ASC, d.name, g.id${limit ? ` LIMIT ${Number(limit) | 0} OFFSET ${Math.max(0, Number(offset) | 0)}` : ""}`, [orgId, from, to]);
}

// ATLAS-28 item 2: the people whose gifts wait, the most money waiting first (atStake.js's order for a thank-you: the gifts
// that wait, never the year), then the gift that has waited longest. [{ donorId, name, gifts, cents, oldest, drafted }]
async function waitingPeople(query, orgId, since, limit = 50) {
  const rows = await query(
    `SELECT d.id, d.name, COUNT(*)::int AS gifts, SUM(ROUND(${AMOUNT("g")} * 100))::bigint AS cents, MIN(LEFT(g.date, 10)) AS oldest, BOOL_AND(${DRAFTED("g")}) AS drafted
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND ${WAITING("g", "d")} AND d.deceased IS NOT TRUE AND d.do_not_contact IS NOT TRUE
      GROUP BY d.id, d.name ORDER BY cents DESC, oldest, d.name, d.id LIMIT ?`, [orgId, since, Math.max(1, Math.min(500, Number(limit) || 50))]);
  return rows.map(r => ({ donorId: r.id, name: r.name, gifts: Number(r.gifts), cents: Number(r.cents), oldest: r.oldest, drafted: r.drafted === true }));
}

// NUMBERS-10 item 2: the earliest day WAITING's `since` can take, for "older than the window" (figureSources
// `unthanked-before`): a waiting gift of any date, before the window's first day.
const EVER = "0001-01-01";

// NUMBERS-10 item 2: the rows of "Older than the window" (figure source `unthanked-before`,
// server/outreach/thanksSources.js): waiting gifts of any date before the window's first day.
const OLDER_ROWS = (orgId, before) => ({
  sql: `SELECT g.id, 'gift' AS type, g.donor_id, d.name, g.date, ROUND(${AMOUNT("g")}::numeric, 2) AS amount, NULL::text AS detail
          FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
         WHERE g.org_id = ? AND ${WAITING("g", "d")} AND g.date < ?`,
  args: [orgId, EVER, before],
});

// SQL: the gifts draft `t` was written for, as `w`, each read by its own id. (As `id = ANY(…)` beside the org, Postgres read
// the org's whole index for every draft: 2,000 drafts over 90,000 gifts took 10 s; by id it is under 0.2 s. FIX-126 item 3: and the id is looked up before the org is checked: with no statistics yet, in an
// import's first seconds, Postgres picked the org of the two and read all its gifts for every draft.)
const GIFTS_OF = (t, w) => `unnest(${t}.gift_id || ${t}.also_gift_ids) AS one(id) JOIN LATERAL (SELECT y.* FROM gifts y WHERE y.id = one.id OFFSET 0) ${w} ON ${w}.org_id = ${t}.org_id`;
// SQL: the person and the gift behind draft `t`, for a query over thank_you_drafts that asks READY, BEFORE or OPEN_DRAFT.
// FIX-70 item 2: a draft can thank for a day's several gifts, and its first may be thanked another way while the others still
// wait. The gift read is therefore the draft's newest one still WAITING (its own first on a tie), never simply its first: the
// draft left the list with $40 still unthanked, so the list's dollars fell short of the backlog's. None waiting: no row.
// FIX-126 item 3: the person is read by id too, then the org checked, for the reason GIFTS_OF gives.
const OF_DRAFT = (t = "t", g = "g", d = "d") => `JOIN LATERAL (SELECT y.* FROM donors y WHERE y.id = ${t}.donor_id OFFSET 0) ${d} ON ${d}.org_id = ${t}.org_id
  JOIN LATERAL (SELECT w.* FROM ${GIFTS_OF(t, "w")} WHERE ${WAITING("w", d, `'${EVER}'`)}
                 ORDER BY LEFT(w.date, 10) DESC, (w.id = ${t}.gift_id) DESC, w.created_at, w.id LIMIT 1) ${g} ON true`;

// SQL: gift `n`, each gift draft `t` still thanks for (beside OF_DRAFT): never one refunded or thanked another way.
const NAMED = (t = "t", n = "n", d = "d") => `JOIN LATERAL (SELECT w.* FROM ${GIFTS_OF(t, "w")} WHERE ${WAITING("w", d, `'${EVER}'`)}) ${n} ON true`;

// FIX-63 item 4: of these gift ids, the ones that still wait for thanks since `since`, newest first, each with what a
// letter needs to name it (server/outreach/handlers/mergedThanks.js).
async function giftsToThank(query, orgId, ids, since) {
  const PW = require("../../server/core/propertyWords");   // FIX-301: `given`, what stock or goods are called, or null for money
  const rows = await query(
    `SELECT g.id, ROUND(${AMOUNT("g")} * 100)::bigint AS cents, ${PW.PROPERTY("g")} AS property, LEFT(g.date, 10) AS day, g.fund_id, f.name AS fund, NULLIF(TRIM(f.public_name), '') AS fund_public,
            d.name, d.kind, d.salutation, d.spouse_name, g.donor_id, o.name AS org_name, o.voice_samples
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id AND d.erased_at IS NULL JOIN orgs o ON o.id = g.org_id LEFT JOIN fin_funds f ON f.id = g.fund_id AND f.org_id = g.org_id
      WHERE g.org_id = ? AND g.id = ANY(?::text[]) AND d.deceased IS NOT TRUE AND ${WAITING("g", "d")}
      ORDER BY g.date DESC, g.created_at DESC, g.id`, [orgId, ids, since]);
  await require("../../server/core/livingSpouse").greetable(orgId, rows, { id: "donor_id" });   // FIX-302
  const samples = v => (Array.isArray(v) ? v : typeof v === "string" ? JSON.parse(v || "[]") : []);
  return rows.map(r => ({ id: r.id, cents: Number(r.cents), given: PW.named(r.property), day: r.day, fundId: r.fund_id || null, fund: r.fund || null, fundPublic: r.fund_public || null,
    person: { name: r.name, kind: r.kind, salutation: r.salutation, spouseName: r.spouse_name }, org: { name: r.org_name, samples: samples(r.voice_samples) } }));
}
// Whose gift each is now: Map gift id → donor id.
async function donorOfGifts(query, orgId, ids) {
  return new Map((await query("SELECT id, donor_id FROM gifts WHERE org_id = ? AND id = ANY(?::text[])", [orgId, ids])).map(r => [r.id, r.donor_id]));
}

// The gifts a subquery names (`ids`, with its `args`), one row each, less its refunds (server/outreach/thanksSources.js).
const GIFT_ROWS = (orgId, ids, args) => ({
  sql: `SELECT g.id, 'gift' AS type, g.donor_id, d.name, g.date, ROUND((${AMOUNT("g")})::numeric, 2) AS amount, COALESCE(f.name, '${NO_FUND}') AS detail
          FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id LEFT JOIN fin_funds f ON f.id = g.fund_id AND f.org_id = g.org_id
         WHERE g.org_id = ? AND d.erased_at IS NULL AND g.id IN (${ids})`,
  args: [orgId, ...args],
});

const SENTENCE = "Waiting to be thanked: every gift dated on or after the day you started with Steward with no thank-you logged. A refund, a gift refunded in full, sample data and a deleted person's gifts wait for no thanks. A drafted thank-you still waits until it is marked sent.";

const usd = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const gifts = n => `${n.toLocaleString("en-US")} ${n === 1 ? "gift" : "gifts"}`;
// One person's, for a sentence about them (server/atlas/briefOpen.js): the same shape as backlog().before.
async function beforeFor(query, orgId, donorId, since) {
  const rows = await query(`SELECT b.cents FROM (${beforeGifts("AND td.donor_id = ?")}) b`, [orgId, since, donorId]);
  return { before: { n: rows.length, cents: rows.reduce((s, r) => s + Number(r.cents), 0) } };
}
// FIX-86 item 1: "13 gifts from before Steward aren't thanked." Null when none wait.
function beforeWords(b) {
  const n = (b && b.before && b.before.n) || 0;
  return n ? `${gifts(n)} from before Steward ${n === 1 ? "isn't" : "aren't"} thanked.` : null;
}
// "7 gifts ($32,000) are waiting to be thanked since Oct 27, 2026; 3 have no draft yet."
// HONEST-6 item 2: with `drafts` (the drafts listed for those gifts), a list of fewer drafts than gifts says why:
// "195 gifts … each is in one of the 97 drafts listed; a draft thanks a person for every gift they gave that day."
// FIX-84: `undraftedSaid`, when the screen already says how many have no draft, in a line whose number opens them (Home's
// Thank-yous tab): the sentence leaves that count out rather than say it twice.
// FIX-85 item 3: `b.onTheWay` is how many of the undrafted ones have a draft being written now, so this sentence and the
// "Draft on its way" line under it agree.
function backlogWords(b, sinceWords, drafts = null, { undraftedSaid = false } = {}) {
  if (!b || !b.n) return b && b.before && b.before.n ? `No gift since ${sinceWords} is waiting to be thanked. ${beforeWords(b)}` : `No gift is waiting to be thanked since ${sinceWords}.`;
  const aside = Number(b.aside) || 0;   // FIX-73: their drafts are kept out of the list, and the sentence says so
  const undrafted = b.n - b.drafted - aside;
  const folded = drafts != null && drafts > 0 && drafts < b.drafted;
  const inDrafts = folded ? `${drafts === 1 ? "in the one draft" : `in one of the ${drafts.toLocaleString("en-US")} drafts`} listed, since a draft thanks a person for every gift they gave that day` : null;
  const set = aside ? `${aside.toLocaleString("en-US")} ${aside === 1 ? "is" : "are"} left out of the drafts, as a second copy of a gift on a look-alike record or from someone marked do not contact` : null;
  const rest = b.n - aside, way = Math.min(undrafted, Number(b.onTheWay) || 0), writing = way === undrafted ? "" : way ? ` (${way.toLocaleString("en-US")} on ${way === 1 ? "its" : "their"} way)` : "";
  const tail = !rest ? null : !undrafted ? (folded ? `${drafts === 1 ? (rest === 2 ? "both are" : "all are") : "each is"} ${inDrafts}` : rest === 1 ? "it has a draft ready" : "each has a draft ready")
    : undraftedSaid ? (folded ? `${b.drafted.toLocaleString("en-US")} ${b.drafted === 1 ? "is" : "are"} ${inDrafts}` : null)
    : undrafted === rest ? (way === rest ? (rest === 1 ? "its draft is on its way" : "their drafts are on their way") : rest === 1 ? "it has no draft yet" : `none has a draft yet${writing}`)
    : `${undrafted.toLocaleString("en-US")} ${way === undrafted ? (way === 1 ? "has its draft on the way" : "have drafts on the way") : `${undrafted === 1 ? "has" : "have"} no draft yet${writing}`}${folded ? `, and the other ${b.drafted.toLocaleString("en-US")} are ${inDrafts}` : ""}`;
  const said = !set ? tail : !tail ? set : `${set}; of the other ${rest.toLocaleString("en-US")}, ${tail}`;
  return `${gifts(b.n)} (${usd(b.cents)}) ${b.n === 1 ? "is" : "are"} waiting to be thanked since ${sinceWords}${said ? `; ${said}` : ""}.`;
}

// FIX-85 item 3 · WHERE EACH GIFT'S THANK-YOU DRAFT IS, IN ONE ANSWER. The profile read a draft's first gift only, so a gift
// folded into the day's one draft said "No draft yet" beside Sending, which listed it; and while a draft was being written
// the profile said "No draft yet" and Sending said nothing. giftId -> { state, draftId, words }:
//   ready     an open draft names it, its own or the day's one
//   writing   its draft job is on the queue
//   aside     no draft is offered: a look-alike's second copy, or somebody marked do not contact
//   skipped   somebody set its draft aside (Sending's Skipped list)
//   none      nothing is drafted
const DRAFT_WORDS = Object.freeze({ ready: "Draft ready", writing: "Draft on its way", aside: "Left out of the drafts", skipped: "Draft set aside", none: "No draft yet" });
async function draftStates(query, orgId, giftIds) {
  const ids = [...new Set((giftIds || []).map(String))], out = new Map();
  if (!ids.length) return out;
  const names = "(td.gift_id = g.id OR g.id = ANY(td.also_gift_ids))";
  const [rows, jobs] = await Promise.all([
    query(`SELECT g.id, t.id AS draft_id, t.held, t.skipped, t.skipped_by, d.do_not_contact IS TRUE AS dnc
             FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
             LEFT JOIN LATERAL (SELECT td.id, ${HELD("td", "g", "d")} AS held, td.skipped_at IS NOT NULL AS skipped, td.skipped_by ${drafts(`td.org_id = g.org_id AND ${names}`)} AND td.sent_at IS NULL
                                 ORDER BY (td.skipped_at IS NOT NULL), td.created_at DESC LIMIT 1) t ON true
            WHERE g.org_id = ? AND g.id = ANY(?::text[])`, [orgId, ids]),
    require("../../server/shared/outbox").waitingFor(orgId, "thankYouDraft", 0, ids)]);
  const writing = new Set(jobs.map(j => j.gift_id));
  for (const r of rows) {
    const state = r.dnc || (r.held && r.draft_id && !r.skipped) ? "aside" : r.draft_id && !r.skipped ? "ready" : writing.has(r.id) ? "writing" : r.skipped ? "skipped" : "none";
    out.set(r.id, { state, draftId: state === "ready" ? r.draft_id : null, words: DRAFT_WORDS[state], ...(state === "skipped" ? { skippedBy: r.skipped_by || null } : {}) });
  }
  return out;
}

// FIX-103 · WHAT TO SAY ABOUT THE THANK-YOU OF GIFTS JUST SAVED (GET /thank-yous/for-gifts). giftId -> { state, draftId, covers, day, reason }:
//   ready    a letter she could send now thanks for it: draftStates' ready AND the list's own rule (READY, from `since`), so a
//            letter is never offered for someone marked do not contact or deceased. `covers` is how many gifts it names, `day`
//            their one day (null when they are from several)
//   writing  its draft is being written
//   none     no letter, with the reason worth saying: "deceased", "do_not_contact", "scheduled" (dated after today, and
//            written that day), or null
// `floorCents` is queueThankYouDraft's pledge floor (server/boot/steps-2.js).
async function lettersFor(query, orgId, giftIds, { since, floorCents }) {
  const ids = [...new Set((giftIds || []).map(String))], out = new Map();
  if (!ids.length) return out;
  const { PAID_AN_INSTALLMENT } = require("../../server/core/incomeKinds");
  const [rows, states, ahead] = await Promise.all([
    query(`SELECT g.id, LEFT(g.date, 10) AS day, NOT ${DUE("g")} AS later, d.deceased IS TRUE AS deceased, d.do_not_contact IS TRUE AS dnc,
                  (d.kind = 'anonymous' OR d.is_sample IS TRUE OR (${PAID_AN_INSTALLMENT("g")} AND ROUND(g.amount * 100) < ?)) IS TRUE AS never
             FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id AND d.deleted_at IS NULL AND d.erased_at IS NULL
            WHERE g.org_id = ? AND g.id = ANY(?::text[])`, [floorCents, orgId, ids]),
    draftStates(query, orgId, ids),
    require("../../server/shared/outbox").stepAhead(orgId, "gift.recorded", "thankYouDraft", ids)]);
  const drafted = [...new Set([...states.values()].map(s => s.draftId).filter(Boolean))];
  const letters = new Map((drafted.length ? await query(
    `SELECT td.id, COUNT(n.id)::int AS covers, MIN(LEFT(n.date, 10)) AS day, COUNT(DISTINCT LEFT(n.date, 10))::int AS days
       ${DRAFTS_OF()} ${NAMED("td", "n", "d")} WHERE td.org_id = ? AND td.id = ANY(?::text[]) AND ${READY("td", "g", "d")} GROUP BY td.id`,
    [orgId, drafted, since]) : []).map(l => [l.id, l]));
  for (const r of rows) {
    const s = states.get(r.id) || {}, letter = r.deceased || r.dnc ? null : letters.get(s.draftId);
    const coming = !r.never && (s.state === "writing" || ahead.has(r.id));
    if (letter) out.set(r.id, { state: "ready", draftId: letter.id, covers: letter.covers, day: letter.days === 1 ? letter.day : null, reason: null });
    else if (r.deceased || r.dnc || r.later || !coming) out.set(r.id, { state: "none", draftId: null, covers: 0, day: r.day,
      reason: r.deceased ? "deceased" : r.dnc ? "do_not_contact" : r.later && coming ? "scheduled" : null });
    else out.set(r.id, { state: "writing", draftId: null, covers: 0, day: r.day, reason: null });
  }
  return out;
}

module.exports = { waitingCount, lettersFor, draftStates, DRAFT_WORDS, waitingPeople, OF_DRAFT, GIFTS_OF, NAMED, GIFT_ROWS, giftsToThank, donorOfGifts, AMOUNT, EVER, OPEN_DRAFT, UNSENT, READY, BEFORE, HELD_DRAFTS, IS_HELD, OLDER_ROWS, waitingOlderThan, waitingBetween, WAITING, OWED, DRAFTED, DRAFTED_IDS, backlog, backlogWords, beforeWords, beforeFor, SENTENCE };
