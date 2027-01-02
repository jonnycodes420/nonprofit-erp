// shared/numbers/recurringPlans.js · NUMBERS-13 item 2. HOW MANY RECURRING PLANS, AND HOW MUCH A MONTH.
//
// Five surfaces answered it five ways (the fleet's walk org: page 1 sustainer and $20, the Monthly givers
// report 0, the dashboard tile 0 and $0, the Recurring dashboard $0, the Groups starter 2 people, neither of
// them the sustainer). The card plans were read three ways and the offline plans (MONEY-4) by one surface.
// One answer now:
//
//   A plan is RUNNING when it is a card plan that is charging (active, recovered) or past due (past_due,
//   recovering), or an offline plan recorded by staff that is active and not past its end date on the org's
//   day, and its person is on file (households.PERSON: not deleted, not sample, not erased).
//   How much a month: each running plan's amount as a monthly equivalent (a yearly card plan / 12; an offline
//   plan weekly x 52 / 12, quarterly / 3, annually / 12: offlineMrr.js), added in cents.
//   Paused card plans are not running, and every surface that leaves them out says so.
//
// PLANS(today) is the plans as one table, each row with where it stands; the Monthly givers report reads it
// as its entity, so its rows are the plans the headline counts. recurringHeadline() is the count, the money,
// the parts and the sentence; the Recurring page, the dashboard tile and the Recurring dashboard read it, and
// the Groups starter's people are the people with a running monthly plan (givesMonthly.js).
"use strict";
const { MONTHLY_OF, OFFLINE_ACTIVE } = require("./offlineMrr");
const { PERSON } = require("./households");

const CHARGING = ["active", "recovered"];
const PAST_DUE = ["past_due", "recovering"];
// FIX-188: the first payment was declined, so the plan never ran. Not a gift the donor has.
const NEVER_STARTED = ["incomplete", "incomplete_expired"];
const q = a => a.map(s => `'${s}'`).join(",");
const EVERY = { weekly: "week", monthly: "month", quarterly: "quarter", annually: "year" };

// The org's own day as SQL, for a reader with no `?` to bind it (the report builder's FROM).
const ORG_DAY_SQL = (orgCol) => `(now() AT TIME ZONE COALESCE((SELECT o.timezone FROM orgs o WHERE o.id = ${orgCol}), 'America/New_York'))::date::text`;

// Every plan, card and offline, as one table: id, org_id, donor_id, source, amount, every, monthly (dollars,
// rounded to the cent), standing ('charging' | 'past due' | 'offline' | 'paused' | 'ended'), running,
// status (the plan's own word, as saved reports filter on it), failure_count, created_at.
// `today` is SQL for the org's day: "?" to bind it, or omitted for ORG_DAY_SQL.
function PLANS(today) {
  const offDay = today || ORG_DAY_SQL("pl.org_id");
  const offRunning = OFFLINE_ACTIVE("pl").replace("?", offDay);
  return `(
    SELECT rs.id, rs.org_id, rs.donor_id, 'card'::text AS source, rs.amount::numeric AS amount,
           COALESCE(NULLIF(rs.interval, ''), 'month')::text AS every,   -- the plan's own interval: a quarterly card plan is not monthly (FLOWS-2)
           ROUND(CASE WHEN rs.interval = 'year' THEN rs.amount / 12.0 ELSE rs.amount END, 2) AS monthly,
           (CASE WHEN rs.status IN (${q(CHARGING)}) THEN 'charging' WHEN rs.status IN (${q(PAST_DUE)}) THEN 'past due'
                 WHEN rs.status = 'paused' THEN 'paused' ELSE 'ended' END)::text AS standing,
           (rs.status IN (${q([...CHARGING, ...PAST_DUE])})) AS running,
           rs.status::text AS status, COALESCE(rs.failure_count, 0) AS failure_count, rs.created_at
      FROM recurring_subscriptions rs
    UNION ALL
    SELECT pl.id, pl.org_id, pl.donor_id, 'offline'::text, pl.amount::numeric,
           (CASE pl.frequency ${Object.entries(EVERY).map(([k, v]) => `WHEN '${k}' THEN '${v}'`).join(" ")} ELSE pl.frequency END)::text,
           ROUND(${MONTHLY_OF("pl")}, 2),
           (CASE WHEN ${offRunning} THEN 'offline' ELSE 'ended' END)::text,
           (${offRunning}),
           pl.status::text, 0, pl.created_at
      FROM offline_recurring_plans pl
  )`;
}

