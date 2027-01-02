// NUMBERS-1 · WHICH GIFTS COUNT TOWARD A CAMPAIGN, said once.
//
// Every campaign, goal, thermometer and campaign report sums gifts through
// CAMPAIGN_GIFT_MATCH. A gift counts toward a campaign when it is attributed
// to it (by campaign_id, or by the legacy free-text name only when it has no
// campaign_id, so one gift never counts toward two campaigns), when the person
// who gave it is not deleted, and when it is dated inside the campaign's own
// start and end. A gift dated outside the window keeps its attribution on the
// row and counts toward nothing (GivingTuesday 2026, 21 Oct). FIX-49: a soft
// or matching credit row counts toward no campaign (creditTypes.js), and a
// gift counts its full amount, a fee the donor covered included (Jonathan,
// 25 Oct: the gift is what the donor paid). Only the counts rule (countsInTotals.js) is required,
// so figureSources.js and the routes can all load it.
const { GIVEN } = require("../../shared/numbers/refunds");
const { COUNTS_ALONE } = require("../../shared/numbers/countsInTotals");   // FIX-66: a gift counts when confirmed, received and its person counts
// The SQL that says a gift row `g` counts toward campaign `c`. Both aliases are
// the caller's; the donor join is inside, so a caller cannot forget it.
// gifts.date is TEXT (YYYY-MM-DD) and the campaign's dates are DATE, so the
// comparison is on the first ten characters, cast once.
// IMPORT-4: a gift with no date (an import that gave none) attributed to the
// campaign counts toward it: it is not known to be outside the window, and the
// file said it was given to this campaign or event.
// FIX-52 · ONCE A PERSON IS DELETED, NOTHING SHOWS THEM OR COUNTS THEIR MONEY.
// A delete is soft (donors.deleted_at), so a row that hangs off a person (a
// gift, a pledge, an attendance) is still there; every reader that counts or
// lists such rows asks this, the same question the Donors list asks. A row
// with no person (a walk-in guest) is kept.
const NOT_DELETED = (alias, col = "donor_id") =>
  `NOT EXISTS (SELECT 1 FROM donors dx WHERE dx.id = ${alias}.${col} AND dx.org_id = ${alias}.org_id AND dx.deleted_at IS NOT NULL)`;
// FIX-124 · WHOSE A GIFT IS, without the dates or the counts: by ID, and by its words only when it has no ID. A reader that asks
// "this ID or this name" gives a renamed campaign's gifts to the next campaign that takes the old name.
const CAMPAIGN_GIFT_OWN = (g = "g", c = "c") => `(${g}.campaign_id = ${c}.id OR (${g}.campaign_id IS NULL AND ${g}.campaign = ${c}.name))`;
const IN_ITS_DATES = (g = "g", c = "c") => `(${c}.start_date IS NULL OR ${g}.date IS NULL OR LEFT(${g}.date, 10)::date >= ${c}.start_date)
   AND (${c}.end_date IS NULL OR ${g}.date IS NULL OR LEFT(${g}.date, 10)::date <= ${c}.end_date)`;
const CAMPAIGN_GIFT_MATCH = (g = "g", c = "c") =>
  `(${GIVEN(g)} AND ${CAMPAIGN_GIFT_OWN(g, c)} AND ${IN_ITS_DATES(g, c)} AND ${COUNTS_ALONE(g)})`;   // FIX-66: the one counts rule (countsInTotals.js)

// FIX-49 · GRANTS ON A PUBLIC BAR. A grant awarded toward a campaign counts
// toward it on the public bar too (Jonathan, 25 Oct), unless the campaign has
// "Leave grants off the public bar" on (campaigns.grants_off_public_bar). The
// admin cards always count them. `c` is the caller's campaign alias.
const PUBLIC_BAR_GRANTS = (c = "c") =>
  `CASE WHEN COALESCE(${c}.grants_off_public_bar, false) THEN 0 ELSE COALESCE((SELECT SUM(grx.amount) FROM grants grx
     WHERE grx.org_id = ${c}.org_id AND grx.campaign_id = ${c}.id AND grx.awarded_at IS NOT NULL), 0) END`;

// pg hands a DATE back as a Date at LOCAL midnight, so it is read in local
// parts; a string is already a civil day.
const pad = n => String(n).padStart(2, "0");
const day = v => v == null || v === "" ? null
  : v instanceof Date ? `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}` : String(v).slice(0, 10);

function inWindow(date, start, end) {
  const d = day(date), s = day(start), e = day(end);
  if (!d) return true;   // IMPORT-4: an undated gift is never outside a window
  return (!s || d >= s) && (!e || d <= e);
}

const fmtDay = v => {
  const s = day(v);
  return new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)))
    .toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
};

// "runs Jan 1, 2026 to Dec 31, 2026", "starts ...", "ended ...": a campaign that has one date or both.
const itsDates = c => {
  const s = day(c.start_date) && fmtDay(c.start_date), e = day(c.end_date) && fmtDay(c.end_date);
  return s && e ? `runs ${s} to ${e}` : s ? `starts ${s}` : `ended ${e}`;
};

// null when the gift may count toward the campaign; otherwise the sentence.
function campaignWindowRefusal(campaign, date) {
  if (!campaign || inWindow(date, campaign.start_date, campaign.end_date)) return null;
  return `${campaign.name} ${itsDates(campaign)}, and this gift is dated ${fmtDay(date)}. A gift counts toward a campaign only inside its dates, so choose another campaign or none.`;
}

module.exports = { CAMPAIGN_GIFT_MATCH, CAMPAIGN_GIFT_OWN, NOT_DELETED, PUBLIC_BAR_GRANTS, inWindow, IN_ITS_DATES, itsDates, campaignWindowRefusal };
