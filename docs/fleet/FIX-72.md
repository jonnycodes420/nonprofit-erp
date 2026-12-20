- **FIX-72-F1** · A gift made yesterday reads "yesterday" on Stripe's card and every list that dates it.
- **FIX-72-F2** · Each label in item 2 matches its definition and every other surface printing it.
- **FIX-72-F3** · /book and /status read as item 3 says, on staging (prod after Ship).
- **FIX-72-F4** · PayPal's first screen says read-only; Constant Contact's card matches its manage page on the first read.
- **FIX-72-F5** · Create draft from a template, the Fiscal/Calendar toggle and the board view each answer on the first click or load.
- **FIX-72-F6** · The design check passes on the printed letter, Lost and Found, the sidebar at 1440 and 1280, and every right-edge control with Atlas showing.

# FIX-72 · For the fleet

**The rule, said once:** a word, a date or a label on a screen is true, and it looks finished.

**How to reach each one on staging.** Anything that writes: org_stagewalk only, never Harborlight.
- F1: Settings > Connections > Stripe ("The last gift through it arrived yesterday"), a donor's Last contact at the top of the
  profile, Donors > Top 100, Home. The words are "today", "yesterday", "N days ago", never "1 day ago" or "0 days".
- F2: Home, right side. "N donors are yours" is the number on the Mine tab in Donors, the card says so, and its link opens that
  tab. With tasks past due and none due today the card is headed Overdue, in brass. Fundraising > Overview "Active goals" is the
  "active today" in Campaigns, which says what active means. Communications > Sending > Analytics: each Sent is the number its
  campaign's history opens. An event still to come, with people marked Attended, says who came is counted from its day, and each such row says "Marked in early" (FIX-73). An
  offline recurring plan three payments behind gives the first and last missed dates.
- F3: /book says half an hour in every place, and so does every "book a call" line. /status: count the stored checks for a day;
  2,880 is "about every 30 seconds".
- F4: Settings > Connections > PayPal > Connect: "It only reads" comes first. Constant Contact > Manage > sync: the card above
  shows the same moment with no reload.
- F5: Communications > Templates, a card far down the page: "Opening…", then the editor, or the reason on that card. Finance >
  Calendar Year: the label changes with the click; a figure is a dash until its own year's number arrives. Reports > Board: its
  cards are drawn at once, then the numbers.
- F6: print one letter signed in blue; /tools/lost-and-found; the sidebar at 1440x900 and 1280x800 shows Reports, its last item,
  whole. Scroll any page to its end: nothing pressable passes under the Atlas button.

**The three shapes** (measured on a local copy)

| | Harborlight-sized | Pantry (40 donors) | $3M (30,000 donors) |
|---|---|---|---|
| Mine on Home, the tab and the list | 717 in all three | 13 | 10,000, in 52 ms |
| Today or Overdue | "Today", 2 due and 5 overdue | "Overdue", 3 | "Overdue", 41 |
| Board view | cards at once, 8 figures | the same; its read takes 49 ms | the same; its read takes 0.8 s |
| Fiscal/Calendar | label on the click, figures 0.2 s later | the same | the same; figures 0.7 s later |
| Relative days, campaign counts, plan dates, signature, sidebar, corner | one rule, the same for every org | the same | the same |

**What could have broken nearby:** every page's right margin (64px where it was 32, only where the Atlas button shows), the donor
profile's right rail, an event's page, a grant's page, the photo at the top of Home and the hubs, a phone's last row, the Word copy
of a letter, and /status on a day with a missed run.
