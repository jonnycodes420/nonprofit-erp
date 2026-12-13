# Ask why

Read this when you touch Ask why (`why.js`, `routes/why.js`, `shared/whyShape.js`,
`client/src/components/WhyAnswer.jsx`), the figure source `why`, or any screen that ends in a decision.

## How Steward is built (the thesis, WHY-1)

Most donor software answers what happened; Steward answers why it happened and what to do next.
Every screen ends in a decision: a name, a reason and a step. Every reason is a computed fact that
opens its rows; Steward never states a cause it can't show. Rank the reasons by dollars and say which
matters most. The step is taken by a person. Say plainly what the data can't see. AI writes the
sentence, never the facts, and goes through the AI switch; with AI off, the same answer shows in
template sentences. Every future build is checked against this.

## Rules
- **One answer shape for every question.** `sentence`, `reasons` (ranked, each `{label, cents, count,
  definition, source}`), `who` (real links, ranked), `step` (one action), `cantSee` (one honest line or
  null). `WhyAnswerBody` renders it; nothing renders an answer any other way. (WHY-1)
- **A reason is built from its rows.** `why.js`'s `reason()` sums the rows it is given; the figure source
  `why` returns the same rows by recomputing the same answer. A reason's number cannot disagree with its
  rows. `tests/why1-appeal-variance.test.js` foots them. (WHY-1)
- **The appeal breakdown is a partition.** Every donor of either campaign is in exactly one part
  (lapsed, timing, less, more, new, back) or moves nothing (gave the same), so the parts sum to the
  variance to the cent. Add a part, never an overlap. (WHY-1)
- **The facts are code; the sentence is checked.** The model gets the facts and the job
  (`sentencePrompt`), through `aiClient.js`. Its sentence is shown only if `sentencePasses`: every
  numeral, dollar amount, percentage and number word in it is one Steward computed, and it has no em
  dash. Anything else shows the template. AI off shows the template and asks no model. (WHY-1)
- **The model sees the facts, not the file.** `sentenceFacts` is the question's facts plus the reasons'
  labels and sums. At most the first person on the list is named. Never a donor list, never an email. (WHY-1)
