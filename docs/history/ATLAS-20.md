# ATLAS-20 · Every Atlas money figure nets full and partial refunds exactly as Finance does, every threshold and relative-date phrasing answers the period and comparison it names, and every count says what it counted

7 Dec 2026. Class 1 (one number, computed once). A change, not a move. Every quoted prompt was re-asked first on staging
(88b65ae, which includes ATLAS-19) with real clicks in the Atlas panel as the walker (org_stagewalk), the shape read with
SELECT-only SQL, then locally on origin/main (red) and on the branch (green), AI off, as the admin and the officer.

- **What ATLAS-19 had already closed.** Calendar year 2026 ($59,205.70) and November ($29,105.70) already equalled
  Finance's money on staging, and the "all time by fund" wording said $180,780.70. Today, yesterday, this week and last
  quarter were right, and "lifetime over $1,000" listed 14 records. These stay guarded by §7 and §8.
- **Refunds (item 1).** Every refund question hit the hard line for money actions ("I never charge, refund …").
  `server/atlas/refundsAsk.js` reads a question about refunds (never an imperative "refund …", which is still refused)
  and answers Finance's refund rows, the money returned and the gifts they came off, from
  `shared/numbers/refunds.js` `refundsIn` (RETURNED_CENTS, GIFTS_AFFECTED). By fund: "each fund" and "fund totals" were
  read as campaign names and "by fund" named only the leader; `server/atlas/fundTotals.js` answers every fund from the
  `gifts` figure source with that fund, and the whole from the same source, so they foot.
- **Gave more than in a month (item 2).** `shared/showMe.js` read "in November" as part of the amount's words; a month
  now sets gaveFrom/gaveTo (the last such month on or before today), "in total / in all / lifetime" are dropped as
  words, and the sentence says "gave more than $500 in total in November 2026".
- **This month last year (item 3).** `shared/atlasDates.js` periodOf had no such phrase: "this month" won, then "last
  year" was the whole year. Both wordings now read the same month a year back.
- **Follow-ups (item 4).** `server/atlas/pickFollow.js`: an ordinal or "number N" picks from the previous answer's list
  as shown (by record id, so a doubled name is never "which one?"); a pronoun in a giving question becomes the person
  the conversation is about. `server/atlas/giftList.js`: a person's gifts, or each single gift over an amount, are the
  `gifts` figure source's rows (new optional `over` param, whole cents, refund rows never listed). `briefAsk.js`: two
  or more leading words of exactly one name brief that record ("W1 Giving Test" → "W1 Giving Test Dec6").
- **Counts (item 5).** Overdue tasks was already the Tasks page's 84 on staging; the answer now ends with
  `TASKS_COUNTED` (shared/taskShape.js), the same sentence the Tasks page shows under its title. "Donors with no email"
  had no reader; `server/atlas/noEmailAsk.js` reads Communications' own reach split (shared/numbers/reach.js) of
  donors who have given: staging's 30 were blank-email records typed donor, 15 of whom ever gave.
- **Call first (item 6).** "Which donor should I call first today?" went to Ask-why's tomorrow-morning call list
  (shared/whyShape.js). todayAsk.js now takes "which donor/person/one", leads with Home's number 1 for today, and names
  three ("The other N are listed below."), where cutting the numbered list at 1,200 characters had left "7. 8. 9.".
- **Wiring.** routes/atlas.js runs any rowsSteps kind from `RS.KINDS` in the executor's default, so a new reader is one
  list, and `person_gifts` joins NEEDS_PERSON so a name resolves the way every name does.
- **Rows.** Every item is a read path; no stored row carries the old state, so no repair script.
- **Tests.** §8 of tests/atlas16-every-path.test.js (every quoted prompt, the planted $100 full and two $15 partial
  refunds, an officer leg): 15 lines red on main, green on the branch. tests/fleet/W-1207-Atlas-01…06: each red on main.

## ATLAS-20b: the refunds answer broke the panel (found on the staging re-check)

The staging re-check on 075246b, with the brief's exact clicks, found that "How many gifts were refunds this year?" answered and then the Atlas panel fell over ("Something went wrong": TypeError reading 'map'). `refundsAsk.js` saved a figure answer with its count and cents but no `parts`; `publicAnswer` sent `{ type: "figure" }` alone and `AtlasAnswer.jsx` drew `a.parts.map`. The conversation is kept server-side for 7 days, so every reopen of Atlas crashed again for whoever asked. Every API check was green, because they read the line, not what the browser draws: the local browser walk never opened the refunds answer.

Fixed in three places: the refunds answer has its parts (refund rows, money returned); `publicAnswer` sends no figure without parts (which also heals a conversation already saved, since it runs on read); the panel draws nothing rather than crashing on a figure without parts. Guarded by `tests/atlas20b-figure-parts.test.js` (red on 075246b in four places: §1 twice, §2 refundsAsk.js:44, §3) and a parts check in `tests/fleet/W-1207-Atlas-01.test.js`. Code only; no rows changed.

## ATLAS-20c: two answers that read wrong (the staging re-check on 484e0b1)

With the crash fixed, every quoted click answered on staging, and every number matched the fleet's truth. Two of my own answers still read wrong:
- "List every gift Fenwick gave this year" said "88 gifts … and 20 more listed below". "More" counted the page that was read (25), not the gifts, and nothing is listed below: the panel draws the figure, and the figure opens the gifts. It now says "and 83 more", and the figure line after it says where they are.
- "List donors with no email" read "· Lifetime $X · Lifetime $X" on each name. `amount` (what matched the question, drawn first) was the Lifetime, so the reason never showed. It now reads "· No email and no full postal address · Lifetime $X".

Both are guarded by checks added to `tests/fleet/W-1207-Atlas-04.test.js` (27 gifts: "and 22 more", never "20 more", never "listed below") and `-05` (each person's amount is the reason and the Lifetime is shown once). Both are red on 484e0b1 and green here. Code only.
