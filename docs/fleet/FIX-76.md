- **FIX-76-F1** · Finance, Waiting to post: open a deposit, see its gifts, they foot to its total, and the checkbox still works alone.
- **FIX-76-F2** · Connections: Stripe's card has one last-activity time; QuickBooks shows what's waiting like Xero. Home's Connections card action opens Connections.
- **FIX-76-F3** · Import a file with two identical no-ID $30 rows: the preview asks. Import the same row again from a second file: the preview says it's already here, and the commit agrees. Undo both.
- **FIX-76-F4** · Import a soft credit row naming an existing gift: it lands as a soft credit, lifetime dollars unchanged. Undo.
- **FIX-76-F5** · Peer-to-peer admin and Settings agree the page is Draft.
- **FIX-76-F6** · Ask Atlas how many thank-you drafts are waiting: it gives the draft count and says drafts.

# FIX-76 · For the fleet

**The rule, said once:** you can see what you are about to post, a card says one true time, a file's twins are counted the same
in one file as across files, a soft credit is never money, and "waiting" always says what for.

**Which checks write.** F3 and F4 write: org_stagewalk only, made-up people, and Undo after. F1, F2, F5 and F6 only read.

**The clicks**
- F1: Finance > Waiting to post > Post to the books. Click a row's words (not its box): "See gifts" opens donor, date, method,
  fund and amount, and the line under them says they foot to the row's total. Each donor name opens the gift. Tick the box: the
  row does not open.
- F2: Settings > Connections. Stripe: "taken" and "came through" name the same day; no "Usually about…" unless it has been quiet
  longer than usual. QuickBooks and Xero both say "N gifts ($X) waiting", the funds not mapped and "Next: …". Home > the
  Connections card > Open Connections.
- F3: Donors > Import & tools, a CSV with two identical rows (same name, date, $30, no gift ID). The question reads "2 rows look
  identical: $30 from … Two gifts, or one?" Then a second file holding that row once: the button says "1 gift $30 already here,
  not added again", and the commit says nothing new was added.
- F4: a CSV with Donor, Date, Soft Credit Amount and Hard Credit Donor (or Credit Type = Soft and Original Gift ID) naming a gift
  that exists. The preview shows no gift and no dollars; the credit lands on that gift; the person's Lifetime is unchanged.
- F5: Fundraising > Peer-to-peer on a Draft campaign: "Draft" with Publish, no public link. Settings > Giving pages: the same card
  says Draft.
- F6: Atlas: "How many thank-you drafts are waiting?" The answer starts "N thank-you drafts are ready to review in Acknowledgments".

**Three nights**
1. The happy path above.
2. Off it: three identical rows, answer "One gift": one lands, two set aside naming the line they repeat. A soft credit row
   whose donor gave nothing that day: set aside with "Add the ID of the gift it credits, or the donor, date and amount".
3. A peer-to-peer team taken down: it moves under "Taken down (1)" and Put it back returns it to the list.
