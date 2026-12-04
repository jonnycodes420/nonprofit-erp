# SAFE-2 · For the fleet

**Surfaces changed:** Fundraising → Pages (a new giving page starts as **Draft**; Publish is refused with "Finish Stripe
setup in Connections first. Until then this page can't take a gift." until Stripe can take gifts; a draft's public URL
says "This page isn't live yet." with no form; the public form names Stripe only when Stripe can take a gift). A
person's Giving tab and timeline (a tribute gift reads "In honor of …" / "In memory of …"; the honoree's timeline has
"<giver> gave $60 in their honor"; an edit writes a "Gift edited: …" line). The gift edit form (Tell is filled in when
it opens; "Not a tribute gift" + Save takes the tribute off). Thank-you drafts ("That makes N gifts" counts only gifts
up to the thanked gift's day; every draft names its gift by amount and day) and the profile rail's "Gave $X N times in
YYYY". The public Lost & Found tool and its FAQ, the Lost & Found help article, Keep Rate. The import screen's
"What each sheet is" picker (now People, Gifts, **Pledges**, Leave this sheet out). An import receipt (screen and PDF:
"Brought back from the trash") and its check page. The Imports help articles (Undo for 30 days).

IDs: W-1203-Fundraising-S1, W-1203-Donors-S2, W-1203-Donors-S3, W-1203-Public-S4, W-1203-Imports-S5,
W-1203-Imports-S6 (tests in `tests/fleet/`).

**Clicks to try for the next three nights:**
1. **(Needs a write: org_stagewalk.)** Fundraising → Pages → New giving page → a made-up name → Save. The list says
   Draft. Open its public link signed out: "This page isn't live yet." and no form. Back in the editor press Publish:
   with Stripe unfinished, the exact sentence above, and the page stays Draft. Delete the page when done.
2. **(Needs a write.)** A made-up person → Giving → Add gift $60, More → In honor of a second made-up person, Tell
   "the <surname> family" → Save. The gift row and timeline say "In honor of …"; the honoree's timeline says "… gave $60
   in their honor". Edit the gift: Tell is still filled in. Choose "Not a tribute gift" → Save: the line is gone from
   both people, and the giver's timeline has "Gift edited: the $60 gift of … Tribute removed (it was in honor of …)."
   Open the edit again and press Save without changing anything: no new line, and Settings → Recent changes has no new row.
3. **(Read only, Harborlight.)** A donor with many gifts → Thank-yous: open a draft for an early gift. "That makes N
   gifts" counts only gifts on or before that gift's date, and the draft names the gift ("$24,000 on September 15,
   2016"). The profile rail's "Gave $X … times in YYYY" counts only that year's gifts of that amount.
4. **(Signed out.)** /tools/lost-and-found → drop `tests/fleet/fixtures/messy/` style CSV with three people, one gift
   each, all over 12 months old: At risk shows their total, all three under Probably gone. /tools/keep-rate (Keep Rate)
   → Donors last year -5: a plain sentence, no "%".
5. **(Needs a write.)** Donors → Import & tools → Import a spreadsheet →
   `tests/fleet/fixtures/W-1203-Imports-S5/workbook-with-pledges.xlsx`: "What each sheet is" offers Pledges and has
   Pledges chosen for the Pledges sheet; the preview says 4 gifts $1,890.00 and 2 pledges $1,077.00. Import, check the
   $777 is a pledge on the person, then Undo the import.
6. **(Needs a write, off the path.)** Import a 3-row CSV of new made-up people, Undo it, import the same file again.
   The receipt shows "Brought back from the trash 3", the PDF says People added 0, People already here 0, People
   brought back from the trash 3, and its check page agrees (no "Steward 0", no "not explained"). Undo the second import.

**What could have broken nearby:** Campaign "from template" pages (now born Draft too). A Draft's embed address (`/embed/<id>`) now says "This page isn't live yet." where it said "This form is closed.". Pages that were live before
(unchanged; their form stops naming Stripe if Stripe says it can't take gifts). The volunteer page and the org form
(not giving pages; unaffected). Soft credits and match on the gift edit (same save). Gift deletes (honoree line
leaves). Home's "gifts not yet thanked" (drafts only reworded). The in-app Lost & Found list (its rule unchanged). CSV
imports with a Type column of "Pledges" or "Commitments" (now pledges, as "Pledge" already was). The import check page
of a preview (staged) import, and the Undo confirm's receipt question.

**Which checks need a write:** 1, 2, 5 and 6 (org_stagewalk only, undo or delete after). 3 and 4 are read only.
