// shared/retentionWords.js · FIX-67 item 2. RETENTION, ONE SENTENCE AND ONE WAY TO SAY IT.
//
// Jarvis (17-18 Dec): the Dashboard said "Retention 15.2%" and the Board "17%
// (160 of 952)" for what read as the same thing. Each surface had its own
// window, its own rounding and its own sentence. Retention this fiscal year is
// now one figure (shared/numbers/retention.js counts it, the `retention` figure
// source serves it) and these are its words: the sentence every surface prints
// beside it, and the one way a rate is written (a whole percent).
// ES module: the browser and shared/dashboards.js import it; the server reads
// it through shared/numbers/retention.js.
export const RETENTION_WORDS = "Retention, the Fundraising Effectiveness Project measure: of the people who gave last fiscal year (your organization's own year), the share who have given again this fiscal year so far. A refund is not a gift, and a deleted or erased person counts in neither year.";

// The rate, as every surface writes it: a whole percent, null with nobody to measure against.
export function retentionPercent(kept, prior) {
  const k = Number(kept) || 0, p = Number(prior) || 0;
  return p > 0 ? Math.round(k / p * 100) : null;
}

// FIX-92 item 5: HOME, ATLAS AND ASK SAY RETENTION IN THESE WORDS. The fleet (25 Dec) read "1 of 9" on Home while Atlas
// said it couldn't work retention out and put it at 0%. The counts, and why there is no rate, are written here once.
// The floor under which there is no rate: fewer givers last year than this, or less history (steps-4.js reads its env).
export const RETENTION_FLOOR = {
  MIN_PRIOR_YEAR_DONORS: 20,   // below about 20, each donor moves the rate 5 points or more: noise, not a rate
  MIN_HISTORY_DAYS: 548,       // about 18 months: a full prior year plus enough of this one to compare
};
const n = x => (Number(x) || 0).toLocaleString("en-US");
// "1 of 9 people who gave in FY 2025 have given in FY 2026." Null when nobody gave last year.
export const retentionCounts = ({ kept, prior, label, prevLabel }) =>
  (Number(prior) > 0 ? `${n(kept)} of ${n(prior)} people who gave in ${prevLabel} have given in ${label}.` : null);
export const retentionFloorWhy = (prior, least = RETENTION_FLOOR.MIN_PRIOR_YEAR_DONORS) => (Number(prior) < least
  ? `With fewer than ${least} givers last year, one person moves the rate by 5 points or more, so Steward shows the count.`
  : "Steward has less than 18 months of your giving, so it shows the count, not a rate.");
