// donorStatus.js · PARITY-1 Part 1. THE TAGS UNDER A DONOR'S NAME, DEFINED ONCE.
//
// Three computed tags, always current because nothing is stored:
//   giving level  General, Mid or Major, from what they gave in the last 12
//                 months against the org's cut points (Settings, Giving levels;
//                 defaults $1,000 and $10,000).
//   lifecycle     New, Current, Recaptured or Lapsed. FIX-30: Recaptured is a
//                 return after a whole calendar year with no gift, read from
//                 the gift that brought them back and the one before it. It
//                 used to be "no gift in the 12 months before the last 12",
//                 so a person who gave every October read Recaptured whenever
//                 two of their gifts fell in the last 12 months.
//   retained      FIX-49: gave last fiscal year (the org's own year) and
//                 again this fiscal year. It was the calendar year.
//   lapsing       FIX-49: their last gift was 9 to 12 months ago. Lapsed and
//                 lapsing are the one rule in lapseRule.js, which every other
//                 door reads too.
// Plus the closeness word (Close, Warm, On track, Cooling, New), which is ENGAGE-1's band
// said in words (shared/engagementWeights.js closenessFor), so the word and the
// score can never disagree.
//
// One SQL builder (statusSql) feeds the profile, the donor list filters, the
// Groups rules, the dashboard's giving-level chart and the figure source that
// opens each tag's donors. A refund is a gift with a negative amount: it comes
// off the 12-month total, but it never counts as "gave".

const { lazy } = require("../shared/lazy");   // FIX-304: each is looked up once, when it is first needed
const orgFacts = lazy(() => require("../orgs/orgFacts"));
const fiscalYear = lazy(() => require("../../shared/numbers/fiscalYear"));
const lapse = lazy(() => require("../../shared/numbers/lapse"));
const giftCount = lazy(() => require("../../shared/numbers/giftCount"));
const orgTimeFile = lazy(() => require("../../shared/numbers/orgTime"));
const currentThrough = lazy(() => require("./currentThrough"));
const { query } = require("../../db");
const orgTime = require("../../shared/numbers/orgTime");
const lapseRule = require("../../shared/numbers/lapseRule");

// NUMBERS-4: the first gift is shared/numbers/firstGift.js's rule.
const FG = require("../../shared/numbers/firstGift");
const { IMPORTED_FIRST } = FG;
const { CONFIRMED } = require("../../shared/numbers/giftCheck");   // FIX-70: nor is one whose amount nobody has confirmed
const { NOT_CREDIT } = require("../money/creditTypes");   // TRUTH-1: a credit row is not a gift

const IMP_FIRST = IMPORTED_FIRST("d");
const TAGS = require("../../shared/numbers/tags");
const DEFAULT_CUTS = TAGS.DEFAULT_CUTS;
const NEW_DAYS = 90;

const LEVELS = Object.freeze({
  general: { label: "General", kind: "level" },
  mid: { label: "Mid", kind: "level" },
  major: { label: "Major", kind: "level" },
});
const LIFECYCLES = Object.freeze({
  new: { label: "New", kind: "lifecycle", sentence: "Their first gift was in the last 12 months." },
  current: { label: "Current", kind: "lifecycle", sentence: "They gave in the last 12 months, and before that without missing a calendar year." },
  recaptured: { label: "Recaptured", kind: "lifecycle", sentence: "They gave in the last 12 months after a whole calendar year with no gift." },
  lapsed: { label: "Lapsed", kind: "lifecycle", sentence: "They have given before, but not in the last 12 months." },   // = lapseRule.WORDS.lapsed
});
const RETAINED = Object.freeze({ label: "Retained", kind: "retained", sentence: "They gave last fiscal year and have given again this fiscal year (your organization's own year, set in Settings)." });
const LAPSING = Object.freeze({ label: "Lapsing", kind: "lapsing", sentence: "Their last gift was 9 to 12 months ago. At 12 months with no gift they are lapsed." });
// FIX-60: an open pledge with an installment past due is its own state, not
// lapsing (lapseRule.js pledgeHold).
const PLEDGE_OVERDUE = Object.freeze({ label: "Pledge payment overdue", kind: "pledge_overdue", sentence: "They have an open pledge with an installment past its due date and not yet paid. A pledge on schedule, or made in the last 12 months, counts as giving." });
const CLOSENESS = Object.freeze({
  close: { label: "Close" }, warm: { label: "Warm" }, on_track: { label: "On track" }, cooling: { label: "Cooling" }, new: { label: "New" },
});
const PLEDGE_HELD_SENTENCE = "No gift in the last 12 months, but they pledged in that time or hold an open pledge on schedule, and a pledge counts as giving.";
const TAG_KEYS = [...Object.keys(LEVELS), ...Object.keys(LIFECYCLES), "retained", "lapsing", "pledge_overdue"];

