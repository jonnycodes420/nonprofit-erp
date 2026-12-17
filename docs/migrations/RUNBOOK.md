# Moving an organization to Steward: the runbook

For whoever runs the move with a director. At the end she has one page: her old system's totals, Steward's totals, the
difference, and a name for every cent of it. She signs it and can hand it to her treasurer or her board.

Use her files only inside her own Steward account. Never email them around, and never put one in this repository.

## The steps, for every system

1. **Pull her old system's totals first, before anything is imported.** You want a report her old system printed, not a
   number somebody remembers. Best: giving by year, with the total, the number of gifts and the number of donors, all dates.
   Also useful: the same by fund or by campaign, and a list of top donors with their lifetime giving. Save as CSV or Excel.
2. **Pull the exports the same day.** A gift entered between the report and the export is a difference you then have to
   explain. Ask her to stop entering gifts in the old system until the sheet is signed.
3. **Import in this order:** people, then gifts, then pledges if they are a separate file. Go to **Settings → Imports**.
   Answer every question the preview asks, and read what it sets aside before you press the button. A file exported twice, or
   a second pass, is fine: import it and put it in the same move.
4. **Start the sheet.** On the same page, **Verification sheets** suggests which imports belong together. Untick any that don't,
   then start it. On the sheet you can add an import or take one out later.
5. **Add her old system's report** under **Your old system's own reports**. With no report, the sheet uses the export file's own
   totals and says "from your export file". That proves Steward kept the whole file. It doesn't prove the file was whole, so
   get the report if there is one.
6. **Say what the report counts.** Under the report are short statements such as "Refunds are already taken off". Most reports
   don't say. Ask her, or look the setting up in the old system. Don't tick boxes until the difference goes away: tick what's true.
7. **Go down the sheet with her.** Press every difference and look at the rows. Then she signs: her name, her title, **Sign**.
   An admin can name somebody else to sign, such as a treasurer who has a login.
8. **Open the PDF together** and save it. It also stays on the Imports page and under Settings → Organization.

If a gift in the move is edited later, the sheet says **"Changed since signed on"** and the date. The signed PDF still says
what it said. She can read the sheet as it is now and sign it again.

## What to pull from each system

Menus move and differ by version, and most of these come from the systems' own documentation, not from us sitting in front of
them. If a name isn't there, look for the closest report with all dates and no filters, and tell us what it was called.

| System | Exports to bring | The report for the old totals | Watch for |
|---|---|---|---|
| **DonorPerfect** | The donor list, with Donor ID. Every gift, all dates, with Donor ID, Gift ID, Record Type and GL Code. | A giving summary by year, and one by GL code (its word for fund). | Record Type P is a pledge and M is the total of a split gift whose parts are their own rows. Leave both in: Steward reads them and doesn't count them as money. S is a soft credit. |
| **Bloomerang** | The constituents, with Account Number. Every transaction, all dates, all types. | A transaction or giving summary by year, and one by fund. | The "Is Refunded" column: ask whether the summary leaves refunded gifts out. |
| **Little Green Light** | The gift export with LGL Constituent ID and LGL Gift ID. The constituent export. | A gift summary by year and one by fund. | In-kind gifts and "other income" can be in its totals. |
| **Salesforce (nonprofit)** | Contacts with Contact ID. Donations (opportunities) with Opportunity ID, Stage and Primary Contact. | An opportunity report grouped by close year, **Closed Won only**. | A report that isn't filtered to Closed Won counts gifts that never came. |
| **Neon CRM** | Accounts with Account ID. Donations with Donation ID and Status. | A donation summary by year, succeeded only. | Pending and failed donations. |
| **eTapestry** | The journal, with Account Number and Journal Entry Type. | A gifts-received summary by year. | Use received, not pledged. |
| **Raiser's Edge** | Constituents. Gifts with Gift ID and Gift Type. | A gift summary by year and one by fund. | A pledge and its payments are both gift types there. |
| **Givebutter and other giving tools** | The transactions export, with the transaction ID. | The total on its own dashboard or payout report. | Money before fees or after. Steward counts what the donor gave. |
| **A spreadsheet** | The whole workbook, every tab. | Its own total row, saved as a small table (Year, Gifts, Total). | Totals typed by hand don't always match the rows above them. That is worth finding. |

## What each reason on the sheet means

| On the sheet | What to say |
|---|---|
| **Dated in the future, so not counted yet** | "This gift has a date that hasn't come. Steward counts a gift on its day." Often a typing mistake in the year. |
| **From people deleted in Steward** | "Somebody put this person in Trash, so their gifts aren't counted." Restore the person if that was a mistake. |
| **Duplicates merged** | "The same gift was in your file twice. Your old system counted it twice; Steward counts it once." On the Donors line: two records for one person are one person now. |
| **The same gift in more than one of your files** | "Two of your exports overlap. Steward kept one." |
| **Already in Steward before this move** | "This gift was here already, so the import didn't add it again." |
| **Refunds and reversals** | "Your old report shows the gift and not the refund. Steward takes the refund off." |
| **Soft credits, which aren't money** | "This is credit for somebody else's gift. Counting it would count the money twice." |
| **Pledges, which aren't payments** | "A promise. Steward counts the payments as they come." |
| **Rows that aren't gifts** | "Tickets, fees, in-kind and money paid out. They aren't donations." |
| **Set aside for another reason** | Open it: each row says why, for example no name or no date. She can fix these on the import's own page. |
| **Changed in Steward since the import** | "Somebody edited, moved or added a gift here after the import." The rows say which. |
| **Not explained** | See below. |

A fund line can differ when the total ties: the old system's fund name was matched to a different fund. Open it and look.

## When "Not explained" isn't zero

Don't hide it, and don't guess. Say: **"Your old report has this much more than your export file does (or less). Everything in the
file is accounted for, so the question is what's in the report that isn't in the file. Let's look."** Then, in this order:

1. **Dates.** Was the report run for all dates, and on the same day as the export? Look at the year lines: the year that's off
   says where to look.
2. **Filters.** Does the export leave out a fund, a gift type, or inactive or deceased donors?
3. **What the report counts.** Refunds, soft credits, pledges, in-kind. Correct the statements under the report if they're wrong.
4. **Missing files.** Is there a second export, an old spreadsheet, or an import not in this move?
5. **The donor line.** Top 25 donors shows whose number is off.

If it's still there, she can sign anyway. The signed copy prints the amount as not explained. Say: **"You can sign with it
on the page, so anyone reading knows it was seen. Or we can leave it unsigned until your old vendor answers."** It's her decision.
Never change a gift to make the sheet tie.

## What the sheet can't see

- Anything that was in the old system and never exported.
- Whether the old system's own number was right.
- Notes, tasks, letters and history. This sheet is about gifts, donors and dollars.
- An import from before Steward kept each file's rows: the sheet uses the gifts and the set-aside list, and says so.
