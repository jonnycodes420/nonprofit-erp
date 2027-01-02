// NUMBERS-1 · ONE WAY TO COMPUTE EACH NUMBER.
//
// Jonathan added a $25,000 gift to Margaret Chen on prod (21 Oct). Lifetime,
// This year and Last gift moved; Average still said $14,423.08 "of 13 gifts"
// and Largest $15,000, because the header drew those three from a SECOND read
// (GET /donors/:id/status) that not every door refreshes. And the gift counted
// toward GivingTuesday 2026, a campaign that had not started, because no
// campaign total looked at the campaign's dates.
//
// So the rules live here, once:
//   · donorGlance: First, Largest and Average for one person, the same figure
//     sources the drawers open. GET /donors/:id carries them beside Lifetime,
//     so every tile in the header comes from one read and one refresh.
//   · CAMPAIGN_GIFT_MATCH: which gifts count toward a campaign. Attributed by
//     campaign_id (or the legacy name), from a person who is not deleted, and
//     dated inside the campaign's own start and end. A gift dated outside the
//     window keeps its attribution on the row and counts toward nothing.
//   · campaignWindowRefusal: the sentence a write gets when it tries to credit
//     a campaign with a gift dated outside the window.
const { lazy } = require("../shared/lazy");   // FIX-304: each is looked up once, when it is first needed
const refundsFile = lazy(() => require("../../shared/numbers/refunds"));
const moneyFile = lazy(() => require("../../shared/numbers/money"));
const personHas = lazy(() => require("../core/personHas"));
const FS = require("../figures");
const orgTime = require("../../shared/numbers/orgTime");
const money = require("../money/cents");
const { query } = require("../../db");
const RF = require("../../shared/numbers/refunds");
const EVF = require("../../shared/numbers/events");   // EVENTS-3: an event's guests, by party

const { CAMPAIGN_GIFT_MATCH, PUBLIC_BAR_GRANTS, inWindow, campaignWindowRefusal } = require("../money/campaignMatch");

// First, Largest and Average for one person: each is the figure source its
// drawer opens, so the tile and the rows are one computation. The average also
// says what it leaves out (refunds, an imported total) from the same gifts.
const GLANCE = [
  ["first", "donor-first-gift"],
  ["largest", "donor-largest-gift"],
  ["average", "donor-average-gift"],
];
async function donorGlance(query, orgId, donorId) {
  const src = k => ({ key: k, params: { donor: donorId } });
  const [figs, [r], lifetime] = await Promise.all([
    Promise.all(GLANCE.map(async ([name, key]) => {
      const f = await FS.figure(orgId, src(key), {}, { pageSize: 1 });
      const count = f.measure === "per_gift" ? f.giftCount : f.totalRows;
      return [name, { source: src(key), label: f.label, sentence: f.sentence, value: count ? f.value : null,
        cents: count ? f.cents : null, date: f.rows[0] ? f.rows[0].date : null, count }];
    })),
    query(
      `SELECT ${refundsFile().GIFTS_AFFECTED("g")} AS refunds,
              ${refundsFile().RETURNED_CENTS("g")}::text AS refunded_cents,   -- DEFINE-1: refunds.js, gifts affected and money returned
              COALESCE(SUM(g.amount), 0)::text AS itemized
         FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
        WHERE g.org_id = ? AND g.donor_id = ? AND d.deleted_at IS NULL AND ${moneyFile().MONEY("g")}`, [orgId, donorId]),   // NUMBERS-4: money only
    FS.figureValue(orgId, src("donor-lifetime"), {}),
  ]);
  // NUMBERS-2: the imported total, its source and the last day it covers.
  const own = await personHas().row(orgId, donorId);
  const imp = own && own.imported_total != null ? { ...own, t: String(own.imported_total) } : null;
  const out = Object.fromEntries(figs);
  const lifetimeCents = lifetime.totalRows ? lifetime.cents : null;
  Object.assign(out.average, {
    refunds: r.refunds,   // DEFINE-1: gifts affected (refunds.js GIFTS_AFFECTED), not refund rows
    refundCents: Number(r.refunded_cents) || 0,
    refundWords: r.refunds > 0 ? refundsFile().refundWords({ cents: Number(r.refunded_cents) || 0, gifts: r.refunds }) : null,
    importedCents: imp ? (money.toCents(imp.t) ?? 0) : 0,
  });
  // IMPORT-4: gifts with no date count in Lifetime and the average and in no
  // figure for a span of time; the profile says so beside those figures.
  const [ud] = await query(
    `SELECT COUNT(*)::int AS n, COALESCE(SUM(g.amount), 0)::text AS t
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND g.donor_id = ? AND d.deleted_at IS NULL AND g.date IS NULL AND ${moneyFile().MONEY("g")}`, [orgId, donorId]);   // NUMBERS-4: money only
  out.undated = ud && ud.n ? { count: ud.n, cents: money.toCents(ud.t) ?? 0, source: src("donor-undated-gifts"), words: undatedWords(ud.n) } : null;
  out.imported = imp ? { cents: money.toCents(imp.t) ?? 0, through: imp.imported_through, source: imp.imported_source || "your old system",
                         on: imp.imported_on || null, words: importedWords(imp) } : null;
  return out;
}