function dollars(cents) {
  const d = Math.round(Number(cents) || 0) / 100;
  return "$" + d.toLocaleString("en-US", { minimumFractionDigits: d % 1 ? 2 : 0, maximumFractionDigits: 2 });
}
function levelSentence(cuts) {
  return `Giving level is what they gave in the last 12 months: General is under ${dollars(cuts.midCents)}, `
    + `Mid is ${dollars(cuts.midCents)} to ${dollars(cuts.majorCents - (cuts.majorCents % 100 ? 1 : 100))}, Major is ${dollars(cuts.majorCents)} and up. `
    + "The cut points are in Settings, Giving levels.";
}
function tagSentence(key, cuts) {
  if (LEVELS[key]) return levelSentence(cuts);
  if (LIFECYCLES[key]) return LIFECYCLES[key].sentence;
  if (key === "retained") return RETAINED.sentence;
  if (key === "lapsing") return LAPSING.sentence;
  if (key === "pledge_overdue") return PLEDGE_OVERDUE.sentence;
  return "";
}
function tagLabel(key) {
  return (LEVELS[key] || LIFECYCLES[key] || (key === "retained" ? RETAINED : key === "lapsing" ? LAPSING : key === "pledge_overdue" ? PLEDGE_OVERDUE : null) || {}).label || key;
}

async function cutsFor(orgId) {
  const [o] = await orgFacts().rows(orgId, ["orgs"], "SELECT giving_level_mid_cents, giving_level_major_cents, vocabulary_json FROM orgs WHERE id=?", [orgId]);
  // NUMBERS-4: the cut points and the level are shared/numbers/tags.js's.
  const { midCents: mid, majorCents: major } = TAGS.cutsOf(o);
  // FIX-49: the org's fiscal start month rides with the cut points, so every
  // caller of statusSql gets "Retained" on the org's own year.
  return { midCents: mid, majorCents: major, fyStartMonth: orgTime.orgFiscalStartMonth(o || {}) };
}
// NUMBERS-7: `at` pins the instant (a test sets its own clock).
async function todayFor(orgId, at = new Date()) {
  const [o] = await orgFacts().rows(orgId, ["orgs"], "SELECT timezone FROM orgs WHERE id=?", [orgId]);
  return orgTime.orgToday({ timezone: o && o.timezone }, at);
}

// The windows, as civil dates. W0 is the last 12 months up to today, W1 the
// 12 months before that. cy/ly are the org's fiscal year and the one before
// (FIX-49; the calendar year when the org's year starts in January).
// NUMBERS-3: the two fiscal years are shared/numbers/fiscalYear.js's.
function windowsFor(today, cuts = null) {
  const { cyFrom, lyFrom } = fiscalYear().thisAndLast(today, (cuts && cuts.fyStartMonth) || 1);
  const lb = lapseRule.bounds(today);
  return {
    today,
    w0From: lb.lapsingFrom, w1From: orgTime.addDays(today, -729), w1To: lb.lapsedOnOrBefore,
    cyFrom, lyFrom, lyTo: orgTime.addDays(cyFrom, -1),
    newFrom: orgTime.addDays(today, -(NEW_DAYS - 1)),
    lapsingFrom: lb.lapsingFrom, lapsingTo: lb.lapsingOnOrBefore,
  };
}