// FIX-188 · A card plan's status as a donor's own page reads it. A word nobody has listed is "unknown", never "charging".
// "unpaid" is apart from "past due": Stripe has stopped trying it, and a new card alone isn't known to start it again.
function donorStanding(status) {
  const s = String(status || "");
  return CHARGING.includes(s) ? "charging" : PAST_DUE.includes(s) ? "past due" : NEVER_STARTED.includes(s) ? "never started"
    : s === "paused" || s === "unpaid" ? s : s === "canceled" || s === "cancelled" ? "canceled" : "unknown";
}

const usd = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const plansWord = n => `${n} ${n === 1 ? "plan" : "plans"}`;

// FIX-89 item 6. WHICH PLANS ARE LISTED, wherever plans are listed (the Recurring page, Atlas's stopped count, recurring.csv):
// every plan of a person not in the Trash, and every canceled plan whoever it belongs to. A canceled plan is history, and
// history stays when its person goes to the Trash; the surfaces say how many of them that is.
// FIX-151: and every card plan of somebody in the Trash that is running or paused, because the card can still be charged and
// no screen said so. Listed, and in no total. `cardTable`: `p` is recurring_subscriptions itself (the page's own query),
// where every row is a card plan, and not PLANS.
const CANCELED = (p = "p") => `${p}.status IN ('canceled','cancelled')`;
const CAN_CHARGE = (p = "p", { cardTable = false } = {}) => `(${cardTable ? "" : `${p}.source = 'card' AND `}${p}.status IN (${q([...CHARGING, ...PAST_DUE, "paused"])}))`;
const LISTED = (p = "p", d = "d", opts = {}) => `(${d}.deleted_at IS NULL OR ${CANCELED(p)} OR (${CAN_CHARGE(p, opts)} AND ${d}.is_sample IS NOT TRUE))`;
// SQL: the plan's person is one the totals count (the same rule as recurringHeadline).
const FOR_SOMEBODY_ON_FILE = (p = "p") => `EXISTS (SELECT 1 FROM donors pd WHERE pd.id = ${p}.donor_id AND pd.org_id = ${p}.org_id AND ${PERSON("pd")})`;
const inTrashWords = n => `for ${n === 1 ? "somebody" : "people"} in the Trash`;
const erasedWords = n => `for ${n === 1 ? "somebody who was" : "people who were"} erased`;   // erasing doesn't put anybody in the Trash
// "1 running for somebody in the Trash and 1 for somebody who was erased"
const offFileWords = (t, e, running) => [t && `${t}${running} ${inTrashWords(t)}`, e && `${e}${t ? "" : running} ${erasedWords(e)}`].filter(Boolean).join(" and ");
const trashWords = (n, t) => !t ? "" : n === 1 ? ", and it belongs to somebody in the Trash" : t === n ? ", all of them for people in the Trash" : `, ${t} of them for people in the Trash`;

