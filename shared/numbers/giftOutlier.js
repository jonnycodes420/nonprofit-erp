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
// HONEST-16 item 1 (fleet, 16 Dec: "$750,000 and $999,999.99 save with no warning"). THE LINE, SAID ONCE. A typed gift
// asks when it is larger than any gift on file AND at or above the org's line:
//   · the amount the org set in Settings (orgs.gift_ask_over_cents), when it set one;
//   · else ORG_TIMES the largest gift of the last RECENT_YEARS years, for an org with ORG_PATTERN gifts or more.
//     An old giant gift no longer raises the line for good;
//   · else FIRST_LINE ($50,000): an org with no history yet to compare with.
// The person's own pattern still asks below the line, as it did (100 times their usual and 10 times the org's largest).
// A gift whose amount nobody has confirmed (giftCheck.js) is not a gift to compare with: each of the fleet's fake gifts
// had raised the line for the next one.
// The sentence is one sentence on every door: "This is larger than any gift on file ($24,000). Save anyway?"
"use strict";
const { MONEY, LIVE } = require("./money");
const { CONFIRMED } = require("./giftCheck");
const TIME = require("./orgTime");

const PERSON_TIMES = 100;
const ORG_TIMES = 10;
const ORG_PATTERN = 10;   // SAFE-5: gifts of money the org holds before its own largest is a pattern

const RECENT_YEARS = 3;
const FIRST_LINE = 5000000;   // $50,000, in cents

// The amount at which a typed gift asks, in cents.
function lineCents({ setCents = null, recentCents = 0, orgGifts = 0 } = {}) {
  if (Number(setCents) > 0) return Number(setCents);
  if (Number(orgGifts) >= ORG_PATTERN && Number(recentCents) > 0) return ORG_TIMES * Number(recentCents);
  return FIRST_LINE;
}

// The rule, on cents already read. `line` (lineCents) is passed by the doors a person types a gift into; the import
// preview keeps its own rule and passes neither it nor orgGifts.
function farOutside({ cents, usualCents, largestCents, orgGifts = 0, line = null }) {
  const c = Math.abs(Number(cents) || 0);
  if (!c) return null;
  const largest = Number(largestCents) || 0;
  const orgX = largest > 0 ? c / largest : null, personX = usualCents > 0 ? c / usualCents : null;
  const found = { personTimes: personX, orgTimes: orgX };
  if (line != null && c > largest && c >= line) return found;
  if (!(largest > 0) || orgX < ORG_TIMES) return null;
  const byPerson = personX != null && personX >= PERSON_TIMES;
  if (!byPerson && !(Number(orgGifts) >= ORG_PATTERN)) return null;
  return found;
}

// "81,000 times": two significant figures once it is in the hundreds.
function times(x) {
  if (x == null) return null;
  const r = x >= 100 ? Number(x.toPrecision(2)) : Math.round(x);
  return r.toLocaleString("en-US");
}

const usd = c => "$" + (Number(c) / 100).toLocaleString("en-US", Number(c) % 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {});

// The question a person is asked, with the largest gift it was compared with.
const compared = largestCents => (Number(largestCents) > 0 ? `This is larger than any gift on file (${usd(largestCents)}).` : "This is a large first gift, and there is no gift on file to compare it with.");
function sentence({ largestCents }) { return `${compared(largestCents)} Save anyway?`; }

// What the org set, and the first day of the last RECENT_YEARS years in the org's own time.
async function orgLine(query, orgId) {
  const [o] = await query("SELECT gift_ask_over_cents, timezone FROM orgs WHERE id = ?", [orgId]);
  const today = TIME.orgToday(o || {});   // ORG_TZ_SEAM_OK
  return { setCents: o && o.gift_ask_over_cents != null ? Number(o.gift_ask_over_cents) : null,
           since: `${Number(today.slice(0, 4)) - RECENT_YEARS}${today.slice(4)}` };
}

// The person's usual gift and the org's largest, from the database. `except`
// is the gift being edited, left out of both so it is not its own pattern.
async function patternOf(query, orgId, donorId, except = null) {
  const { setCents, since } = await orgLine(query, orgId);
  const [r] = await query(
    `SELECT
       (SELECT ROUND(100 * percentile_cont(0.5) WITHIN GROUP (ORDER BY g.amount))::bigint
          FROM gifts g WHERE g.org_id = ? AND g.donor_id = ? AND g.amount > 0 AND ${MONEY("g")} AND ${CONFIRMED("g")} AND (?::text IS NULL OR g.id <> ?)) AS usual,
       (SELECT ROUND(100 * MAX(g.amount))::bigint
          FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
         WHERE g.org_id = ? AND g.amount > 0 AND ${MONEY("g")} AND ${CONFIRMED("g")} AND ${LIVE("d")} AND (?::text IS NULL OR g.id <> ?)) AS largest,
       (SELECT ROUND(100 * MAX(g.amount))::bigint
          FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
         WHERE g.org_id = ? AND g.amount > 0 AND LEFT(g.date, 10) >= ? AND ${MONEY("g")} AND ${CONFIRMED("g")} AND ${LIVE("d")} AND (?::text IS NULL OR g.id <> ?)) AS recent,
       (SELECT COUNT(*)::int
          FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
         WHERE g.org_id = ? AND g.amount > 0 AND ${MONEY("g")} AND ${CONFIRMED("g")} AND ${LIVE("d")} AND (?::text IS NULL OR g.id <> ?)) AS gifts`,
    [orgId, donorId || "", except, except, orgId, except, except, orgId, since, except, except, orgId, except, except]);
  const recentCents = r && r.recent != null ? Number(r.recent) : 0, orgGifts = r && r.gifts != null ? Number(r.gifts) : 0;
  return { usualCents: r && r.usual != null ? Number(r.usual) : 0, largestCents: r && r.largest != null ? Number(r.largest) : 0,
           recentCents, orgGifts, line: lineCents({ setCents, recentCents, orgGifts }) };
}

// LOAD-2 item 3 · ANSWERED FROM ONE GIFT, NOT EVERY GIFT. A gift no larger than one already on file never asks, so one
// live, confirmed gift of at least this amount settles it. patternOf reads every gift the org has (788 of the 815 ms of
// recording a gift on a 25,000-person org), and now runs only for a gift that may be asked about.
async function withinPattern(query, orgId, cents, except = null) {
  const r = await query(   // the bound is for the (org_id, amount) index
    `SELECT 1 FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND g.amount >= ?::numeric AND ${MONEY("g")} AND ${CONFIRMED("g")} AND ${LIVE("d")} AND (?::text IS NULL OR g.id <> ?) LIMIT 1`,
    [orgId, String(Math.abs(Number(cents) || 0) / 100), except, except]);
  return r.length > 0;
}

// The form's question, or null: { code, sentence } for a 409.
async function askFor(query, { orgId, donorId, cents, except = null }) {
  if (await withinPattern(query, orgId, cents, except)) return null;
  const p = await patternOf(query, orgId, donorId, except);
  const f = farOutside({ cents, ...p });
  return f ? { error: "far_outside", code: "far_outside", sentence: sentence(p), ...p } : null;
}

module.exports = { farOutside, sentence, compared, times, patternOf, askFor, lineCents, orgLine, usd, PERSON_TIMES, ORG_TIMES, ORG_PATTERN, RECENT_YEARS, FIRST_LINE };
