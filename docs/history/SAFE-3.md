## SAFE-3 · A donor's gift either goes through or the page says why, and no row is lost without a word (2026-12-04)

The invariant: a public giving page never shows a form it can't complete, an import never drops a row while saying
nothing is lost, and a donor who asked to be anonymous is never named where Steward promised they wouldn't be. Six
fleet findings (Jarvis, 3 to 4 Dec), reproduced on staging as the walker before they were fixed (item 4 locally: the
staging sign-in was rate-limited).

(1) **Giving pages and Stripe.** SAFE-2 stored Stripe's "can't charge" (`orgs.stripe_charges_enabled`) but the public
page's gate read only the link (`stripe_connected`), so a page published before SAFE-2 drew a form whose every submit
was a 500: Stripe refused Checkout and nothing caught it. `server/give/takesGifts.js` `orgTakesGifts` now also reads
`stripe_charges_enabled !== false` and a refusal held for a day (`stripe_refused_at`); `orgLinked` is the link alone,
which `pageLive.canTakeGiftsNow` uses so Publish still asks Stripe again. The public pages answer
`server/give/stripeRefusal.js notTakingBody` ("This page can't take gifts online right now" + the org's contact line, no
form). `/donate` records the started gift before Stripe is called, answers 409 with the donor's sentence when the org
can't take gifts, and wraps the Checkout call: a Stripe refusal is kept on the org (`stripe_refusal`, Stripe's words) for
the Connections card and is a sentence for the donor; anything else still throws. `/status` gains "Silent for N days"
(`statusHeading.silentOf/markSilent`): a service with no measured check in over 24 hours, never called working.

(2) **An unclosed quote.** The parser (`gridFromText`) was right to read the quote to the end of the file; nothing
counted the file's lines against the rows. `shared/csvLineCheck.js lineCheck` walks the text with the parser's quote
rule and names each physical line inside another row's quoted cell that has, on its own, the file's usual number of
cells (a multi-line address does not). The browser sends it with the sheet (`sheetFromText`); the server
(`server/imports/lostLines.js`) asks a non-optional `lostLines` question that holds the commit until "Import without
them", and the import counts those lines in `imports.rows_errored`, `summary.lostLines` and the receipt's own footing line
(`sheetAccount`: "3 rows in this file = 1 gift row written + 0 set aside + 2 errored"; the walk caught it still saying 0). A file with no Amount column
says "No amount column, so this reads as a list of people, not gifts." (`u.noAmount`).

(3) **Anonymous.** `shared/anonymousWords.js`: the gift row and timeline mark the gift, the thank-you draft (a private
letter by name) says it is private, the Acknowledgment backlog keeps the name staff thank and adds "(anonymous gift)",
and the form's promise says exactly that. Public lists already said Anonymous.

(4) **Sign-out.** The session is one localStorage every tab shares. `client/src/lib/signedOutTab.js`: a signed-in tab
that hears the token go (the storage event), or gets a 401 with no token, goes to `/login?next=<its address>` with "You
signed out in another tab."

(5) **Mark sent.** Drafts carry `sent_batch_id`/`sent_by`; `server/outreach/thankYouBatch.js` lists each batch in
Recent changes for the hour Undo lasts and undoes it through the toast's own `unsend` per draft. Mark all now keeps
`previousGifts` (it didn't, so its Undo could not put a gift back). One audit row: "marked 39 thank-yous sent".

(6) **Gift deleted.** `giftThanks.deleteLines`: "Gift deleted: $40 of Oct 2, 2026." always; "Thank-you cancelled: …" as
a second line only when the gift was not yet thanked and the delete cancelled its thank-you task or journey. Undo takes
both lines (`cancelLineIds`; `cancelLineId` still read for deletes made before).

Tests extended, none new: giveedit1-pages §15–§16, real-shaped §S3, gifts2-split-goal §5, comms1 §12,
fix10-gift-delete-tasks §4, thanks1 §3; eight fleet files (W-1204-*). `scripts/ops/safe3-anonymous-drafts.js` lists (dry run only) unsent drafts
for anonymous gifts written before the sentence; rewriting them is left to REPAIR-1.