// The headline for one org on its day (YYYY-MM-DD). Amounts in cents.
async function recurringHeadline(query, orgId, today) {
  const [r] = await query(
    `SELECT COUNT(*) FILTER (WHERE p.running)::int AS plans,
            COALESCE(SUM(ROUND(p.monthly * 100)) FILTER (WHERE p.running), 0)::bigint AS monthly_c,
            COUNT(DISTINCT p.donor_id) FILTER (WHERE p.running AND ${require("./giftPerson").NOT_ERASED_ID("p.donor_id")})::int AS people,
            COUNT(*) FILTER (WHERE p.standing = 'charging')::int AS charging,
            COUNT(*) FILTER (WHERE p.standing = 'past due')::int AS past_due,
            COUNT(*) FILTER (WHERE p.standing = 'offline')::int AS offline,
            COUNT(*) FILTER (WHERE p.standing = 'paused')::int AS paused,
            COALESCE(SUM(ROUND(p.monthly * 100)) FILTER (WHERE p.running AND p.source = 'card'), 0)::bigint AS card_c,
            COALESCE(SUM(ROUND(p.monthly * 100)) FILTER (WHERE p.standing = 'charging'), 0)::bigint AS charging_c,
            COALESCE(SUM(ROUND(p.monthly * 100)) FILTER (WHERE p.standing = 'offline'), 0)::bigint AS offline_c
       FROM ${PLANS("?")} p JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id
      WHERE p.org_id = ? AND ${PERSON("d")}`, [today, today, orgId]);
  const n = k => Number((r || {})[k] || 0);
  const h = {
    plans: n("plans"), monthlyCents: n("monthly_c"), people: n("people"),
    charging: n("charging"), pastDue: n("past_due"), offline: n("offline"), paused: n("paused"),
    cardMonthlyCents: n("card_c"), chargingMonthlyCents: n("charging_c"), offlineMonthlyCents: n("offline_c"),
  };
  h.definition = "A recurring plan is running when its card is charging or past due, or it is an offline plan recorded by staff "
    + "that is active and not past its end date. A month is each plan's amount as a monthly equivalent (a yearly plan over 12).";
  const offPlans = `${h.offline} offline ${h.offline === 1 ? "plan" : "plans"} recorded by staff`;
  const card = h.charging + h.pastDue, cardParts = h.pastDue ? ` (${h.charging} charging, ${h.pastDue} past due)` : "";
  const lead = `${plansWord(h.plans)} running, ${usd(h.monthlyCents)} a month`;
  h.sentence = !h.plans ? "No recurring plan is running."
    : !h.offline ? `${lead} by card${cardParts}.`
    : !card ? `${lead}, all from ${offPlans}.`
    : `${lead}: ${usd(h.cardMonthlyCents)} by card${cardParts}, ${usd(h.offlineMonthlyCents)} from ${offPlans}.`;
  // FIX-87 item 5: the plans that ended by being canceled, as the page's own list counts them (listParts.canceled): history
  // stays, so one whose person is in the Trash is still listed. In no count above; what an answer about monthly giving adds.
  // FIX-89 item 6: one rule for the page, Atlas and recurring.csv (LISTED), and each says how many are of people in the Trash.
  const [c] = await query(`SELECT COUNT(*) FILTER (WHERE ${CANCELED("p")})::int AS n, COUNT(*) FILTER (WHERE ${CANCELED("p")} AND d.deleted_at IS NOT NULL)::int AS trash,
              COUNT(*) FILTER (WHERE d.erased_at IS NULL AND d.deleted_at IS NOT NULL AND d.is_sample IS NOT TRUE AND p.source = 'card' AND p.running)::int AS running_trash,
              COUNT(*) FILTER (WHERE d.erased_at IS NOT NULL AND d.is_sample IS NOT TRUE AND p.source = 'card' AND p.running)::int AS running_erased
       FROM ${PLANS("?")} p JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id
      WHERE p.org_id = ? AND (d.deleted_at IS NOT NULL OR d.erased_at IS NOT NULL OR ${CANCELED("p")})`, [today, today, orgId]);
  h.stopped = Number((c || {}).n || 0);
  h.stoppedInTrash = Number((c || {}).trash || 0);
  h.stoppedSentence = h.stopped ? `${plansWord(h.stopped)} ${h.stopped === 1 ? "has" : "have"} been canceled${trashWords(h.stopped, h.stoppedInTrash)}.` : "No plan has been canceled.";
  // FIX-151: a card plan still running for somebody in the Trash, or erased, is in no count or total here, and the headline says it is there.
  const t = h.runningInTrash = Number((c || {}).running_trash || 0), e = h.runningErased = Number((c || {}).running_erased || 0);
  if (t + e) h.sentence = `${h.plans ? h.sentence : "No recurring plan is running for anybody on file."} ${offFileWords(t, e, `${h.plans ? " more" : ""} ${(t || e) === 1 ? "is" : "are"} running`)}, not counted.`;
  if (h.paused) h.sentence += ` ${plansWord(h.paused)} paused, not counted.`;
  return h;
}

// What a narrower count leaves out, in words ("2 past due and 1 offline not counted"). `counts` names the
// standings a surface does count ("charging"); the rest of the running plans are named as left out.
function leftOut(h, counts) {
  const parts = [];
  if (!counts.includes("past due") && h.pastDue) parts.push(`${h.pastDue} past due`);
  if (!counts.includes("offline") && h.offline) parts.push(`${h.offline} offline`);
  if (h.paused) parts.push(`${h.paused} paused`);
  return parts.length ? parts.join(", ") + " not counted" : "";
}

