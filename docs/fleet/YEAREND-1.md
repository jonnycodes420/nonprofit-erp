# YEAREND-1 · For the fleet

**The rule, said once:** you can open a real donor's year-end statement before any is made, making them emails nobody, and
each paper is that person's January to December gifts, less refunds, to the cent.

**Surfaces changed:**
- **Home** (admins, December and January): a "Year-end statements" card: how many get one, how many have no email or no
  postal address, and each missing field as a link.
- **Settings → Tax receipts → Year-End Giving Statements:** what is missing, **Preview**, **See who gets one**, **Make the
  statements**, the review, **Email**, **Print**, **I mailed the paper ones**, and the list of runs.
- **The statement PDF and its email:** refunds as their own line, what was received beside the gift, the goods-or-services
  sentence, page numbers, and "replaces our earlier statement" after a correction.
- **Donor profile → Giving → Year-end statement, and Issued receipts → Reissue:** refuse someone erased, and refuse when a
  field is missing. **The donor's own giving page** lists a statement only after it was emailed or marked as mailed.

**Clicks to try for the next three nights:**
1. Settings → Tax receipts → **Preview**, then type a donor with a refund this year. Right: the same gifts as their Giving
   tab for 2026, the refund on its own line, and nothing new under Issued receipts.
2. **See who gets one**, then compare one row with that person's profile and with Finance → Transactions for Jan 1 to Dec 31.
3. **(Needs a write: org_stagewalk.)** **Make the statements.** Right: the review opens, nothing is emailed, and "Beside the
   books" explains every dollar; a line saying "not explained" is a defect.
4. **Off the happy path (needs a write: org_stagewalk):** clear the EIN, Save, go back down. Right: the button is off, the
   EIN is named with a link to its box, and Email on an earlier run is off too. Put the EIN back.
5. **Off the happy path (needs a write: org_stagewalk):** after a run, erase a made-up person on it, then reload and print.
   Right: no name, no email and no link to them in the review, the print file or the list to send.
6. **(Needs a write: org_stagewalk.)** Add a gift dated this December for somebody on the run and make them again. Right:
   "1 changed", both runs in the list with times, nothing emailed.
7. As staff: no Home card and no year-end section.

8. **(YEAREND-1b)** Preview someone with an in-kind or stock gift. Right: the gift is described with "No value stated", it
   is in neither total, and the email gives no value for it either. With no Description of property on the gift they are
   under "Left out, and why", with what to fill in.

**What could have broken nearby:** a gift receipt after a partial refund (its deductible figure changed for seats and
dinners); the household statement choice on a profile; receipts missing from a donor's own page; Home's right rail.

**Different on purpose:** a statement's total is lower than the profile's year by the value on file of any property given;
"Beside the books" names that sum. a receipt for a gift lost to a dispute still exists as the record of that day; the year's
statement leaves the money out. A statement's year is the calendar year, so it differs from fiscal-year figures.

**Needs a write:** 3 to 6, in org_stagewalk, not Harborlight. Never press Email for anyone whose address is real.
