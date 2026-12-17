// shared/numbers/giftOutlier.js · IMPORT-11. A GIFT FAR OUTSIDE THE PATTERN ASKS FIRST.
//
// 27 Nov: a gift edited to $10,000,000 on a person whose only gift was $123.45
// saved without a question, and a $1,000,000,000 gift took over every report
// ("Retention reads 0% of $1,001,634,412.45"). The rule, one place, read by
// the gift form (new and edit) and the import preview:
//
//   A gift is far outside the pattern when it is at least 100 times the
//   person's usual gift (the median of their gifts above zero) AND at least
//   10 times the largest gift the org has (any other gift row of money). A
//   person with no gifts yet, or an org with none, asks nothing: there is no
//   pattern of theirs to be outside (a new business's first $10,500 gift is not
//   a mistake; an amount no gift can be is the cap's, money.js).
//
// It asks; it never refuses. The answer is hers ("Record it").
//
// SAFE-5 item 1 (fleet, 5 to 6 Dec): "$1,000,000 (Wave 10), $500,000 (Wave 12) and $750,000 (Wave 14) gifts all
// saved silently with no warning on three entry paths. $750,000 is 31x the org's largest real gift ($24,000)."
// The rule above asked nothing of a person with no gifts yet, so a new person's $500,000 (Record a gift's + New
// person, quick add) went straight in. An org with a pattern of its own (ORG_PATTERN gifts or more) asks of
// ANY gift at least 10 times its largest, whoever it is from. An org with fewer still asks only by the person's
// pattern, as before. The import preview keeps its own rule (it passes no orgGifts).
//
// HONEST-16 item 1 (fleet, 16 Dec: "$750,000 and $999,999.99 save with no warning") asked only of a gift LARGER THAN ANY
// GIFT ON FILE. FIX-63 item 1 (fleet, 17 Dec: the same two amounts, "no warning ... on every build walked"): the walk org
// held one confirmed $999,999.99, so nothing under it could ever ask again. One giant gift switched the guard off.
//
// THE LINE, SAID ONCE. A typed gift asks when it is at or above the org's line, WHATEVER IS ON FILE:
//   · the amount the org set in Settings (orgs.gift_ask_over_cents), when it set one;
//   · else ORG_TIMES the org's USUAL LARGE GIFT: the 95th percentile (TYPICAL) of its gifts of the last RECENT_YEARS
//     years, never the largest one, for an org with ORG_PATTERN such gifts or more. One giant gift in a hundred moves it
//     by nothing;
//   · else FIRST_LINE ($50,000): an org with too little history to compare with.
// Below FIRST_LINE, an org with that little history also asks by the person's own pattern, as before: 100 times their usual gift
// and 10 times the org's largest. (With a usual large gift that could only be true above the line, so it isn't read.)
// What feeds the line: a gift received (above zero, dated today or before), not refunded in full or in part, from
// someone not in the trash, whose amount nobody has been asked about or somebody confirmed (giftCheck.js). A
// scheduled gift never does.
// The sentence names what the gift was compared with, and is one sentence on every door.
"use strict";
const { MONEY, GIFT, LIVE } = require("./money");
const { CONFIRMED } = require("./giftCheck");
const TIME = require("./orgTime");

const PERSON_TIMES = 100;
const ORG_TIMES = 10;
const ORG_PATTERN = 10;   // SAFE-5: gifts of money the org holds before its own largest is a pattern

const RECENT_YEARS = 3;
const TYPICAL = 0.95;
const FIRST_LINE = 5000000;   // $50,000, in cents

// The amount at which a typed gift asks, in cents. `gifts` is how many gifts the usual large gift was read from.
function lineCents({ setCents = null, typicalCents = 0, gifts = 0 } = {}) {
  if (Number(setCents) > 0) return Number(setCents);
  if (Number(gifts) >= ORG_PATTERN && Number(typicalCents) > 0) return ORG_TIMES * Number(typicalCents);
  return FIRST_LINE;
}

// The usual large gift of amounts already read: the smallest amount that TYPICAL of them are at or below (an amount
// somebody gave, never an average of two). Never the single largest: of fewer than 20 gifts the 95th percentile IS the
// largest, so it is the one below it. The SQL's percentile_disc, in code.
const FEW = 20;
function typicalOf(cents) {
  const a = (cents || []).map(Number).filter(x => x > 0).sort((p, q) => p - q);
  return a.length ? a[Math.max(0, Math.min(Math.ceil(TYPICAL * a.length), a.length - 1) - 1)] : 0;
}

// A person's own pattern: 100 times their usual gift and 10 times the largest on file. The import preview's whole rule.
function farOutside({ cents, usualCents, largestCents, line = null }) {
  const c = Math.abs(Number(cents) || 0);
  if (!c) return null;
  const largest = Number(largestCents) || 0;
  const orgX = largest > 0 ? c / largest : null, personX = usualCents > 0 ? c / usualCents : null;
  const found = { personTimes: personX, orgTimes: orgX };
  if (orgX != null && orgX >= ORG_TIMES && personX != null && personX >= PERSON_TIMES) return { ...found, by: "person" };
  return line != null && c >= line ? { ...found, by: "line" } : null;
}

