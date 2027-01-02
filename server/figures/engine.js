// server/figures/engine.js · HOUSE-1 item 4. THE ENGINE AND THE HELPERS THE SOURCES SHARE.
//
// figureSources.js (FIX-2 A, "every number opens") split by domain, moved
// VERBATIM: each piece below is marked "// SPLIT-2 figureSources.js piece N"
// and readSource("figureSources.js") (scripts/lib/readSource.js) lays the
// pieces back in N order, which is figureSources.js as it was. The lines
// outside the pieces only wire the files together.
// SPLIT-2 figureSources.js piece 1
// figureSources.js — FIX-2 A. EVERY NUMBER OPENS: THE ROWS BEHIND A FIGURE.
//
// Jonathan, 27 September: the dashboards were thin tiles with no way to see
// where a number came from. The rule since then: every number Steward shows
// opens, and what it opens is the rows that make it, with a total that foots
// to the number on screen to the cent.
//
// This file is the ONE definition of each figure. A source is a named query
// over the organisation's own rows; the figure's value is an aggregate OVER
// THAT EXACT QUERY (a sum, a count or an average of its rows), and the
// drill-through pages through the same query. The value and the rows cannot
// disagree, because there is only one filter to disagree with.
//
//   figure(orgId, {key, params}, deps, {page, pageSize})
//     → { key, params, measure, label, sentence, value, cents, blank,
//         rows, page, pageSize, totalRows, parts? }
//
// Four shapes of source:
//   · sql        — rows from one SELECT; the value is SUM/COUNT/AVG over it
//   · js         — rows computed in code (Drift, the retention cohorts); the
//                  value is the same aggregate over the same array
//   · ratio      — a percentage: its numerator and its denominator are each a
//                  source, and the value is computed from THEIR values
//   · difference — one source less another (the Board sentence)
//
// Every SQL source is scoped to the caller's org by its first argument, and
// every request is a read: nothing here writes, snapshots or caches.
//
// Row shape, for every source: { id, type, donorId, name, date, dateLabel,
// amount, detail }. `date` stays ISO for a machine; `dateLabel` is what a
// person reads ("Jan 14, 2026", shared/displayDate.js).
"use strict";
const { lazy } = require("../shared/lazy");   // FIX-304: each is looked up once, when it is first needed
const personHas = lazy(() => require("../core/personHas"));
const giftRows = lazy(() => require("../reports/giftRows"));
const giftPerson = lazy(() => require("../../shared/numbers/giftPerson"));
const NO_FUND = require("../../shared/giftWords.js").NO_FUND_LABEL;   // FIX-90 item 4: a gift with no fund, in one word everywhere
const SCHED_DUE = require("../../shared/numbers/scheduled").DUE;   // TRUTH-6: a scheduled gift counts on its date
// FIX-243: a report taken off Reports takes its totals with it, and Undo of that brings both back. The rows stay, so nothing is lost.
const OLD_REPORT_ON = h => `NOT EXISTS (SELECT 1 FROM stored_sheets off WHERE off.id = ${h}.sheet_id AND off.org_id = ${h}.org_id AND off.removed_at IS NOT NULL)`;
const { COUNTS_ROW, PERSON_COUNTS } = require("../../shared/numbers/countsInTotals");   // FIX-66: confirmed, received, its person counts
const { CONFIRMED } = require("../../shared/numbers/giftCheck");

const { query, querySetwise } = require("../../db");
const { CAMPAIGN_GIFT_MATCH } = require("../money/campaignMatch");   // NUMBERS-1: which gifts count toward a campaign
const { LAST_GIFT_ORDER } = require("../donors/donorSummary");
const LG9 = require("../../shared/numbers/lastGift");   // NUMBERS-9 item 3: the last gift net of its refund
const { CREDIT_TYPES, NOT_CREDIT, IS_CREDIT } = require("../money/creditTypes");   // FIX-49: credits are not money
const orgTime = require("../../shared/numbers/orgTime");
// ARCH-1: an instant tested against the org's civil days, and the org day it
// falls on, through the one seam (orgTime.orgDayWindowSql); never `?::date`,
// which cuts at the database's midnight.
const inOrgDays = (col, a, from, to) => orgTime.orgDayWindowSql(col, orgTime.orgTzSql(`${a}.org_id`), from, to);
const orgDayOf = (col, a) => `TO_CHAR(${col} AT TIME ZONE ${orgTime.orgTzSql(`${a}.org_id`)}, 'YYYY-MM-DD')`;
const money = require("../money/cents");
const meetings = require("../donors/meetings");   // FIX-14 Part 1 — meetings with a person, defined once
const auctionCore = require("../events/auctionCore");   // PARITY-2 Part 4: the one winner ordering
// EVENTS-3: an event's guest predicates and its lists by party live in shared/numbers/events.js.
const EVF = require("../../shared/numbers/events");
const NMONEY = require("../../shared/numbers/money");   // NUMBERS-5: money in a total, and its sums
const FUND_LINES = require("../../shared/numbers/fundLines");   // GIFTS-2: a gift split across funds
const THANKED_AT_G = require("../../shared/numbers/thanks").THANKED_AT("g");   // THANKS-1: when a gift was thanked (never its receipt)
const { EVENT_GIFT_MATCH, EVENT_GUEST_GAVE, EVENT_REGISTERED, EVENT_REGISTERED_STATUSES, EVENT_GUEST_LIVE, EVENT_INVITED,
        EVENT_DECLINED, EVENT_CAME, EVENT_NO_REPLY, EVENT_GUEST_WORDS } = EVF;
// One event's lists, or every event dated in a window, read once per figure.
const eventParties = (orgId, opts) => EVF.eventFigures(query, orgId, opts);
async function orgTodayOf(orgId) {
  const [o] = await query("SELECT timezone FROM orgs WHERE id = ?", [orgId]);
  return orgTime.orgToday({ timezone: o && o.timezone });
}
// A list across the events dated in a window: one row per party per event.
// HONEST-8 item 6 (fleet: "The archived future event's registrant still counts in 'Came of registered' (67% = 2 of 3) while
// the event is excluded from Events this year"): attendance reads only events that are not archived and whose day has come.
async function eventYearRows(orgId, p, list) {
  const today = await orgTodayOf(orgId);
  const to = p.to && p.to < today ? p.to : today;
  if (p.from && p.from > to) return [];
  const evs = (await eventParties(orgId, { from: p.from, to, asOf: today, unarchived: true })).sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.id).localeCompare(String(b.id)));
  return evs.flatMap(ev => EVF.partyRows(ev, list).map(r => ({ ...r, id: `${ev.id}:${r.id}`, detail: r.detail ? `${ev.name} · ${r.detail}` : ev.name })));
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[A-Za-z0-9_.:\-]{1,120}$/;
const WORD_RE = /^[A-Za-z0-9_ \-]{1,60}$/;
const PAGE_MAX = 200;

class FigureParamError extends Error {}

let _dd = null;
async function displayDateMod() { return _dd || (_dd = await import("../../shared/displayDate.js")); }
// PROFILE-1 — what "open" means for a proposal is defined ONCE, in
// shared/proposalShape.js (OPEN_STAGE_KEYS). This module is CommonJS and that
// one is ESM, so it comes in the same way displayDate does: lazily, memoised.
// A source that wants it declares `sql` as an async builder (plainFigure
// awaits it), which is why nothing here has to copy a stage list.
let _ps = null;
async function proposalShapeMod() { return _ps || (_ps = await import("../../shared/proposalShape.js")); }
// GRANTS-1 — the eight grant stages and their aliases live in
// shared/grantShape.js, the deadline window in shared/grantMilestones.js. They
// load as the server starts, so a sentence (which is synchronous) can name a
// stage by its label; the SQL builders await them all the same.
let _gs = null, _gm = null;
const _gsReady = import("../../shared/grantShape.js").then(m => (_gs = m));
const _gmReady = import("../../shared/grantMilestones.js").then(m => (_gm = m));
async function grantShapeMod() { return _gs || _gsReady; }
async function grantMsMod() { return _gm || _gmReady; }
const GRANT_DEADLINE_WINDOWS = ["30", "60", "90"];
// A grant's status as one of the eight canonical keys, in SQL: every alias
// normalizeStatus knows maps to its key here, so a legacy `pending` row is a
// submitted grant in every grant figure. Keys are plain words, checked anyway.
function grantStatusSql(G, col) {
  const pairs = [...G.STATUS_KEYS.map(k => [k, k]), ...Object.entries(G.STATUS_ALIASES)];
  if (pairs.some(([a, c]) => !/^[a-z_]+$/.test(a) || !/^[a-z_]+$/.test(c))) throw new Error("grant status keys must be plain words");
  return `(CASE REGEXP_REPLACE(LOWER(TRIM(COALESCE(${col}, ''))), '\\s+', '_', 'g') ${pairs.map(([a, c]) => `WHEN '${a}' THEN '${c}'`).join(" ")} END)`;
}
// The grants a grant figure reads, each with `st` (its canonical stage) and
// `pv` (its pipeline value: pipelineCentsFor in grantShape, in SQL: a stage
// that holds an award at what was awarded, falling back to what was asked; any
// other at what was asked). A sample grant is not counted, as on the pipeline.
function grantBaseSql(G) {
  const awarded = G.AWARDED_STATUS_KEYS.map(k => `'${k}'`).join(",");
  const st = grantStatusSql(G, "gr.status");
  return `(SELECT gr.*, ${st} AS st,
                  ROUND(CASE WHEN ${st} IN (${awarded})
                             THEN COALESCE(NULLIF(gr.amount_awarded, 0), COALESCE(gr.amount_requested, gr.amount), 0)
                             ELSE COALESCE(gr.amount_requested, gr.amount, 0) END::numeric, 2) AS pv
             FROM grants gr WHERE gr.org_id = ? AND gr.is_sample IS NOT TRUE)`;
}
// Which funders a win-rate figure reads: every one, one type, or "none" for a
// funder with no type on file (or a grant not linked to a funder record).
async function funderTypeFilter(p) {
  const G = await grantShapeMod();
  const t = p.funderType;
  if (!t || t === "all") return { sql: "", args: [] };
  if (t === "none") return { sql: " AND (d.funder_type IS NULL OR d.funder_type = '')", args: [] };
  if (!G.FUNDER_TYPE_KEYS.includes(t)) throw new FigureParamError("funderType is not a funder type Steward knows.");
  return { sql: " AND d.funder_type = ?", args: [t] };
}
function funderTypeWords(t) {
  if (!t || t === "all") return "every funder";
  if (t === "none") return "funders with no type on file";
  const label = _gs ? _gs.funderTypeLabel(t) : "";
  return label ? `${label.toLowerCase()} funders` : "these funders";
}

