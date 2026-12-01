# TRUST-3 · For the fleet

**Surfaces changed:**
- Settings → **Billing**, and the address `/app/billing` (and `/app/plan`), which now opens it.
- Home's panel: the **Thank-yous** tab, with its new "no draft ready yet" line, and the **Recent gifts** tab and its gift links.
- Home's **Major gifts** card ("· All portfolios", and Open the pipeline).
- Home's "**Ask the N volunteers** who have never been asked", which opens Volunteers → Reach → Gives and volunteers.
- **This week's five**: one slot per person, "Also this week:", Copy the draft, Write to them.
- The Thread's "**N are coming up · Show them**".
- Communications → Thank-you drafts: **Mark sent** and its Undo.
- Reports → a report's people → **Add to a journey**.
- The Donors list:
  - Everyone, Donors and Contacts counts.
  - "N people match".
  - **Sort: name**, and the new Sort: last name.
  - The Tag filter ("No tags yet" when nobody has one).
  - More filters, and Clear filters.
- A donor profile's **Next:** thank-you banner.
- Settings → **Tax receipts** → Year-end giving statements: Include volunteer hours, and the dry run's list of people.
- The spreadsheet import's preview: the deposit question and the lines under it.

**Clicks to try for the next three nights:**
1. **(Read only.)** Type `/app/billing` into the address bar as the walker admin. You land on Settings → Billing, with
   the plan's name, band, price and Records. As staff (the officer) at the same address, one sentence reads
   "Billing is open to your organization's admins." Off the happy path: go to `/app/plan`, which gives the same.
2. **(Read only.)** Home → the Thank-yous tab. The number on the tab is the number of drafts listed under it. If any
   gift waits with no draft, a line says "N gifts wait with no draft ready yet, so they are not in this list". Click
   its number: it opens exactly those gifts.
3. **(Read only.)** Home → the Recent gifts tab. Its number is the total "All gifts" shows, never 50. Click a giver's
   name: their profile opens, never the plain Donors list.
4. **(Read only.)** Home → the bottom card "Ask the N volunteers who have never been asked". It opens Volunteers →
   Reach → Gives and volunteers with a list of exactly N people, and the dialog's title says N.
5. **(Read only.)** Donors → Giving this year: Gave this year. "N people match" equals Everyone's count. Turn "Show
   households together" off and on: the number of people stays the same.
6. **(Read only.)** Donors → Sort: name. The names run A to Z as shown ("Ansel …" above "Thanks Walk …"). Sort:
   last name gives last-name order. Then type in the search box and empty it: the address loses `?q=`.
7. **(Read only.)** Donors → type a search, open More filters, press Clear filters. The filters go, and More filters
   closes.
8. **(Needs a write: org_stagewalk.)** Communications → Thank-you drafts → Mark sent on one, then Undo in the toast.
   The draft is back at once and the count returns, with no reload. Off the happy path: press Skip on another, then
   Undo, which does the same.
9. **(Needs a write: org_stagewalk.)** Reports → any report with people → Add to a journey → pick one → Start. The
   dialog closes and a toast on the Reports page says "N people started <journey>." with Undo. Press Undo: the toast
   says they were taken out.
10. **(Read only.)** Home → This week's five in org_stagewalk. "Ledger Recheck One" (four records, one email) has one
    slot. A row with a draft shows Copy the draft and Write to them. Press Not now on rank 1: the next row opens,
    and its draft still has both buttons.
11. **(Read only.)** Home → the Thread → "N are coming up · Show them". The coming-up rows appear under today's.
12. **(Needs a write: org_stagewalk.)** A person with two gifts waiting for thanks: their profile's banner reads
    "Next: thank <name> for the $X gift on <day> and the $Y gift on <day>."
13. **(Read only, admin.)** Settings → Tax receipts → Year-end giving statements → tick Include volunteer hours → Dry
    run. A list shows each person, what they gave in the year, and their hours, with "N of M statements say how many
    hours". Untick it and run Dry run again: the hours go, and a sentence says hours aren't on the statements.
14. **(Needs a write: org_stagewalk.)** Import a file whose only gift has a Gift ID Steward already holds, at another
    amount. The preview never shows a negative number, and asks no deposit question when no gift is left.

**What could have broken nearby:**
- The Volunteers roster's counts, and Gives and volunteers' two cards: they read the new rule, Active volunteers only.
- The profile's volunteer hours, Gives through and Given through: these figures are now built in
  `shared/numbers/attach.js`.
- Finance → funds, Giving pages and Impact updates' "received" figures; Reports → Check against a report; goal pace's
  last year.
- Everything that opens `/figures/gifts` from those places.
- The year-end statement for one person (same hours sentence).
- Home's Drift and Major Gifts board scope.
- Settings for staff: every other section still opens as before.

No secrets, names of real people or prod data here; the fleet's own words are quoted in `tests/fleet/W-1130-*.test.js`.