// HONEST-13 item 1 (fleet: "1 plan running, $20 a month" over 28 rows). THE LIST SAYS WHICH OF ITS ROWS THE HEADLINE
// COUNTS. The Recurring page lists every plan on file, canceled and declined ones too; the headline counts the running
// ones. runningPlanIds is the headline's own rows (the same table, the same person rule), and listSentence sorts the
// page's rows by it, so the parts always add up to the rows and the counted part is always the headline's count.
async function runningPlanIds(query, orgId, today) {
  const rows = await query(
    `SELECT p.id FROM ${PLANS("?")} p JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id
      WHERE p.org_id = ? AND p.running AND ${PERSON("d")}`, [today, today, orgId]);
  return new Set(rows.map(r => r.id));
}

// AGENT-6: the people of the headline: each person with a running plan, once. "How many monthly donors" is their count, and
// recurringHeadline's monthly money is what their plans bring in, so "1 donor, $20 a month" is one set of plans. (Who
// gives about once a month with no plan is givesMonthly.js, the Donors filter's wider question.)
async function runningPeopleIds(query, orgId, today) {
  const rows = await query(
    `SELECT DISTINCT p.donor_id AS id FROM ${PLANS("?")} p JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id
      WHERE p.org_id = ? AND p.running AND ${PERSON("d")}`, [today, today, orgId]);
  return rows.map(r => r.id);
}

// rows: the roster's, each with `counted` (its id is in runningPlanIds) and `displayStatus`.
function listParts(rows) {
  const parts = { all: 0, counted: 0, paused: 0, canceled: 0, declined: 0, other: 0, runningInTrash: 0, runningErased: 0, pausedInTrash: 0, canceledInTrash: 0 };
  for (const r of rows || []) {
    parts.all++;
    if (r.counted) parts.counted++;
    else if (["paused", "canceled", "declined"].includes(r.displayStatus)) parts[r.displayStatus]++;
    else if (r.erased) parts.runningErased++;
    else if (r.inTrash) parts.runningInTrash++;
    else parts.other++;
    if (!r.counted && r.inTrash && r.displayStatus === "canceled") parts.canceledInTrash++;
    if (!r.counted && r.inTrash && r.displayStatus === "paused") parts.pausedInTrash++;
  }
  return parts;
}
function listSentence(rows) {
  const p = listParts(rows);
  if (!p.all) return "";
  const listed = `${plansWord(p.all)} ${p.all === 1 ? "is" : "are"} listed below`;
  const of = (n, word, t) => n && `${n} ${word}${t ? ` (${t} ${inTrashWords(t)})` : ""}`;
  const offFile = p.runningInTrash + p.runningErased;
  const out = [offFileWords(p.runningInTrash, p.runningErased, " running"), of(p.paused, "paused", p.pausedInTrash), of(p.canceled, "canceled", p.canceledInTrash), p.declined && `${p.declined} declined before starting`,
    p.other && `${p.other} on sample records`].filter(Boolean);
  if (!out.length) return p.all === 1 ? `${listed}, and it is running and counted here.` : `${listed}, and all of them are running and counted here.`;
  const words = out.length < 2 ? out[0] : `${out.slice(0, -1).join(", ")} and ${out[out.length - 1]}`;
  if (offFile && !p.counted) return `${listed}: ${words}, not counted.`;
  return `${listed}: ${p.counted} running, counted here, and ${words}, not counted.`;
}

// FIX-86 item 6 · SQL: what plan `rs`'s current failure is called, and the id of its one task (server/tasks/cardFailedTask.js).
const FAILURE_KEY = (rs = "rs") => `('t_cardfail_' || ${rs}.id || '_' || FLOOR(EXTRACT(EPOCH FROM ${rs}.first_failed_at))::bigint)`;

module.exports = { FOR_SOMEBODY_ON_FILE, CANCELED, CAN_CHARGE, LISTED, FAILURE_KEY, PLANS, CHARGING, PAST_DUE, NEVER_STARTED, donorStanding, recurringHeadline, leftOut, ORG_DAY_SQL, runningPlanIds, runningPeopleIds, listParts, listSentence };
