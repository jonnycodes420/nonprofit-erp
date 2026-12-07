# ATLAS-20 · For the fleet

**Surfaces changed:** Atlas answers to: refund questions ("How many gifts were refunds this year?", "How much have we
refunded?"), totals by fund ("What is our total by fund?", "How much has each fund raised?", "Total raised by fund in
November"), "gave more than $X in <month>", "this month last year" and "the same month last year", "the second one" /
"number 2" / "the last one" after a list, "they" / "them" in a giving question after a person, a person's gifts ("List
every gift Fenwick gave this year", "What gifts did Fenwick give in November?"), single gifts over an amount ("Show me
gifts over $10,000"), "Tell me about" with the start of a name, overdue tasks (now ends "Counted: …"), "List donors with
no email", "Which donor should I call first today?". **On screen:** the Tasks page says under its title what it lists.

**Clicks to try for the next three nights** (walker in org_stagewalk unless marked, all read only):
1. "How many gifts were refunds this year?" and "How many refunds in November?". Right: "N refund rows in …, $X
   returned, on N gifts refunded. Counted: …", the rows Finance lists (November: 3 rows, $130). "Refund <a person>'s
   gift" is still refused ("I never charge, refund …").
2. "What is our total by fund?" and "How much has each fund raised?". Right: "By fund, on file, to today: <fund> $X;
   …. Together $Y", the funds adding to $Y and $Y Finance's All gifts on file (every partial refund taken off). "Total
   raised by fund in November": Together is November's Reports figure.
3. "Calendar year 2026" and "November" totals: Finance's figures, partial refunds netted (fixed by ATLAS-19, held here).
4. "Who gave more than $500 in November?". Right: the people whose November gifts add to more than $500, said "(gave
   more than $500 in total in November 2026)", never "Nobody" when such a person exists. "Which donors gave more than
   $1,000 in their lifetime?" unchanged (14 records).
5. "How much did we raise this month last year?" and "… the same month last year?". Right: December 2025's figure, said
   "in December 2025". Today, yesterday, this week and last quarter unchanged.
6. "Who are our top 5 donors?", then "Tell me more about the second one", then "And how much did they give in
   December?". Right: the brief is the second name on the list; the last line names that person and their December
   figure, never "no one named December".
7. "List every gift Fenwick gave this year". Right: "Fenwick Holdings, Inc. gave N gifts in 2026 so far …, $X in all,
   refunds taken off: $… on …", largest first, the figure opening the rows (the Giving tab's for this year).
   "Show me gifts over $10,000": each single gift above $10,000, with who gave it.
8. "Tell me about W1 Giving Test". Right: the brief of "W1 Giving Test Dec6" (two or more leading words of exactly one
   name; several names: "which one?").
9. "How many tasks are overdue?". Right: the Tasks page's figure, ending "Counted: Tasks lists every task that is not
   done: …". Open Tasks: the same sentence under the title.
10. "List donors with no email". Right: the donors (people who have given) with no email, the Communications →
    Audience "By mail" plus "neither" (15 on staging, not 30); records typed donor that never gave are not in it.
11. "Which donor should I call first today?". Right: "Call <Home's number 1> first today, Home's number 1.", three
    named, "The other N are listed below.", never "tomorrow", no trailing "7. 8. 9.".
12. **Officer (needs the officer sign-in).** 1, 2, 4, 5, 7, 8 and 10 as the officer: the same answers; 9 is her own Mine
    count, with the Counted line.

**What could have broken nearby:** "Show me" list filters (shared/showMe.js) with a year ("gave over $500 in 2025"),
any brief by name ("Brief me on …"), pronoun follow-ups about a person's giving, "Who should I call first?" (Home's
call list), "How many refunds" vs "refund this gift", fund questions about one named fund ("How much did we raise for
the Annual Fund?", unchanged), Reports' gifts source (a new optional `over` filter; nothing reads it but Atlas).

**Fleet IDs:** W-1207-Atlas-01 (refunds, by fund), W-1207-Atlas-02 (gave more than in a month), W-1207-Atlas-03 (this
month last year), W-1207-Atlas-04 (follow-ups, gift lists, near name), W-1207-Atlas-05 (counts say what they counted),
W-1207-Atlas-06 (call first).