// One row per person who has ever given (a positive gift on or before today):
// donor_id, last12 (dollars, net), first_date, last_date, level, lifecycle,
// retained. `donorId` narrows it to one person.
function statusSql(orgId, today, cuts, { donorId = null } = {}) {
  const w = windowsFor(today, cuts);
  // NUMBERS-4: lapsed, lapsing, pledge-held and pledge overdue are
  // shared/numbers/lapse.js's one fragment (FIX-60: a pledge is giving
  // activity; INSIGHTS-1: lapsing respects rhythm). A person held by a pledge
  // is never Lapsing, reads Current rather than Lapsed, and one with an
  // installment past due carries pledge_overdue instead.
  const L = lapse();
  // FIX-49: the old system's last gift is a gift they gave, so it counts for
  // lapsing and lapsed exactly as a gift on file does.
  const LAST = "GREATEST(a.last_date, a.imp_last)";
  // SCALE-6: for a whole org, the giving unit (linked people's last gift, a pledge that
  // holds) is read once, set-wise (lapse.js unitSetsSql, COUNTS-1's), and joined beside
  // each giver. Read per giver, it was three correlated subqueries for every giver of the
  // org on every Donors status filter: 0.5 s of work, a cost estimate of 1.7 million that
  // turned JIT on in production's Postgres, and the nightly load's 10 s /donors reads.
  // One person (the profile) still reads theirs where they stand. Same rule, same answer.
  // The stored on-time date (lapse.js ON_TIME_JOINED) and an overdue pledge (overdueSetSql)
  // are joined the same way, so no column of a whole-org read is a read per giver.
  const U = donorId ? null : L.unitSetsSql(orgId, w.today);
  const OD = donorId ? null : L.overdueSetSql(orgId, w.today);
  const unit = U ? { linkedLast: "su.linked_last", held: "su.held", through: L.ON_TIME_JOINED("srr", "sds") } : null;
  const lapsing = L.lapsingSql(LAST, w.today, "a.donor_id", unit);
  const lapsed = L.lapsedSql(LAST, w.today, "a.donor_id", unit);
  const held = L.pledgeHeldSql(LAST, w.today, "a.donor_id", unit);
  const overdue = OD ? { sql: "(sod.donor_id IS NOT NULL)", args: [] } : L.overdueSql("a.donor_id", w.today);
  const args = [...(U ? [...U.args, ...OD.args] : []), ...lapsing.args, ...TAGS.levelArgs(cuts), ...lapsed.args, ...overdue.args, ...held.args,
    w.w0From, w.today, w.w0From, w.today, w.w0From, w.today, w.w0From, w.w0From, w.w0From, w.cyFrom, w.today, w.lyFrom, w.lyTo,
    orgId, w.today];
  if (donorId) args.push(donorId);
  if (U) args.push(orgId, orgId);   // the rhythm's and the scores' own organization
  const sql = `${U ? `
    WITH ${U.with}, od AS MATERIALIZED (${OD.sql})` : ""}
    SELECT a.donor_id, a.last12, ${FG.EARLIER("a.first_date", "a.imp_first")} AS first_date, ${LAST} AS last_date,
           ${lapsing.sql} AS lapsing,
           ${TAGS.LEVEL_SQL("a.last12")} AS level,
           CASE WHEN a.w0 AND a.prev_date IS NULL AND a.imp_prev IS NULL THEN 'new'
                -- The gift that brought them back is the first in the last 12
                -- months; the one before it is the latest before the window.
                -- A whole calendar year between them is a return.
                WHEN a.w0 AND LEFT(a.first_w0, 4)::int - LEFT(GREATEST(a.prev_date, a.imp_prev), 4)::int >= 2 THEN 'recaptured'
                WHEN a.w0 THEN 'current'
                WHEN ${lapsed.sql} THEN 'lapsed'
                ELSE 'current' END AS lifecycle,
           ${overdue.sql} AS pledge_overdue,
           -- FIX-60: Current only because of a pledge (no gift in the last 12 months)
           ${held.sql} AS pledge_held,
           (a.this_cy AND a.last_cy) AS retained
      FROM (
        SELECT g.donor_id, g.org_id,
               ROUND(COALESCE(SUM(g.amount) FILTER (WHERE LEFT(g.date,10) BETWEEN ? AND ?), 0)::numeric, 2) AS last12,
               ${FG.FIRST_ON_FILE_AGG("g")} AS first_date,
               MAX(LEFT(g.date,10)) FILTER (WHERE ${giftCount().KEPT("g")}) AS last_date,
               COALESCE(BOOL_OR(${giftCount().KEPT("g")} AND LEFT(g.date,10) BETWEEN ? AND ?), false) AS w0,
               MIN(LEFT(g.date,10)) FILTER (WHERE ${giftCount().KEPT("g")} AND LEFT(g.date,10) BETWEEN ? AND ?) AS first_w0,
               MAX(LEFT(g.date,10)) FILTER (WHERE ${giftCount().KEPT("g")} AND LEFT(g.date,10) < ?) AS prev_date,
               -- FIX-49: the old system's gifts count as giving before. A person
               -- whose imported history starts before the window is not New;
               -- the imported first and last gift dates are dates they gave.
               MAX(GREATEST(CASE WHEN LEFT(${IMP_FIRST}, 10) < ? THEN LEFT(${IMP_FIRST}, 10) END,
                            CASE WHEN LEFT(NULLIF(d.imported_last_gift_date, ''), 10) < ? THEN LEFT(d.imported_last_gift_date, 10) END)) AS imp_prev,
               MIN(LEFT(${IMP_FIRST}, 10)) AS imp_first,
               MAX(LEFT(NULLIF(d.imported_last_gift_date, ''), 10)) AS imp_last,
               COALESCE(BOOL_OR(${giftCount().KEPT("g")} AND LEFT(g.date,10) BETWEEN ? AND ?), false) AS this_cy,
               COALESCE(BOOL_OR(${giftCount().KEPT("g")} AND LEFT(g.date,10) BETWEEN ? AND ?), false) AS last_cy
          FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id AND d.deleted_at IS NULL
         -- TRUTH-1: a soft or matching credit row is recognition, never a
         -- gift: it neither keeps someone off Lapsed nor counts toward a level.
         WHERE g.org_id = ? AND LEFT(g.date,10) <= ? AND ${NOT_CREDIT("g")} AND ${CONFIRMED("g")}${donorId ? " AND g.donor_id = ?" : ""}
         GROUP BY g.donor_id, g.org_id
        HAVING BOOL_OR(${giftCount().KEPT("g")})
      ) a${U ? `
      LEFT JOIN unit su ON su.donor_id = a.donor_id
      LEFT JOIN od sod ON sod.donor_id = a.donor_id
      -- FIX-96: the organization named, not a.org_id, or every organization's rhythm and scores are read to match one's
      LEFT JOIN donor_rhythm srr ON srr.org_id = ? AND srr.donor_id = a.donor_id
      LEFT JOIN donor_scores sds ON sds.org_id = ? AND sds.donor_id = a.donor_id` : ""}`;
  return { sql, args };
}

