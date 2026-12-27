# FIX-93 · Money that arrives online lands on a person she can see (2026-12-27)

**Why.** The fleet put a donor in the Trash and gave $15 a month and $20 once with the same email. Stripe took both. Neither
showed in Donors, Finance, Recurring or Reports, and nobody could cancel the plan.

**The cause.** Four webhooks each found the person by email in their own words. None asked about the Trash, and all used
`ILIKE`, where `_` matches any letter.

1. **One place finds the person**, `server/core/onlinePerson.js`: live, exact address, the oldest of two, one lock per email.
   Nobody is brought back. The new person's page and Home ask (`server/donors/trashTwin.js`). An erased person is never named.
2. **The other `ILIKE` lookups.** `helpers-2.js` (who a connected source's gift is for), `declinedGift.js` and the giving
   page's campaign link had the same two faults. In `routes/volunteer.js` a lookalike, or somebody in the Trash, hid a
   volunteer from the 20-hour prospects and stopped the prospect being made.
3. **A plan moves with its charge**, in one transaction with its change history and any change waiting on the donor. The
   gifts already on the old record stay there.
4. **The Stripe card's line opens its list**, by the same SQL that counts it (`connectionGifts.js PERSON_DELETED`).
5. **Undo** reads whose person is in the Trash (`waitingToPost.js goneToTrash`) and says so.
6. **One answer to "does QuickBooks need signing in again?"**, `morningCheck.js needsSignIn`. Finance had it; Connections and
   Home didn't ask. It is read live, never kept with a card's stored reasons.

**Chosen.** The brief let her put a person with a running plan in the Trash after a warning. THREAD-3 already refuses that,
which protects a donor better, so the refusal stays. The confirm now says it before she presses, with Stop the plan and
Archive instead. An import's undo and the other bulk ways into the Trash don't check for plans; the next charge brings the
plan to a live person.

**The independent review** (27 Dec) found seven more, all fixed here: a new person lost the do-not marks of the one in the
Trash; a late failed charge brought a canceled plan back; a renewing member joined again from today and the merge was refused;
Undo was still wrong for an erased person; the Stripe line and its list counted different connections; and in the Trash boxes,
Stop the plan and Archive instead could each fail without a word.

A plan that had ended, told again by Stripe after its person was deleted, makes nobody new.