// REPORTS-4 · "their first gift ever falls in this window", for a query whose
// gift alias is g and person alias is d.
// The bookkeeper's file leaves these gift types out: they are credit
// records, not money that reached the bank (BUILD-87 Part 4).
// FIX-49: the one list, in creditTypes.js; soft and matching credits are not
// money anywhere (Lifetime, campaigns, goals, averages), not only here.
const BOOKKEEPER_EXCLUDED_TYPES = CREDIT_TYPES;
// NUMBERS-4: the first gift is the one rule (shared/numbers/firstGift.js): a
// refund or credit row is never a first gift, and the old system's first gift counts.
const FIRST_GIFT_IN = (from, to) => `AND ${require("../../shared/numbers/firstGift").FIRST_DATE("d")} BETWEEN ${from} AND ${to}`;
// The one definition of a lapsed MEMBER (BUILD-101 Part 3): their latest
// membership lapsed and they hold none now. Memberships' list and counts and
// the `members` source all read this, so the count and the list agree.
const LAPSED_MEMBER_SQL = `m.id = (SELECT m2.id FROM memberships m2 WHERE m2.org_id=m.org_id AND m2.donor_id=m.donor_id
                                     ORDER BY m2.starts_on DESC, m2.created_at DESC LIMIT 1)
    AND NOT EXISTS (SELECT 1 FROM memberships c WHERE c.org_id=m.org_id AND c.donor_id=m.donor_id AND c.status IN ('active','grace'))`;

// ── PARAMETERS ─────────────────────────────────────────────────────────────
// A source names the parameters it reads and their shape. Anything else is
// ignored; a malformed value is refused (400), never guessed at.
const T = {
  date: (v, k) => { if (!DATE_RE.test(String(v))) throw new FigureParamError(`${k} must be a date written 2026-01-31.`); return String(v); },
  id: (v, k) => { if (!ID_RE.test(String(v))) throw new FigureParamError(`${k} is not an id.`); return String(v); },
  ids: (v, k) => { const all = String(v).split(","); if (all.length > 200 || !all.every(x => ID_RE.test(x))) throw new FigureParamError(`${k} is not a list of ids.`); return all; },   // FIX-159
  word: (v, k) => { if (!WORD_RE.test(String(v))) throw new FigureParamError(`${k} is not a word Steward knows.`); return String(v); },
  bool: (v, k) => {
    if (v === true || v === "true") return true;
    if (v === false || v === "false") return false;
    throw new FigureParamError(`${k} must be true or false.`);
  },
  // REPORTS-4: mean and median too, for an average or a median gift that opens
  // the same gifts it is the average or the middle of.
  measure: (v, k) => { if (!["sum", "count", "mean", "median"].includes(String(v))) throw new FigureParamError(`${k} must be sum, count, mean or median.`); return String(v); },
  int: (v, k) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 1000) throw new FigureParamError(`${k} must be a whole number from 1 to 1000.`); return n; },
  // ASK-2: an Ask plan as JSON. Its shape is checked here; askEngine
  // validates it against the catalog and the org's own funds, campaigns and
  // events before a row is read, and refuses (no rows) what it does not know.
  plan: (v, k) => {
    let o = null;
    try { o = JSON.parse(String(v)); } catch { o = null; }
    if (!o || typeof o !== "object" || Array.isArray(o) || String(v).length > 4000 || typeof o.metric !== "string") throw new FigureParamError(`${k} is not a plan Steward knows.`);
    return o;
  },
  // ASK-4: a query plan as JSON, validated against askQuery.js's catalog; a
  // field, entity or operator it does not know is refused, never dropped.
  qplan: (v, k) => {
    let o = null;
    try { o = JSON.parse(String(v)); } catch { o = null; }
    if (!o || typeof o !== "object" || Array.isArray(o) || String(v).length > 6000) throw new FigureParamError(`${k} is not a question Steward knows.`);
    const chk = require("../ai/askQuery").validateQuery(o);
    if (!chk.ok) throw new FigureParamError(`${k} is not a question Steward knows.`);
    return chk.plan;
  },
  // DONOR-3: a campaign's segment as JSON (campaignAudience resolves it, as the send does).
  segment: (v, k) => {
    let o = null;
    try { o = JSON.parse(String(v)); } catch { o = null; }
    if (!o || typeof o !== "object" || Array.isArray(o) || String(v).length > 12000) throw new FigureParamError(`${k} is not an audience Steward knows.`);
    return o;
  },
  // PARITY-4: a donor list rule as JSON, checked by groups.js normalizeRules:
  // a key or value it does not know is refused, never dropped.
  rules: (v, k) => {
    let o = null;
    try { o = JSON.parse(String(v)); } catch { o = null; }
    if (!o || typeof o !== "object" || Array.isArray(o)) throw new FigureParamError(`${k} is not a rule Steward knows.`);
    const n = require("../groups/groups").normalizeRules(o);
    if (!n.ok || Object.keys(o).some(x => n.rules[x] === undefined)) throw new FigureParamError(`${k} is not a rule Steward knows.`);
    return n.rules;
  },
};
function readParams(def, raw) {
  const out = {};
  for (const [k, spec] of Object.entries(def.params || {})) {
    const [type, required] = spec.split(":");
    const v = raw ? raw[k] : undefined;
    if (v === undefined || v === null || v === "") {
      if (required === "required") throw new FigureParamError(`${k} is required.`);
      continue;
    }
    out[k] = T[type](v, k);
  }
  return out;
}

// ── THE COLUMNS EVERY SQL SOURCE SELECTS ───────────────────────────────────
// id, type, donor_id, name, date (TEXT, ISO), amount (NUMERIC or NULL), detail
const MONTHLY = "ROUND(CASE WHEN s.interval='year' THEN s.amount/12.0 ELSE s.amount END, 2)";
// PARITY-4 Part 2 · the one definition of a started gift that is NOT FINISHED.
// The gift that would close it is any gift from a person with the same email,
// recorded after the start and dated no earlier than the day before it (an
// import of old gifts does not close it), or (FIX-70) the gift its own Stripe
// payment became, or one from the person the attempt was put on: somebody may
// pay with another address than the one they typed. NULL when there is none.
function giftStartFinishedSql(a) {
  const since = `g.created_at >= ${a}.started_at AND g.date >= TO_CHAR(${a}.started_at - INTERVAL '1 day', 'YYYY-MM-DD')`;
  return `COALESCE((SELECT g.id FROM gifts g JOIN donors gd ON gd.id = g.donor_id AND gd.org_id = g.org_id
            WHERE g.org_id = ${a}.org_id AND LOWER(gd.email) = LOWER(${a}.email) AND ${since}
            ORDER BY g.created_at LIMIT 1),
          CASE WHEN ${a}.payment_intent_id IS NOT NULL THEN (SELECT g.id FROM gifts g WHERE g.org_id = ${a}.org_id AND g.stripe_payment_id = ${a}.payment_intent_id LIMIT 1) END,
          CASE WHEN ${a}.donor_id IS NOT NULL THEN (SELECT g.id FROM gifts g WHERE g.org_id = ${a}.org_id AND g.donor_id = ${a}.donor_id AND ${since} ORDER BY g.created_at LIMIT 1) END)`;
}
// FIX-70 item 6: a gift finished it and was then deleted, so no gift is on file to say so; the delete's own record does
// (write_effects 'gift_delete', server/donors/giftDeleteUndo.js, the gift as it was in after.gift).
// Read only where starts are closed for good (server/give/giftStartSteps.js closeFinished), never on a screen.
function giftStartVoidedSql(a) {
  return `EXISTS (SELECT 1 FROM write_effects we JOIN donors vd ON vd.id = we.donor_id AND vd.org_id = we.org_id
            WHERE we.org_id = ${a}.org_id AND we.parent_kind = 'gift_delete' AND we.created_at >= ${a}.started_at AND LOWER(vd.email) = LOWER(${a}.email)
              AND (we.after->'gift'->>'created_at')::timestamptz >= ${a}.started_at)`;
}
// CONNECT-5: not open once they paid and the payment became a "Same gift?" question, or went onto the gift already here.
// (Said here and not in the SQL: a question mark inside a query is read as a parameter.)
function giftStartOpenSql(a) {
  return `${a}.dismissed_at IS NULL AND ${a}.closed_at IS NULL AND ${a}.gave_after_decline_at IS NULL AND (${a}.expired_at IS NOT NULL OR ${a}.declined_at IS NOT NULL OR ${a}.started_at < NOW() - INTERVAL '60 minutes')
          AND ${giftStartFinishedSql(a)} IS NULL
          AND NOT EXISTS (SELECT 1 FROM gift_duplicate_questions dq WHERE dq.org_id = ${a}.org_id AND dq.door = 'stripe'
                             AND LOWER(dq.candidate->>'donorEmail') = LOWER(${a}.email) AND dq.created_at >= ${a}.started_at)`;
}
const STATUS_WORD = `CASE s.status WHEN 'active' THEN 'Charging' WHEN 'recovered' THEN 'Charging again after a failed card'
  WHEN 'past_due' THEN 'Past due' WHEN 'recovering' THEN 'Past due, card being retried' WHEN 'paused' THEN 'Paused'
  WHEN 'canceled' THEN 'Ended' WHEN 'cancelled' THEN 'Ended' ELSE INITCAP(REPLACE(s.status,'_',' ')) END`;
