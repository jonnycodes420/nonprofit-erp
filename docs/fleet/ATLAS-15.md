# ATLAS-15 · For the fleet

**Surfaces changed:** Atlas's answers to count questions (each now ends "Same as <screen>: N" and links to that screen);
Atlas's gift suggestions (**Record** now opens a "Record this gift?" step: Amount, Date, From, Fund, Came from, then
**Confirm and record** and the Undo toast), in the Atlas dialog, in the bell and on Home's Atlas note; the bell (two
look-alike gift suggestions show as one, with "Another suggestion looks like this one"); the Atlas dialog's empty state
("Try asking:" with three questions, also when Chrome opens it in talk mode); Home's Ask box (its first chip is "What
should I do today?", and that question is answered there); Home's "Why did retention change this year?" answer.

**Clicks to try for the next three nights** (each as the admin AND as an officer, the staff role):
1. **(Read only.)** Open Atlas and ask "How many tasks are overdue?". Expect "N tasks are overdue: yours and the ones
   nobody owns, … Same as the Tasks page: N overdue." with N equal to the Tasks page's Overdue count for you (Mine).
   The link opens Tasks. As the officer, N is the officer's own. Then "How many tasks are due today?": the page's Today.
2. **(Read only.)** Ask "How many people do we have?", "How many donors do we have?", "How many contacts do we have?".
   Each equals Donors → Everyone / Donors / Contacts, ending "Same as the Everyone tab: N" (Donors tab, Contacts tab).
   Contacts is never the people count.
3. **(Read only.)** Ask "How many people gave this fiscal year?": Reports → Annual report's donor count, "Same as the
   Annual report". Ask "How many gifts are waiting to be thanked?": Fundraising → Acknowledgments' count AND dollars.
   Ask "How many recurring donors do we have?": the Recurring headline's plans and monthly amount.
4. **(Read only.)** Ask "What is our average gift this fiscal year?": it equals the Annual report's Average gift. In an
   org with a gift refunded in full this year, the refunded gift is in neither the total nor the count.
5. **(Needs a write: org_stagewalk.)** Tell Atlas "<a person> gave $6,345.50 today". Press **Record**. Expect "Record
   this gift?" with Amount $6,345.50, today's date, the person, the fund, and "You told Atlas: "…"". Nothing is recorded
   yet (check the person's Gifts). Change nothing and press **Confirm and record**: the toast "Recorded the $6,345.50
   gift." with Undo, and the gift on the profile is $6,345.50, not $6,345.00. Press Undo: the gift is gone.
6. **(Needs a write.)** Tell Atlas "<a person> gave $75 today" twice. Open the bell: ONE line for the $75, with "Another
   suggestion looks like this one". The bell's number equals the waiting lines. Record it: the step names the other
   suggestion; **They're two gifts** keeps both, otherwise Confirm records one and lets the other go.
7. **(Read only.)** Open Atlas with nothing typed: "Try asking:" with "What should I do today?" first. Press it: names
   from This week's five, then the Thread's Today, each with a reason and a step, each opening the person. Nothing is
   written. On Home, the first chip under the Ask box is the same question, with the same people.
8. **(Read only.)** Ask "How much did we raise in November?", then in the follow-up box "And in October?": the October
   figure, read the same way. In a fresh Atlas, "And in October?" alone asks one short question back.
9. **(Read only.)** Ask "Why did retention change this year?", in Atlas and from Home's follow-up chip. With under 10
   people in either year: "That group is too small to call a trend:" with both years' counts and no percentage. With
   more: the Reports retention figure against the same rule a year earlier, both with their counts.

**What could have broken nearby:** any Atlas question starting "how many" now goes through the screen-count reader
first (`server/atlas/screenCount.js`), so a "how many" about one person ("how many gifts did Margaret give") should still
answer about that person. Do all leaves gift suggestions waiting. A gift suggested after the same gift was recorded says
"already recorded" when Record is pressed. Home's Why retention answer no longer splits by first-year/monthly rates
for small groups. The voice memo card yes (Tell Steward, not Atlas) is unchanged: it does not ask for a confirm.
