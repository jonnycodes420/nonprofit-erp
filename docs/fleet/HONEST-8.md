# HONEST-8 · For the fleet

**Surfaces changed:**
- /status: the sync lines. A sync check that ran with nothing real coming through in 14 days is stored as up, and its
  sentence says so ("the sync itself ran and found nothing wrong"). A failing check is stored as the failure. Days
  before the first stored check say "Checks began <day>" instead of "No service had a check stored Sep 8 to Nov 10".
  If no check has been stored for two hours, the heading reads "Checks haven't run since <time> ET." and
  `npm run status` fails.
- Settings → Billing → signed agreement: one line names the band the order was written for, in words, beside the band
  the org's records are in today.
- The staging walk's step 9b: its order is now made at the walk org's own band (up to 500 records: $249 a month).
- Recurring: the banner at the top counts an offline plan that is past due, under "Offline payments past due".
- Recurring: a cancelled plan whose person is in the Trash stays listed, with the note "<name> is in the Trash, and this
  plan is with them." Trash → restore preview says "with 1 recurring plan".
- Finance: Unrestricted balance, Restricted balance and Monthly breakdown leave out a gift dated after today, as Money in
  and Posted do. Each figure's sentence says so.
- Home → This week's five: the counter reads "5 to reach · N done this week". A person done by a call or gift logged
  elsewhere is replaced the next time the page opens.
- Events: Came, Registered and Came of registered for the year count only events whose day has come and that are not
  archived. An event still ahead shows "0 came of N registered".
- Auctions: a closed item with bids and no winner says so ("Bidding has closed. Its winner was removed, so none of its 1
  bid wins."), on the staff page and the public auction page. It never says "Closed with no bids".

**Order numbers on staging (Dec 5: 0020, 0024, 0032).** Those numbers came from the staging walk's step 9b. It makes a
new order on every run and retires the one before. The fleet did nothing to change them. Compare an order's words,
never its number.

**Prices.** $249 / $399 / $529 a month (up to 500 / 501 to 2,500 / 2,501 to 10,000 records) are correct, and a year is ten
months' price. "$199 for up to 500" is wrong: please drop it from the fleet's notes. Before HONEST-8, the walk's order was
always written at the 501 to 2,500 band, so it read $3,990 a year while Billing said the org was in the $249 band.

**Clicks to try for the next three nights:**
1. **(Read only.)** Open /status. Stripe gift sync and Other connection syncs read Working (or say plainly that there
   is no live connection to measure), never "Silent for N days" while checks are being stored. Under the heading:
   "Last checked <time> ET." The bar tooltip on a day before checks began says "before checks began".
2. **(Read only, as admin.)** Settings → Billing → the signed agreement block: "The order was written for <band words>."
   followed by either "That is the band your N records are in today." or "Your N records today are in a different
   band: <band words>." After a staging walk, both name "Up to 500 records: $249 a month, $2,490 a year".
3. **(Read only.)** Recurring. If any plan on the list reads Past due, the banner above it says so under "Offline
   payments past due" (Rufus Tallgrass, $20 monthly), never "Nothing needs you".
4. **(Read only.)** Finance → the Unrestricted balance figure: click it. No row is dated after today. The figure's
   sentence ends "A gift dated after today is not in it until its day, as in Money in and Posted."
5. **(Read only.)** Events: "E4 recheck r3pv9" (13 Mar 2027) reads "0 came of 3 registered". Click "Came of registered"
   for the year. No row comes from an archived event or one still ahead.
6. **(Read only.)** Auctions → "E4 recheck auction r3pv9": each item reads "Bidding has closed. Its winner was removed,
   so none of its 1 bid wins." The public page shows the same sentence.
7. **(Needs a write: org_stagewalk.)** Home → This week's five → Done on one person. Five still show, and the counter
   reads "5 to reach · 1 done this week". **Off the path:** log a call for someone in the five from their profile
   instead, then come back to Home. They move to the done strip and someone new comes in, so five show again.
8. **(Needs a write: org_stagewalk.)** Delete a person who has a cancelled recurring plan. Recurring still lists the plan,
   with the Trash note. Trash shows "with 1 recurring plan". Restore them and the note goes.
9. **(Read only, as the officer.)** Recurring, Events, Home: the same banner, counts and counter as the admin.
   Billing's agreement block is not shown to the officer.

**What could have broken nearby:**
- The /status percentage per service: days before the first check are left out of it now, instead of counted as gaps.
- The data export (Settings → Your data): still exports a gift dated after today, with its ledger row.
- Finance's Year-end basis: a scheduled gift is no longer a separate line, because the ledger figures no longer hold it.
- An event's own page and its first look: Came is now 0 until the event's day.
- Week five's Not now and Reopen: unchanged, still one swap each.
