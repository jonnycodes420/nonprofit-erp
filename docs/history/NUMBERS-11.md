## NUMBERS-11 · What a person did can be taken back, and a record agrees with itself (2026-11-28)

Six items from Jarvis's lead for Sat 28 Nov. Built in four parallel worktrees and merged as one PR. Each item was
reproduced before its fix: on staging (org_stagewalk, the walker, real clicks), by read-only SQL on staging's
Harborlight, or on a local production build. Each fix's check was red on main's product files.

1. **Mark sent can be taken back.**
   - **Reproduced** on staging: Home → Thank-yous → Read the draft → Mark sent removed the row with no toast, and Skip
     had no undo route at all.
   - **Fix.** Both now show the shared Undo toast for 60 s ("Marked <name>'s $X gift thanked. Steward sent nothing.").
     Mark sent undoes through `/unsent`, Skip through the new `POST /thank-yous/:id/unskip`.
   - **Mark not thanked, for good.** `POST /gifts/:id/not-thanked` (`server/outreach/giftNotThanked.js`) is behind a
     "Mark not thanked" link on the profile's Giving row. It uses the gift form's un-tick rule (`UNTHANK_SET`).
   - **Found on the way.** Home's rail listened for a `steward:home-cards` event that nothing fired, so its thank-you
     count never re-read after a write. It now re-reads after any gift, draft or task change.
   - **Other doors.** COMMS-3's Open in my email / I sent it / Not sending this already existed in `ThankYouDrafts.jsx`
     (Communications, the profile's Emails tab, Acknowledgments). Home keeps Copy / Mark sent / Skip, now with Undo.
   - **Test:** `comms1` §11.
2. **A next move counts gifts.** Read-only SQL on staging's Harborlight found Tidewater's two $7,500 gifts on one day
   read as "Your gift of $15,000". In org_stagewalk, three people with two or three same-day gifts were stored as
   "First gift, no second yet".
   - **Cause.** `insights.js` counted giving days and summed each day into one amount. It was not mainly the stored
     drafts.
   - **Fix.** The move now counts gifts by the profile header's rule and names each one ("$7,500 and $7,500"). The
     engine's name changed, so stored answers rebuild on their next read.
   - **Repair.** `scripts/ops/numbers11-stale-moves.js` is a dry run first and rewrites the open drafts. Staging's dry
     run found 1 draft.
3. **Finance's counts foot.**
   - **What the buckets left out.** Posted, Waiting and History skipped gifts refunded in full, gifts scheduled for a
     later date, and gifts of people in Trash, without saying so. A gift refunded in full nets to $0, which is why the
     dollars footed while the count fell short.
   - **Fix.** `ledgerStatus.js` counts the three kinds. The figure source `ledger-outside` opens their rows. Finance
     shows the line under the buckets (`finance/LedgerFoot.jsx`), and each bucket's sentence ends "Not in it: …".
   - **The donor count.** Year over year counted a person whose only gift was refunded in full, and the Annual report
     did not. In org_stagewalk it ran one higher in every fiscal window tried. Both reports now read one rule,
     `shared/numbers/donorCount.js`, through `GIVERS` and `byYear.js`.
   - **Fund look-alikes.** `fundMerge.js` now matches plurals, and the suggestion has a "Merge into X" button that opens
     the existing preview. Nothing merges by itself.
   - **OPEN.** The fleet's exact 5,157/5,190 and 45/46 were not reproduced: staging's Harborlight foots today (694 +
     3,489 = 4,183).
   - **Test:** real-shaped §N11C and the truth check's `numbers11finance`.
4. **One record, one story.**
   - Room to give's "usually gives" is the profile's Average gift (`giftCount.averageCentsByPerson`). Before, it was a
     median the profile never showed. The big-gift test still uses the median.
   - A pledge move names every open pledge and their total.
   - The rail's after-move step names the gift the open thank-you thread began on, so the banner and the rail name
     one gift.
   - The profile's counts say "this fiscal year" or "all time".
   - **Test:** real-shaped §N11B and the truth check's `numbers11moves`, with Rufus's and Epsilon's made-up shapes.
5. **A required field says so.**
   - **Reproduced** on staging: a new grant whose Ask was left as the grey "50000" hint saved $0. On a local
     production build: an empty refund Reason, and Undo refund's Why, failed with no message beside the field.
   - **Fix.** `lib/required.js` (`useRequired`) and `inputs/FieldMsg.jsx` put the message beside the field and the
     cursor in it. Money hints read "e.g. 50,000".
   - **Dialogs checked.** Refund, undo refund, new grant, the profile's pledge form, recurring plan and record a gift
     are fixed. Write-off is a confirm with no field. Pledge edit was not changed.
   - **Test:** `money4` §6.
6. **A half-filled form asks before leaving.** `lib/dirtyGuard.js`, the guard SAFE-EDIT-1 and POLISH-15 built, knew
   only forms that registered themselves.
   - **Fix.** Typing inside any shared dialog, or a panel marked `data-form-guard` (New Event, New grant), now counts.
     Back, a rail link and closing the tab ask "Leave without saving?" in Steward's own dialog. The guard is cleared
     when the form closes, when a save lands, or when the person chooses Leave without saving.
   - **Known edge.** Any successful write clears the typing flag, an unrelated background one included.
   - **Test:** `money4` §6.