// IMPORT-2: letters, texts and event conversations are conversations too; an
// imported history carries them with their original dates.
const CONVERSATION_TYPES = ["call", "meeting", "email", "ask", "note", "stewardship", "letter", "text", "event"];
// PROFILE-1 — how much conversation history the "last contact" figure opens.
// The figure is ONE number (days since the most recent one); the rows are the
// history behind it, and a record with hundreds of them does not need to send
// them all to answer "when did we last speak".
const CONTACT_ROWS_MAX = 50;
// WIRE-1 · the parts of donor-activity: each kind of involvement one person
// can have with the org, read from the table that holds it. Every part is
// org-scoped and takes the person and a date range.
const ACTIVITY_PART_WORDS = {
  events: "Each event they came to in the range, or registered for in the range, dated by the event",
  memberships: "Each membership they held at any point in the range",
  fundraising: "Each peer-to-peer page they ran, with the gifts given through it in the range",
  auction: "Each auction item they bid on, with their highest bid",
  pledges: "Each pledge they made, by the day it was made",
  conversations: "Each call, meeting, email, ask, note and stewardship touch with them, and each calendar meeting they were in",
  journeys: "Each journey they were started on",
};
// A timestamp read as the org's own day: a row made at 9pm in New York is that
// day, not tomorrow, whatever timezone the database session runs in.
const orgTz = a => `COALESCE((SELECT NULLIF(o.timezone, '') FROM orgs o WHERE o.id = ${a}.org_id), 'UTC')`;
const ACTIVITY_SQL = {
  events: (orgId, p) => ({
    sql: `SELECT ea.id, 'event' AS type, ea.donor_id, e.name, LEFT(e.date::text, 10) AS date, NULL::numeric AS amount,
                 CASE ea.status WHEN 'attended' THEN 'Came' WHEN 'no_show' THEN 'Registered, did not come' ELSE 'Registered' END AS detail
            FROM event_attendees ea JOIN events e ON e.id = ea.event_id AND e.org_id = ea.org_id
           WHERE ea.org_id = ? AND ea.donor_id = ? AND ea.status IN ('registered','confirmed','attended','no_show')
             AND ((LEFT(e.date::text, 10) >= ? AND LEFT(e.date::text, 10) <= ?)
                  OR (TO_CHAR(ea.created_at AT TIME ZONE ${orgTz('ea')}, 'YYYY-MM-DD') >= ? AND TO_CHAR(ea.created_at AT TIME ZONE ${orgTz('ea')}, 'YYYY-MM-DD') <= ?))`,
    args: [orgId, p.donor, p.from, p.to, p.from, p.to] }),
  memberships: (orgId, p) => ({
    sql: `SELECT m.id, 'membership' AS type, m.donor_id, COALESCE(l.name, 'Membership') AS name, LEFT(m.joined_on::text, 10) AS date,
                 NULL::numeric AS amount, CASE WHEN m.status = 'cancelled' THEN 'Canceled' || COALESCE(' ' || ${require("../memberships/canceledOn").CANCELED_ON_SQL("m")}, '')
                      ELSE INITCAP(m.status) || CASE WHEN m.expires_on IS NULL THEN '' ELSE ', runs to ' || LEFT(m.expires_on::text, 10) END END AS detail
            FROM memberships m LEFT JOIN membership_levels l ON l.id = m.level_id AND l.org_id = m.org_id
           WHERE m.org_id = ? AND m.donor_id = ? AND LEFT(COALESCE(m.joined_on, m.starts_on)::text, 10) <= ?
             AND (m.expires_on IS NULL OR LEFT(m.expires_on::text, 10) >= ?)`,
    args: [orgId, p.donor, p.to, p.from] }),
  fundraising: (orgId, p) => ({
    sql: `SELECT pf.id, 'fundraiser' AS type, pf.person_id AS donor_id, pf.name, TO_CHAR(pf.created_at AT TIME ZONE ${orgTz('pf')}, 'YYYY-MM-DD') AS date,
                 ROUND(COALESCE((SELECT SUM(${require("../../shared/numbers/refunds").KEPT_AMOUNT("g")}) FROM gifts g WHERE g.org_id = pf.org_id AND g.peer_fundraiser_id = pf.id AND ${require("../../shared/numbers/countsInTotals").COUNTS_ALONE("g")}
                                  AND g.date >= ? AND g.date <= ?), 0)::numeric, 2) AS amount,
                 'Peer-to-peer page, ' || COALESCE(pf.status, 'open') AS detail
            FROM peer_fundraisers pf WHERE pf.org_id = ? AND pf.person_id = ?
             AND (TO_CHAR(pf.created_at AT TIME ZONE ${orgTz('pf')}, 'YYYY-MM-DD') <= ?)`,
    args: [p.from, p.to, orgId, p.donor, p.to] }),
  auction: (orgId, p) => ({
    sql: `SELECT i.id, 'auction_item' AS type, bd.donor_id, i.title AS name, TO_CHAR(MAX(b.created_at) AT TIME ZONE ${orgTz('i')}, 'YYYY-MM-DD') AS date,
                 NULL::numeric AS amount, 'Highest bid $' || TO_CHAR(MAX(b.amount), 'FM999,999,990.00') AS detail
            FROM auction_bids b JOIN auction_bidders bd ON bd.id = b.bidder_id AND bd.org_id = b.org_id
            JOIN auction_items i ON i.id = b.item_id AND i.org_id = b.org_id
           WHERE b.org_id = ? AND bd.donor_id = ? AND TO_CHAR(b.created_at AT TIME ZONE ${orgTz('b')}, 'YYYY-MM-DD') >= ? AND TO_CHAR(b.created_at AT TIME ZONE ${orgTz('b')}, 'YYYY-MM-DD') <= ?
           GROUP BY i.id, bd.donor_id, i.title`,
    args: [orgId, p.donor, p.from, p.to] }),
  pledges: (orgId, p) => ({
    sql: `SELECT pl.id, 'pledge' AS type, pl.donor_id, 'Pledge' AS name, TO_CHAR(pl.created_at AT TIME ZONE ${orgTz('pl')}, 'YYYY-MM-DD') AS date,
                 ROUND(pl.amount::numeric, 2) AS amount, INITCAP(COALESCE(pl.status, 'open')) AS detail
            FROM pledges pl WHERE pl.org_id = ? AND pl.donor_id = ? AND COALESCE(pl.is_shell, false) = false
             AND TO_CHAR(pl.created_at AT TIME ZONE ${orgTz('pl')}, 'YYYY-MM-DD') >= ? AND TO_CHAR(pl.created_at AT TIME ZONE ${orgTz('pl')}, 'YYYY-MM-DD') <= ?`,
    args: [orgId, p.donor, p.from, p.to] }),
  conversations: (orgId, p) => ({
    sql: `SELECT i.id, i.type, i.donor_id, INITCAP(i.type) AS name, LEFT(i.date::text, 10) AS date, NULL::numeric AS amount,
                 LEFT(COALESCE(i.note, ''), 140) AS detail
            FROM interactions i WHERE i.org_id = ? AND i.donor_id = ? AND i.type = ANY(?)
             AND LEFT(i.date::text, 10) >= ? AND LEFT(i.date::text, 10) <= ?
          UNION ALL
          SELECT ce.id, 'meeting' AS type, ?::text AS donor_id, COALESCE(ce.title, 'Meeting') AS name, TO_CHAR(ce.starts_at AT TIME ZONE ${orgTz('ce')}, 'YYYY-MM-DD') AS date,
                 NULL::numeric AS amount, 'On the calendar' AS detail
            FROM calendar_events ce WHERE ce.org_id = ? AND ? = ANY(ce.person_ids) AND ce.dismissed_at IS NULL
             AND TO_CHAR(ce.starts_at AT TIME ZONE ${orgTz('ce')}, 'YYYY-MM-DD') >= ? AND TO_CHAR(ce.starts_at AT TIME ZONE ${orgTz('ce')}, 'YYYY-MM-DD') <= ?
             AND NOT EXISTS (SELECT 1 FROM interactions x WHERE x.org_id = ce.org_id AND x.donor_id = ? AND x.type = 'meeting'
                              AND LEFT(x.date::text, 10) = TO_CHAR(ce.starts_at AT TIME ZONE ${orgTz('ce')}, 'YYYY-MM-DD'))`,
    args: [orgId, p.donor, CONVERSATION_TYPES, p.from, p.to, p.donor, orgId, p.donor, p.from, p.to, p.donor] }),
  journeys: (orgId, p) => ({
    sql: `SELECT cp.id, 'journey' AS type, cp.donor_id, COALESCE(cp.template_name, 'A journey') AS name,
                 LEFT(COALESCE(cp.applied_on::text, TO_CHAR(cp.created_at AT TIME ZONE ${orgTz('cp')}, 'YYYY-MM-DD')), 10) AS date, NULL::numeric AS amount, INITCAP(COALESCE(cp.status, 'active')) AS detail
            FROM cultivation_plans cp WHERE cp.org_id = ? AND cp.donor_id = ?
             AND LEFT(COALESCE(cp.applied_on::text, TO_CHAR(cp.created_at AT TIME ZONE ${orgTz('cp')}, 'YYYY-MM-DD')), 10) >= ? AND LEFT(COALESCE(cp.applied_on::text, TO_CHAR(cp.created_at AT TIME ZONE ${orgTz('cp')}, 'YYYY-MM-DD')), 10) <= ?`,
    args: [orgId, p.donor, p.from, p.to] }),
};

