# LYBUNT-1 · For the fleet

**The rule, said once:** a gift refunded in full is not giving, last year or this year. A gift part refunded still is.

**Surfaces changed:** Reports → Lapsed from last year (LYBUNT), its count and its dollars; Atlas's LYBUNT answer, the board
deck's five names and Fundraising's LYBUNT count, which all read that report. Groups, and the Donors list's filter behind it (`/donors?bunt=lybunt`; the Donors page itself
has no LYBUNT control), already had the rule.

**Clicks to try for the next three nights:**
1. **Reports → LYBUNT (People), a new group with "Gave before: Last year, not yet this year", and the Groups starter "Gave
   last year, not yet this year".** Right: the same count, once the starter's "leaves out" number is added back.
2. **Off the happy path (needs a write: org_stagewalk).** Make a person, add a gift dated last fiscal year, refund it in
   full. Right: they are on neither list. Undo the refund: they are on both.
3. **(Needs a write: org_stagewalk.)** Take someone on LYBUNT, add a gift today, refund it in full. Right: still on it.

**What could have broken nearby:** LYBUNT's dollars at stake against its rows; a group saved from LYBUNT saying how many
people have changed since; Retention and SYBUNT are not changed.

**Known, not this build:** see "Found, left alone" in `docs/history/LYBUNT-1.md`.
