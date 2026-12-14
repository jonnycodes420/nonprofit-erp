# ATLAS-23 · Reports Ask answers what Atlas answers, and "this year" means one thing everywhere

**Invariant:** the Ask box on Reports gives the same answer, with its text, as the Atlas panel for the same question;
a campaign or fund name is read as that campaign or fund; and "this year" means the same period in every answer in a
conversation. Class 1 (one number, computed once).

**Why.** Jarvis (9 to 10 Dec, on 0a2a0be8 and 9d9e8f38): Reports' Ask said "Answer ready" over nothing and a bare
"Counted:" for "What is our lifetime total giving, all time?" (five times, then 3 of 3); "Brief me on the Annual Fund"
looked for a person; the threshold answer read "this year" as calendar 2026 beside a fiscal top 5; bare "Fenwick" gave
no totals and took 20 to 30 seconds. All four reproduced on staging (9d9e8f38, the walker) before any code.

**Causes.**
- Reports Ask: ATLAS-22 sent some words to Atlas's code readers (`server/atlas/homeAsk.js` codeAnswer). Its reply had
  `sentence` only; `AskPanel.jsx` draws `sentenceParts` and `counted`. Home's Ask (AskRail) draws `sentence`, so the
  suites that compared `sentence` with Atlas passed while Reports drew nothing. "What should I do today?" had the same gap.
- Annual Fund: a briefing's topic went straight to the person lookup; campaignAsk only read "how is X doing" shapes.
- "This year": `shared/showMe.js` (list filters: thresholds, "gave this year", "nothing this year") used calendar
  years; the top 5, totals and Ask's catalog used `askCatalog.resolvePeriod` (the org's fiscal year).
- Bare name: no reader in code took a name alone. It went to the model's read, then POST /ask, whose "call" shape said
  only the last gift; three hops, each with AI, is the 20 to 30 seconds.

**Fixes.**
- `homeAsk.askShape`: one reply shape for an answer Atlas's code wrote (sentence, its "Counted:" tail as `counted`,
  people). `shared/askDrawable.js` is the one rule for "has a sentence"; the panel says "No answer", "The answer didn't
  come through", and offers Try again instead of "Answer ready" over an empty reply.
- `campaignAsk.readBrief`: a briefing's topic is matched to campaigns and funds first (matchNamed; of several, the one
  whose dates hold today), answered with the goal card and the number of donors (the goal-raised figure's rows).
- `server/atlas/thisYear.js` + showMe's `yearSpans`: "this year"/"last year" everywhere come from resolvePeriod with
  the org's start month (`orgTime.orgFiscalStartMonth`); a numbered year stays calendar. Each answer says the span.
- `server/atlas/bareName.js`: a name alone is the "Tell me about" brief, now with this year's giving; several matches
  list each with a lifetime. In code, before any model, in Atlas and in Ask.

**Tests.** atlas16 §11 (every quoted prompt, admin and officer), ask2-plans §4 (the lifetime question's shape on
Reports' Ask), `tests/fleet/W-1210-Reports-01.test.js`. All red on origin/main, green after.