// One gift, as a person's own record reads it: the fund it went to is the line
// ("Unrestricted" when none was named, exactly as the `gifts` source says it),
// and how it was paid is the detail. The amount is the gift's own amount and
// nothing else — a refund is a gift with a negative amount and comes off the
// total here, the same as it does in `gifts`.
// NUMBERS-2 · THE DEFINITIONS, written once. The help panel, the "?" beside
// each number and every screen read these words.
const AVERAGE_WORDS = "Average gift: the total of the counted gifts divided by how many there are, to the cent. A refund comes off the total and is not a gift. Soft and matching credits are not gifts. Pledges do not count until they are paid; each payment on one is a gift.";
const { RETENTION_WORDS } = require("../../shared/retentionWords.js");   // FIX-67 item 2: the one sentence
const RETENTION_SAME_POINT_WORDS = "Retention at the same point last year: of the people who gave the fiscal year before last, the share who had given again by this date last year. Use it to compare this year so far with last year.";
// The retention-window params for retention at this point last year, from a
// computeRetentionRate result: the year before last against last year up to
// this date a year ago.
function sameDatesLastYear(period) {
  return { from1: addYears(period.from1, -1), to1: addYears(period.to1, -1), from0: period.from1, to0: addYears(period.to0, -1) };
}
const ROUND2 = v => money.toDollars(money.toCents(String(v ?? "0")) ?? 0);
const DONOR_GIFT_SELECT = `SELECT g.id, 'gift' AS type, g.donor_id, COALESCE(f.name, '${NO_FUND}') AS name, g.date,
              ROUND(g.amount::numeric, 2) AS amount,
              COALESCE(NULLIF(g.payment_method, ''), INITCAP(NULLIF(g.type, ''))) AS detail
         FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
         LEFT JOIN fin_funds f ON f.id = g.fund_id AND f.org_id = g.org_id
        WHERE g.org_id = ? AND d.deleted_at IS NULL AND g.donor_id = ?`;

const ONLINE_GIFT_SQL = "(g.stripe_payment_id IS NOT NULL OR g.giving_page_id IS NOT NULL OR g.giving_source_id IS NOT NULL)";
// HOME-3 · WHICH MONEY BELONGS TO AN EVENT, said once: the event-* sources and
// numbers.eventsRaised read these. A gift belongs by its event (or, for an
// older gift, the event's campaign or name), from a person still on file, and
// never a soft or matching credit. A pledge's unpaid installment belongs by
// the pledge's event; "this year" is before the event's first anniversary
// (every installment when the event's date is not known), "later" after.
// The unpaid installments of open pledges falling due on or before (<=) or
// before (<) a day, plus what is left on a pledge with no schedule by its due
// date. Overdue and due-this-year differ only in the day and the comparison.
function pledgesDueSql(orgId, day, op) {
  // LEDGER-1 / PLEDGES-3: the rule and the row words live with the pledge
  // numbers (shared/numbers/pledges.js dueRowsSql).
  return require("../../shared/numbers/pledges").dueRowsSql(orgId, day, op);
}

// EVENTS-1 item 6 · After the event's First-time givers and Sponsors, one SQL
// each (the figure sources and the sponsor thank-you read them). Takes
// (orgId, eventId). SWEEP-4: a deleted person is in neither.
// Each PERSON once: two gifts on their first day were two first-time givers.
// NUMBERS-10 item 5: a person's first gift ever, and it is this event's (shared/numbers/eventFirstGift.js).
const { EVENT_FIRST_TIME_SQL } = require("../../shared/numbers/eventFirstGift");
const EVENT_SPONSORS_SQL = `SELECT a.id, a.donor_id, a.name, a.recognition, a.sponsor_pledge_id, l.name AS level_name, l.price::float AS price
               FROM event_attendees a JOIN event_levels l ON l.id=a.level_id
               LEFT JOIN donors sd ON sd.id=a.donor_id AND sd.org_id=a.org_id
              WHERE a.org_id=? AND a.event_id=? AND l.kind='sponsor' AND a.status <> 'cancelled' AND (a.donor_id IS NULL OR sd.deleted_at IS NULL)
              ORDER BY l.price DESC, a.name`;
// IMPORT-5: an installment with no set due date counts by its place in the
// pledge: the first is pledged at the event, the later ones are later years.
// FUNDRAISING-2: every gift for an event and every pledge made at it, by
// person. Takes (orgId, eventId) twice.
const EVENT_GIVERS_SQL = `SELECT g.donor_id, ${require("../../shared/numbers/refunds").KEPT_AMOUNT("g")} AS amount FROM events e JOIN gifts g ON g.org_id = e.org_id AND ${EVENT_GIFT_MATCH("g", "e")}
                            WHERE e.org_id = ? AND e.id = ?
                          UNION ALL
                          SELECT p.donor_id, p.amount FROM pledges p
                            WHERE p.org_id = ? AND p.event_id = ? AND p.status <> 'cancelled'`;
const EVENT_PLEDGE_OPEN = (i = "i", p = "p", e = "e", later = false) => {
  const due = `${i}.due_date < TO_CHAR((${e}.date + INTERVAL '1 year')::date, 'YYYY-MM-DD')`;
  return `${p}.status = 'open' AND ${i}.paid_gift_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM donors dx WHERE dx.id = ${p}.donor_id AND dx.org_id = ${p}.org_id AND dx.deleted_at IS NOT NULL)
   AND ${later ? `${e}.date_unknown IS NOT TRUE AND (${i}.due_date IS NULL AND ${i}.seq > 1 OR ${i}.due_date IS NOT NULL AND NOT (${due}))`
              : `(${e}.date_unknown IS TRUE OR (${i}.due_date IS NULL AND ${i}.seq = 1) OR ${due})`}`;
};
function giftsWhere(p, args) {
  let w = "";
  if (p.fund === "none") w += " AND f.id IS NULL";
  else if (p.fund) { w += " AND f.id = ?"; args.push(p.fund); }
  if (p.restricted !== undefined) { w += " AND COALESCE(f.restricted,false) = ?"; args.push(p.restricted); }
  if (p.campaign) { w += " AND g.campaign_id = ?"; args.push(p.campaign); }
  // REPORTS-4: online is the giving summary's split; page is the giving page
  // the gift came through. POLISH-1 Part 6: online is money that was PAID
  // online, by any door Steward can see: Stripe (its giving pages and
  // checkout), a giving page, or a connected giving source (PayPal, Zeffy,
  // Givebutter, Square). A PayPal gift read from the source used to count as
  // "recorded by hand". An imported gift is offline whatever its old method,
  // because Steward cannot see how it was paid.
  if (p.online === true) w += " AND " + ONLINE_GIFT_SQL;
  else if (p.online === false) w += " AND NOT " + ONLINE_GIFT_SQL;
  if (p.bookkeeper === true) { w += " AND LOWER(TRIM(COALESCE(g.type,''))) <> ALL(?::text[])"; args.push(BOOKKEEPER_EXCLUDED_TYPES); }
  // NUMBERS-2: an average or a median is over the counted gifts (AVERAGE_WORDS):
  // soft and matching credit rows are not gifts.
  else if (p.measure === "mean" || p.measure === "median") { w += " AND LOWER(TRIM(COALESCE(g.type,''))) <> ALL(?::text[])"; args.push(BOOKKEEPER_EXCLUDED_TYPES); }
  // TRUTH-3: a count, an average and a median are over COUNTED gifts
  // (shared/numbers/giftCount.js: hard credit, above $0), so the headline's
  // count and the average's divisor are one number. A $0 row shows in history.
  // TRUTH-6 (W-1107-Donors-21X): COUNTED is the whole rule, a gift refunded in
  // full included (the header said 503 over a monthly table of 502).
  // FLOWS-14 (W-1116-Fundraising-07): the average is the total's own rows (refunds on their day
  // included, as the total takes them) over the counted gifts among them (per_gift), so the
  // average times the gift count is the total shown, always. It read each gift at its net,
  // so a refund with no gift in the period (one left standing by a deposit undo) moved the
  // total and not the average: $1,249.14 where $805,672.28 over 645 gifts is $1,249.10.
  if (p.measure === "median" || p.measure === "count") w += ` AND ${require("../../shared/numbers/giftCount").COUNTED("g")}`;
  else w += " AND g.amount <> 0";   // TRUTH-4: a sum's rows are counted rows and refunds; a $0 row is said apart (giftCount.js)
  const PAGE = require("../../shared/numbers/refunds").PLACE_OF("g", "giving_page_id");   // FIX-215: a refund is in its gift's page
  if (p.gpage === "none") w += ` AND ${PAGE} IS NULL`;   // MONEY-2 item 4: `gpage`, the drawer keeps `page`
  else if (p.gpage) { w += ` AND ${PAGE} = ?`; args.push(p.gpage); }
  if (p.donor) { w += " AND g.donor_id = ?"; args.push(p.donor); }
  if (p.assigned) { w += " AND d.assigned_to = ?"; args.push(p.assigned); }
  return w;
}