// FIX-51 · LAPSING OR LAPSED, the one quiet rule, as the set of people the
// tags themselves call Lapsing or Lapsed (statusSql above, so imported history
// counts and a refund or a credit row is not a gift). Communications' segment
// reads this, and scripts/ci/check-numbers.js checks it against the gifts.
async function quietIds(orgId, today) {
  const st = statusSql(orgId, today, await cutsFor(orgId));
  return new Set((await query(st.sql, st.args)).filter(r => r.lifecycle === "lapsed" || r.lapsing).map(r => r.donor_id));
}

// The statusSql column that says a person has tag K.
const tagColumn = key => LEVELS[key] ? "s.level = ?" : LIFECYCLES[key] ? "s.lifecycle = ?"
  : key === "lapsing" ? "s.lapsing" : key === "pledge_overdue" ? "s.pledge_overdue" : "s.retained";

// The SQL condition "this donor has tag K", for a list or a group rule. `alias`
// is the donors table alias in the caller's query. Returns null for an
// unknown key.
function tagCondition(key, orgId, today, cuts, alias = "") {
  if (!TAG_KEYS.includes(key)) return null;
  const a = alias ? alias + "." : "";
  const { sql, args } = statusSql(orgId, today, cuts);
  const col = tagColumn(key);
  return {
    // PARITY-3: the set is worked out once (MATERIALIZED), never per row, even with no statistics.
    // SCALE-6: what is kept is the matching ids alone, so Postgres computes only the
    // columns the condition reads (a level reads last12, never the lifecycle's aggregates).
    sql: `${a}id IN (WITH st AS MATERIALIZED (SELECT s.donor_id FROM (${sql}) s WHERE ${col}) SELECT st.donor_id FROM st)`,
    args: col.endsWith("?") ? [...args, key] : args,
  };
}

