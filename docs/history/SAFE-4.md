## SAFE-4 · What a person can turn on, dismiss or remove, they can turn off, restore or undo, and the deposit sheet catches a gift already on file (2026-12-05)

The invariant: anything a person can turn on, dismiss or remove in Steward can be turned off, restored or undone from a
screen, and the deposit sheet catches a gift that is already on file the way the importer does. Class 2 (every control
does something) and Class 5 (money written once). Six fleet findings (4 to 5 Dec), read on staging with read-only SQL in
the walk org before they were fixed.

(1) **Skipped thank-yous.** Skip and "Not sending this" set `thank_you_drafts.skipped_at`, and the route to undo it
(`/thank-yous/:id/unskip`) existed, but once the toast went no screen read a skipped draft. `server/outreach/skippedThanks.js`
is the one reader: `GET /thank-yous/skipped` (READY with the skip turned round: skipped, not sent, gift still waiting) and
a Recent changes line per skip for 30 days ("Bring back"). Acknowledgments shows a Skipped section with Restore
(`fundraising/SkippedThanks.jsx`, passed through ThankYouDrafts so Fundraising.jsx does not grow). Skips now stamp who
(`skipped_by`, `skipped_by_name`, additive DDL in `server/db/ddl/safe4.js`); unskip clears them and the archive marks.

(2) **Memberships.** `POST /memberships/:id/cancel` existed with no screen and cancelled today whatever was asked.
`server/memberships/cancel.js`: `GET` words the confirm, `POST` cancels today or at term end (`memberships.ends_at_term`;
the sweep cancels it the day after its term, never grace, and no renewal note opens), with a timeline line and a
write_effects header so Undo (and Recent changes) restores `cancelled_from`. The profile's membership row has Cancel
membership. Deleting the gift that pays for a current membership asks first (`server/memberships/giftDeleteAsk.js`,
mounted above DELETE /gifts/:id: 409 `membership_paid`, then `?membership=cancel|keep`); the delete itself is unchanged.

(3) **Peer-to-peer.** Turn it on now asks once ("Supporters will be able to make their own pages for …"). Turn off
(`server/give/p2pSwitch.js`, admin only) refuses while any supporter page under the page has a gift, saying how many,
and otherwise unpublishes the supporter pages (status archived, the row's own Hide) with each change in write_effects,
so Undo puts each back. New write_effects kinds and restorable columns: `giving_pages.p2p_enabled`,
`peer_fundraisers.status`.

(4) **Deposit sheet.** Two causes. WHO: `matchDepositDonor` matched by its own key, so "Wrenfield Boatworks" against
"Wrenfield Boatworks, Inc." was a new person. WHAT: the plan never read the org's gifts. `server/imports/depositKnown.js`
runs the importer's person chain (DM.matchDonor, ME.judge, PM.findPersonId) and the legal-suffix rule
(`server/atlas/orgNames.js`) for any name the plain rule would make new, and reads the gifts on the deposit date; the pure
engine (`shared/depositSheet.js`) takes both as inputs (`knownAs`, `onFile`) and applies the importer's duplicate rule
(knownGifts.js: same person, cents and date; each gift on file answers for one line). An `on_file` line reads
"Already on file: $1,000 from Wrenfield Boatworks, Nov 25", counts toward the slip total, and is not written unless
"Record it anyway" is ticked. The commit re-plans, so the screen and the write agree.

(5) **Refunds.** The delete voided the gift's tasks; the refund did not. `server/donors/refundThanks.js`: a full refund
voids the gift's open thank-you tasks (`voided_reason 'gift_refunded'`) and dismisses the step it opened; a partial one
notes the task ("Partly refunded: $40 of the $100 gift on …"). Each is a write_effects effect under the refund's header,
so Undo refund restores it; when a receipt went out since, the receipts stay and the task still comes back.
`writeEffects.pick` now keeps only the columns a `before` names, so touchUndo's partial task `before` can't blank the
newly restorable `tasks.notes`.

(6) **Volunteer hours.** The server already removed hours through the trash; VolunteersHub and VolunteerPanel called
DELETE themselves. Both use `removeOne({ kind: "volunteer_hours" })`, and the client's volunteer kinds include it.

Tests extended, none new: comms1 (§SAFE-4), wire-journey (§SAFE-4), flows18 (§SAFE-4), fix11-deposits §10, real-shaped §S4
(with the truth check), undo1-effects §5, parity3-volunteers (§SAFE-4); six fleet files (W-1205-*). Each was red on main
04716c0. `scripts/ops/safe4-leftovers.js` lists (dry run only) current memberships whose paying gift was deleted and
open thank-you tasks on gifts refunded in full; a bulk repair is REPAIR-1's. Duplicate gifts a deposit already wrote
before SAFE-4 can't be told from two real cheques by the rows alone: also REPAIR-1's, with the person.