// The ≥90% set: givers in the window, largest first, while the giving before
// each one is still under ninety per cent of the window's total.
function topGiversSql(orgId, p) {
  return {
    sql: `WITH t AS (
            SELECT d.id, d.name, ${NMONEY.MONEY_SUM("g")}::numeric AS v, ${require("../../shared/numbers/notGivers").LAST_DAY("g")} AS last
              FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
             WHERE g.org_id = ? AND d.deleted_at IS NULL AND ${require("../../shared/numbers/givingBetween").IN_SPAN("g")}
             GROUP BY d.id, d.name),
          r AS (
            SELECT t.*, COALESCE(SUM(v) OVER (ORDER BY v DESC, id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before,
                   SUM(v) OVER () AS total FROM t)
          SELECT id, 'person' AS type, id AS donor_id, name, last AS date, ROUND(v, 2) AS amount, NULL::text AS detail
            FROM r WHERE total > 0 AND before < total * 0.9`,
    args: [orgId, p.from, p.to],
    order: "amount DESC, id",
  };
}

// PARITY-2 Part 4: one row per item whose bidding has closed with a winner:
// the winning bid, the winner, and whether they have paid.
function auctionWinsSql(orgId, p) {
  return {
    sql: `WITH top AS (${auctionCore.TOP_BIDS_SQL})
          SELECT i.id, 'auction_item' AS type, bd.donor_id, bd.name, ${require("../../shared/numbers/orgTime").orgDayTextSql("top.created_at", "i.org_id")} AS date,
                 ROUND(top.amount::numeric, 2) AS amount,
                 i.title || CASE WHEN ${require("../core/itemPaid").PAID_SQL("i")} THEN ' · paid' ELSE ' · not paid yet' END AS detail
            FROM auction_items i JOIN auctions a ON a.id = i.auction_id AND a.org_id = i.org_id
            JOIN top ON top.item_id = i.id
            JOIN auction_bidders bd ON bd.id = top.bidder_id AND bd.org_id = i.org_id
           WHERE i.org_id = ? AND i.auction_id = ?
             AND LEAST(a.closes_at, COALESCE(i.closed_at, a.closes_at)) <= NOW()`,
    args: [orgId, p.auction, orgId, p.auction],
    order: "amount DESC, id",
  };
}

// SPLIT-2 end
const { SOURCES } = require("./registry");   // HOUSE-1: the one registry, filled by index.js
// SPLIT-2 figureSources.js piece 44

// ── HELPERS THE SOURCES SHARE ──────────────────────────────────────────────
// One retention computation per request: the rate, its numerator and its
// denominator are three reads of the SAME cohorts, never three computations.
function retentionOf(orgId, deps) {
  deps.__retention = deps.__retention || {};
  return deps.__retention[orgId] || (deps.__retention[orgId] = deps.computeRetentionRate(orgId));
}

async function cohortRows(orgId, ids, detail) {
  if (!ids.length) return [];
  const found = await query(`SELECT id, name, last_gift_date FROM donors WHERE org_id = ? AND id = ANY(?)`, [orgId, ids]);
  const byId = new Map(found.map(d => [d.id, d]));
  // One row per id in the cohort, found or not: the count is the cohort's
  // size, and a record that has since been deleted still counted in it.
  return ids.map(id => ({
    id, type: "person", donor_id: byId.has(id) ? id : null,
    name: byId.get(id)?.name || "A record that has since been deleted",
    date: byId.get(id)?.last_gift_date ? String(byId.get(id).last_gift_date).slice(0, 10) : null,
    amount: null, detail,
  }));
}

async function firstGiftDate(orgId) {
  const [r] = await query(`SELECT MIN(date) AS d FROM gifts WHERE org_id = ?`, [orgId]);
  return r && r.d ? String(r.d).slice(0, 10) : null;
}

// A year on, on the same civil day (Feb 29 lands on Feb 28).
function addYears(dateStr, n) {
  const c = orgTime.parseCivil(dateStr);
  if (!c) return null;
  const d = c.m === 2 && c.d === 29 ? 28 : c.d;
  return `${c.y + n}-${String(c.m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

// WHEN RETENTION WILL APPEAR, from the organisation's own data. It needs the
// history floor (eighteen months since the first gift) and a prior calendar
// year with enough givers for a rate to mean anything (RETENTION_FLOOR).
async function retentionBlank(orgId, r, dd) {
  const floor = r.floor || { minPriorYearDonors: 20, minHistoryDays: 548 };
  const first = await firstGiftDate(orgId);
  if (!first) {
    return "Retention compares each year's givers with the year before, and there are no gifts in Steward yet. It appears once a full year of giving is in.";
  }
  const byHistory = orgTime.addDays(first, floor.minHistoryDays);
  const nextJan = (r.period && r.period.next) || `${r.year + 1}-01-01`;
  let when, extra = "";
  if (r.prevYearCount >= floor.minPriorYearDonors) when = byHistory;
  else {
    when = byHistory > nextJan ? byHistory : nextJan;
    if (r.thisYearCount < floor.minPriorYearDonors) {
      extra = ` It also needs at least ${floor.minPriorYearDonors} people who gave in one year; ${r.thisYearCount} ${r.thisYearCount === 1 ? "has" : "have"} given so far this year.`;
    }
  }
  return `Retention compares each year's givers with the year before, and it needs a full year of giving in Steward to mean anything. It appears on ${dd(when)}.${extra}`;
}

// ── REPORTS-5 · WHAT THE OLD SYSTEM SAID YOU RAISED ────────────────────────
// For a period (a year, usually), the one imported file whose numbers stand
// for total giving: a giving summary or a board report's total-raised row
// before a by-fund breakdown (the same money, split), and the newest file of
// that kind if there are several, so two files are never added together.
// Returns null when no imported total covers the period. The value is the
// `historical-totals` source's value for that one file, so it opens and foots.
//
// RECONCILE-1: `baseline: true` is the stand-in a COMPARISON uses (the giving
// summary's last year, the Board's, the board pack's, Goals): only the report
// a person chose with "Use as last year's total", never one picked for her.
// Without it, the old report is shown BESIDE Steward's number, as before.
// A file's lines inside a range can cover only part of it (two years of five). `fills` says whether they run from its
// first day to its last; when they don't, whoever shows the amount names `daysWords`, the days it is for, and never
// says it is the period's.
function oldReportDays(lines, from, to) {
  const spans = [];
  for (const l of lines.sort((a, b) => orgTime.compareCivil(a.from, b.from) || orgTime.compareCivil(a.to, b.to))) {
    const last = spans[spans.length - 1];
    if (last && orgTime.daysBetween(last.to, l.from) <= 1) { if (orgTime.compareCivil(l.to, last.to) > 0) last.to = l.to; } else spans.push({ from: l.from, to: l.to });
  }
  const day = (d, year = true) => orgTime.civilLocale(d, { month: "long", day: "numeric", ...(year ? { year: "numeric" } : {}) });
  return { fills: spans.length === 1 && spans[0].from === from && spans[0].to === to,
    daysWords: spans.map(x => `${day(x.from, x.from.slice(0, 4) !== x.to.slice(0, 4))} to ${day(x.to)}`).join(" and ") };
}
const GIVING_KIND_RANK = { giving_summary: 1, board_report: 1, by_fund: 2 };
async function historicalGiving(orgId, from, to, { baseline = false } = {}) {
  let only = null;
  if (baseline) {
    const [b] = await query(
      `SELECT b.sheet_id FROM old_report_baselines b
         JOIN stored_sheets s ON s.id = b.sheet_id AND s.org_id = b.org_id AND s.removed_at IS NULL
        WHERE b.org_id = ? AND b.period_from >= ? AND b.period_to <= ?
        ORDER BY b.created_at DESC LIMIT 1`, [orgId, from, to]);
    if (!b) return null;
    only = b.sheet_id;
  }
  const rows = await query(
    `SELECT h.sheet_id, h.report_kind, MAX(h.created_at) AS at, MAX(h.source_system) AS system, MAX(h.file_name) AS file_name
       FROM historical_totals h
      WHERE h.org_id = ? AND h.counts_as_giving AND h.period_from >= ? AND h.period_to <= ? AND ${OLD_REPORT_ON("h")}${only ? " AND h.sheet_id = ?" : ""}
      GROUP BY h.sheet_id, h.report_kind`, only ? [orgId, from, to, only] : [orgId, from, to]);
  if (!rows.length) return null;
  rows.sort((a, b) => (GIVING_KIND_RANK[a.report_kind] || 9) - (GIVING_KIND_RANK[b.report_kind] || 9) || new Date(b.at) - new Date(a.at));
  const pick = rows[0];
  const source = { key: "historical-totals", params: { from, to, sheet: pick.sheet_id, giving: true } };
  const f = await figureValue(orgId, source);
  const days = oldReportDays(await query(
    `SELECT DISTINCT period_from AS "from", period_to AS "to" FROM historical_totals
      WHERE org_id = ? AND sheet_id = ? AND counts_as_giving AND period_from >= ? AND period_to <= ?`, [orgId, pick.sheet_id, from, to]), from, to);
  return { value: f.value, cents: f.cents, source, ...days, system: pick.system || null, fileName: pick.file_name || null,
    label: "From your old system", baseline: !!only, note: `From your old system: ${pick.system || "an old system"}, ${pick.file_name || "a file"}.${days.fills ? "" : ` It covers only ${days.daysWords}.`}${only ? " Chosen as the total to compare against, because Steward has no gifts for that time." : ""} Kept beside Steward's numbers, never added into them.` };
}

