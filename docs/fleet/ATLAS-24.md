# ATLAS-24 · For the fleet

**Surfaces changed:** the Atlas panel, the Ask boxes (Home, Reports, Campaigns, Calendar: one /ask), Data health →
Compare and merge, a profile's More → Merge with…, and the Donors "Merge duplicates" confirm. Read only, except the
merge dialogs' words. New in answers:
- "How many people can I email?" (and "donors with an email address", "emailable people") is Communications →
  Audience's Email count, said with its split (Email, By mail, Neither) of every donor.
- The Ask box's counts in a screen's family (overdue tasks, thank-yous waiting, recurring plans, donors, people, emailable,
  memberships by status) are the screen's figure, with the screen's Counted line, as Atlas's already were.
- "How many memberships are in grace?" (active, lapsed, cancelled too) is the Memberships page's count.
- A ranking, a "who gave over $X this year" list and the emailable list show each person once. Records with one name and one
  email are one person, even when the pair was marked "Not a duplicate" in Data health. They're said once with "filed as N records, possible
  duplicate, merge? (Data Health)".
- A "this year" list shows what each person gave this year, never their lifetime.
- "How much of that was this year?" after one person's total is that person's giving this year.
- Data health never lists a record as its own duplicate, and Compare and merge names any gift both records hold (same amount, same day),
  with Lifetime "if it is one gift". It says the merge can be undone for 30 days.

**Clicks to try for the next three nights** (walker in org_stagewalk):
1. Atlas: "How many people can I email?" Right: "84 of your 99 donors have an email address…" (or today's figures) and
   "Email 84, By mail 0, Neither 15", matching Communications → Audience's bar. Never more than the donor total. Ask the
   same in Home's Ask box: the same sentence.
2. Home's Ask box: "How many overdue tasks are there?" Right: the Tasks page's Overdue (Mine), with a Counted line that
   says a deleted person's tasks are left out. Atlas the same.
3. Atlas: "Who are our top 5 donors?" Right: five different names. Ledger Recheck One appears once, with "filed as N
   records, possible duplicate, merge? (Data Health)", never twice and never with a doubled amount.
4. Atlas: "Who gave over 1000 this year?" Right: each person once; Fenwick Holdings, Inc. shows its this-year amount
   ($26,175 on 14 Dec), not $146,425.
5. Atlas: "How much has Fenwick Holdings given?" then "How much of that was this year?" Right: Fenwick's this-year
   amount, never the org's year total.
6. Atlas: "How many memberships are in grace?" Right: the Memberships page's Grace count, said "Same as the Memberships
   page: Grace N".
7. Data health → Duplicates → Compare on two Ledger Recheck One records holding the same $2,686.20 gift. Right: a gold note naming the
   gift, "Lifetime would be $5,372.40; if it is one gift, it is $2,686.20", and "You can undo the merge for 30 days".
   No pair in the list has the same record on both sides.
8. Off the path: Atlas "How many donors have no email?" still answers Communications' Neither+By-mail (ATLAS-20), and
   "How many people in Mobile have an email?" stays the query's own filtered count, said with its filters.

**What could have broken nearby:**
- Ask box answers that used to be the query's own count, such as a tasks count with a filter no screen holds. Those are now refused in one sentence:
  "I can't count that the way your screens do yet."
- Show me lists ("who gave…"). Their counts are now people, not records.
- Saved groups from a Show me list.
- Atlas's lifetime ranking and threshold.
- Giving questions with a comma in a name ("Fenwick Holdings, Inc.", "Smith, Jr.").
- Data health's pair list and the merge dialog.

**Needs a write:** only click 7 if it is merged (do it in org_stagewalk, then Undo under Recent merges). Every other check
reads.