// "1 gift with no date not counted": said beside every figure for a span of
// time (This year, a goal, retention) when there are undated gifts behind it.
function undatedWords(n) {
  n = Number(n) || 0;
  return n ? `${n.toLocaleString("en-US")} ${n === 1 ? "gift" : "gifts"} with no date not counted` : "";
}

// "Includes $50,000 from your old system (before Mar 2025)": the line under
// Lifetime. "Before <month>" when the covered days end on a month's last day,
// "up to <day>" otherwise, so it never claims days it does not cover.
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function importedWords(imp) {
  const cents = money.toCents(String(imp.t ?? imp.cents ?? "0")) ?? 0;
  const t = String(imp.imported_through || imp.through || "").slice(0, 10);
  let when = "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) {
    const [y, m, d] = t.split("-").map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    when = d === last ? ` (before ${MON[m % 12]} ${m === 12 ? y + 1 : y})` : ` (up to ${d} ${MON[m - 1]} ${y})`;
  }
  // FLOWS-11 (W-1114-Finance-26X): a total typed in on Add person is from before Steward, not a gift.
  if (/typed in when they were added/.test(String(imp.imported_source || imp.source || ""))) return `Includes ${money.formatCentsPlain(cents)} from before Steward (a total typed in when they were added, not a gift)`;
  return `Includes ${money.formatCentsPlain(cents)} from your old system${when}`;
}

// Raised and donors per goal'd campaign: gift payments at the full amount the
// donor paid (FIX-49: a covered fee is part of the gift), counted by CAMPAIGN_GIFT_MATCH. Fundraising's cards, the overview's
// roll-up and the checker all read this one query. Rows: { cid, raised, donor_count }.
function campaignGiftTotals(query, orgId) {
  return query(
    `SELECT c.id AS cid,
            COALESCE(SUM(${RF.KEPT_AMOUNT("g")}), 0) AS raised,
            ${require("../../shared/numbers/pageProgress").GIVERS("g")} AS donor_count
       FROM campaigns c
       LEFT JOIN gifts g ON g.org_id = c.org_id AND ${CAMPAIGN_GIFT_MATCH("g", "c")}
      WHERE c.org_id = ? AND c.goal_amount IS NOT NULL AND c.goal_amount > 0
      GROUP BY c.id`, [orgId]);
}

