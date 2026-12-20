# ATLAS-29 · Where the money sits has one answer

Jarvis, night of 19 to 20 Dec. Class 1 (one number, one source).

- **The right readers stood behind the model.** `waitingPost.js`, `campaignAsk.js` and the LYBUNT reader gave the right figures
  when they were asked, but `POST /atlas` asked the agent first, and it had no tool for a balance or for posting, so it denied
  them: "Steward doesn't track a fund balance", "Steward has no 'posted to the books' status". They are now topics of
  `server/atlas/groundTruth.js`, read in code before any model, by Atlas and Ask alike. The agent's `ground_truth` tool has the
  same three, and a reply that speaks of a balance, spending or posting without reading it is sent back.
- **A fund's balance** (`fundBalance.js`, new) is the fund's card, `shared/numbers/fundCard.js`, through GET
  `/finance/funds-detail`. Every fund together is the one sum of those cards (`fundsTotal`). Asked "in the bank", it answers
  with the books and says it isn't the bank's figure.
- **LYBUNT's period is one sentence** (`lybuntAsk.js`): the one Reports prints, from `shared/populationWords.js`. The Ask box used
  to answer "for what period?" with "You named calendar years".
- **"Winter Drive" is a giving page, not a campaign.** Goals were looked up among campaigns, appeals and funds only. A page by
  that name is found too, and with no goal it says so and links to its editor.
- **Help denied a delete that exists.** The sentence was written before the button. `tests/support1-answers.test.js` now reads
  every help sentence that denies a step against the route map. Help doesn't promise a rename: the route exists, no button does.
- **Found on the 30,000-donor fixture:** Finance > Funds and Post to the books answered 503. The planner took the organization's
  gifts for one row and read every donor again for each. `money.js GIVER` finds each gift's person by id: the same rows,
  in under half a second where it had been cut off at 20.

- **The check ran out of questions** (found after #856). One run asked 34 in the Ask box, where a person may ask 60 an hour, so a
  second run in the hour read "10 of 16 agree" with nothing answered wrongly. Each topic's first wording is asked in Ask and
  every wording in Atlas, so two runs fit, and reaching the limit now says so. The local harness still asks both, every way.

- **A flaky suite fixed on the way** (`fix71`, red on its first run in #857's CI): it read History before the import's audit row,
  which names the file, had been written. That row is written just after the response. The check now waits for it, as the one
  above it did. With the row held back a second, the old check fails every time and the new one passes.

**Known limits:** a fund's balance on a past day is not kept, so a question that names one is left to the agent. The combined
balance adds the funds; money that names no fund is not in it, as on Finance > Funds.

Guard: `tests/atlas28-ground-truth.test.js` §2 and §2b, `tests/atlas16-every-path.test.js` item 4, `tests/support1-answers.test.js`
§10. Planted: a fund answered with Received this fiscal year fails the harness and names `fund_balance`.
