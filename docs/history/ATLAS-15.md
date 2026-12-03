# ATLAS-15 · Atlas says the same number the screen says, and writes nothing without a yes

3 Dec 2026. Class 1 (one number, computed once) and 7 (a person signs). The fleet's verdict stayed at "not ready"
because of Atlas: right when it listed or summed rows, wrong when it gave a standalone count.

- **Counts were Atlas's own.** With AI off, "how many tasks are overdue" was refused and "how many donors" answered
  "people who gave ever". With AI on, the model's query plan counted tasks of every owner and of deleted people (108 vs
  the page's 75). `server/atlas/screenCount.js` reads count questions in code, before any model, and calls the route
  each screen calls (`/tasks/counts`, `/donors?roleCounts=1`, `/reports/annual`, `/acknowledgments/backlog`,
  `/recurring/movement`) as the person asking, so the role scoping is the screen's too. The answer ends with the
  screen's name and links to it. An arch-check ratchet, `atlas-counts`, holds `COUNT(` in `server/atlas/` at the three
  lines it had (planted a fourth: red).
- **The divisor.** Ask's average gift counted every row above $0, so a gift refunded in full stayed in the divisor
  (and its giver among the givers). `askEngine` now counts with `giftCount.isCounted`, the rule the Annual report uses.
- **The gift.** Two causes. Record went straight to the card's yes. And with AI on, the card's amount came from the
  model's `amountWords` ("$6,345"), not her words; the shared reader read what it was given. `giftConfirm.exactCents`
  takes the amount in her words that matches the model's to the dollar. Record opens a confirm step; the Atlas yes and
  the card yes under it both refuse a gift without `{ confirm: { amount, date } }`, read again by MONEY-1's reader; Do
  all leaves gifts waiting. Look-alikes (same person, same dollars, within three days) fold under the first, in the
  bell's list AND its count, which had counted every waiting row while listing only the newest 60.
- **Where the fleet asked.** Two of the repros were Home's Ask box, not Atlas: its chips post to `/ask`, which refused
  "should" questions, and its retention follow-up posts to `/why/ask`, which worked out a calendar-year rate of its own
  on 5 people. `server/atlas/homeAsk.js` answers both from the Atlas modules, so the two places say the same.
- **Follow-ups.** `followPeriod.js`: a follow-up that names only a period is the previous question with its period
  swapped, read again by the same path. With nothing before it, one short question back.
- **Found by the walk.** Chrome opens Atlas in talk mode, and the suggested questions were hidden there. A suggestion
  of a gift someone had already recorded only said so after Confirm; it now says so when the step opens.
- **Not done here.** No screen counts "Lapsed 12+ months" itself (the Groups starter is the "you can ask" population),
  so the lapsed answer names its definition by its label and links nowhere; a screen for it is a next brief's.