// ── THE ENGINE ─────────────────────────────────────────────────────────────
// The sources that live in their own modules (yoy, ledger, brought in, households, volunteers, audience…).
// SPLIT-2 end
// SPLIT-2 figureSources.js piece 46
function sourceDef(key) { return Object.prototype.hasOwnProperty.call(SOURCES, key) ? SOURCES[key] : null; }

const num = v => (v === null || v === undefined ? null : Number(v));
function shapeRow(r, dd) {
  const date = r.date ? String(r.date).slice(0, 10) : null;
  return {
    id: String(r.id), type: r.type, donorId: r.donor_id || null, name: r.name || "",
    // IMPORT-4: a gift with no date says so, so the drawer never shows a blank.
    date, dateLabel: date ? dd(date) : (r.type === "gift" ? "No date" : ""), amount: num(r.amount), detail: r.detail || null,
    // EVENTS-3: a party's row carries its people, each opening their own record
    ...(Array.isArray(r.people) ? { people: r.people.map(x => ({ donorId: x.noRecord ? null : x.id, name: x.name })) } : {}),
    // FLOWS-11: a counted source says which rows are gifts, and lists each gift's refunds under it
    ...(r.counted != null ? { counted: !!r.counted } : {}),
    ...(Array.isArray(r.refunds) && r.refunds.length ? { refunds: r.refunds.map(x => shapeRow({ ...x, counted: false }, dd)) } : {}),
  };
}
// FIX-60: a TOTAL is not a gift. money.toCents refuses anything over the
// largest single gift ($100,000,000), so a lifetime total above that read $0
// (found by the units rule: "a total of 0.00 over rows that add to
// 902408740.33"). A sum from the database is parsed exactly from its digits.
function sumCents(v) {
  const m = /^(-)?(\d*)(?:\.(\d+))?$/.exec(String(v ?? "0").trim());
  if (!m) return money.toCents(String(v ?? "0")) ?? 0;
  const frac = ((m[3] || "") + "00").slice(0, 2), rest = (m[3] || "").slice(2);
  let c = Number(m[2] || "0") * 100 + Number(frac);
  if (rest && Number(rest[0]) >= 5) c += 1;   // half up, as money.toCents does
  return m[1] ? -c : c;
}

function valueOf(measure, agg) {
  if (measure === "sum") { const c = sumCents(agg.s); return { value: money.toDollars(c), cents: c }; }
  if (measure === "avg") return { value: agg.n > 0 ? Math.round(Number(agg.a) || 0) : 0, cents: null };
  // PARITY-1 — an average of MONEY, to the cent: the rows' own sum in cents
  // divided by their count, so the drawer's total over its count is the figure.
  // POLISH-1: per gift = the rows' total (refunds included, as negatives)
  // over the number of rows that are gifts (amount above zero).
  if (measure === "per_gift") {
    const c = sumCents(agg.s);
    const g = Number(agg.g) || 0;
    const m = g > 0 ? Math.round(c / g) : 0;
    return { value: money.toDollars(m), cents: m };
  }
  if (measure === "mean") {
    const c = sumCents(agg.s);
    const m = agg.n > 0 ? Math.round(c / Number(agg.n)) : 0;
    return { value: money.toDollars(m), cents: m };
  }
  // REPORTS-4: the middle gift: half the rows are at or below it, half at or
  // above. It does not add up; it is checked against the sorted rows instead.
  if (measure === "median") {
    const c = sumCents(agg.m);
    return { value: agg.n > 0 ? money.toDollars(c) : 0, cents: agg.n > 0 ? c : 0 };
  }
  return { value: Number(agg.n) || 0, cents: null };
}
// LEDGER-1 item 5: every paged read ends on the row's id and amount (columns every source has), so
// two rows that tie on the source's order always land in the same order and no page repeats a row
// another page holds. (The whole row, x::text, was tried first: on a 15k-gift org it made every
// drawer read sort by row text, and the truth check's parallel reads went "busy".) `x` is the row alias both readers use (plainFigure, giftRows.giftRowsPage).
function orderClause(o) { return `${o || "date DESC NULLS LAST, id DESC"}, x.id, x.amount`; }

async function plainFigure(orgId, def, key, p, deps, { page, pageSize, rows: wantRows, valueOnly }) {
  const measure = def.measure(p);
  const DD = await displayDateMod();
  const dd = d => DD.displayDate(d);
  let agg, pageRows, countsGifts = false;   // FLOWS-9: a source whose rows carry `counted`
  // FIX-96: `has` names the kind of row a person's figure is made of. On their own page, somebody with none of them has a
  // figure of no rows, and nothing is asked (server/core/personHas.js).
  const own = def.has && def.has(p);
  if (own && await personHas().none(own[0], orgId, own[1])) {
    agg = { n: 0, g: 0, cn: 0, s: "0", a: null, m: null };
    pageRows = [];
  } else if (def.js) {
    const all = await withoutErased(orgId, measure, await def.js(orgId, p, deps));
    // FIX-65: a row's amount is a value Steward worked out, read exactly (storedCents): toCents refuses a $1,000,000,000 row
    // a file said, and the import check's "Set aside" figure opened rows that read $0.
    const sum = all.reduce((s, r) => s + (money.storedCents(r.amount ?? 0) ?? 0), 0);
    const avg = all.length ? all.reduce((s, r) => s + (Number(r.amount) || 0), 0) / all.length : 0;
    agg = { n: all.length, g: all.filter(r => Number(r.amount) > 0).length, s: String(money.toDollars(sum)), a: avg, m: String(medianOf(all.map(r => Number(r.amount) || 0))) };
    pageRows = wantRows ? all.slice((page - 1) * pageSize, page * pageSize) : [];
    // EVENTS-3: rows that are parties carry their people; the figure says how many
    if (all.some(r => Array.isArray(r.people))) agg.people = all.reduce((n, r) => n + (Array.isArray(r.people) ? r.people.length : 1), 0);
  } else {
    // `sql` may be an async builder: a source whose SQL needs something only
    // an ESM module knows (the open proposal stages) awaits it here. Awaiting
    // a plain object is a no-op, so every existing source is untouched.
    // FIX-96: a total and its count, asked together (deps.totals), were two passes over the same gifts. The rows a count
    // counts are the total's rows that are `counted`, and the total's pass says how many (cn), so the count reads that one.
    const inTotal = !!(def.countInTotal && valueOnly && deps.totals && measure === "count");
    const built = await def.sql(orgId, inTotal ? { ...p, measure: "sum" } : p);
    const { sql, args, order, zeroOnFile } = peopleOnly(orgId, measure, built);
    countsGifts = !!built.countsGifts;
    // SCALE-1: the total and the page are independent reads; one parallel batch.
    // POLISH-1: g is the rows that are gifts (above zero), for per_gift.
    // LOAD-2: figures asked together over the same rows (a total, its count, its average) read one pass, not one each:
    // `deps.totals`, when the caller hands one in, keeps each statement's answer for that one call.
    const once = (text, a) => { const m = deps.totals, k = m && JSON.stringify([text, a]); if (!m) return query(text, a); if (!m.has(k)) m.set(k, query(text, a)); return m.get(k); };
    const [[a0], rowsRead] = await Promise.all([
      once(`SELECT COUNT(*)::int AS n, (${countsGifts ? "COUNT(DISTINCT x.id) FILTER (WHERE x.counted)" : "COUNT(*) FILTER (WHERE amount > 0)"})::int AS g, COALESCE(SUM(amount), 0)::text AS s, AVG(amount) AS a${countsGifts ? ", COUNT(*) FILTER (WHERE x.counted)::int AS cn" : ""}${measure === "median" ? ", PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY amount)::numeric(14,2)::text AS m" : ""} FROM (${sql}) x`, args),
      wantRows && !countsGifts
        ? query(`SELECT * FROM (${sql}) x ORDER BY ${orderClause(order)} LIMIT ? OFFSET ?`, [...args, pageSize, (page - 1) * pageSize])
        : Promise.resolve([]),
    ]);
    const a = agg = { ...a0, ...(inTotal ? { n: a0.cn } : {}) };
    pageRows = rowsRead;
    // FLOWS-11 (W-1113-Fundraising-01): a count of gifts pages its gifts; refunds ride under them.
    // LOAD-2: the value alone (figureValue) needs only how many gifts page, which the total's own pass counted;
    // the refunds and not-counted rows are a second pass over the same gifts, read when the rows are.
    if (countsGifts && valueOnly) agg.pagedRows = a.cn;
    else if (countsGifts) pageRows = await giftRows().pageInto(query, agg, { sql, args }, { page, pageSize, order: orderClause(order), wantRows, restMax: pageSize >= PAGE_MAX ? 1000000 : undefined });
    if (zeroOnFile && !valueOnly) agg.zero = Number(((await query(zeroOnFile.sql, zeroOnFile.args))[0] || {}).n) || 0;
  }
  const { value, cents } = valueOf(measure, agg);
  const shaped = pageRows.map(r => shapeRow(r, dd)), extras = giftRows().answerExtras(agg, r => shapeRow(r, dd));   // FLOWS-11: listedRows, notCounted
  await hideErased(orgId, shaped, extras);   // SAFE-8: an erased person's gift is an anonymous gift, their shift an erased volunteer's
  return {
    key, params: p, measure, amountKind: def.amountKind || "money", label: def.label, sentence: def.sentence(p, dd),
    value, cents, blank: null,
    rows: shaped, page, pageSize, totalRows: Number(agg.pagedRows ?? agg.n) || 0,
    ...extras,
    ...(measure === "per_gift" || countsGifts ? { giftCount: Number(agg.g) || 0 } : {}),
    ...(agg.people != null ? { people: agg.people } : {}),
    ...(agg.zero ? { alsoOnFile: { zero: agg.zero, sentence: require("../../shared/numbers/giftCount").alsoOnFile(agg.zero) } } : {}),
  };
}

