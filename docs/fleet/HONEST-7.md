# HONEST-7 · For the fleet

**Surfaces changed:**
- Public site: /pricing (the "Month to month" step and the "When is the first charge?" answer), /faq and /why (the
  first-charge line), and /terms (the setup fee).
- /status: the heading, the "Last checked" line, each silent card's "since <day>", and a refresh every minute.
- Settings → Billing: the charge line, the band ladder line, the next-band sentence, the Price cell on an earlier plan,
  the manual-grant sentence, and the signed agreement line (withdrawn or live, with its order number).
- An order's term (a yearly order reads "Twelve months, renews yearly") and a quote's Term line.
- Donors → Export CSV: the banner sentence and the audit row's count.
- Finance → Month close: the bookkeeper's file line, and the Exports banner on the same file.
- Settings → Your data → Export everything: the README and gifts.csv's "Counts as" column.
- Finance → Transactions: the Amount sort. Finance → Budgets: actuals by type, and a row for lines on no account of
  their kind.
- Home → This week's five: Done.
- The staging walk's step 4, which now takes its own gift back.

**Order numbers change on staging.** Walk step 9b makes a new order on each run. Its number (SW-YYYY-NNNN) moves every
night and retires the one before, so compare an order's words, not its number. A signed order the walk later
replaced now reads "Signed agreement, withdrawn" on Billing.

**Clicks to try for the next three nights:**
1. **(Read only.)** Open /pricing. The "Month to month" step and the FAQ answer "When is the first charge?" both say
   "Unless your order names a different date, it is thirty days after signing." No price appears. /faq and /why say the
   same.
2. **(Read only.)** Open /status. If any family is silent, the heading names it ("Stripe gift sync and Other syncs are
   silent."), never "Working now". Under the heading: "Last checked <time> ET." Leave the page open for two minutes
   and the time moves on without a reload. Each silent card reads "Silent for N days, since <day>".
3. **(Read only, as admin.)** Settings → Billing. A bold line starts "Nothing charged yet" and gives a first-charge
   date and amount if one is set. Under it: "Your records put you in the band Up to 500 records: $249 a month."
   Then "N more records would move you up to the next band. Up to 2,500 records: $399 a month." If the latest
   signed order was replaced, the top line reads "Signed agreement, withdrawn".
4. **(Read only, as the officer.)** Settings → Billing: no signed-agreement block (admins only). The page draws with no
   error.
5. **(Read only.)** Donors → Export CSV. The banner reads "Exported donors-<date>.csv. N rows: …". If any two records
   share an email, it says how many people appear more than once. Open the file and check that its rows equal N.
   Then open Settings → Audit log: the export's row says N, even when some addresses run over two lines.
6. **(Read only.)** Finance → Month close for November: the bookkeeper's file line reads "N rows, $X: G gifts, as
   Finance counts them; the other K are …". It names refunds, gifts refunded in full and split lines separately.
   Download the file and count its rows below zero: they match the line's refunds.
7. **(Read only.)** Finance → Transactions → click Amount. The arrow ↓ puts the largest money in first and the
   expenses and refunds last, each signed as the row shows it. Click again: ↑ reverses it.
8. **(Read only.)** Finance → Budgets: "Expenses with no expense account" shows the $12.50 lamp oil expense as its
   Actual, with its budget not editable.
9. **(Needs a write: org_stagewalk.)** Home → This week's five → Done on one person. They move to the done strip and
   someone new comes in, so five still show. Reopen on that person: they come back and the one who came in for them
   goes out. Second, off the happy path: press Done twice quickly on the same person. Only one new person comes in
   (the second press answers "already handled").
10. **(Needs a write: org_stagewalk.)** Settings → Your data → Export everything. In README.txt, under "What the two
    big files hold", donors.csv's rows are set beside Everyone's count, with archived and erased records named.
    gifts.csv's rows are split into posted, not yet posted, refunds and the rest. gifts.csv has a "Counts as" column.
11. **(Needs a write: org_stagewalk.)** A gift recorded on a person whose import you then undo: the gift and the
    person stay, and the Undo receipt names them ("stayed because they have activity since the import").

**What could have broken nearby:**
- Billing for an org with a live Stripe subscription: no charge line (it has been charged). The Next charge cell is
  unchanged.
- The order page's plan table and the sales quote's Term line for monthly orders: still "Month to month".
- Month close's other lines: receipted, ledger and no fund are unchanged.
- The CSV row count on every other export's audit row: the count now reads quoted line breaks as one row.
- Not now, Doesn't fit and Reopen on the five: they share `bringNext` now.
- The staging walk's step 4 on a gift that drew a receipt: it voids the receipt (which sends nothing), then deletes
  the gift.