// FIX-49 · A PARENT GOAL'S RAISED: the gifts given to it directly plus the
// gifts given to its child goals, each gift once however many of those
// campaigns it matches (Jonathan, 25 Oct). Rows: { pid, raised } for every
// goal'd campaign that has a goal'd child. Grants are added by the caller:
// each grant names one campaign, so they cannot overlap.
// Each gift is matched to its campaigns ONCE, then paired with that campaign
// and with the campaign's parent; UNION keeps one (parent, gift) pair, so a
// gift matching the parent and a child counts once. (The first version asked
// "is this gift in the set?" per gift per parent, and took 74 seconds on the
// demo; this takes as long as campaignGiftTotals.)
function goalRollupGiftTotals(query, orgId) {
  return query(
    `WITH matched AS MATERIALIZED (
            SELECT c.id AS cid, c.parent_goal_id AS parent, g.id AS gid, ${RF.KEPT_AMOUNT("g")} AS amount
              FROM campaigns c JOIN gifts g ON g.org_id = c.org_id AND ${CAMPAIGN_GIFT_MATCH("g", "c")}
             WHERE c.org_id = ? AND c.goal_amount > 0),
          pairs AS (
            SELECT cid AS pid, gid, amount FROM matched
            UNION
            SELECT parent AS pid, gid, amount FROM matched WHERE parent IS NOT NULL)
     SELECT p.id AS pid, COALESCE(SUM(x.amount), 0) AS raised
       FROM campaigns p
       LEFT JOIN pairs x ON x.pid = p.id
      WHERE p.org_id = ? AND p.goal_amount > 0
        AND EXISTS (SELECT 1 FROM campaigns k WHERE k.org_id = p.org_id AND k.parent_goal_id = p.id AND k.goal_amount > 0)
      GROUP BY p.id`, [orgId, orgId]);
}

// FIX-49 · WHAT A CAMPAIGN'S PUBLIC BAR SAYS: its gifts (CAMPAIGN_GIFT_MATCH)
// plus its awarded grants, unless "Leave grants off the public bar" is on.
// The giving page's bar and the checker read this one function.
async function publicBarRaised(query, orgId, campaignId) {
  const bar = (await campaignBars(query, orgId, [campaignId])).get(String(campaignId));
  return bar ? bar.raised : null;
}
// FIX-70 item 6: the same bar with its goal, givers and gifts, for any number of campaigns in one statement
// (shared/numbers/pageProgress.js, what every giving page prints). Map id -> { name, goal, raised, givers, gifts, endDate, noGrants }.
async function campaignBars(query, orgId, ids) {
  const want = [...new Set((ids || []).filter(Boolean).map(String))];
  if (!want.length) return new Map();
  const { GIVERS, GIFTS, RAISED } = require("../../shared/numbers/pageProgress"), money = require("../money/cents");
  const rows = await query(
    `SELECT c.id, c.name, c.goal_amount, to_char(c.end_date, 'YYYY-MM-DD') AS end_date, COALESCE(c.grants_off_public_bar, false) AS no_grants,
            ${PUBLIC_BAR_GRANTS("c")} AS grants, COALESCE(t.raised, 0) AS raised, COALESCE(t.givers, 0) AS givers, COALESCE(t.gifts, 0) AS gifts
       FROM campaigns c
       LEFT JOIN LATERAL (SELECT ${RAISED("g")} AS raised, ${GIVERS("g")} AS givers, ${GIFTS("g")} AS gifts
                            FROM gifts g WHERE g.org_id = c.org_id AND ${CAMPAIGN_GIFT_MATCH("g", "c")}) t ON true
      WHERE c.org_id = ? AND c.id = ANY(?::text[])`, [orgId, want]);
  return new Map(rows.map(r => [String(r.id), { name: r.name, goal: money.storedCentsOr0(r.goal_amount) / 100, endDate: r.end_date, noGrants: r.no_grants === true,
    raised: (money.storedCentsOr0(r.raised) + money.storedCentsOr0(r.grants)) / 100, givers: Number(r.givers) || 0, gifts: Number(r.gifts) || 0 }]));
}

// FIX-70 item 6 · THE GIFTS STARTED AND NOT FINISHED, AS ONE NUMBER. The list on Fundraising, its header and the Thread's
// one step read this: the last UNFINISHED_DAYS of the org's own days, today included, so the dollars are the rows'.
const UNFINISHED_DAYS = 60;
async function unfinishedGifts(orgId, today) {
  const from = orgTime.addDays(today, -(UNFINISHED_DAYS - 1)), params = { from, to: today };
  const f = await FS.figureValue(orgId, { key: "gifts-not-finished", params });
  return { days: UNFINISHED_DAYS, from, to: today, count: f.totalRows || 0, total: (f.cents || 0) / 100,
    source: { key: "gifts-not-finished", params }, countSource: { key: "gifts-not-finished", params: { ...params, measure: "count" } } };
}