- **Steward never says "because" about a person.** Question (d) lists what is on their record ("On their
  record, their last gift was never marked thanked"), not why they left. (WHY-1)
- **The step never sends.** It opens Thread steps (`POST /donors/:id/threads`, one per person, a donor
  who already has an open step keeps it), starts a journey by hand (`POST /journeys/:id/apply`), or opens
  Log a conversation. (WHY-1)
- **Every question goes in the question log, text only.** `question_log.surface = 'why'`, `topic` = the
  question's key or `not covered`, `answered` true or false. A tapped question logs its generic words,
  never the donor's name. Super-admin's "What Steward could not answer" is the roadmap. (WHY-1)
- **A reworded question finds the one it means.** `matchQuestion` widens the words of the eight
  ("why are donors leaving", "who stopped giving" and "why is giving down" are retention); it never adds
  a question. "Who stopped giving", naming nobody, is retention and not (d). `why1-sentence-check` §4. (FIX-25)
- **Show me answers a list question with a list, from the donor list's own filters only.** "Show me…",
  "donors who…" or a "who" question none of the eight takes goes to `showMe` (routes/why.js). The model
  fills a strict form whose fields are `shared/showMe.js SHOW_KEYS` (each a `groups.js RULE_KEYS` rule); with
  AI off the templates read it. `checkSpec` refuses an unknown key, a dropped value, an event not the org's,
  a leftover word no template used, or the model's `unsupported`: "Steward can't filter by that yet", never a
  guess. The rows are `buildDonorFilter`'s, so the answer, the `show-me` figure, the export and a Group saved
  from it are the same people. Every list carries "not deceased". Logged as topic `show me`. The model never
  writes SQL and never sees a row. `tests/parity4-show-me.test.js`. (PARITY-4)
- **"This year" is the org's year in every answer shape, said with its months.** Lists, thresholds, totals and
  rankings read "this year" and "last year" through `askCatalog.resolvePeriod` with the org's start month
  (`server/atlas/thisYear.js`, showMe's `yearSpans`); a numbered year ("in 2026") is the calendar year. (ATLAS-23)
- **An Ask reply is drawn by one rule.** Whatever reader answers (Ask's catalog, Atlas's code readers through
  `homeAsk.askShape`), the reply carries `sentenceParts` and `counted`, and `shared/askDrawable.js` decides whether it
  has a sentence; with none the panel says the answer didn't come through and offers Try again, never "Answer
  ready". A name alone and a briefing on a campaign are read in code, in Atlas and in Ask alike. (ATLAS-23)
- **No statistic without a source.** Every number in an answer is the org's own. Never quote another
  company's research as Steward's, and never name a competitor in the product or site. (WHY-1)

- **Ask anything is a plan, never a guess.** The free box (`POST /ask`) turns a question into a typed plan
  from `shared/askCatalog.js` (templates with AI off, the model's `ask_plan` form with AI on, or a follow-up
  on the last plan) and runs it in `askEngine.js`. A metric, dimension, period, filter, fund, campaign or
  event outside the catalog or the org is refused in one sentence ("Steward can't answer breaking giving
  down by donor age yet") and logged. The model never writes SQL and no number it writes is shown. (ASK-2)
- **Every number in an answer is a figure.** The sentence is parts (`answerSentence`): text and figure
  references, each a `<Figure>` whose source is `ask` (cell `cur`, `cmp`, `g<n>`, `who`, `top`), `ask-change`
  or the metric's own source. `tests/ask2-plans.test.js` foots them; `tests/ask2-refuse.test.js` refuses. (ASK-2)
- **A question on a page is scoped to it.** A campaign page passes `{campaign}`, a profile `{donor}`, the
  calendar `{from, to}`; with no period named it means all of it. (ASK-2)

- **Why and What replace the Ask row (ASK-3).** Home and a donor's profile carry two buttons; each opens a
  rail (`AskRail.jsx`) of questions from `shared/askGuide.js guidedLists`, written from the org's own names. Only
  a question with a computation behind it is put on a button: an appeal with a campaign a year earlier to
  compare (`why.js comparableCampaigns`), drifting, retention, first-time donors, and the What list. Behind
  goal, an event's result and monthly giving have no why yet; typed, they are refused by name and logged
  (`NOT_YET` in routes/why.js), never answered with a neighbouring question. (ASK-3)
- **Every answer offers its own next questions.** `followUpsFor(answer)` gives two to four, built from what
  that answer found ("Who are the 11 who haven't given?", "What should I ask Nerissa for?"). The free box
  appears only inside the rail (on the Why and What lists and after every answer, HOME-TIDY), and on Home as the
  Ask box under the greeting (HOME-TIDY 2, on Jonathan's word), where a question opens the rail and an
  instruction goes to Agent. Inside the rail it shows only with AI on; off, it says so in one line. A refusal offers the three closest guided questions (`closestQuestions`). (ASK-3)
- **A name is read against the thread first.** The rail sends `context`: everyone the thread named, newest
  first (`people`), the last answer's list (`list`, for "them" and "the top five"), the person it was on, and
  its appeal. `resolvePerson` takes a full name in the thread, a full name on file, then a first or last name
  in the thread, then on file: one match answers, several ask which (name, last gift, city) and answer
  nothing, none says "Steward has no one named X on file." A typed full name that matches nobody is never
  answered with other people of that first name. (ASK-3)
- **One person is a ninth answer, `person` in why.js.** Intents ask, next and changed (stopped is question d).
  Every reason is built from that person's own rows (the appeal against the thread's campaign, drift, this
  year against last to date, the unthanked last gift, a failed card, events, volunteer hours, Room to give for
  those who may see it), so the figure source `why` (`q=person`, `intent`) opens them. The suggested ask is
  engagement.suggestedAsk. The step is Plan a call, with Set the ask and a journey beside it; nothing sends.
  `tests/ask3-person-thread.test.js`. (ASK-3)
- **A model sentence must be complete and plain.** Besides the number check, `sentenceIsPlain`: ends in a full
  stop, a question or exclamation mark, at most 320 characters, no colon, em dash or new line, and none of
  the internal words (facts, rows, plan, dataset, the data, context, according to…). Anything else shows the
  template. The model's "read as" line passes the same check and holds only numbers the question or plan
  holds, or it is not shown. `tests/ask3-sentence-check.test.js`. (ASK-3)

- **Any question about the org's own records is a QUERY, never a guess (ASK-4).** `askQuery.js` is the catalog of
  every record kind a question may be about (people, gifts, conversations, events, guests, volunteer shifts,
  recurring gifts, campaigns, next steps, asks, grants, tasks, memberships) and every field of each. The model
  fills `query_plan` (entity, conditions, conditions on the person's other records, count, total, average,
  largest, breakdown, list); `validateQuery` reads harmless variants (aliases, any case) and refuses anything
  outside the catalog; the compiler writes every table, column and join itself, binds every value, and puts
  the org's id first in every query and sub-query (related records get their own aliases). Read-only.
  `tests/ask4-query-guard.test.js`. (ASK-4)
- **Answer what was asked, not the nearest question.** With AI on, a question that is not asking WHY and not
  asking for a recommendation (should, could, need, about to, at risk) goes to the query layer before the
  eight why answers and the ASK-2 catalog model, which keep what it cannot express. Every refusal path tries it
  last. The sentence is Steward's template with each number a figure of source `query` (cell `value` or
  `g<n>`), which opens the same rows; a breakdown names its largest group, not its first row. (ASK-4)
- **The sentence model writes for the question its facts answer, never her words** (`writeSentence` is given
  the canonical question), so it cannot stretch a neighbouring answer to fit. (ASK-4)

## The eight questions (how each is computed)

| key | question | facts | ranked by | step |
|---|---|---|---|---|
| appeal | Why did <campaign> come in under (or over) last year? | `appealWhy.comparableFor`; donors split into lapsed, timing (gave last time later than this year's window has run; the late-send days are a fact), less, more, new to the org, back after skipping last year's | dollars moved | plan calls to the top five lapsed/late/downgraded, by last year's gift |
| call | Who should I call tomorrow? | the signed-in person's donors and the unassigned, not already on the Thread: a live gift of at least $250 and the org's p75 in 60 days not thanked; an open ask past `expected_close`; a failed recurring card (a year of it); a meeting tomorrow (12 months' giving); gave in this month last year and nothing since; drifting (`computeDriftForDonors`, usual gift). One reason per person (the largest), the largest of each kind first, then by dollars | dollars at stake | put all five on tomorrow's Thread |
| retention | Why is retention down this year? | last year's donors who gave this year to today's date, against the same measure a year earlier to the same day; split first-year/repeat, monthly/one-time, and how they first gave | donors lost | start Welcome back for the ten most recent (falls back to calls) |
| stopped | Why did <donor> stop giving? | failed card, email on the suppression list, last gift not thanked, an ask above their largest gift, no logged contact for six months or more. Only what is there | (one donor) | the touch that fits: call about the card, log the thank-you, or a call to reconnect |
| lapse | Who is about to lapse, and why? | `computeDriftForDonors` state drifting, split by confidence (clear pattern / early signs), drift's own sentence | usual gift | plan calls to the top five |
| volunteers | Which volunteers should we ask to give? | volunteer type, hours on file, no gift ever, not do-not-solicit; hours this year, last served, asked or not; who knows them best is the staff member who logged most of their shifts, else their owner, else the volunteer coordinator | hours this year, then recency | plan a personal ask from that person (owner on the step) |
| second | Which first-time donors need a second ask? | first gift ever in the last 90 days, one gift only, no call or meeting logged; split thanked / not thanked | first gift | plan the thank-you call for the top five |
| more | Who could give more? (admins and major gifts staff only; PROSPECT-1) | Room to give for everyone who may be asked (not deceased, do not contact or do not solicit, not anonymous): the word and reasons from `prospect.js` + `shared/roomToGive.js`; who knows them best is the staff member who logged most of their conversations, else their owner; the suggested ask for the top five, moved by a screening file only for those who may see it | word (Strong, then Some), then engagement, then capacity low end minus this year's giving | plan a visit with the top five (owner on the step); also: start the Major donor journey, or set the ask per person |

| person | What should I ask <name> for? / the next step / why their giving changed (ASK-3) | that person's own rows (see the rule above) | dollars, then the counted reasons | Plan a call; Set the ask; Welcome back or Major donor |

## Template sentences

In `shared/whyShape.js templateSentence`. Spell numbers under ten, no colons, no em dashes.
- appeal: "<Campaign> came in <$diff> under <compare>, mostly because <top reason's phrase>."
- call: "Start with <name>. <their reason> <N> more names follow; <$> is at stake across all <N+1>."
- retention: "Retention is <r>% this year against <p>% last year; the most donors were lost among <group, lost of base>."
- stopped: "<name> last gave <$> <when>. On their record, <first fact>."
- lapse: "<N> donors are past their own usual gap between gifts, with <$> of usual gifts between them; <name> has gone longest."
- volunteers: "<N> volunteers have served and never given; <name> leads with <h> hours this year."
- more: "<N> people show room to give more, <s> of them strong; start with <name>."
- second: "<N> first-time donors from the last 90 days have no second gift and no thank-you call, <$> in first gifts; <name> gave the most."
- person (ask): "<name> gave <$> to <last year's appeal> and nothing yet to <this one>." or "<name> last gave <$> <when>, <$> across <n> gifts since <year>.", then "Steward suggests asking for <$>."
- person (next): "<name> has a step planned for <day>, which reads "<label>"." or "Nothing is planned with <name>, and <the last conversation>."
- person (changed): "<name> gave <$> by this date last year and <$> so far this year."
- not matched: "Steward can't answer that one yet. We've noted it."

## The suggested journey (Part 7)

`GET /donors/:id/journey-suggestion`, first fact that holds, and only a journey the org has (by catalogue key):
monthly (an active recurring gift) → Monthly giver; lapsed (stage lapsed, or drift.js drifting or lapsed, the
same engine as question (e)) → Welcome back; first gift in the last 365 days → New donor, first year;
generosity 80 or more → Major donor; a meeting logged in the last 30 days → Major donor. A finished journey is
excluded from the next suggestion. Starting it is `POST /journeys/:id/apply`, by a person.
- **"What has [name] done with us?" is one line per kind of involvement.** `personActivity` (routes/why.js),
  intent `done` in `shared/askGuide.js`. Gifts open `donor-gifts-between`, hours open `volunteer-hours`, and
  events, memberships, peer-to-peer pages, auction bids, pledges, conversations and journeys open
  `donor-activity` with its `part`. The sentence is a template built from those same figures. "This year",
  "last year", or their whole history when the question names neither. A new kind of involvement joins
  `ACTIVITY_SQL` (figureSources.js) and `ACTIVITY_LINES`, or Ask cannot see it. (WIRE-1)
- **The Ask query layer holds every object.** `askQuery.js ENTITIES` includes pledges, households, giving
  pages, peer-to-peer pages, auction items, journeys and documents; people carry `kind` and roles. Each entity
  is org-scoped by its `org` clause like the rest. (WIRE-1)