// "81,000 times": two significant figures once it is in the hundreds.
function times(x) {
  if (x == null) return null;
  const r = x >= 100 ? Number(x.toPrecision(2)) : Math.round(x);
  return r.toLocaleString("en-US");
}

const usd = c => "$" + (Number(c) / 100).toLocaleString("en-US", Number(c) % 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {});

// What the gift was compared with, in one sentence, and the question it is asked as. p is patternOf's answer.
function compared({ by = "line", setCents = null, typicalCents = 0, gifts = 0, usualCents = 0 } = {}) {
  if (by === "person") return `This is far larger than this person's usual gift (${usd(usualCents)}).`;
  if (Number(setCents) > 0) return `This is at or above the amount your organization checks (${usd(setCents)}).`;
  if (Number(gifts) >= ORG_PATTERN && Number(typicalCents) > 0) return `This is far larger than this organization's usual large gift (${usd(typicalCents)}).`;
  return "This is a large gift, and there are too few recent gifts on file to compare it with.";
}
const sentence = p => `${compared(p)} Save anyway?`;

// What the org set, and the first day of the last RECENT_YEARS years in the org's own time.
async function orgLine(query, orgId) {
  const [o] = await query("SELECT gift_ask_over_cents, timezone FROM orgs WHERE id = ?", [orgId]);
  const today = TIME.orgToday(o || {});   // ORG_TZ_SEAM_OK
  return { setCents: o && o.gift_ask_over_cents != null ? Number(o.gift_ask_over_cents) : null,
           since: `${Number(today.slice(0, 4)) - RECENT_YEARS}${today.slice(4)}`, today };
}

// SQL: gift row `g` of person `d` feeds the line.
const FEEDS = (g = "g", d = "d") => `(${GIFT(g)} AND ${CONFIRMED(g)} AND ${LIVE(d)}
  AND NOT EXISTS (SELECT 1 FROM gifts r WHERE r.org_id = ${g}.org_id AND r.refund_of = ${g}.id))`;

// The org's half: its usual large gift and its line. `except` is a gift being edited, left out so it is not compared
// with itself. On a 25,000-person org with 200,000 gifts this is about 100 ms (it was 788); a door that asks about many
// gifts at once reads it once and hands it to patternOf.
async function orgPattern(query, orgId, except = null) {
  const { setCents, since, today } = await orgLine(query, orgId);
  if (setCents) return { setCents, typicalCents: 0, gifts: 0, line: lineCents({ setCents }) };
  const from = `FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND LEFT(g.date, 10) >= ? AND LEFT(g.date, 10) <= ? AND ${FEEDS("g", "d")} AND (?::text IS NULL OR g.id <> ?)`;
  const args = [orgId, since, today, except, except];
  const [r] = await query(`SELECT ROUND(100 * percentile_disc(${TYPICAL}) WITHIN GROUP (ORDER BY g.amount))::bigint AS typical, COUNT(*)::int AS gifts ${from}`, args);
  const gifts = r ? Number(r.gifts) || 0 : 0;
  const typicalCents = gifts >= ORG_PATTERN && gifts < FEW
    ? typicalOf((await query(`SELECT ROUND(100 * g.amount)::bigint AS cents ${from}`, args)).map(x => x.cents))
    : r && r.typical != null ? Number(r.typical) : 0;
  return { setCents, typicalCents, gifts, line: lineCents({ setCents, typicalCents, gifts }) };
}

// The org's half and, for an org with too little history for a line of its own, the person's usual gift and the largest
// on file.
async function patternOf(query, orgId, donorId, except = null, org = null) {
  const o = org || await orgPattern(query, orgId, except);
  if (!donorId || o.setCents || o.gifts >= ORG_PATTERN) return { ...o, usualCents: 0, largestCents: 0 };
  const [r] = await query(
    `SELECT (SELECT ROUND(100 * percentile_cont(0.5) WITHIN GROUP (ORDER BY g.amount))::bigint
               FROM gifts g WHERE g.org_id = ? AND g.donor_id = ? AND g.amount > 0 AND ${MONEY("g")} AND ${CONFIRMED("g")} AND (?::text IS NULL OR g.id <> ?)) AS usual,
            (SELECT ROUND(100 * MAX(g.amount))::bigint FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
              WHERE g.org_id = ? AND g.amount > 0 AND ${MONEY("g")} AND ${CONFIRMED("g")} AND ${LIVE("d")} AND (?::text IS NULL OR g.id <> ?)) AS largest`,
    [orgId, donorId, except, except, orgId, except, except]);
  return { ...o, usualCents: r && r.usual != null ? Number(r.usual) : 0, largestCents: r && r.largest != null ? Number(r.largest) : 0 };
}

// The form's question, or null: { code, sentence } for a 409. `org` is orgPattern's answer, when a door already read it.
async function askFor(query, { orgId, donorId, cents, except = null, org = null }) {
  const p = await patternOf(query, orgId, donorId, except, org);
  const f = farOutside({ cents, ...p });
  return f ? { error: "far_outside", code: "far_outside", sentence: sentence({ ...p, by: f.by }), ...p } : null;
}

module.exports = { farOutside, sentence, compared, times, orgPattern, patternOf, askFor, lineCents, typicalOf, orgLine, usd, FEEDS, PERSON_TIMES, ORG_TIMES, ORG_PATTERN, RECENT_YEARS, TYPICAL, FIRST_LINE };
