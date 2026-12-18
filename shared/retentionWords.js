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
