# LOAD-2 · For the fleet

**The rule, said once:** no figure changed; only how quickly it arrives. A stored report that is out of date says
"Updating" and corrects itself within a few seconds.

**Surfaces changed:**
- **A person's profile:** Next move, the suggested ask, meetings and tributes are read per person.
- **Add gift:** the "that's far above their usual" question, and how soon the form answers.
- **Donors:** the default order (Lifetime) and the tab counts.
- **Fundraising → Overview:** Recent gifts, all-time total, the LYBUNT count beside the period.
- **Reports → Lapsed from last year (LYBUNT), Gifts for the bookkeeper,** and SYBUNT, Retention, Three-year, Year over year.
- **Finance → Month close:** the gift file panel and the deposits panel.

**Clicks to try for the next three nights:**
1. **(Needs a write: org_stagewalk.)** Open a person, Add gift, $25 cash today, Save. Right: the form closes promptly, the
   gift is on the profile and Lifetime is $25 higher without a reload.
2. **(Needs a write: org_stagewalk.)** Straight after that gift, open **Reports → Gifts for the bookkeeper**. Right: the gift
   is listed, or "Updating: these figures are from …" shows and the gift appears by itself within 15 seconds. Wrong:
   an old figure with no "Updating" line.
3. **Reports → LYBUNT, then Donors with the same filter:** the same people. Switch fiscal and calendar year.
4. **Finance → Month close, this month:** the gift total, the fund lines and the deposits foot; then download the file: same
   total to the cent.
5. **Donors, ordered by Lifetime:** page 1 to 2 to 1. Nobody repeats, and each row's Lifetime is their profile's.
6. **Off the happy path: (needs a write: org_stagewalk)** add a gift 20 times a person's usual. Right: it asks first.
   Cancel, and open Month close for a month with no gifts: it says there is nothing to send, with no error.

**What could have broken nearby:** a person's Next move differing from Home's card for the same person; the suggested ask on
tasks; Fundraising not moving after a person is renamed, merged or put in the trash; a merge or erasure leaving the old
name in a stored report; a logged meeting missing from a profile's score reasons.
