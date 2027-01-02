# Receipts and tax

Read this when you touch receipts, acknowledgments, letters, year-end statements, or the legal entity and EIN.

## Rules
- **Steward claims a deduction only when the tax receipt is this organization's to give (FIX-180).** A gift straight from an IRA,
  from a donor-advised fund or through a workplace giving program stays on every paper at the amount given and counts $0
  deductible, even with an amount stored on it. `shared/numbers/deductibleElsewhere.js` is the one place that says which gifts
  those are, and the words. It reads `type`, `payment_method`, `notes`, `external_id` and
  `also_external_ids` (a typed gift somebody answered "Same gift" for keeps the report's key there), and **throws when a row was read
  without one of them**, so a new query that feeds `deductible.js` selects all five. It never reads `gift_type` (that holds a
  person named Ira), nor what somebody wrote in the notes. Two traps: never return or store $0 as the way to say "not ours",
  because what is left over then prints as "goods or services worth $5,000"; and `shared/ackLetter.js` has no sum of its own, it
  throws when a gift arrives without `deductibleCents`. A stored line says `elsewhere`; a paper without it draws the words it
  was issued with. "Email it" sends a statement only while it still says what is on file (`statementSend.js` `current`).
- **Volunteer hours on a statement are a tick, off by default (JOURNEYS-5, 28 Nov 2026).** The year-end statement and the
  household statement have "Include volunteer hours"; ticked, the snapshot carries `hoursGiven` and the PDF prints one
  sentence under the tax lines ("You also gave 42 hours of your time this year."; "in 2025" for an earlier year). The hours
  are the record's own `volunteer-hours` figure for the tax year, added across a household's members
  (`server/receipts/statementHours.js`). They touch no total, line, deductible amount or footing, and a reissue keeps the
  choice. COMMS-2's "Your year with us" keeps the events only. `tests/comms2-statement-total.test.js` §7.
- **A receipt is not a thank-you.** `gifts.acknowledgement_sent` is the IRS fact (a written
  acknowledgment exists), set by the receipt writer when the PDF is made. "Thanked" is
  `shared/numbers/thanks.js` (THANKED / AWAITING: `thanked_at`, written only by the thank-you paths, or
  a legacy mark with no receipt and no tax letter behind it); a screen reads `g.thanked` and shows the
  receipt as its own fact ("Receipt #… issued"). `scripts/ci/ack-read-scan.js` fails CI on a new read of
  the mark outside the receipt code; a line that truly needs the IRS mark says `ACK-READ-OK`. (THANKS-1)
- **Nor is a printed tax letter (FIX-156).** "Mark these as sent", the thank-you box off, sets `tax_letter_at` and who marked it, and leaves
  who thanked and how empty. Never write a letter into `acknowledged_via` unless it thanked them. Letters marked before the columns are told from old thank-yous
  by two days in `thanks.js`; where it can't be told the gift stays Thanked, on a day nobody knows. Before a receipt or a letter marks a gift, write its old thank-you down (`KEEP_OLD_THANKS_SET`), same transaction.
- **A draft is ready only for a gift dated since the org's first day with Steward (FIX-63).** `thankBacklog.js` `READY`, asked
  by every list, newest gift first. An older one waits in "From before you used Steward" (`BEFORE`,
  `server/outreach/beforeSteward.js`): one Clear, one Undo, nothing sent and nothing marked thanked. An older draft still holds
  an ask until it is sent or cleared (`mayAsk.js`). On an org's old drafts: `scripts/ops/fix63-old-thank-yous.js` (dry run; `--apply`).
- **Taking a thank-you back never takes the receipt's mark with it.** Undo and the un-ticked Thanked
  box use `UNTHANK_SET`, which puts the mark back to what the receipts and tax letters say. An Undo that restores saved marks calls `keepWritten` after. (THANKS-1, FIX-156)
- **A gift receipt names the donee, never the vendor.** `renderReceiptPdf` prints the org's legal name,
  EIN and address; `tests/legal-entity.test.js` asserts it contains no part of Steward Software LLC. (FIX legal entity)
- **Write Steward's own legal name only in `shared/legalEntity.js`.** No other importable file may carry
  the literal; read `LEGAL_ENTITY_NAME`, `copyrightLine()` or `operatedByLine()`. (FIX legal entity)
- **A letter or receipt never prints a field nobody filled (FIX-277).** What counts as one is decided in `shared/numbers/unfilled.js` and
  nowhere else. A letter with one is neither saved nor printed (`letterDoc.js`, `letterSet.js`). A receipt is never held back for it: only its
  optional message is left off (`server/shared/receiptMessage.js`), and the tax sentence never is.
- **Put no real tax ID anywhere in the repo.** `tests/legal-entity.test.js` allows only its list of
  synthetic demo EINs; add a new fixture EIN to that allowlist, never loosen the guard. (FIX legal entity)
- **Never convert org_creo into a real organisation.** Its legal name, address and signer are invented
  for demo receipts; a real CREO starts as a fresh org record. (FIX CREO demo)
- **Org vocabulary never reaches a receipt, a year-end statement or the portal.** A section 170
  acknowledgment is a legal document; the suite asserts it. (BUILD-86)
- **State a quid pro quo split through `recordGift`, never a second receipt renderer.** Pass
  `quidProQuoValue`/`quidProQuoDesc`; the existing receipt prints the deductible part. (BUILD-98, BUILD-101)
- **Fair-market value is the org's number; Steward records it and never estimates it.** FMV above price
  is refused at the route and by a CHECK; a $0 FMV is stated in a sentence ("the whole $X is deductible"). (BUILD-98, BUILD-101)
- **A full refund voids the active receipt; a partial refund never edits it.** The void keeps the record
  with `gift_id` NULLed; a partial lands in the `receipt_mismatch` queue for a human. (FIX attribution)
- **A receipt states the charged total, including any donor-covered fee.** No fee itemisation; only
  goal progress uses the net. (BUILD-08, FIX attribution)
- **Receipts are transactional mail: they ignore marketing opt-outs but not deliverability.** Bounced,
  complained, `email_unreachable` and deceased still block; no unsubscribe footer on the cover email. (BUILD-58, BUILD-94, BUILD-35)
- **Do not grow the set of automatic donor mail.** Receipt auto-send for online gifts is a documented
  transactional exception; adding another needs the same deliberate human decision. (BUILD-75)
- **Refuse an unknown merge field at save, naming every bad token.** A field with no value for a donor
  is named and that letter is left out with the reason; never printed blank (`shared/ackLetter.js`). (BUILD-98)
- **Letters name a fund only by its public name,** and a gift split between funds by none (`GIFT_FUND_NAME`). A letter that needs `{{fund}}` and has none isn't printed and says where to add it; a line of `{{gift_list}}` drops its brackets. (FIX-236)
- **An acknowledgment letter's amount is the gift rows summed in integer cents,** one letter per donor
  listing every gift in the batch. Year-end statements are pinned to foot the same way. (BUILD-98)
- **Printing changes nothing; marking is its own press.** `POST /acknowledgments/mark` stamps
  `acknowledged_*` and `acknowledgement_sent_at` once (first stamp kept) and closes the drafted thank-yous. (BUILD-98)
- **Leave out, by name, a deceased donor and a donor with no postal address.** Labels read the address
  only, so a template a gift cannot fill never costs somebody their envelope. (BUILD-98)
- **A letter is signed by the org's receipt signer, else by the person printing it, never unsigned.**
  The signature is the user's name, not `actor(req).name` (that is the login email). (BUILD-98)
- **Only a template marked default stands in for "no choice"; otherwise use the built-in letter.**
  Never take whichever saved template sorts first. (BUILD-98)
- **A screen always sends the letter it shows, by id, Steward's own included (`standard`).** The list and where a box starts (`startId`)
  come from `letterSet.js`, beside `ackTemplate`; the screens share `inputs/letterChoice.jsx`. An empty choice is for older pages only. (FIX-238)
- **The acknowledgment backlog is the org's own N days** (`orgs.ack_backlog_days`, default 7):
  unthanked, older than N, non-sample, and the count carries its sentence. (BUILD-98)
- **Thank-you drafts never touch receipts and Steward never sends them.** One per gift; no draft for a
  small pledge payment, anonymous, do-not-contact/deceased or sample; lift only her greeting and sign-off. (BUILD-88b)
- **Count acknowledgments by `acknowledgement_sent_at`, not the boolean.** A gift acknowledged before
  the stamp existed belongs to no week, and the definition says so. (BUILD-88a)
- **A household may get one year-end statement; tax receipts stay per giver (FLOWS-11).** Type
  `household_year_end` with `receipts.household_id`, on the primary member's record, so it never replaces
  anyone's own statement. It lists each member's gifts under their name and the combined total, footed by
  `statementTotals.js`. The default is the household's when every member shares one mailing address.
- **The year-end email is a "year-end giving statement", never a "donation receipt".** Subject and
  body say so. (BUILD-35)
- **`receipt_address` is also the CAN-SPAM postal address.** `unsubscribeEmailFooterHtml` reads it with
  `legal_name`; without it marketing mail gets an unsubscribe-only footer and a prompt to add it. (CAN-SPAM FIX)

- **An auction win's deductible part is the winning bid less the item's fair market value, never below
  zero.** The webhook passes `quidProQuoValue = min(fmv, amount)` to `recordGift`, re-reading the item and
  checking the bid is still its winner, and the existing receipt prints it. (PARITY-2)

- **The EIN lives in one place: Settings → Tax Receipts, `orgs.ein` (MONEY-4).** The giving page and portal footer, the editor, receipts and statements all read it (`server/org/einLine.js` for the footer line). `portal_settings.ein_line` is no longer read or written.

- **The donor block is the donor's; the org lives in the header (RECEIPTS-1).** Under the donor's name a receipt
  prints `snapshot.donorAddress` (the donor's mailing address frozen at issue, a household statement's primary member's)
  or nothing. The org's legal name, address and EIN are in the header band and the footer only. A snapshot without
  `donorAddress` was drawn the old way (the org's address under the name): `receiptParts.orgAddressInDonorBlock`.
- **A gift of property is described, never valued (RECEIPTS-1, IRS Pub 1771).** An in-kind or stock receipt shows the
  Description of property (`gifts.property_description`, else notes; stock: shares and ticker), the date received, the
  goods-or-services sentence and "Steward does not state a value for donated property. The donor determines its fair
  market value." No AMOUNT, no amount in the snapshot; the org's value stays on the gift and `receipts.amount`. No
  receipt for an undescribed in-kind gift.
  **Letters and thank-you drafts too (FIX-301):** they name it in the receipt's words (`receiptParts.givenWords`, for drafts
  `server/core/propertyWords.js`), and every figure on them is money only. Any new letter or draft that names a gift asks there first.
- **Reissue keeps the number (RECEIPTS-1).** `POST /receipts/:id/reissue`: a drifted gift receipt is voided and issued
  under a new number (PLEDGES-3); any other is voided and made again as the same number with `-R1`, `-R2`. Made, not
  emailed. Nothing reissues automatically.

- **A letter from Word is a layout, never HTML (LETTERS-1).** `server/receipts/letterDoc.js` reads a .docx into
  blocks (paragraphs with their look, PNG/JPEG pictures, simple tables); `ack_letter_templates.body` is the layout's
  own words, so the save check and the missing-field check read the tokens the print fills. What did not carry over
  is said in sentences (`not_carried`), never dropped silently. A bracketed name is offered as a field, never guessed.
- **The signature picture follows the signer rule (LETTERS-1).** The org's receipt signer signs with
  `orgs.receipt_signature_image`; else the person printing, with `users.signature_image`. It prints above the typed
  name in ink, whatever pen signed it, in the PDF, the Word file and the preview (FIX-72, `server/receipts/inkSignature.js`;
  it printed in its own colours until then).
- **Letters for an event or a campaign leave out do not contact by name (LETTERS-1);** the acknowledgment queue keeps
  BUILD-98's rule. The people are `IN_SPAN` and `GIFT` gifts; the deductible is `ackLetter.deductibleCents`, the
  receipt's rule. Downloading marks nothing; Mark these as sent sets `thanked_at` only when she says it was the thank-you, else `tax_letter_at` (FIX-156).

- **Making statements sends nothing (YEAREND-1).** `POST /receipts/year-end-run` queues a run (`statement_runs`,
  `statement_run_items`) that makes papers and emails nobody. Email goes through the send-plan gate (`kind: "year_end"`),
  print is one file, and "I mailed them" is its own click. A donor's own page lists a statement only once it was emailed
  or marked as mailed (`server/receipts/statementOut.js`).
- **"Made" means every one is built (FIX-70, `server/receipts/statementFacts.js`).** `built()` counts who gets a statement today
  and has one that still says what is on file, with its legal fields; `builtSentence()` is the one sentence for it ("Making
  them: 419 of 862 so far", "850 of 862 are right. 12 are out of date."). Home, the statements screen and Help say the same
  thing. Making is still her click, and still a job.
- **A statement is right only when every line on it is (FIX-202, `server/receipts/statementOutOfDate.js`).** Day, amount,
  deductible part, the reason it isn't counted, and on a household's who gave. Two totals that agree are not enough: a gift
  moved from March to June leaves them alone. `judge()` is the one answer; the count, the list, the review, the send list,
  the print file and "Email it" all ask it. A new name or address isn't a reason. A paper from before lines said what they
  are is asked only for its totals. The page names each one that is out of date, why, and whether the donor already has it.
  Nothing is made again or sent until a person presses.
- **A year-end paper is held when mail came back from its address, or the address was corrected since (FIX-183).** It is made like
  any other, and named with what to do. `noPrint` in statementSend.js is the one answer, for both print files and "I mailed the
  paper ones". One mark on a household's paper holds it. A statement opened from one profile still prints.
- **A list never opens the papers (FIX-70).** It reads `receipts.facts` (name, members, legal fields, property lines), which a
  trigger keeps whenever a snapshot is written, so an erasure changes both. Read it with `FACTS(r)`. A run's statements come a
  page at a time (`/runs/:id/statements`). The year's count and runs are stored answers (`OS.cached`, `stale: false`).
- **One plan and one issuer for every statement (YEAREND-1).** `statementPlan.js` says who gets one and why the others
  don't; `statementIssue.js` makes it. The run, the preview, the profile's button, the household's and Reissue all go
  through both. Who is left out: erased, deceased (the profile can still make one when a family asks), no name, refunded in
  full, credits only, lost dispute only, samples only. Nobody is skipped without being named; an erased person is a count.
  A household's own statement says so too: `notOn`, on the profile's panel and in the preview, for staff and never on the paper (FIX-211).
- **Legal name, EIN and receipt address block; a signature doesn't (YEAREND-1).** `shared/receiptsReady.js`
  `statementFieldsMissing`. An example EIN counts as missing. Checked when a run starts, for each paper, when the list is
  built and again at each email. A preview is allowed and says what is missing.
- **A year's statements are one sum, on Tax Receipts (HONEST-16, `server/receipts/statementLedger.js`).** Who gets one today,
  less who has none yet, plus those standing for someone today's list leaves out = standing; standing plus reissued,
  withdrawn and voided = every one ever made = each run's added up, and the ones made one at a time. The print file and the
  Donors export (which counts people) are named beside it. Someone erased is a count, never a name. A new reason a statement
  stands or is voided needs its line there; `statements` in the truth check fails when the sum doesn't foot.
- **No statement is made, opened as a PDF, printed or sent without a real EIN (YEAREND-2).** `einProblem`: filled in, nine
  digits, not an example. The preview PDF waits too; only the look on the page is open, and it says what is missing. A paper is
  also judged by what is printed on it (`paperFieldsMissing`), so one made with no EIN stays stopped after the EIN is filled
  in, and the next run makes it again. A legal box changed and not saved holds the buttons: the statement would print the
  one on file. `scripts/ops/yearend2-no-ein.js` voids old ones that never went out; one a donor already holds is left
  standing, and its replacement says which it corrects.
- **A refund on a statement is its own line and takes back only what was still deductible (YEAREND-1).**
  `shared/numbers/deductible.js` `netDeductibleCents`: goods received come off what is left after refunds, never below
  $0. A refund of an earlier year's gift is a line on its own day; the refund of a row that isn't on the statement isn't
  either. A gift receipt after a partial refund uses the same rule.
- **A re-run changes only what changed (YEAREND-1).** A paper is replaced when the giver's lines, name, address or the
  org's printed details differ; the rest keep their number. The new one says it replaces the earlier number only if the
  earlier one was sent or mailed; `replaces_id` links them either way. A run for everyone withdraws the paper of somebody with
  nothing left to state, one that already went out too, and the year's sum then names who still has it (FIX-202), but not when everybody on it is in the Trash: that one is left as it is, and is right
  again when they come back. `nobodyLeft()` in `statementOutOfDate.js` is the one answer for the page's count and the run (FIX-262). What a run may withdraw is
  settled when it is pressed. A household's new statement also takes the place of another household's that covered somebody on it. The out of date
  list's button goes further: a right one that has gone out stays even when the org's address or a name is new.
- **A run makes four statements at a time, each on one connection (FIX-149).** Its lock and its work share it (`withPinnedLock`),
  under the same key as a statement made by hand, so the two still take turns and nobody gets two.
- **The run stands beside the books (YEAREND-1).** `statementRecon.js`: the statements' sum, all giving dated in the year
  (`givingBetween`, what Reports opens), each difference named once, and what Finance has posted. Anything left over
  prints as "not explained" and is a defect. Each line carries its own signed amount and its rows, and the rows add up to the
  line and the lines to the difference (YEAREND-2; `taxReceiptsAgree` in the truth check). Money beside somebody left out is
  this same books figure, so erased people are one number and one sentence in both places; nobody in Trash is in either. The gift SQL is `shared/numbers/statementYear.js`.
- **Property on a statement is described with no value, the same as its receipt (Jonathan, 15 Dec 2026; IRS Pub 1771;
  YEAREND-1b).** An in-kind or stock gift is a line with its day and Description of property and "No value stated"; it is in
  neither total, and no value is stored in the snapshot or said in the email. The paper carries the receipt's own sentence
  (`receiptParts.NO_VALUE_SENTENCE`). Someone who gave only property still gets one. With no description the statement waits,
  as the receipt does, and the person is named under "Left out, and why". "Beside the books" names the value on file.
- **Someone whose gifts are marked anonymous still gets their own statement (Jonathan, 15 Dec 2026).** Anonymous keeps a
  name off lists other people read; a statement is a private paper to the giver. Gifts that came with no name have nobody to
  send one to, and are named as that.
- **"No goods or services" prints only where it is true (YEAREND-1).** With a benefit on any line the sentence counts them.

## Gotchas
- **The db layer turns every `?` into a placeholder,** so the jsonb `?` operator can't be used in a query; write
  `(col -> 'key') IS NOT NULL`. (RECEIPTS-1)
- **`POST /donors/:id/year-end-statement` takes `{year, send}`, not `taxYear`.** (Tax receipting)
- **The thank-you queue must write the user's name as logged-by, not the actor email.** Same trap as
  the letter signature. (BUILD-88b)

## Where the code is
- `server.js` `issueGiftReceipt` — the one gift-receipt path; `server/receipts/receiptPdf.js` `renderReceiptPdf` draws every one
- `server/receipts/statement*.js` — year-end statements: Plan, Issue, Runs, Send, Email, Recon, Out, Erase, Totals (YEAREND-1)
- `shared/ackLetter.js` — merge-field validation, letter composition, `ACK.WINDOW` (#10 window position)
- `server/receipts/letterSet.js` / `letterPdf.js` / `letterWord.js` / `letterDoc.js` / `letters.js` — the batch, the PDF, the Word file, the .docx reader and the event letters (LETTERS-1)
- `POST /acknowledgments/letters/preview`, `/letters/pdf`, `/acknowledgments/mark` — print and mark
- `shared/draftNote.js` — drafted thank-yous
- `shared/legalEntity.js` — Steward Software LLC, the only place it is written
- `server/receipts/receiptParts.js` / `receiptDraw.js` / `reissue.js` — the donor block, property gifts, Reissue (RECEIPTS-1)
- `tests/legal-entity.test.js` — donee-not-vendor receipt check and the EIN allowlist

---

The sections below were moved verbatim from the old CLAUDE.md. Build entries they cite live in `docs/history/` (one file per brief).

## Database tables (moved from the old "Database — key tables and columns")

### Tax Receipting & Year-End Giving Statements — 2026-07-16
Compliant, branded tax receipts for gifts, plus consolidated calendar-year giving statements per donor. **US-only v1, cash/cash-equivalent gifts only — explicit non-goals: no Canadian/CRA receipts, no in-kind gift receipting.** Statements are always **calendar year**, never fiscal year, even though the org's own fiscal year starts July 1 (see "Fiscal year" under CRITICAL WORKING RULES) — every date range in this feature's UI copy is labeled "tax year," not "fiscal year." The legal copy in the PDF/email templates is flagged for attorney review before being relied on in production — this is compliance-adjacent copy, not verified by counsel as part of this build.

- **`orgs`** — `legal_name`, `ein` (normalized to `XX-XXXXXXX`), `receipt_address`, `receipt_signature_name`, `receipt_signature_title`, `receipt_custom_message` (nullable per-org override, `{{token}}` convention), `receipts_enabled BOOLEAN DEFAULT false` (server refuses to flip true unless `legal_name`/`ein`/`receipt_address` are all present), `receipt_counter INTEGER DEFAULT 0` (atomic per-org receipt-number allocation via `UPDATE ... RETURNING`, never `SELECT MAX()+1`).
- **`gifts`** — `deductible_amount` (nullable; null means "equals amount", the common case — only set when a quid-pro-quo gift's deductible portion differs), `quid_pro_quo_desc`, `quid_pro_quo_value`.
- **`receipts`** — id, org_id, donor_id, gift_id (nullable — null for a `year_end` statement), type (`gift`\|`year_end`), tax_year (nullable — only set for `year_end`), receipt_number, amount, deductible_amount, `snapshot JSONB` (a frozen copy of everything the PDF needs, so a later edit to org tax settings never changes what an already-issued receipt says), pdf_data (base64), sent_to, sent_at, voided_at, void_reason, created_at. Two partial-unique indexes carry the real invariants: `receipts_active_gift_uk (gift_id) WHERE voided_at IS NULL AND type='gift'` (at most one active receipt per gift) and `receipts_active_statement_uk (org_id, donor_id, tax_year) WHERE voided_at IS NULL AND type='year_end'` (at most one active statement per donor per tax year).
- **`issueGiftReceipt(gift, org, donor, {send})`** (server.js) — the single choke point for gift receipts. Idempotent: checks for an existing active receipt before creating one (the partial-unique index is the second line of defense against a race between that check and the insert). Skips `is_sample` gifts and orgs with `receipts_enabled=false`. Renders the PDF via `renderReceiptPdf(snapshot)` (shared with year-end statements via internal branching on `snapshot.type`, avoiding a duplicate PDF-layout implementation), stores it, attempts a Resend email, and sets `gifts.acknowledgement_sent=true` **regardless of email outcome** — the PDF existing and being stored (downloadable/mailable by staff even if the send failed or the address is suppressed) is what satisfies the IRS "contemporaneous written acknowledgment" requirement (IRC §170(f)(8), IRS Pub 1771), not the send succeeding.
- **`issueYearEndStatement(org, donor, year, {send})`** — deliberately **supersede, not idempotent-reject**: regenerating a statement for a donor/year voids the prior active one (`void_reason='Superseded by a newly generated statement'`) and issues a fresh one covering all that year's gifts. Unlike a single gift's receipt, a donor's year-end statement legitimately needs regenerating as more of the year's gifts land — the partial-unique index still guarantees exactly one active statement per donor/year at any moment.
- **Routes**: `GET /receipts/preview` (sample PDF for Settings, doesn't touch the DB), `POST /receipts/year-end-run` (admin bulk-generate across all donors with tax_year gifts), `GET /receipts/:id/pdf` (streams stored PDF, requireAuth + org-scoped), `POST /receipts/:id/void`, `POST /gifts/:id/receipt` (`checkWriteAccess` — the one-click offline path, never automatic), `GET /donors/:id/receipts`, `POST /donors/:id/year-end-statement` (`checkWriteAccess`, body is `{year, send}` — not `taxYear`).
- **Webhook integration**: `payment_intent.succeeded` in `/stripe/webhook` fires `issueGiftReceipt` fire-and-forget after the existing gift-insert — this is the auto-send path for online gifts, gated purely on `org.receipts_enabled`.
- **Offline gifts are never automatic** — `POST /gifts/:id/receipt` is the only path for a manually-entered gift, by design: staff often backfill historical gift data they don't want re-receipted the moment it's entered.
- **Gift-edit-after-receipt-issued**: `PUT /gifts/:id` never auto-voids or auto-updates an existing receipt — a receipt is a legal record of what was actually sent to a donor, not something that should silently drift to match a later correction. Instead, `GET /dashboard/today` surfaces it for a human: a `receipt_mismatch` queue item (priority 70) when a receipted gift's amount/date has since changed or the gift was deleted (`LEFT JOIN gifts` so a deleted gift is caught too, comparing against `snapshot->>'giftDateRaw'`, the raw ISO date stored alongside the human-formatted `giftDate` specifically so this comparison doesn't need to reparse a formatted string). As of 2026-07-16, `DELETE /gifts/:id` refuses (409) to delete a gift with an ACTIVE receipt — see "MGO backend routes" — so the deleted-gift mismatch case now only arises from bulk paths (purge-trash, org delete), which remove the receipts themselves.
- **Dashboard queue — "$250+ needs a tax receipt"** — `GET /dashboard/today`, priority **76** (deliberately one point above the pre-existing "not yet thanked" bucket's 75, not the same number — `upsertItem`'s tie-break is strict `<`, so a legally-required receipt needs to outrank, not tie, the stewardship nudge when both apply to the same offline gift; this was verified to actually happen at runtime, not just assumed from the priority numbers — see PROGRESS.md). Scoped to gifts ≥$250, unacknowledged, non-sample, within the last 60 days. In practice this bucket only ever surfaces offline gifts — online gifts auto-receipt near-instantly via the webhook and so already show `acknowledgement_sent=true` by the time this query runs.
- **Frontend**: `Settings.jsx`'s `TaxReceiptsManager` (module-scope component, mirrors the Impact Metrics/Custom Fields manager pattern) — legal/EIN/address/signature fields, a live PDF preview, and the year-end dry-run/generate-and-send controls. `DonorProfile`'s Gifts & Pledges tab gained a "Receipt" column per gift (`Receipt ✓ #2026-00042`, click → PDF download; or a one-click "Send receipt" button, `isReadOnly`-gated with the standard tooltip; a dash if receipts aren't enabled for the org) and a "Year-end statement" button + expandable panel in the tab header.
- **Cascades**: both the admin org-delete cascade (`DELETE /admin/orgs/:id`) and `clear-sample-data` delete `receipts` before `donors`/`gifts`, matching the FK-ordering convention documented under "Admin data integrity."
- **Verified**: real local Postgres + Stripe-Connect test infra (not mocks) — schema types spot-checked against what the code writes, EIN normalization, the enable-requires-legal-fields gate, one-click issue + idempotency + void + re-issue, year-end supersede behavior, both PDF types confirmed single-page (re-checked the pdfkit footer-overflow bug pattern specifically), the priority-76-beats-75 dashboard tie-break, and the mismatch bucket — all exercised live, plus a real Stripe-signed `payment_intent.succeeded` webhook (HMAC-signed with a `stripe listen`-issued secret, no live platform API key needed) POSTed to the real `/stripe/webhook` route, confirming the full auto-receipt path fires end-to-end from the actual production code. Full detail in PROGRESS.md's "Tax Receipting & Year-End Giving Statements" entry.

## FIX-70 · One figure for the thank-you queue, and thanks that close (2026-12-19)

- **The queue's gifts and dollars are `thankBacklog.js` `backlog()`.** The drafts' headline, its sentence, Home's rail, the
  Dashboard tile and Atlas read it; none adds up the drafts it shows. A draft whose first gift was thanked another way stays
  for the day's other gift, and is for that gift only.
- **A draft names what it thanks for, or there is no draft (`shared/numbers/oneDraft.js`).** Never a gift refunded in full,
  never 0 hours, and one milestone letter per person per milestone. Old drafts are restated or left out when read.
- **Thanking a gift and its "send a thank-you" task close each other (`server/thanks/giftCloses.js`)** at every door, and its
  Undo opens again only what it closed. The hourly `thankedGiftTasks` job closes the ones left open from before.
- **Every PDF the server makes comes from `server/shared/pdfDoc.js`, so a name prints as it is spelled (FIX-312).** Never `require("pdfkit")`
  elsewhere. A name it can't print (`canPrint`: Arabic, Hebrew, Thai, Hindi, Armenian, Georgian, Amharic) is left out of letters, labels and statement runs
  by name, with why; a receipt is still made, with the email on file where the name goes. Never question marks.