// HARDEN-1 · ONE "VS LAST YEAR". Home said "Giving this year is $63,984
// behind last year at this point" (the same days last year) while Fundraising
// said "↓ $210,535.51 vs last period" (this year so far against ALL of last
// year): two answers to one question. Every screen that compares giving with
// last year reads this, and its sentence says which days it compares.
//   from, to   the window this year (a running window is cut at today)
//   today      the org's civil today
// The span is orgTime.samePointLastYear, the Board's rule (FIX-3 E); both
// sides are the `gifts` figure source, so each half opens its rows.
function lastYearSpan(from, to, today) {
  const w = orgTime.samePointLastYear(from, to, today);
  if (!w) return null;
  const cur = { from, to: w.through }, prev = { from: w.from, to: w.to };
  return {
    thisSource: { key: "gifts", params: cur },
    lastSource: { key: "gifts", params: prev },
    differenceSource: { key: "giving-difference", params: { ...cur, prevFrom: prev.from, prevTo: prev.to } },
    from: cur.from, to: cur.to, lastFrom: prev.from, lastTo: prev.to,
  };
}
const civilWords = d => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
async function vsLastYear(orgId, from, to, today) {
  const s = lastYearSpan(from, to, today);
  if (!s) return null;
  const [a, b] = await Promise.all([FS.figureValue(orgId, s.thisSource), FS.figureValue(orgId, s.lastSource)]);
  const thisYear = Number(a.value) || 0, lastYear = Number(b.value) || 0;
  return {
    ...s, thisYear, lastYear, difference: Math.round((thisYear - lastYear) * 100) / 100,
    sentence: `Giving ${civilWords(s.from)} to ${civilWords(s.to)}, against the same days last year, ${civilWords(s.lastFrom)} to ${civilWords(s.lastTo)}.`,
  };
}

// HOME-3 · "RAISED" THE WAY SHE SAYS IT. Allie said the Finding Joy Dinner
// raised $124,290 on Oct 22; the report said $45,340 for October, because it
// counted received gifts only. Both are right, so both are said:
//   "Finding Joy Dinner: $124,290 raised ($45,340 received, $78,950 pledged)"
// raised = received (event-received) + pledged for the event's year
// (event-pledged); installments due in later years are said apart (later).
// The event page, the first look and Reports read this one function, and each
// figure carries the source that opens its rows.
//   opts.ids     only these events
//   opts.from/to only events dated in this window
//   opts.withMoney  leave out events with nothing received or pledged
//   opts.limit   the most recent N
async function eventsRaised(orgId, { ids = null, from = null, to = null, withMoney = false, limit = null } = {}) {
  const args = [orgId];
  let where = "";
  if (ids) { where += " AND e.id = ANY(?)"; args.push(ids); }
  if (from) { where += " AND e.date >= ?::date AND e.date_unknown IS NOT TRUE"; args.push(from); }
  if (to) { where += " AND e.date <= ?::date"; args.push(to); }
  const pledgeSum = later => `(SELECT COALESCE(SUM(i.amount), 0) FROM pledges p
       JOIN pledge_installments i ON i.pledge_id = p.id AND i.org_id = p.org_id
      WHERE p.org_id = e.org_id AND p.event_id = e.id AND ${FS.EVENT_PLEDGE_OPEN("i", "p", "e", later)})::text`;
  const rows = await query(
    `SELECT e.id, e.name, LEFT(e.date::text, 10) AS date, e.date_unknown,
            (SELECT COALESCE(SUM(${require("../../shared/numbers/refunds").KEPT_AMOUNT("g")}), 0) FROM gifts g WHERE g.org_id = e.org_id AND ${FS.EVENT_GIFT_MATCH("g", "e")})::text AS received,
            ${pledgeSum(false)} AS pledged, ${pledgeSum(true)} AS later
       FROM events e WHERE e.org_id = ?${where}
      ORDER BY e.date DESC, e.id`, args);
  const out = rows.map(r => {
    const c = v => money.toCents(String(v)) ?? 0;
    const receivedCents = c(r.received), pledgedCents = c(r.pledged), laterCents = c(r.later);
    const raisedCents = receivedCents + pledgedCents;
    const src = (key, extra) => ({ key, params: { event: r.id, ...(extra || {}) } });
    const m = money.formatCentsPlain;
    return {
      id: r.id, name: r.name, date: r.date_unknown ? null : r.date,
      raised: raisedCents / 100, received: receivedCents / 100, pledged: pledgedCents / 100, later: laterCents / 100,
      raisedCents, receivedCents, pledgedCents, laterCents,
      sources: { raised: src("event-raised"), received: src("event-received"), pledged: src("event-pledged"), later: src("event-pledged", { later: true }) },
      definitions: {
        raised: "What this event raised: every gift received for it, and every unpaid installment pledged at it that falls due within a year of it.",
        received: "Every gift attributed to this event that has been received. A refund comes off.",
        pledged: "Promised at this event and not yet paid, falling due within a year of it. A pledge of so much a year counts its first year here.",
        later: "Installments pledged at this event that fall due in later years. Not counted in what the event raised.",
      },
      words: `${r.name}: ${m(raisedCents)} raised (${m(receivedCents)} received, ${m(pledgedCents)} pledged)`
        + (laterCents ? `, and ${m(laterCents)} more pledged for later years` : ""),
    };
  }).filter(e => !withMoney || e.receivedCents || e.pledgedCents || e.laterCents);
  return limit ? out.slice(0, limit) : out;
}

