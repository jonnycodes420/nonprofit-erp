// shared/numbers/chosenSums.js · FIX-63. TWO SUMS A SCREEN MAKES OVER THE ROWS IT SHOWS, IN CENTS.
//
// Read by the browser: the figures that change as a person answers or hides a row, before any server is asked again.
"use strict";

// What a list of thank-you drafts thanks for: each gift in each draft, after refunds (server/outreach/thanks.js `amount`).
const draftsCents = drafts => (drafts || []).reduce((n, d) => n + [d.amount, ...(d.alsoGifts || []).map(a => a.amount)].reduce((s, a) => s + Math.round(Number(a) * 100), 0), 0);
// Lifetime after a merge: both records' together, less each copy she said is one gift (`removeCents`, sameGifts.js).
const lifetimeAfterCents = (sumCents, goes) => (goes || []).reduce((n, g) => n - g.removeCents, sumCents);

module.exports = { draftsCents, lifetimeAfterCents };
