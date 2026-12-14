# SAFE-8 · For the fleet

**The rule, said once:** after erasure, the person's gifts still count in every total, as **"Anonymous gift"** with no
name and no link; their volunteer hours count as **"Erased volunteer"** with no link and no Edit or Remove; and the
person themselves appears in no list, queue, export or page, including a page the browser kept after sign-out. The
checks extend W-1213-Erased-01 (its §6 to §11).

**Surfaces changed:**
- **Home → Recent gifts** (and the panel's Gifts tab, and "All gifts"): an erased person's gift reads "Anonymous gift",
  is not a link, and has no "To thank".
- **Finance → Transactions:** the line's name is "Anonymous gift", not a link.
- **Reports → Build a report → Gifts** (and Pledges, Monthly and recurring gifts): Donor says "Anonymous gift"; the row
  opens no one. Totals unchanged.
- **Fundraising → recent gifts:** the same.
- **Every figure's drawer and its CSV** (click any money figure): the row says "Anonymous gift", no link.
- **Atlas:** "Show me gifts this week" lists the gift as "from someone since erased (kept as an anonymous gift)" and
  names no one; the bell (waiting queue) has no "Which Erased person?" question and no line about an erased person;
  a "Which Walter?" that also offered an erased Walter now offers only the live one.
- **Tasks:** no task for an erased person, in the list or its counts.
- **Volunteers → Records → Shifts and hours:** "Erased volunteer", not a link, no Edit or Remove; the hours stay in
  every hour total.
- **Settings → Your data → Export (zip):** donors.csv has no erased row and no Erased column; gifts.csv, pledges.csv and
  receipts.csv say "Anonymous gift" with no email; README.txt says "N people were left out because they were erased;
  their gifts are in gifts.csv as anonymous gifts, so totals still match." The JSON and full exports leave them out of
  the people too. A volunteer group's CSV and member list leave them out.
- **Sign out:** Back after signing out shows the sign-in page. Signing in again shows no earlier Ask conversation.

**Clicks to try for the next three nights:**
1. **(Needs a write: org_stagewalk.)** Make a made-up person, record a $5 cash gift, log a 3 h shift on their profile,
   then More → Erase → type ERASE. Open **Home**. Right: the $5 row says "Anonymous gift", isn't a link, has no "To
   thank"; the week's total still includes the $5.
2. **(Needs a write: org_stagewalk.)** **Finance → Transactions:** the +$5 line says "Anonymous gift" and isn't a link.
   **Reports → Build a report → Gifts → this month:** one "Anonymous gift $5" row, clicking it opens nothing, and the
   total includes the $5.
3. **Off the happy path: Volunteers → Records → Shifts and hours.** The 3 h row says "Erased volunteer", has no Edit and
   no Remove, and isn't a link. The year's hours on the roster still count the 3 h.
4. **Atlas bell.** Open the bell. Right: no "Which Erased person?" and no line naming an erased person. Ask "Tell me
   about Erased person": nobody found, and nothing new waits in the bell.
5. **Settings → Your data → Export (zip).** donors.csv: no erased row, no Erased column. README.txt: "… left out because
   they were erased …". gifts.csv: the $5 row's Donor name is "Anonymous gift" and Donor email is blank.
6. **Off the happy path: sign out.** Open any profile, Sign out, press Back once. Right: the sign-in page, never the
   profile. Sign in again and open Atlas or the Ask rail: no conversation from before.
7. **Second click:** on Home, click the "Anonymous gift" amount (it opens the one gift's figure): the gift, no person.

**What could have broken nearby:**
- Any screen that reads the figure engine's rows (every `<Figure>` drawer, Atlas's lists, the board pack): a row whose
  person was erased now has no person. Counts of givers count each erased person once (countKey).
- Finance Transactions' person filter (`?donor=`) for a live person: unchanged.
- The report builder's "save as group" from a gifts report: erased rows add no one.
- Home's "To thank" status on other gifts: unchanged.
- Volunteers roster totals and Records for live volunteers: Edit and Remove still work.
- Sign-out from a support session (super-admin): still goes back to the console.
- An idle sign-out still keeps what was being typed (only the explicit Sign out forgets it).

**Needs a write:** checks 1, 2 and 3 make and erase a made-up person; run them in org_stagewalk, never Harborlight.
Checks 4 to 7 only read.
