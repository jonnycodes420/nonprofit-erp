# FIX-85 · Every suggestion checked, and every main screen on a phone

**Class: a suggestion nobody checked.** Each screen that suggests a step had been fixed one at a time, and nothing read them all together.

1. **Seven rules, one list** (`server/insights/suggestRules.js`), each a plain sentence. They call `mayAsk.js`, `nextMove.js` and
   `ask.js`; none is a second copy. New in `mayAsk.js`: an ask on record holds the next one for 90 days.
2. **One check over everybody** (`suggestCheck.js`, `scripts/ops/fix85-suggestions-readonly.js`). Main's engine on the seeded demo:
   3,395 suggestions, 114 broken (95 calls with no number, 13 people with two different next steps, 4 amounts from
   outside the ask rule, 2 second asks inside 90 days). After: 0. Staging's walk org: 4, then 0.
   The new test then found a running monthly plan recorded by staff read as lapsed, and the check, widened to the steps starter
   journeys open, found "Call to say thank you" on people with no number. Steps already open keep their words; new ones don't. The words are chosen once,
   in `advanceCultivationPlanNow`, so the task, the journey's step and the timeline agree, whoever moved the journey on.
3. **Drafts say one thing.** Home counted a draft being written as none, Sending listed it after two minutes, the profile said
   nothing. `draftStates` is the one answer, and all three re-read while one is being written.
4. **Phone.** Team's rows ran off the screen with the role over the name; the profile's More menu began 39 px above the
   screen (it measured from the window, not the page, and from the button, not the wrapped row); More filters never closed;
   the fifth amount on a giving page left its card; three small buttons were hard to hit.
5. **Looks.** Red on things that aren't errors (Sign out, money out, overdue, falling trends) is now ink or brass, and the
   sign-in page's greenish greys are warm.

**Learned.** `Pool` ignores PGOPTIONS, so a read-only session has to come from the pool's own options. A rule that exempts "a step a
person wrote" has to ask who opened it: a `system:` step is Steward's.