// ERASE-2 item 3 (TRUTH-2) · A COUNT NEVER COUNTS AN ERASED PERSON, AND ITS ROWS NEVER LIST ONE. Any figure that is not
// money (a count, an average of days) leaves out the rows that are only about an erased person, in the same statement that
// counts them, so the count and the rows stay one set. A sum, an average gift or a median keeps every gift.
const MONEY_MEASURES = new Set(["sum", "per_gift", "mean", "median"]);
function peopleOnly(orgId, measure, built) {
  if (MONEY_MEASURES.has(measure) || built.countsGifts) return built;
  return { ...built, sql: giftPerson().WITHOUT_ERASED(built.sql), args: [...built.args, orgId] };
}
async function withoutErased(orgId, measure, rows) {
  const GP = giftPerson();
  if (MONEY_MEASURES.has(measure) || !(rows || []).some(r => r && (r.people || (r.donor_id && !GP.keepsRow(r.type))))) return rows;
  const erased = new Set((await query(`SELECT id FROM donors WHERE org_id = ? AND erased_at IS NOT NULL`, [orgId])).map(r => r.id));
  return GP.dropErased(rows, erased);
}

// SAFE-8 item 1 and 3 · THE ONE PLACE A FIGURE ROW GETS ITS PERSON. Every figure's rows (Home's Recent gifts, every
// drawer, Atlas's lists, each figure's CSV) pass here: a row naming an erased person keeps its amount and loses its
// name and its link (shared/numbers/giftPerson.js). One indexed read by id, and none when no row names a person.
async function hideErased(orgId, rows, extras) {
  const GP = giftPerson();
  const lists = [rows, extras && extras.notCounted && extras.notCounted.rows].filter(Array.isArray);
  const ids = new Set(); for (const l of lists) GP.personIdsOf(l, ids);
  if (!ids.size) return;
  const erased = await personHas().erased(orgId, [...ids]);
  for (const l of lists) GP.hideErasedRows(l, erased);
}

function medianOf(xs) {
  const v = xs.slice().sort((a, b) => a - b);
  if (!v.length) return 0;
  const mid = Math.floor(v.length / 2);
  return Math.round((v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2) * 100) / 100;
}

// ── REPORTS-4 · EVERY ROW, AND THE ONE FOOTING RULE ────────────────────────
// allRows: every row behind a source, page by page through the same figure()
// the panel reads, so an export, a "save as a group" and the footing check all
// see exactly the rows the drawer shows. A ratio's rows are its numerator's
// (the people it counts); a difference's are its first part's.
async function allRows(orgId, source, deps = {}) {
  const out = [], rest = [];
  let seen = 0;
  for (let page = 1; page <= 500; page++) {
    const f = await figure(orgId, source, deps, { page, pageSize: PAGE_MAX });
    if (!f) return null;
    if (f.parts) return allRows(orgId, f.parts[0].source, deps);
    // FLOWS-11: every row, each gift's refunds after it and the not-counted rows once (giftRows.js).
    seen += giftRows().flattenInto(f, page, out, rest);
    if (seen >= f.totalRows || !f.rows.length) break;
  }
  out.push(...rest);
  return out;
}

// footCheck: THE footing rule, one function for every figure. A sum foots to
// the cent, a count to the row, a mean to the rows' total over their count,
// a median to the middle of the sorted rows, and a percentage to its two
// halves, each footed the same way. `foots` is true only when every part does.
async function footCheck(orgId, source, deps = {}) {
  const f = await figure(orgId, source, deps, { page: 1, pageSize: 1 });
  if (!f) return null;
  if (f.parts) {
    const parts = [];
    for (const pt of f.parts) parts.push(await footCheck(orgId, pt.source, deps));
    const [a, b] = [f.parts[0].value, f.parts[1] ? f.parts[1].value : null];
    let expect = null;
    if (f.measure === "difference") expect = money.toDollars((f.parts[0].cents || 0) - (f.parts[1].cents || 0));
    else if (b > 0) expect = Math.round(f.formula === "change" ? ((a - b) / b) * 100 : (a / b) * 100);
    return { key: f.key, measure: f.measure, value: f.value, rowsCount: null, rowsFoot: expect, parts,
      foots: parts.every(x => x.foots) && (f.value === null || f.value === expect) };
  }
  const rows = await allRows(orgId, source, deps);
  const cents = rows.map(r => money.toCents(String(r.amount ?? "0")) ?? 0);
  const sum = cents.reduce((x, y) => x + y, 0);
  let rowsFoot, foots;
  if (f.measure === "sum") { rowsFoot = money.toDollars(sum); foots = sum === f.cents; }
  else if (f.measure === "per_gift") { const g = rows.filter(r => (r.counted !== undefined ? r.counted : Number(r.amount) > 0)).length; /* FLOWS-11: the counted gifts */ const m = g ? Math.round(sum / g) : 0; rowsFoot = money.toDollars(m); foots = m === f.cents; }
  else if (f.measure === "mean") { const m = rows.length ? Math.round(sum / rows.length) : 0; rowsFoot = money.toDollars(m); foots = m === f.cents; }
  else if (f.measure === "median") { rowsFoot = medianOf(rows.map(r => Number(r.amount) || 0)); foots = Math.round(rowsFoot * 100) === f.cents; }
  else if (f.measure === "avg") { rowsFoot = rows.length ? Math.round(rows.reduce((x, r) => x + (Number(r.amount) || 0), 0) / rows.length) : 0; foots = rowsFoot === f.value; }
  else { rowsFoot = rows.length; foots = rows.length === f.value; }
  return { key: f.key, measure: f.measure, value: f.value, rowsCount: rows.length, rowsFoot, foots };
}

async function figure(orgId, source, deps = {}, opts = {}) {
  const key = String(source && source.key || "");
  const def = sourceDef(key);
  if (!def) return null;
  const p = readParams(def, source.params || {});
  const page = Math.max(1, parseInt(opts.page, 10) || 1);
  const pageSize = Math.min(PAGE_MAX, Math.max(1, parseInt(opts.pageSize, 10) || 50));
  const wantRows = opts.rows !== false;
  if (!def.ratio && !def.difference) return plainFigure(orgId, def, key, p, deps, { page, pageSize, rows: wantRows, valueOnly: opts.valueOnly === true });

  // A PERCENTAGE OPENS BOTH HALVES. Each part is a source of its own; the
  // value is computed from the parts' values, never alongside them.
  const DD = await displayDateMod();
  const dd = d => DD.displayDate(d);
  const partDefs = def.parts(p);
  const parts = [];
  for (const pd of partDefs) {
    const f = await figure(orgId, { key: pd.key, params: pd.params }, deps, { page: 1, pageSize, rows: wantRows, valueOnly: opts.valueOnly === true });
    parts.push({ ...f, role: pd.role, label: pd.label, source: { key: pd.key, params: pd.params } });
  }
  let value = null, cents = null, blank = null, measure;
  if (def.difference) {
    measure = "difference";
    cents = (parts[0].cents || 0) - (parts[1].cents || 0);
    value = money.toDollars(cents);
  } else {
    measure = "ratio";
    const [a, b] = [parts[0].value, parts[1].value];
    value = b > 0 ? Math.round(def.ratio === "change" ? ((a - b) / b) * 100 : (a / b) * 100) : null;
    if (def.blank) blank = await def.blank(orgId, p, deps, parts, dd);
    if (blank) value = null;
    else if (value === null) blank = "There is nothing yet to measure this against, so there is no percentage to show.";
  }
  return {
    key, params: p, measure, formula: def.ratio || null, label: def.label, sentence: def.sentence(p, dd),
    value, cents, blank, blankShort: blankShortOf(blank), blankWords: blank && def.blankWords ? await def.blankWords(orgId, deps) : null, rows: [], page: 1, pageSize, totalRows: 0, parts,
  };
}

