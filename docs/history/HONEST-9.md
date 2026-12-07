# HONEST-9 · one gift has one fund, one amount and one state on every screen that shows it; a stored check says whether it measured anything; every control on Donors works or says why it can't

**Why.** The fleet's first gift through Stripe Checkout end to end (staging, Dec 6), and a walk of Donors, found six places
where two screens, or a screen and its data, disagreed. Each was reproduced first on staging as the walker in
org_stagewalk; Harborlight was read by SELECT only.

1. **The giving page and its confirmation.** The walk page (published, taking gifts) read "Draft waiting": `has_draft`
   is true whenever saved edits differ from the live page, and the card drew it as the page's state. The thank-you after
   Checkout read only "Your gift to <org> has been received": Stripe's success URL carried no session id, so the page
   had nothing to look the gift up by.
   *Now:* the card says **Live** beside "Edits not published yet". The success URL carries `s={CHECKOUT_SESSION_ID}`, and
   `GET /give/:orgSlug/confirmation` (server/give/confirmation.js, writes nothing) finds the started gift by session, then
   the webhook's gift by org, page, email and time. The page shows the amount, the org's name and a reference: the receipt
   number once issued, else the gift's own (G-XXXXXXXX). Before the webhook lands it says the gift is going through and
   asks again every two seconds for half a minute.
2. **One fund everywhere.** The $75 Checkout gift was written with no fund (BUILD-88a: a donor-initiated gift that names
   none stays undesignated), so Finance counted it under "Gifts with no fund". The ledger books such a gift to the default
   fund, and Transactions printed the ledger's fund: "General Operating".
   *Decision:* no fund is written at checkout. BUILD-88a's rule stands, and every screen says "No fund".
   `server/finance/ledgerLines.js` reads a gift row's fund through `GIFT_FUND_ROWS` (the function Finance's buckets use).
   `fund_id` stays the books' fund, so the fund filter and the footing tests still foot. The cell says "No fund", with a
   sentence naming the fund the row is booked to.
3. **Quiet checks.** From Nov 28 16:11 UTC every "Other connection syncs" check was stored "unknown" ("No live
   giving-source connection to measure yet."), while `processGivingSources` ran and passed every six hours. HONEST-8 had
   fixed only the 14-day case, and stored it "up".
   *Now:* a check that ran and passed with nothing to measure is stored **quiet**. The table's CHECK widens
   (builds/2026-12-06-honest9.js, NOT VALID then VALIDATE). /status shows "Working, quiet" with its sentence, the
   summary counts it as working, and SAFE-3's silence read counts it as measured. A check that didn't run stays
   "unknown". The finance tag "Needs attention · not checked since Dec 4" carries its next step: "Stripe history hasn't
   been checked since Dec 4. Check it now". The link runs the daily check (`POST /connections/checks/run`, admin,
   server/connections/checkNow.js).
4. **One record count.** Billing's band counted 71 records (people with a gift in 24 months, `shared/numbers/records.js`),
   while the signed order's paragraph counted 138 (every person not deleted, typed in `startRoutes.latestSignature`). Both
   now read `countRecords`.
5. **Donors' controls.**
   - "Last gift" waited on `/donors/list-pins` (which also counts every tab) for its today, so on a large org it opened
     disabled with no reason. It now starts from the device's date, and a disabled chip says why.
   - The two quick filters' panels said "…people" forever when the read failed (the catch made it 0, and a slow read was
     never answered). They now say why, with Try again. The panel replaces the unfiltered list, with a line saying so.
   - Import & tools closes on Esc, and its toggle sits above its own backdrop.
   - Search: "Show households together" ranked units by lifetime giving, which threw away the name-first order. An exact
     name now comes first through the one name rank (`personMatch.NAME_RANK_SQL`, the one ⌘K uses), and a household
     search keeps it.
   - Clearing the box cleared `?q=` on staging, both typed and deep-linked. That half was not reproduced, and is left
     OPEN for the fleet.
6. **The year on a gift.** Staging's "POLISH-12 fixture" typed eleven Sep 15 gifts (2016 to 2026) for Fenwick Holdings in
   one second. Each got its own draft with its own, correct year. The person's one thank thread opened on the first
   written, the 2016 gift, so the Next step card read "$24,000 received · Sep 15, 2016", and NUMBERS-11 made the
   banner follow it.
   *Now:* the thank step names the newest gift still waiting (`server/tasks/thankGift.js`, the AWAITING rule). The
   banner names the same gift, and names only that year's gifts, counting older ones as "N older gifts … not thanked
   either". W-1128-Donors-01's rule, "one step about one gift", still holds, now about the newest.
   `scripts/ops/honest9-repair.js` lists open drafts for a gift more than a year older than the draft (dry run).

**Tests (no new suite).**
- thanks1 §5: today's gift is never 2016's.
- finance-gift-stamp §honest9-2.
- parity4-started §7: the confirmation.
- onboard1 §4: the order's records are Billing's.
- connect2/honest4 and the fleet files W-1206-Status-01, W-1128-Donors-01 and W-1207-Status-01 (new).
- smoke-walk's dead-control pass has the Donors filters (tests/lib/donorsFiltersWalk.js).
Each was run against a server on origin/main's code and went red there.
