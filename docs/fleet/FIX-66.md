# FIX-66 · For the fleet

**The rule, said once:** a gift counts in a total only when it is confirmed, received and not undone, and its person is
neither in Trash nor erased (`shared/numbers/countsInTotals.js`); every total reads that one rule. A soft credit lands as a
soft credit. Thank-you comes before any ask. A half-filled form is kept as a draft, never lost silently. A delete updates
every list at once.

**Checks (IDs at the start of each line):**

FIX-66-F1 · (needs a write) Mark a $5,000,000 gift unconfirmed: Finance Unrestricted, Overview and Donors don't move. A "Waiting to confirm · not counted" line shows $5,000,000.
FIX-66-F2 · (needs a write) Record a gift dated Dec 31: December and fiscal-year received totals don't include it today. Giving summary lists it as scheduled.
FIX-66-F3 · Harborlight, look only: Finance Overview December equals Monthly Breakdown December to the cent.
FIX-66-F4 · Undo a $10 test gift: every surface drops by exactly $10.
FIX-66-F5 · (needs a write) Import `w14-soft-credit.csv`: the preview shows a soft-credit line, the credited person gets the soft credit, no $0 Prospect is created, and undo removes it.
FIX-66-F6 · Harborlight, look only: for anyone with an unthanked gift, Home, Major Gifts, the profile and This week's five all say thank first. No ask shows.
FIX-66-F7 · Fill half of Add a donor and press Reload: it asks before leaving. Come back: the draft is restored. Same for Record a gift with $17.17.
FIX-66-F8 · Delete a donor: search, tabs and portfolios drop them with no reload. Delete a gift: the profile's Next line and facets update at once.

**How to reach each one on staging (org_stagewalk, Harborlight):**
- F1: a person's profile › Giving › **+ Add Gift** › amount 5000000 › **Soft credit, tribute or matching gift** (More) ›
  tick **Mark as unconfirmed** (admins only; a staff sign-in has no box) › Save, and answer "Save anyway?". The row reads
  "Not confirmed · not in any total". Finance shows **Waiting to confirm · not counted: $5,000,000** above Post to the books,
  and its figure opens the gift. "The amount is right" on the row counts it from then.
- F2: the gift is dated after today, so it is in no month, the fiscal year or Money in; Finance's foot lists it under
  "scheduled for a later date". It counts from Dec 31 whatever door wrote it (typed, imported, synced).
- F3: Finance › This month's **Money in, by month** December against the **Monthly Breakdown** December income. The
  Breakdown names any part not posted to the books yet ("$X not posted yet"); the two are the same gifts.
- F4: delete the gift (its row › Delete) after Undo on its posting, or with it posted: Money in, the month's bar, the
  Breakdown, FY revenue, the person's Lifetime and Reports drop by $10.00.
- F5: Import › a spreadsheet › `tests/fleet/fixtures/w14-soft-credit.csv` (the brief's file was not on disk; this one is
  written from the defect, made-up names). The preview's Money part lists "Row N: $X from <giver>, soft credit to <name>
  (already in Steward)"; the People count leaves out people named only as a credit. Commit: the credit is on the existing
  person matched by email first, then name; no $0 Prospect. Imports › the run's Undo says "Undo removes N gifts, N soft
  credits, N people", and Undo takes the credits away.
- F6: Home's Major gifts card, Fundraising › Proposals, the pipeline board, Top 100 (where shown), the profile, This week's
  five and Atlas ("What should I do next with Margaret Chen?") all say thank first while her gift is owed thanks; a
  proposal keeps its amount and says the ask waits; an ask below her last twelve months of giving says so.
- F7: Donors › Add a donor, type a name, Reload: the browser asks; the box reopens with "Your unsaved changes from … are
  back." The same on a profile's + Add Gift with $17.17, and inside the app Back or a rail link asks "Leave without saving?
  Your changes will be kept as a draft." Save, or Cancel › Leave without saving, clears it. Card numbers and passwords are
  never kept.
- F8: two tabs. In one, put a person in Trash (or bulk delete): in the other, ⌘K search, Donors, groups, Fundraising ›
  Portfolios and Pipeline (`/app/fundraising?fr=portfolios`, `?fr=pipeline`) and Top 100 drop them without a reload; Undo
  brings them back. Delete a gift on a profile: its status line ("thank them for…", "New, gave once"), the Next line and
  the facets change at once. Delete a saved report: Reports' rail in the other tab drops it.

**Surfaces changed:**
- Finance: the **Waiting to confirm · not counted** line; Overview, Unrestricted, each fund, Cash on hand and the ledger
  buckets leave out unconfirmed gifts, future-dated gifts and erased people's gifts; the Monthly Breakdown and FY revenue
  hold every counted gift in its month, posted or not, and say what is not posted yet; the foot reads "The ones that count
  come to $X".
- Reports (Annual, Year over year, Giving summary, funds, campaigns), Donors lifetime, the board pack and Atlas read the
  same rule: an unconfirmed gift and an erased person's gift are in none of them; the erased line stands outside them.
- Record a gift › More: **Mark as unconfirmed** (admins). The gift row: "Not confirmed · not in any total".
- Major Gifts proposals, pipeline cards, Top 100, Home's Major gifts card, the profile's one Next line, This week's five, Atlas.
- Every form in a dialog or an in-place form: drafts and the Leave question.
- Import preview's Money part (soft-credit lines), its People count and button, and the run's Undo header.
- Fundraising (Portfolios, asks, Pipeline, Top 100), the profile's status line, Reports' saved list and saved dashboards
  now update live; Donors and paged lists keep each person once.

**What could break nearby:**
- A total that used to include an unconfirmed or erased gift drops by it (HONEST-16's and FIX-63's old rule). Expected.
- A month's income on the Breakdown can now be above the books' income for that month by the gifts not posted yet; Cash
  on hand and fund balances are still the books' figures, so the Breakdown's net is not Cash on hand's change.
- A gift a door wrote with a date after today and no scheduled day used to count today; it counts from its day now.
- A form that is not a dialog and not wrapped in LeaveGuarded/GiftForm keeps no draft. Button-group fields (Add a donor's
  stage pills) aren't kept.
- A soft-credit file whose credit names have no email still matches by name, as before; the old DonorImport mapper's "Soft
  credit to" still finds by name only.
- With Pipeline or Top 100 open, any person or gift write in the org re-reads that screen (hidden tabs wait until shown).
- On staging, stale2's §N timing check (Lapsed within 1,500 ms) runs near its limit on main and here alike.

## Nearby, after the erased reversal
- Erased people's gifts are now out of Year over year, Annual, Not yet on a deposit, the Tax receipts reconciliation
  (no "erased" line beside the books; "Left out, and why" still says what they gave) and Atlas's largest gift.
  If a check reads "$X from people since erased: in your totals", it is the old rule.