// Closeness in SQL: the stored ENGAGE-1 band, said as a word. A person whose
// band is Distant is New when they arrived (record or first gift) in the last
// 90 days, On track when their expected next gift has not passed (the one
// rhythm, shared/numbers/rhythm.js, stored in donor_rhythm), and Cooling otherwise. The profile says the same through
// shared/engagementWeights.js closenessFor. One expression feeds the list
// column and the filter, so a row and the filter that found it agree.
function closenessSql(today, alias = "") {
  const a = alias ? alias + "." : "donors.";
  const w = windowsFor(today);
  const hold = lapse().holdSql(`${a}id`, today);
  const late = lapse().overdueSql(`${a}id`, today);   // a pledge past due is not on track
  const band = `COALESCE((SELECT ds.band FROM donor_scores ds WHERE ds.org_id = ${a}org_id AND ds.donor_id = ${a}id), 'distant')`;
  // STATUS-1: on track is the one rhythm's on time (shared/numbers/rhythm.js),
  // as afterChange.js stored it on the person's last change: their expected
  // next gift is today or later, and they have not gone a whole year without a
  // gift. Never donor_scores.pattern, which the nightly scores wrote and a gift
  // since could have made wrong; the profile reads the same rule live
  // (engagement.patternOf), and TRUTH-1's key checks the two agree.
  const onTime = `COALESCE(${lapse().ON_TIME_THROUGH(`${a}id`)} >= ?, false)
      AND EXISTS (SELECT 1 FROM gifts gt WHERE gt.org_id = ${a}org_id AND gt.donor_id = ${a}id AND ${giftCount().KEPT("gt")} AND LEFT(gt.date, 10) > ? AND LEFT(gt.date, 10) <= ? AND ${require("../../shared/numbers/money").MONEY("gt")})`;
  // "Arrived" is their first activity on file: a gift, a conversation or a
  // volunteer shift, and only for someone with none of those, the day their
  // record was made (an import made today is not a new relationship).
  const isNew = `(${firstSeenSql(a)} >= ?)`;
  return {
    // FIX-60: a person held by a pledge on schedule (lapseRule.js) is on track, not cooling.
    sql: `(CASE WHEN ${band} IN ('close','warm') THEN ${band} WHEN ${isNew} THEN 'new' WHEN ${onTime} THEN 'on_track' WHEN ${hold.sql} AND NOT ${late.sql} THEN 'on_track' ELSE 'cooling' END)`,
    args: [w.newFrom, today, lapseRule.bounds(today).lapsedOnOrBefore, today, ...hold.args, ...late.args],
  };
}
function firstSeenSql(a) {
  return `COALESCE(LEAST(
      (SELECT MIN(LEFT(gn.date,10)) FROM gifts gn WHERE gn.org_id = ${a}org_id AND gn.donor_id = ${a}id AND ${giftCount().KEPT("gn")}),
      (SELECT MIN(LEFT(ix.date,10)) FROM interactions ix WHERE ix.org_id = ${a}org_id AND ix.donor_id = ${a}id AND COALESCE(ix.date,'') <> ''),
      (SELECT MIN(LEFT(vs.date::text,10)) FROM volunteer_shifts vs WHERE vs.org_id = ${a}org_id AND vs.person_id = ${a}id)),
    ${orgTimeFile().orgDayTextSql(`${a}created_at`, `${a}org_id`)})`;
}
function closenessCondition(key, today, alias = "") {
  if (!CLOSENESS[key]) return null;
  const c = closenessSql(today, alias);
  return { sql: `${c.sql} = ?`, args: [...c.args, key] };
}

// Everything the profile's tag row needs for one person.
async function statusFor(orgId, donorId, { today = null, cuts = null, viewer = null } = {}) {
  today = today || await todayFor(orgId);
  cuts = cuts || await cutsFor(orgId);
  const { sql, args } = statusSql(orgId, today, cuts, { donorId });
  const [row] = await query(sql, args);
  if (!row) return { today, cuts, row: null, tags: [] };
  // FIX-60: a person Current only because of a pledge is told so; one whose
  // pledge is past due carries Pledge payment overdue in Current's place.
  const keys = [row.level, ...(row.pledge_held && row.pledge_overdue ? [] : [row.lifecycle])];
  if (row.retained) keys.push("retained");
  if (row.lapsing) keys.push("lapsing");
  if (row.pledge_overdue) keys.push("pledge_overdue");
  // INTEGRITY-1: Current only through a linked person says who (server/donors/currentThrough.js)
  const through = await currentThrough().currentThrough(query, orgId, donorId, row, today, viewer);
  const tags = keys.map(k => ({
    key: k, label: tagLabel(k), kind: LEVELS[k] ? "level" : LIFECYCLES[k] ? "lifecycle" : k,
    sentence: k === "current" && row.pledge_held ? PLEDGE_HELD_SENTENCE : k === "current" && through ? through.sentence : tagSentence(k, cuts),
    ...(k === "current" && through && through.name ? { through: { name: through.name, how: through.how } } : {}),
    source: { key: "donors-by-status", params: { tag: k, today } },
  }));
  return { today, cuts, row, tags };
}

module.exports = {
  DEFAULT_CUTS, NEW_DAYS, LEVELS, LIFECYCLES, RETAINED, LAPSING, PLEDGE_OVERDUE, CLOSENESS, TAG_KEYS,
  tagColumn, cutsFor, todayFor, windowsFor, statusSql, quietIds, tagCondition, closenessSql, closenessCondition, firstSeenSql, statusFor,
  tagLabel, tagSentence, levelSentence, dollars,
};
