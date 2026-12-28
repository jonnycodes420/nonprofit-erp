// shared/numbers/chosenSums.js · FIX-63. THE SUMS A SCREEN OR AN ANSWER MAKES OVER THE ROWS IT SHOWS, IN CENTS.
//
// Read by the browser: the figures that change as a person answers or hides a row, before any server is asked again.
"use strict";

// What a list of thank-you drafts thanks for: each gift in each draft, after refunds (server/outreach/thanks.js `amount`).
const draftCentsList = d => [d.amount, ...(d.alsoGifts || []).map(a => a.amount)].map(a => Math.round(Number(a) * 100));   // FIX-103: each gift of one draft
const draftsCents = drafts => (drafts || []).reduce((n, d) => n + draftCentsList(d).reduce((s, c) => s + c, 0), 0);
// FIX-103: what one save recorded, a pledge payment and the extra gift beside it together; and several saves in one sitting.
const savedCents = gifts => (gifts || []).reduce((n, g) => n + Math.round(Number(g.amount) * 100), 0);
const sittingCents = saves => (saves || []).reduce((n, s) => n + s.cents, 0);
// FIX-92 item 4 (fleet: Undo put the list back to 13 and its header still said 12). The header of a thank-you list counts the
// rows the list holds: `gone` are drafts still in the last answer that she just marked sent or skipped, so their gifts leave
// the backlog's count (shared/numbers/thankBacklog.js) at the click and come back with Undo.
const backlogShown = (backlog, gone) => (!backlog || !(gone || []).length ? backlog
  : { ...backlog, sentence: null, n: Math.max(0, backlog.n - gone.reduce((n, d) => n + 1 + (d.alsoGifts || []).length, 0)), cents: Math.max(0, backlog.cents - draftsCents(gone)) });
// Lifetime after a merge: both records' together, less each copy she said is one gift (`removeCents`, sameGifts.js).
const lifetimeAfterCents = (sumCents, goes) => (goes || []).reduce((n, g) => n - g.removeCents, sumCents);
// FIX-88: what recurring plans past due are behind, on Recurring giving's own roster rows: the one payment each is late with.
// FIX-151: a plan of somebody in the Trash is listed there and is in no total.
const pastDuePlans = subs => (subs || []).filter(s => s.displayStatus === "past_due" && !s.inTrash && !s.trashLive);
const pastDueCents = subs => pastDuePlans(subs).reduce((n, s) => n + Math.round(Number(s.amount || 0) * 100), 0);

module.exports = { draftCentsList, savedCents, sittingCents, draftsCents, backlogShown, lifetimeAfterCents, pastDuePlans, pastDueCents };
