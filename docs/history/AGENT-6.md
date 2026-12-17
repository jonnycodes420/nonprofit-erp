## AGENT-6 · Atlas looks at her data and answers from it (2026-12-16)

Jonathan, 15 December: "find me five donors who … gave over five thousand dollars, who I haven't contacted in the last year …
who also all live in Jessamine County, Kentucky. … If it can't do that, what are we doing?" Asked word for word on staging
before this build, Atlas said it named a group of people and changed nothing. "Why is giving down this year?" got a retention
line about a group too small to call a trend, and "now only the ones in Lexington" got "I can't do that part yet".

**Why.** The model only turned her words into steps. One of about 80 handlers then answered each shape of question, and a
question no handler matched fell to the nearest one. It never saw a row, so it could not narrow, look again or compare.

**What it does now.** `server/atlas/agent/` is one loop with eight read-only tools over the app's own reads: the Donors
list's filters, the profile, gift rows, the figures, the reasons giving changed, the terms, the screen and the organization.
The reply is a sentence, the people as cards, figures that open, and at most one next step waiting for Save.

**What was found on the way**
- The Donors list had no "largest gift" filter: "gave over $5,000" could only be read as lifetime giving. It has one now
  (`shared/numbers/largestGift.js`), as a column, a filter and a sort.
- The Donors list and Groups each kept their own list of what counts as contact. Both read `shared/numbers/contacted.js`.
- "Why is giving down" had no figure whose parts add up to the difference. `shared/numbers/givingMoves.js` puts each person
  in one of five groups; the five foot to "Ahead of or behind last year" to the cent, and each opens.
- The lines Atlas never crosses heard "I want to email everyone … who can I write to?" as an order to send. A question
  beginning who or which is looked up first; the refusal still answers when the look-up steps aside.
- The first version of the number check let an amount from her own question pass as an amount a person gave ("$4,999" typed
  as a limit). A limit she typed now counts only as a limit.

- Marks: five look-ups handed over people with no "do not call" mark, so the first real run put one such person on a call
  list. Marks are read from every record of everyone named, and again before a call list or a draft is proposed.
- Jarvis, 16 December, on the walk org: "3 monthly donors" beside $20 a month from one plan (people who merely give about
  monthly were counted); nothing to say what was left on a pledge; two look-ups ranking a person filed twice differently;
  totals with no basis; and a thank-you for "the $24,000 gift" that named no gift. Each is a question in the eval now.
- The number check can't see a cause: "giving is down because of the economy" holds no number, and only the prompt stopped it.
  Code now words every why-answer, for the whole organization (`why.js`), and for a person, a family or a gift (`whyPerson.js`).
- Re-checked on staging after the merge: asked for five, four matched, and the model said "dropping the contact condition would
  match 174 people". That was the count without the gift filter; without the contact filter it was 6, and the button said 8,
  counting records. The number check passed it, because 174 was in the result. Code now words that offer, in people, and the
  model is not handed the counts.
- "Which gifts over $2,000 came in this year?" had the right count and total and showed nobody. When the gifts are the whole
  answer and all of them were read, code puts who gave them on cards. One stuck model call had made it take 50 seconds; a call
  is now dropped at 15 and asked again.
- A why about someone Atlas couldn't find, or one answered with nothing looked up, still showed the model's own words, cause
  and all. Code words both now, and says the same for a person who isn't hers to see as for one not on file.
- On staging those cards showed one person three times, filed as three records, under "6 people". The gift look-up now counts
  each person once, the way the people look-up does, and says the card is several records.
- The eval workspace reached its spending limit mid-run, and Atlas said of a pledge on file "I can't answer that from what
  Steward keeps". With the model out of reach it now says it couldn't look. The eval stops with "no score" when its key is refused.
- "Why was Rufus's gift refunded?" was refused as an order to refund. A question that begins with why is looked up first.

**Proved by** `tests/atlas-agent-ground.test.js` (red with the check stubbed, then green), the tenant matrix's probe of every
tool, arch-check `model-states-only-what-it-read` (red on a planted file), and the fifty-four questions in `tests/atlas-eval/`,
whose answers are worked out from the made-up people, never by Steward.