// The few words a tile has room for; the whole sentence is in the panel.
function blankShortOf(blank) {
  if (!blank) return null;
  if (/^\d[\d,]* of \d[\d,]* people who gave/.test(blank)) return /fewer than/.test(blank) ? "Too few for a rate yet." : "Not 18 months of giving yet.";
  const m = /appears on ([A-Z][a-z]{2} \d{1,2}, \d{4})/.exec(blank);
  return m ? `Appears on ${m[1]}.` : "Not enough history yet.";
}

// The value alone, for a dashboard computing its figures: the same function,
// without fetching a page of rows.
async function figureValue(orgId, source, deps = {}) {
  const f = await figure(orgId, source, deps, { rows: false, valueOnly: true });
  if (!f) throw new Error(`figureSources: unknown source "${source && source.key}"`);
  // `totalRows` comes back too: a caller that must tell "nothing there" from
  // "there and it is zero" (a record with no gifts at all, against one whose
  // gift and its refund cancel) needs the count, and the count is already in
  // hand — asking for it separately would be a second computation.
  return { value: f.value, cents: f.cents, blank: f.blank || null, blankShort: f.blankShort || null, ...(f.blankWords ? { blankWords: f.blankWords } : {}), totalRows: f.totalRows || 0 };
}

// FIX-21 · A GROUP'S PAGE IN ONE READ. The group page shows five figures and
// twelve months, every one of them a group-members, group-never-gave or
// group-gifts source. Asked one at a time that was 22 aggregates, each
// re-reading the group and re-running its rule: 50 to 100 round trips to the
// database and about six seconds on prod. This is the same arithmetic, over
// the same rows, in one statement: the members are worked out once, their
// gifts are read once, and each source is a FILTER over those rows with the
// conditions its own `sql` builder writes. `m` is groups.js memberSql for the
// group, resolved by the caller. The values come back in the shape
// figureValue returns, and the drawer (figure(), unchanged) still opens rows
// that foot to each one: tests/parity1-groups-journeys.test.js checks every
// figure on the page against its drawer.
const GROUP_KINDS = ["total", "count", "average"];
async function groupFigureValues(orgId, m, sources) {
  const scalars = [], scalarArgs = [], aggs = [], aggArgs = [];
  const plan = sources.map((s, i) => {
    const key = String(s && s.key || "");
    const def = sourceDef(key);
    if (!def || !/^group-/.test(key)) throw new Error(`figureSources: "${key}" is not a group source`);
    const p = readParams(def, s.params || {});
    if (key === "group-members") {
      scalars.push(`(SELECT COUNT(*)::int FROM mem) AS n${i}`);
    } else if (key === "group-never-gave") {
      scalars.push(`(SELECT COUNT(*)::int FROM mem WHERE NOT EXISTS
                      (SELECT 1 FROM gifts ng WHERE ng.org_id = ? AND ng.donor_id = mem.id AND ${require("../../shared/numbers/money").GIFT("ng")})) AS n${i}`);
      scalarArgs.push(orgId);
    } else {
      if (p.kind && !GROUP_KINDS.includes(p.kind)) throw new FigureParamError("kind is total, count or average.");
      const c = ["true"], own = [];
      if (p.from) { c.push("day >= ?"); own.push(p.from); }
      if (p.to) { c.push("day <= ?"); own.push(p.to); }
      if (p.kind === "count") c.push("raw > 0");
      // NUMBERS-2: the average is per_gift (group-gifts): refunds come off the
      // total and are not gifts. NUMBERS-5: credit rows are not money in the
      // total or the count either (group-gifts leaves them out of all three).
      c.push("NOT credit");
      const w = c.join(" AND ");
      // The condition is written once for the count, once for the sum and, for
      // an average, once more for the gifts above zero.
      aggs.push(`COUNT(*) FILTER (WHERE ${w})::int AS n${i}, COALESCE(SUM(amount) FILTER (WHERE ${w}), 0)::text AS s${i}`
        + (p.kind === "average" ? `, COUNT(*) FILTER (WHERE ${w} AND raw > 0)::int AS g${i}` : ""));
      aggArgs.push(...own, ...own, ...(p.kind === "average" ? own : []));
    }
    return { def, p };
  });
  const sql = `
    WITH m AS MATERIALIZED (${m.sql}),
         mem AS MATERIALIZED (SELECT d.id FROM donors d WHERE d.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND d.id IN (SELECT id FROM m)),
         gx AS MATERIALIZED (SELECT LEFT(g.date,10) AS day, g.amount AS raw, ROUND(g.amount::numeric, 2) AS amount,
                                    LOWER(TRIM(COALESCE(g.type,''))) = ANY(?::text[]) AS credit
                               FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
                              WHERE g.org_id = ? AND d.deleted_at IS NULL AND g.donor_id IN (SELECT id FROM m))
    SELECT ${[...scalars, "a.*"].join(", ")}
      FROM (SELECT ${aggs.length ? aggs.join(", ") : "1 AS none"} FROM gx) a`;
  const [row] = await querySetwise(sql, [...m.args, orgId, BOOKKEEPER_EXCLUDED_TYPES, orgId, ...scalarArgs, ...aggArgs]);
  return plan.map(({ def, p }, i) => {
    const agg = { n: row[`n${i}`], s: row[`s${i}`] ?? "0", g: row[`g${i}`] };
    const { value, cents } = valueOf(def.measure(p), agg);
    return { value, cents, blank: null, blankShort: null, totalRows: Number(agg.n) || 0 };
  });
}

// A source's defining sentence, without computing it.
async function figureSentence(source) {
  const def = sourceDef(String(source && source.key || ""));
  if (!def) return null;
  const DD = await displayDateMod();
  return def.sentence(readParams(def, source.params || {}), d => DD.displayDate(d));
}

// SPLIT-2 end
module.exports = { SCHED_DUE, COUNTS_ROW, OLD_REPORT_ON, PERSON_COUNTS, CONFIRMED, query, querySetwise, CAMPAIGN_GIFT_MATCH, LAST_GIFT_ORDER, LG9, CREDIT_TYPES, NOT_CREDIT, IS_CREDIT, orgTime, inOrgDays, orgDayOf, money, meetings, auctionCore, EVF, NMONEY, FUND_LINES, THANKED_AT_G, EVENT_GIFT_MATCH, EVENT_GUEST_GAVE, EVENT_REGISTERED, EVENT_REGISTERED_STATUSES, EVENT_GUEST_LIVE, EVENT_INVITED, EVENT_DECLINED, EVENT_CAME, EVENT_NO_REPLY, EVENT_GUEST_WORDS, eventParties, orgTodayOf, eventYearRows, DATE_RE, ID_RE, WORD_RE, PAGE_MAX, FigureParamError, _dd, displayDateMod, _ps, proposalShapeMod, _gs, _gm, _gsReady, _gmReady, grantShapeMod, grantMsMod, GRANT_DEADLINE_WINDOWS, grantStatusSql, grantBaseSql, funderTypeFilter, funderTypeWords, BOOKKEEPER_EXCLUDED_TYPES, FIRST_GIFT_IN, LAPSED_MEMBER_SQL, T, readParams, MONTHLY, giftStartFinishedSql, giftStartOpenSql, giftStartVoidedSql, STATUS_WORD, CONVERSATION_TYPES, CONTACT_ROWS_MAX, ACTIVITY_PART_WORDS, orgTz, ACTIVITY_SQL, AVERAGE_WORDS, RETENTION_WORDS, RETENTION_SAME_POINT_WORDS, sameDatesLastYear, ROUND2, DONOR_GIFT_SELECT, ONLINE_GIFT_SQL, pledgesDueSql, EVENT_FIRST_TIME_SQL, EVENT_SPONSORS_SQL, EVENT_GIVERS_SQL, EVENT_PLEDGE_OPEN, giftsWhere, topGiversSql, auctionWinsSql, retentionOf, cohortRows, firstGiftDate, addYears, retentionBlank, GIVING_KIND_RANK, historicalGiving, sourceDef, num, shapeRow, sumCents, valueOf, orderClause, plainFigure, medianOf, allRows, footCheck, figure, blankShortOf, figureValue, GROUP_KINDS, groupFigureValues, figureSentence };
