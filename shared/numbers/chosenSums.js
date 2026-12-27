// shared/numbers/chosenSums.js · FIX-63. THE SUMS A SCREEN OR AN ANSWER MAKES OVER THE ROWS IT SHOWS, IN CENTS.
//
// Read by the browser: the figures that change as a person answers or hides a row, before any server is asked again.
"use strict";

// What a list of thank-you drafts thanks for: each gift in each draft, after refunds (server/outreach/thanks.js `amount`).
const draftsCents = drafts => (drafts || []).reduce((n, d) => n + [d.amount, ...(d.alsoGifts || []).map(a => a.amount)].reduce((s, a) => s + Math.round(Number(a) * 100), 0), 0);
// FIX-92 item 4 (fleet: Undo put the list back to 13 and its header still said 12). The header of a thank-you list counts the
// rows the list holds: `gone` are drafts still in the last answer that she just marked sent or skipped, so their gifts leave
// the backlog's count (shared/numbers/thankBacklog.js) at the click and come back with Undo.
const backlogShown = (backlog, gone) => (!backlog || !(gone || []).length ? backlog
  : { ...backlog, sentence: null, n: Math.max(0, backlog.n - gone.reduce((n, d) => n + 1 + (d.alsoGifts || []).length, 0)), cents: Math.max(0, backlog.cents - draftsCents(gone)) });
// How many thank-yous are ready, in words: Home's headline, said from the list under it. Under ten is a word.
const readyWords = n => (n > 0 ? `${["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"][n] || n.toLocaleString("en-US")} thank-you${n === 1 ? "" : "s"} ready.` : null);
// Lifetime after a merge: both records' together, less each copy she said is one gift (`removeCents`, sameGifts.js).
const lifetimeAfterCents = (sumCents, goes) => (goes || []).reduce((n, g) => n - g.removeCents, sumCents);
// FIX-88: what recurring plans past due are behind, on Recurring giving's own roster rows: the one payment each is late with.
const pastDuePlans = subs => (subs || []).filter(s => s.displayStatus === "past_due");
const pastDueCents = subs => pastDuePlans(subs).reduce((n, s) => n + Math.round(Number(s.amount || 0) * 100), 0);

module.exports = { draftsCents, backlogShown, readyWords, lifetimeAfterCents, pastDuePlans, pastDueCents };