// FUNDRAISING-2 · THE NIGHT'S STORY: what the event raised (eventsRaised),
// who came, who gave or pledged there, and who came and did not give. The
// event page and Fundraising's lead card read this one function; each count
// opens its people.
// The org's own today, for "has the event's day passed".
async function todayFor(orgId) {
  const [o] = await query("SELECT timezone FROM orgs WHERE id = ?", [orgId]);
  return orgTime.orgToday({ timezone: o && o.timezone });
}
async function eventStory(orgId, eventId) {
  const [money] = await eventsRaised(orgId, { ids: [eventId] });
  if (!money) return null;
  // EVENTS-3: every count is shared/numbers/events.js, in parties, with the
  // people beside it ("172 came · 252 people").
  const [G] = await EVF.eventFigures(query, orgId, { ids: [eventId], asOf: await todayFor(orgId) });
  const c = k => (G ? G.counts[k] : { parties: 0, people: 0 });
  const past = G ? G.past : true;
  const guestSrc = list => ({ key: "event-guests", params: { event: eventId, list } });
  const W = EVF.EVENT_GUEST_WORDS;
  const KEYS = { invited: "invited", registered: "registered", declined: "declined", noReply: "noReply", attended: "came",
                 cameGave: "cameGave", cameDidntGive: "cameNoGift", gave: "gave", gaveNotCame: "gaveNotCame",
                 gaveNotInvited: "gaveNotInvited", invitedDidntCome: "invitedNoShow" };
  const out = { ...money, past };
  out.people = {};
  for (const [k, list] of Object.entries(KEYS)) { out[k] = c(list).parties; out.people[k] = c(list).people; }
  if (!past) { out.invitedDidntCome = null; out.people.invitedDidntCome = null; }
  out.peopleWords = Object.fromEntries(Object.entries(KEYS).map(([k, list]) => [k, EVF.peopleWords(c(list))]));
  out.pledgedAll = Math.round((money.pledgedCents + money.laterCents)) / 100;
  out.pledgedAllCents = money.pledgedCents + money.laterCents;
  out.sources = { ...money.sources, pledgedAll: { key: "event-pledged", params: { event: eventId, all: true } },
    invited: guestSrc("invited"), registered: guestSrc("registered"), declined: guestSrc("declined"), noReply: guestSrc("noReply"),
    attended: { key: "event-attended", params: { event: eventId } }, gave: { key: "event-gave", params: { event: eventId } },
    gaveNotCame: { key: "event-gave", params: { event: eventId, came: "no" } }, gaveNotInvited: guestSrc("gaveNotInvited"),
    cameGave: guestSrc("cameGave"), cameDidntGive: guestSrc("cameNoGift"), invitedDidntCome: guestSrc("invitedNoShow") };
  out.definitions = {
    ...money.definitions,
    pledgedAll: "Every unpaid installment of an open pledge made at this event, in every year it falls due.",
    invited: W.invited, registered: W.registered, declined: W.declined, noReply: W.noReply, attended: W.attended,
    gave: W.gave, cameGave: W.cameGave, cameDidntGive: W.cameNoGift, gaveNotCame: W.gaveNotCame,
    gaveNotInvited: W.gaveNotInvited, invitedDidntCome: W.invitedNoShow,
  };
  // the one sentence that shows the figures add up, in parties
  const n = v => Number(v || 0).toLocaleString("en-US");
  // FEEL-1: said the way a person says it ("1 came, and nobody gave yet."), shared/giftWords.js
  out.addsUp = require("../../shared/giftWords.js").eventStoryText(out);
  // FIX-59: the list's own sentence: who was asked, and what they answered
  // EVENTS-3: a clause whose count is 0 is left out ("203 declined", never ", 0 didn't reply")
  const said = parts => { const p = parts.filter(Boolean); return p.length > 1 ? `${p.slice(0, -1).join(", ")} and ${p[p.length - 1]}` : p.join(""); };
  out.listAddsUp = out.invited
    ? `${n(out.invited)} invited: ${said([out.registered && `${n(out.registered)} said yes or came`, out.declined && `${n(out.declined)} declined`, out.noReply && `${n(out.noReply)} didn't reply`])}.`
      + (out.invitedDidntCome != null && out.registered ? ` Of the ${n(out.registered)}, ${said([out.attended && `${n(out.attended)} came`, out.invitedDidntCome && `${n(out.invitedDidntCome)} didn't`])}.` : "")
    : null;
  return out;
}

// FUNDRAISING-2 · PLEDGES, ONE WAY. What is still to come on open pledges,
// what of it falls due by the end of the fiscal year, and what is already
// past due. Fundraising's Overview, its Pledges view and Home read these three
// figure sources, and a profile's dueThisYear counts to the same day.
//   yearEnd  the last day of this fiscal year (shared/numbers/fiscalYear.js period(...).end)
//   today    the org's today
async function pledgeSummary(orgId, { yearEnd, today }) {
  const sources = {
    open: { key: "pledges-open", params: {} },
    dueThisYear: { key: "pledges-due", params: { to: yearEnd } },
    overdue: { key: "pledges-overdue", params: { before: today } },
  };
  const [open, due, overdue] = await Promise.all(Object.values(sources).map(s => FS.figureValue(orgId, s)));
  const val = f => Math.round((Number(f.value) || 0) * 100) / 100;
  return {
    open: val(open), dueThisYear: val(due), overdue: val(overdue), yearEnd, today, sources,
    definitions: {
      open: "What is still to come on every open pledge, over all its years. A pledge part-paid counts only the remainder.",
      dueThisYear: "The unpaid installments of open pledges due by the end of this fiscal year, overdue ones included.",
      overdue: "The unpaid installments of open pledges whose due date has passed.",
    },
  };
}

// The screens that live inside a route file register here when the server
// mounts them, so the checker running in the server reads the very function a
// screen draws (scripts/ci/check-numbers.js). Empty in a bare script.
const screens = {};

module.exports = { importedWords, undatedWords, CAMPAIGN_GIFT_MATCH, inWindow, campaignWindowRefusal, donorGlance, campaignGiftTotals, goalRollupGiftTotals, publicBarRaised, campaignBars, unfinishedGifts, lastYearSpan, vsLastYear, eventsRaised, screens, eventStory, pledgeSummary };
