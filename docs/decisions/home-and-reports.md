# Home, the Thread and reports

Read this when you touch Home, the Dashboard, the Thread, Drift, tasks and follow-ups, goals, report definitions, custom reports or board reports.

## Rules

- **One pick (FIX-91).** What is at stake is read for the whole deck first (`fiveStake.js stakesFor`), then the five are picked
  by it (`rankMoves`). `weekFive.js pick` is the week's five: Home draws it, the Call List starts with it, Atlas's "who should I
  call" reads Home. Don't rank people anywhere else. Where Home and the Call List differ, the sentence names who and why.
- **Home's five account for everybody (FIX-89).** `server/insights/fiveAccount.js`: five, done, set aside, waiting and the
  rest always add up to everyone, and the rest are named with why (three or fewer) or counted. Somebody waiting for a
  thank-you always has a move. The Call List (`callList.js`) reads the same moves and never lists a do-not-call.
- **SYBUNT holds nobody from LYBUNT (FIX-67, 18 Dec 2026).** `shared/numbers/bunt.js`: SYBUNT is a gift before the
  prior year and none in the prior year or this one, in the report, its header, the group page and the Groups starter
  (which differs from the report only by who may be asked). A LYBUNT or SYBUNT sentence on a screen counted in calendar
  years reads `populationSentence(id, yearMode)` (`shared/populationWords.js`), never the fiscal-year words.
- **Retention this fiscal year is one figure (FIX-67).** `shared/numbers/retention.js` holds the window (`fiscalSoFar`)
  and the count; `shared/retentionWords.js` the sentence (`RETENTION_WORDS`) and the rounding (`retentionPercent`, a
  whole percent). The Board, the Fundraising dashboard's fiscal choice, Your dashboard's tile, Home and the board pack
  read the `retention` figure. A surface that shows another year's retention names that year beside it.
- **A report's name says what it counts (FIX-67).** Annual and Year over year each name their kind of year and dates;
  a designation's restriction is its fund's setting, said on the row, and "no fund is marked restricted" when none is.
- **A connection's words are one module** (HONEST-5, `shared/connectionWords.js`). "Silent for N days" is
  `silentDaysOf` from the org's own today; a stored line names the day, never a count. An example connection says
  "Example data" and never "Connected" (`exampleWords`). The Connections header puts every card in exactly one
  bucket (`bucketOf`), and Home's rail shows the card's own proof line. A new surface that names a connection's
  state reads these, never words of its own.
- **One next move and one ask per person, on every screen (ONE-MOVE-1).** `insights.js nextMoveFor` leads with the move
  Home's deck leads with (the largest, a Planned signal last, then the earlier card). The profile's Next move, the Giving
  tab's Next line and suggested ask, and /threads rows read that move's ask (`server/insights/personAsk.js`);
  `engagement.suggestedAsk` answers only for a person with no move. A lapsing donor is asked for their last gift, named.
  A move from a household's giving says so on each member and names whose gift a thank-you step is for; a trashed person
  drives no move (the Insights fingerprint counts trashed people; a stale answer's trashed pledge is dropped at read).
- **Who may be asked is one rule (HONEST-15): `shared/numbers/mayAsk.js`.** While a gift of theirs (or of their household)
  waits for a thank-you, nothing asks them and the thank-you is their move. While one is on its way (dated ahead, FIX-92)
  nothing asks them either: it arrives, it is thanked, then the next ask. A first-time donor, thanked, gets one note on
  what the gift did until day 90. A legacy conversation also needs 12 months (or 3 years) of giving and a logged
  conversation (`server/insights/legacy.js`). A new move, card, script or draft that asks reads this first; a stored
  answer is checked as it is read (`askHolds.js heldDeck`). FIX-159: marked do not ask for money, theirs or a household
  member's, is a hold too (`marked`, `marked_home`): no ask and no amount, and the step is news or a thank-you. A pledge is still collected.
  FIX-290: checking, thanking and a gift on its way still come before the mark, so the mark travels beside the reason (`heldFor`'s
  `marks`, read with `markOf`), never as another reason, and every sentence about a held person is made in
  `shared/numbers/holdWords.js`. Somebody marked is never told "yet", "before any new ask" or "until".
- **A person's next move is one rule (FIX-66 item 4): `shared/numbers/nextMove.js`.** It reads `mayAsk.js`: a gift waiting
  to confirm, then a gift owed thanks, is the move, and every ask is held until it is done (a proposal keeps its amount and
  says "Thank them first"). A suggested ask is never below the person's last twelve months of giving; a typed one below it
  says so. An open next step is the next move only when nothing is held (`stepLeads`, FIX-81): over a gift not thanked the
  thank-you leads and the step is said as what comes after. A gift partly refunded counts at what is left of it in every ask.
  Home, Major Gifts (proposals, board, Top 100), the profile (one Next line), This week's five and Atlas read it.
- **Every suggestion keeps eight rules, and one list holds them (FIX-85, FIX-92): `server/insights/suggestRules.js`.** No ask while
  a gift waits for thanks; no second ask within 90 days of a first gift or of an ask on record (`mayAsk.js` `ASKS`: an ask
  logged, or a proposal that reached Asked), except a pledge or a plan a person made; amounts only from `ask.js`; nobody
  deceased, erased or do-not-contact, no email without an address, no call without a number; a monthly giver whose gift
  goes through is never lapsed; thanked, called and met only when on record; one next step per person everywhere. A new
  surface that suggests a step is added to `suggestCheck.js suggestionsFor`. `scripts/ops/fix85-suggestions-readonly.js`
  runs all seven over a file.
- **How to reach somebody comes from what is on file (FIX-85): `server/insights/channel.js`.** A step Steward opens in its
  own words ("Call to say thank you") becomes "Write to say thank you" when there is no number. A step a person worded is
  never changed.
- **A gift's draft has one state (FIX-85): `shared/numbers/thankBacklog.js` `draftStates`.** Ready, on its way, set aside, left
  out or none. Home, Sending and the profile's rail print its words and re-read while one is being written.
- **One thank-you draft per person per day (ONE-MOVE-1).** A second gift that day joins the open draft
  (`thank_you_drafts.also_gift_ids`), written again for the day's total; every door that marks a draft sent thanks all of
  its gifts (`server/outreach/draftGifts.js`), and Undo restores each. An unsent draft she has looked at is "read", never "opened".
- **Every list and count re-reads from one place (FRESH-2, 25 Nov 2026).** A screen that shows a list or a count
  reads it through `client/src/lib/liveRead.js`: `useLiveRead(name, topics, read)` (it reads, re-reads on any change
  that reaches those topics, and keeps only the newest answer), or `useLive` / `useLiveRev` where the read is part of a
  bigger page. The topics are LIVE-2's (`shared/changeTopics.cjs`); no screen keeps its own refetch-on-save code. Each
  surface is named in `client/src/lib/surfaces.js` with the tables it shows, and `tests/lib/surfaceCensus.js` (stale2 §E)
  fails when a surface stops listening or no longer hears a topic a write to one of its tables announces. A new list:
  add the call, add the line, pick the tables honestly. api.js never keeps (60 s) an answer from a read that left before
  a write. An Atlas follow-up ("list them") says when gifts or people changed after the answer it draws again.
- **A person's next step is one rule (EDIT-2, 18 Nov 2026).** `shared/nextStep.js pickNextStep`: of every open step on the
  person (their Thread step and their open tasks, `server/tasks/nextStep.js` reads them), the soonest due today or later;
  when every one is past, the most overdue, said as overdue; an undated one only when nothing is dated. Home's Thread row,
  the profile rail and its "Next:" line, Major gifts' portfolio and the Top 100 all read it. Home's overdue count still
  counts a person who carries any overdue step. A profile's task lists use `sortTasks` from the same file: open soonest
  first, undated last, then done newest first.
- **Days left is one rule, in the org's day (FLOWS-18, 17 Nov 2026).** `shared/numbers/endsOn.js`: the end date is
  open all day and reads "Last day", never "Ended" or "0 days left"; the day after it reads "Ended". Every campaign card,
  giving page, countdown block and goal reads it with the org's civil day; none counts milliseconds to UTC midnight.
  "Not open yet" is Stripe's state (`server/give/takesGifts.js`), never a days-left one.
- **The morning email is said as it is (FLOWS-18).** Every sentence that names it reads `shared/morningEmailState.js`
  (her switch, her hour and days, the org's staff mail). Tasks says when it is off, with the link to turn it on; only
  Settings → Your preferences, Morning email describes the email itself (`tests/flows18.test.js` §5 reads the client for any other).
- **One pace rule, no band below the line (FLOWS-7, 12 Nov 2026).** `shared/numbers/pace.js`: On pace only when the share
  raised (or committed, and the sentence says which) is at least the share of time gone and the card's own projection reaches
  the goal; otherwise "Behind pace" with the gap in dollars. The server attaches it to every card and goal; no screen works it
  out. Home states it plainly, in its ordinary colour. Every money card on Fundraising names its period and dates (`periodWords`).
- **The morning email counts what Tasks counts (FLOWS-7).** `shared/numbers/taskDue.js`; the email lists every task it counts.
- **Done on a move is done for the person (SENDS-1, 7 Nov 2026).** A move can carry the person's Drifting sign folded into
  it; Done records the move and that sign (`POST /insights/outcome` with `lead`), so the same person does not rise again
  as a Drift move, and every move of theirs leaves the deck. **Home's "people to follow up" and the Tasks badge ("tasks due
  today or overdue") are different counts,** each labelled exactly, with a tooltip that names the other.
- **One thank-you task per gift, one writer (FLOWS-17, 16 Nov 2026).** A gift's thank-you task is written only by
  `thankYouTaskOnce` (`server/shared/thankYouOnce.js`): the webhook and the "Gift received → notify the team" workflow
  call it, and an open thank-you step on the person's Thread IS the thank-you. A new writer calls it too
  (`tests/flows17.test.js` reads every `INSERT INTO tasks` that stamps a gift).
- **A task's box ticks it (FLOWS-17).** Wherever a task is drawn with a box, one click completes it through
  `client/src/lib/completeTask.js` (`POST /tasks/:id/complete`, with Undo); a call or meeting asks how it went first.
  A spot that can't act draws no box.
- **A call or meeting is finished in one dialog (FLOWS-20).** The Tasks page's FinishSheet
  (`components/tasks/FinishSheet.jsx`) is the only way: the Tasks page, the Calendar and every profile door open it, never
  the generic Log a touch (which names no task). When the person has another open next step, it starts on "No next step"
  and says that step stays. A bulk touch is one line in Recent changes with the toast's Undo (`touchBatchChanges.js`).
- **A journey's four counts are one function (FLOWS-20).** The Journeys list and How it is going read
  `shared/numbers/journeyCounts.js`: entries of people still on file, as the rows each figure opens. A stats reply lands
  only for the journey still open.
- **Journeys (SENDS-1).** "Add to a journey" lists every journey that is not archived; one that can't be started for this
  person is greyed out with why (`client/src/lib/journeyPick.js`; the bulk dialog does the same per row). A birthday
  journey's preview counts from the day the sweep would start it (`shared/birthday.js` `birthdayJourneyStart`). Batch Undo
  removes everything the batch made, its steps' Threads and tasks and its scheduled journey emails. A plain task on the
  Calendar has Delete, with Undo.
- **A paused journey never acts (FLOWS-19).** Paused holds everyone already in it at the step they are on: no next step
  opens (no Thread, task, draft or timeline line), an automatic email waits, touches are not re-spaced, and applying it as
  a plan is refused. Turning it back on picks them up (`server/shared/journeyPaused.js`). A step already open stays open.
- **Only an Active journey starts people (FLOWS-3).** Draft and Paused are listed, greyed out, with the reason, and every
  by-hand door refuses them (`shared/journeyStartRule.js`; `server/outreach/journeyActive.js` for the routes, and the
  start path itself in `server/shared/journeyStart.js`). Several people at once get a breakdown ("2 can start, 1 is
  already in it") and the preview lists each person. A by-hand start of a dated journey counts its steps from the
  journey's date (`journeyAnchor`), and the preview says "First step Dec 1". The rail's "Next gift expected" is the
  last gift plus the median gap (`rhythm.js` `nextGift`), "Due now" once passed; FIX-33's usual year still decides late.

- **One rhythm (STATUS-1).** "When is this person's next gift due, and has it passed?" is
  `shared/numbers/rhythm.js` `rhythmFor(gifts, today)`, once: the usual gap (or the season, with the
  year-end rule), the expected next gift, late and by how much, on time. Drift, `lapseRule.usualTimeAhead`
  (any rhythm, not only yearly), closeness (`engagement.patternOf` on read; `donorStatus.closenessSql` reads
  `donor_rhythm`, never `donor_scores.pattern`), the profile sentence, the rail's "Next gift expected",
  Insights' window and Lost & Found read it. `scripts/ci/arch-check.js` `rhythm-copies` is a hard rule.
  The words never contradict: past the expected date is never "On track" or "on time", Lapsing is never
  On track. TRUTH-1's key checks the profile, the Directory and Re-engage agree for every person.
- **A span in a sentence never rounds up across a rule boundary (STATUS-1, Jonathan 3 Nov).** It counts
  whole calendar months (`rhythm.spanBetween`), so a sentence can't say "9 months" while the lapse rule says
  under 9. A twice-a-year donor 8 months 26 days out is Current with "Nothing for 8 months. Now 2 months
  past their usual time." (Due about Aug 10: 2 months 24 days, never rounded up to 3.)
- **Home doesn't open with a comparison (HOME-5).** Home's header is the org, the greeting and the date, for every
  org. Home leads with what's going well and the next step; gaps against last year live one click away, on
  Fundraising and the Board, which keep the full comparison (`numbers.vsLastYear`). Words on Home point to a
  solution: no word "behind" anywhere on Home (a gap is said as what closes it, "$X to match last year").
  `tests/smoke-walk.test.js` §home-5 fails if the header gains a pace sentence, or if "behind" shows anywhere on Home,
  on any tab of the deck.
- **The ladder and the cards are one engine (INSIGHTS-1).** `insights.js` is pure (every input, `asOf`
  included, is a parameter); `insightsData.js` reads; `routes/insights.js` serves Home, the first look, the
  profile, the Donors list's rung column and filter, and Ask (through the list's `rung`, `ladder_status` and
  `planned` fields). INSIGHTS-2: the worker builds them (`server/insights/store.js`, job `handler:insights`,
  folded per org) and stores them with the fingerprint they were built from; a request only reads the stored
  answer (`stale: true` when the fingerprint moved, `preparing: true` before the first build) and never runs
  `computeInsights`. The Insights buttons wait (bounded) for the rebuild. A household is one giver. Every number in a card's words must be in its
  facts (`numbersOk`); a GET writes nothing (the page POSTs `/insights/seen`). Review leads the first look and
  follows the people cards on Home. A person with an undated gift is never in Drift or "Gone quiet"
  (`excludedReason: undated_gift`).
- **A card compares a new year with the same days last year until October (FIX-300).** Which years a card means is `server/insights/years.js`, never worked out in a card.
- **Not a gift is Finance revenue, never a gift row (INSIGHTS-1, Jonathan 27 Oct; the INT-POS rule).** Review's
  Not a gift makes the money a `fin_transactions` line (`source 'not_a_gift'`, type income, the person, date,
  amount and memo; 4050 Special Events for a purchase or tickets, 4060 Other Revenue for a reimbursement) and
  removes the gift row, kept whole in `insight_reviews.row_data`; `/insights/review/:id/undo` puts both back
  exactly. Out of every giving total by construction; Finance's money in counts the line. The truth check
  holds Finance's money in to gifts plus what she marked. Refused for a gift with a receipt, a payment, a
  pledge or an open thank-you.
- **Lapsing respects rhythm (INSIGHTS-1).** `lapseRule.js`: a yearly or year-end giver (`donor_rhythm`)
  whose expected next gift has not come yet is not Lapsing; the tags, groups, the at-risk email, the journey
  trigger and the dashboard's at-risk list read it (`rhythmAheadSql`). Lapsed is unchanged.
- **A next step is one record in three views (FIX-31).** Every thread has one `link_kind='next_step'` task written
  by `trg_thread_task_sync`; Tasks, the Thread and the Calendar read that one pair. Ticking the task logs
  "<label>: done." and closes the thread on that line; Undo deletes the line and reopens it. The Calendar draws
  the step, never its task; Home's queue, the daily task email and the digest skip next-step tasks because the
  thread already carries them. `backfillLinkedTasks()` (db.js) runs with the schema and is safe twice.
- **A booked meeting is one thing (FIX-34).** When a next step IS a meeting, `calendar.js foldMeetingSteps`
  keeps the meeting item and hangs the step on it (`item.step`); the card offers Prep, Reschedule, Mark done.
  The Thread (`composeThreads`, no `donorId`) is one row per donor: the soonest open step, the rest as
  `moreSteps`, and `stat.open` counts donors. Tasks and a profile read keep every step. A call or meeting
  next step is finished through how it went and what's next: `/tasks/:id/complete` refuses a bare tick
  (422 `needs_outcome`) and the Calendar opens Tasks' `FinishSheet`. A deadline's task keeps its plain tick.
- **A task is in exactly one view, by one rule (TASKS-2).** `shared/taskShape.js viewOf` and `taskViewSql`
  (server/tasks/routes.js) say the same thing: today, upcoming (next 7 days), overdue, later, no date, done (last 30
  days). The list, `GET /tasks/counts` and Home's "Due today" read it; `tasks2-thread` §6 checks they agree.
  A call or meeting task with a person finishes only with an `interactionId` from
  `POST /donors/:id/conversations` (a next step or "No next step"); a linked next step still ticks as FIX-31.
- **A Thank-you or Email task does the thing (FIX-34).** Its button opens the draft in Tasks, from the org's
  template (Templates), for that person and, for a thank-you, THAT gift (`source_gift_id`, else the latest
  unthanked). `POST /tasks/:id/thank` (Send or Mark sent) thanks the gift as `/acknowledgments/mark` does,
  takes its drafted thank-you out of the queue and closes the task; `/thank/undo` puts all three back.
  `POST /tasks/:id/email` sends through `sendMilestoneDraft` and leaves the task open: it finishes through
  `/tasks/:id/complete` with that email's `interactionId` and a next step or "No next step". Select boxes
  show only after "Select" (or a long press); every row tap target is 44 x 44 px.
- **First thing speaks in one subject (`shared/firstThing.js`).** The logged line's pronoun becomes the first
  name, and the step says its day ("Christine asked for the impact report. Send it today.").
- **Last conversation has one rule: `meetings.js conversationsWith`.** A held meeting (logged or on
  a calendar), or a call, email, ask or stewardship touch, dated on or before the org's today. A
  note is never a conversation, whoever wrote it (the Agent included), and a newsletter line is not
  one. Last met is `lastMeetingWith`, so last conversation is never older than last met. The header's
  closeness line and the Last contact figure both read it. Engagement's "most recent touch" is
  worded at read time (`engagement.reasonFor`), never from text stored on the day scores ran. (FIX-24)
- **Calls to make is one rule.** `callsToMake.js callsSql`: first gifts in the last 7 days, and gifts at
  or over `orgs.call_gift_floor_cents` (WHY-1's $250 by default) in the last 60, with no call logged with
  that person on or after the gift date. Mark called writes a call interaction; Snooze hides one gift for
  7 days (`call_snoozes`). The panel and its count read the same SQL (`calls-to-make` source). (PARITY-1)
- **"Vs last year" is one computation: `numbers.vsLastYear` (span from `numbers.lastYearSpan`, i.e.
  `orgTime.samePointLastYear`).** This period so far against the same days last year, both halves the `gifts`
  source. Home's Why and What line, the season card, Fundraising's Raised tile (`period.compare`) and the
  Board read it, and each sentence says it compares the same days. Fundraising once compared the year so far
  with all of last year beside Home's same-point figure. (HARDEN-1)
- **An event's "raised" is received + pledged for its year, said both ways: `numbers.eventsRaised` (HOME-3).**
  "Finding Joy Dinner: $124,290 raised ($45,340 received, $78,950 pledged)". Received is `event-received`, pledged
  is `event-pledged` (unpaid installments due before the event's first anniversary), raised is `event-raised` (both,
  one list); installments due later are said apart (`later: true`), never added. The event card and page, the first
  look and Reports' giving summary read it and draw it with `EventRaised.jsx`. A figure that counts gifts only says
  "received". Fundraising's "Are we on pace?" leads with `numbers.vsLastYear` (received), splits pledges "due this
  year (`pledges-due`) · over all years (`pledges-open`)", drops the grant clause for an org with no grants and hides
  "Pledged and paid" at $0. (HOME-3)
- **Home's file line reads live counts.** `/move`'s `homeLine` counts the onboarding card's people and gifts
  now, never the move runs' stored counters. (HARDEN-1)
- **Every surface agrees, and a suite proves it.** `tests/lib/surfacesAgree.js assertSurfacesAgree(orgId, ctx)`
  asks every place that shows people or money and lists each disagreement; suites call it after imports,
  deletes, undos and merges. (HARDEN-1)
- **Retention has three definitions, each a ratio whose halves open.** Calendar year (`retention`),
  fiscal year and rolling 12 months (`retention-window`). The dashboard says which one is showing. (PARITY-1)
- **Home is hers at 7:40 and the board view is the board meeting: one `<Dashboard surface>` over one
  `HOME_SECTIONS` registry.** Add a section there with its `surface`. The `dashboard` tab id keeps its
  route and "Home" label, and the board is `board`. (BUILD-86 A)
- **Layout edits move or hide whole sections only.** `mergeLayout` appends unknown ids as visible, Reset
  saves NULL, each surface has one unhideable section (Thread, hero) and `moveToTop` is surface-scoped. (BUILD-34, BUILD-86 A)
- **Every row on Home names a person.** ~~Home shows no goal percentage and no measure over a period. Those
  belong on the board.~~ (BUILD-86 A; HOME-7 reverses the second sentence for the rail's Year-end so far and Retention
  cards only, each stating its period and definition.)
- **The Home note never has holes, lets a name beat a count and treats "Nothing is waiting on you this
  morning." as a whole answer.** Use surnames for people and whole names for organisations. (BUILD-86 A)
- **Write time in words, not as a day count.** Spell numbers under ten, use no colons or em dashes, and let
  each step shape write its own sentence. Reread `docs/build86/notes.txt` after changing it. (BUILD-86 C.2)
- **Any count Home states is a `homeNote` sentence (e.g. `grantDeadlineSentence`), never a numeral line.**
  It counts through the same window function its owning screen uses. (BUILD-100)
- **Compute lateness once, on the server, in the org's calendar (`overdueDays` on the row).** The note only
  reads that value. A browser-clock derivation once put two numbers on one fact. (BUILD-86 A)
- **Home is a header (greeting and day) above one `.home-shell` panel: the work, then a 340px Today rail.**
  The note sits in the Thread header (`.thread-note`). Below 1100px the header, then the rail, then the work. Cards inside the panel
  draw no edge (`.home-block`). The board keeps real cards. (BUILD-89)
- **Home's header is the greeting, the day and Ask (HOME-TIDY).** Under the greeting, one box asks a
  question or tells Steward what to do (`AskHero`: a question opens the Why/What rail, anything else goes to
  Agent), over the two doors, Why and What, each with its grey line. Agent's input lives there, not as a
  section. The header renders once: in the work column on a wide screen, above the stacked panel on a phone
  (`homeWide`), so Ask is always under the greeting. The meeting prompt and the Thread's first thing sit at
  the top of the Today rail; the day is not repeated there. Calls to make shows three people, the Thread
  and Drift the first five; the rest open in place, and the Thread and Drift lists each fold away from a
  chevron by their title (remembered in that browser, `steward_home_fold`). Institutional givers are gold
  links to their records. List actions are outlines or text.
- **Home's lead slot is decided by `shared/homeLead.js` and read by `GET /home/lead` (HOME-2).** The frame never
  moves: the day, Ask, the Thread, the rail and the floating mic. Under Ask sit at most two cards, one per kind
  (meeting, gift, confirm, drift, card, season, seasonCall, event), ranked by named points: STAKES against the org's
  p90 line, TIME, UNUSUAL. The score never reaches the screen. Below the floor (15) the lead is the quiet card, so it
  is never empty. A director (admin) reads the org; anyone else reads the people assigned to them and their own
  calendar. Why and What show only when this year is 5% and $500 off last year at the same point; otherwise they
  fold into Ask's "Try:" questions. The rail orders its own five blocks (`rail`). "Not now" stores a row in
  `home_lead_dismissals`: the card stays aside that day, and three of a kind in 90 days halve that kind for that
  person only. A gift the person entered themself is not news to them and never leads their Home. `?at=` pins the
  read in TEST_MODE only (tests/home2-living).
- **Home draws no thank-you time.** CAPTURE-1's tile is gone from the rail; the time is on Acknowledgments alone
  (`docs/decisions/money-and-gifts.md`). Home reads `/thank-yous/clock?only=waiting`, the cards waiting in To confirm, and
  never the gift counts, which would be read on every open. (FIX-94)
- **The Today rail has two states and is never empty.** At rest it shows three numbers side by side, each
  definition on the label's "?" (the profile tiles' keyboard-reachable convention, BUILD-100). A number opens its
  list and a row opens the donor, so every tile goes somewhere. No tab strip. (BUILD-89, BUILD-88d)
- **A Thread row has Drift's shape.** It shows a face, then a wrapping sentence ending "Next: <step>"
  (`lowerFirst`), then one fact on the right: how late it is. Use `min-height:64px`, never a fixed height.
  The person's NAME is the real `<a href="/donors/:id">` and the row opens through `rowClick`, so
  what opened the thread, the step and anything the words name can be links too. (FIX 2026-09-18, BUILD-89, THREAD-2)
- **Every name is a link (THREAD-2).** A Thread item carries `refs` (and `stepRef`); render a sentence
  with `Linked`/`RefLink`, and build a link in an email with `shared/itemLinks.js`, never by hand. A new
  item type gets links by carrying refs. A name never prints blank, "null" or "Unknown" (`nameOrFallback`).
- **Nothing asks her to create a task.** Logging a conversation (`POST /donors/:id/conversations`, next-step
  decision required in the same request) is the follow-up. (BUILD-81)
- **The `threads_one_open` partial unique index decides one open thread per donor, never check-then-insert.**
  A single plan answers 409 naming the existing step, and a bulk plan skips and reports. (BUILD-81, BUILD-85)
- **The note outranks the touch type (`stepFromNote`).** Each suggestion carries a `source` the screen shows,
  and labels go through `sanitizeStepLabel`. Defaults live only in `threadShape.js`. A thank-you is a gift default only. (FIX 2026-09-09)
- **No thread closes silently.** The `threads_close_honest` CHECK refuses a close without an outcome or a
  dismissal reason. Revisit means snooze. (BUILD-81)
- **Never open a thread from imported data.** Only a live gift opens one (`openGiftThread`). (BUILD-81)
- **The Thread is one person's list: `scope=mine` by default.** The server downgrades a non-admin's
  `scope=all` and does not refuse it. Unowned threads go only to the admin's list. (BUILD-85)
- **In `threadRank.js`, every point is named and money is scored against the org's own p90, never an absolute
  figure.** The score never reaches the screen. Bands are facts, caps state the remainder, and signals use `>`. (BUILD-85)
- **Send one morning email through `runMorningBriefForOrg`, which reserves both `digest_sends` ledgers.** The
  weekend rule applies to the thread section only. Compose first, then apply the preference. (BUILD-85)
- **Steward holds things and does not nag.** "keeps asking", "until you've done it" and "recovered" as an
  outcome are banned from rendered text. Nudge subjects are facts. (BUILD-81)
- **A rhythm is read from the days somebody gave: never a refund, a gift given back in full or a credit row (FIX-261).** `money.js` `GAVE` for Drift, `GIFT` elsewhere.
- **Somebody is called quiet only for days Steward could have seen their gift (FIX-280).** `leaveOutUnseen` at the end of `computeDriftForDonors`; whoever it leaves out is named in Drift, never dropped in silence.
- **`drift.js` is the one definition and `computeDriftForDonors` the one integration point.** Drift is computed
  on read and never cached without write-path invalidation. Its reasons are spoken sentences about money at risk. (BUILD-76)
  SCALE-2: the gift-derived half of each person's answer (the assessment, yesterday's state, the recent-pledge
  marker) is stored in `donor_drift` for one org day and read from there; a statement trigger on `gifts` deletes
  the rows of everyone a write touched, the after-change step recomputes them at once, and `refreshStoredDrift`
  recomputes an org for its new day. Flags, subscriptions, open pledges and last contact are still read live.
  `assessment` is TEXT so it reads back in the order it was written; `DRIFT_STORE_OFF=1` computes everything.
  FIX-140: a kept answer is used only if it saw the person's last gift change. It is saved with the snapshot taken before
  the gifts were read, and used only when that snapshot could see `donor_gift_summary.touched`; otherwise that one person is
  worked out again. An older answer never replaces a newer one for the same day. A gift column Drift starts to read goes in
  one of the three lists in `2026-12-20-speed6.js`, or a change to it alone is missed. `shared/numbers/driftKeptSql.js`. Whatever writes `donor_gift_summary` for a whole org
  makes its kept answers unusable, so it asks for `refreshOrgDrift` as the nightly check does.
  FIX-147: the save skips a row somebody else holds and never waits for an import, which Postgres used to end over it
  ("deadlock detected"). Safe because an answer is judged when it is read: a skipped row is gone when the import ends or still
  can't be used, so the next look works that person out again. Writing over rows and making new ones stay two statements, never
  one and never in a transaction, and nothing is saved from inside a longer transaction.
- **`shared/driftWords.js` is the one place drift is COUNTED and NAMED.** Home, the donor directory and the
  see-all list read it, which is what keeps their counts and their words together. Two rules ride on it: the
  headline dollars sum HIGH confidence only, because a number that includes guesses is not a number a director
  repeats; and no surface says "no donors drifting" while anyone is drifting at any confidence. Medium rows are
  grouped under "Early signs", labelled in the directory badge's own words, and their figures are never called
  "at risk", because that money is not in the headline. (FIX-10)
- **`shared/fiscalPeriod.js` is the one fiscal-year LABEL**, read by the server's `finPeriodBounds` and by
  Reports' period chips. Every chip carries its year ("This FY · 2026–27"), because Reports quietly defaults to
  LAST year when the current one is thin, and "Last FY" on its own put a total on screen for a year the reader
  had neither chosen nor been told. (FIX-10)
- **An empty period beside a non-empty file explains itself.** When the current fiscal year holds no gifts but
  history exists, the surface says so in one sentence and offers the last twelve months beside it, both opening
  their own rows. Finance did this first; Fundraising copies it rather than inventing a second answer. (B1, FIX-10)
- **A task is overdue only when its due date is strictly before today on the org calendar (`lib/taskDue.js`).**
  Run a task's `donorId` and `assignedTo` through `orgOwns`. (BUILD-46, BUILD-13)
- **Goal roll-ups are derived live and never stored, and children are not double-counted.** Every surface reads
  `fundraisingGoalsPortfolio` via `/fundraising/overview`, never flat `/fundraising/campaigns`. (BUILD-16, FIX 2026-07-19)
- **The org goal bar counts the Raised card's gifts.** On Fundraising, a `total_raised` goal with no campaign shows the
  same figure as "Raised · FY" (one query, `curRows`), paced over that year, and says so under the bar. A label that is
  only the amount is not shown as a name, and no pace badge rides a bar at $0. (FIX-34)
- **A beaten goal reads as a win.** The headline shows `rawPercent` and `goalHeadSub` reads "Goal met · $X over".
  Only the bar uses the capped `percent`. (FIX 2026-07-19)
- **Impact and ROI count attributable money only.** Never present total giving as "Steward raised", and an
  estimate always carries its assumption inline. (FIX 2026-07-28)
- **Every dashboard metric has a one-sentence definition in `shared/dashboards.js`, and the hover and PDF
  footnote use that one string.** Each dashboard is one parallel batch of reads. Its PDF equals the screen in cents. (BUILD-86 C.3)
- **Every number opens (FIX-2).** A figure is a `<Figure>` carrying the `source` it was computed from, and it
  opens the one drill-through panel (`MetricBreakdownPanel`) on the rows behind it, which foot to it to the cent.
  The value is an aggregate over the source's own rows query, never a second computation. (FIX-2 A)
- **Every other on-screen number is registered with its sentence in `shared/numberCensus.js`.**
  `build97-numbers` asserts the counts exactly. A new component or page goes in its scan list or is excluded
  with a reason. (BUILD-97, BUILD-98 P3)
- **Count "Gifts not yet thanked" only from the org's first import.** An imported file is history. (BUILD-86 C.3)
- **Reports aggregate in SQL, exclude soft-deleted donors, include `is_sample` rows and use the same period
  predicate as Fundraising.** Prove them against hand-computed literals (`report-truth`). (BUILD-02, BUILD-33 P1)
- **LYBUNT's and SYBUNT's amount is what each person gave in the last year they gave**, in the report's own
  years (`givingBetween.LAST_YEAR_SUM`): last year for LYBUNT, their own last year for SYBUNT, so nobody on
  SYBUNT reads $0. Home's annual goal and the board pack read a goal's portfolio sources, so an umbrella goal
  counts its children's gifts as its Fundraising card does. (LEDGER-1)
- **LYBUNT and SYBUNT live only in `reportBuntList`.** Retention on an empty prior year is null. A win rate
  is won/(won+lost), and open asks are never losses. (BUILD-33 P1, BUILD-46)
- **Read the fiscal year from the org (`orgPeriodBounds`/`orgReportYear`), never a hardcoded July.**
  The year label and the bounds must move together. (BUILD-86 B)
- **A custom-report field is a catalogue key and never SQL (`shared/reportBuilder.js`).** The standard reports
  call `REPORT_HANDLERS`, so saved and tab results are one computation. Totals are summed in the DB, and CSV
  goes only through `sendReportCsv`/`reportToCsv`. (BUILD-98 P3, BUILD-87 P4)
- **The builder's filters, columns and written words are three ways into the one saved definition (REPORTS-9).** A box
  is a rule: `shared/reportPanel.js` says which group a filter sits in, what control fits it, and how a check reads and
  writes the definition. Every filterable catalogue field is in exactly one group, and one without a group lands in
  More. In one list, any of these; between lists, all of these. A rule no box can show is a tag that opens the rule
  editor (`GroupEditor`), and nothing is ever dropped from a saved report. A report has at most 40 rules and 20
  columns, and says so in a sentence.
- **What she writes is read by ordinary code first (`shared/reportWords.js`, REPORTS-9).** It works with AI off. A part it
  can't read is said back in her words and never guessed, "not" included, and checking a box never rewrites her words. An
  amount or a date with a word before it that code can't read ("biggest gift topped $2,500", "first gift after 2020")
  is said back with that word, never read as what they gave in all or their last gift.
- **What code can't read goes to AI, and nothing AI says is taken on its word (`shared/reportAsk.js`,
  `server/reports/readSentence.js`, REPORTS-9).** GET `/report-builder/read` asks no model; the POST does, through the AI
  switch, and only for the parts left over. The model gets her sentence and the names of the fields, never a person, a
  number, or the org's cities, tags and funds. A piece it returns counts only when its words are in her sentence, its
  field is in the catalogue, its value is one of the org's own that she named, its numbers and dates are in her words, and
  its "not", "or", "over" and "under" are the ones she wrote. A clause is read whole or said back whole. Off, slow or
  broken, she gets what code read. A new kind of rule gets its check there before the model may return it.
- **What the box offers as she types is read whole by ordinary code (`client/src/lib/reportSuggest.js`, REPORTS-9).** So a
  suggestion means the same with AI off. A filter finishes her sentence; a ready-made start or a saved report opens.
- **The count, the dollars beside it, the table and the file are one statement (`runBuilderDef`).** The answer waits
  400 ms, cancels the read before it, and never shows beside filters it wasn't counted for. The number beside a choice
  (`server/reports/builderChoices.js`) is how many match that choice by itself, one read per group, and is not shown
  until known. (REPORTS-7, REPORTS-9)
- **"Gave between $500 and any" includes exactly $500; a saved "gave over $500" still does not.** (REPORTS-9)
- **A word about giving ("gave last year", "gave to a fund", "has an open pledge") is a catalogue field of type
  `when`, and its SQL is a rule in `shared/numbers/personWhen.js` (REPORTS-7).** "Last year" and "this year" are the
  org's fiscal years (`orgPeriodBounds`, `rbPeriods`), and "gave last year but not this year" is the same predicate as
  `reportBuntList` (`bunt.gaveBetween`). A `when` field is a rule only: never a column, a total or an order.
  `tests/reports7-same-count.test.js` keeps the written words, the boxes, the table and the report on one count in a
  July and a January org.
- **Reports opens on its own page: What do you want to see?, Your reports, Find a report beside Import old reports, then eight tabs (REPORTS-7, REPORTS-9).**
  The tabs are Start here, The big picture, Donors, Money in, Grants, Volunteers and members, Campaigns and board, and
  Dashboards, listed once in `REPORT_TABS` (`client/src/lib/reportsRail.js`). Every report is in exactly one tab and may
  also be in Start here (a fixed eight); a new report goes into one tab. Dashboards holds every dashboard, the board
  pack and past reports. The tab is in the address (`?list=`) as the open report is (`?report=`); every id a report
  ever arrived by (an old tab id, `std:<key>`, a saved id, `saved`) goes through `resolveReportId`. An open report has
  the page, with ‹ Reports back to its tab. Find a report (`findReports`) searches names and questions across every
  tab. No rail, no second list. The builder is a page of its own; a saved report opens on its answer and **Change in
  builder** opens it with every rule it had (REPORTS-9). (FIX-2 B, REPORTS-7)
- **A row's answer is the report's own figure, read from the stored answers (REPORTS-7).** `GET /reports/answers`
  (`server/reports/rowAnswers.js`) asks the report's own route in-process through `orgSummary.cached`, and reads all of
  them in one statement (`storedMany`). A row with no current answer shows nothing, never an old number; the worker
  fills it and the page reads again. Each answer says what it counts ("61 people", "$12,300", "3 due"), and a report
  with no single honest number has no entry in `ANSWERS`. A portfolio-scoped user gets no answers, and the wealth and
  saved-report rules are the same as opening the report.
- **Every report opens on its answer (REPORTS-8).** An open report reads ‹ Reports, its name and dates, one sentence,
  the chart if it has one, the table, and one next step. The sentence, chart and step come from one model,
  `GET /reports/open` (`server/reports/reportFile.js`), which asks the report's own route in-process as the person
  asking, so it has the screen's rows, permissions and privacy mode. Sentences are templates (`SENTENCES`), filled
  with the report's own figures or a figure source, each one opening its rows; no model writes them, and none names a
  cause the numbers don't show ("July is up $94,969, more than any other month", never "the gala worked"). A next step
  is a real list or person with a button, or nothing. A figure the sentence draws without its sign ("$235 less than")
  keeps the source's signed value (`abs`). Six reports have a sentence of their own; a new one adds an entry there.
- **A report's file is the page, finished (REPORTS-8).** Download is an .xlsx made by the server from the same model
  (`/reports/file.xlsx`, write-excel-file): Summary (org, report, dates, who made it and when, then the table, the
  total row last and bold, header frozen), the rows behind the totals (Every gift, person, pledge or monthly gift,
  adding up to Summary; past 50,000 rows the sheet says how many and where the rest are), and What this means. Money
  is a number with two decimals, a month is a date, a count is a number. Text is always a string cell, never a
  formula (`textCell`, the CSV's `FORMULA_START`). The file name is `<org> - <report> - <period>` with nothing a
  computer can't use. CSV stays one click away and unchanged. `tests/reports8-file-foots.test.js` reads the files back.
- **One report PDF renderer (REPORTS-8).** Print (`/reports/file.pdf`), a saved report's PDF and a scheduled report's
  attachment all draw through `server/reports/reportPdf.js`, in Steward's type (static Besley 400 and Jost 400/500
  cut from the app's own files into `server/assets/fonts/`, because the server deploy has no `client/` and a PDF
  can't carry a variable woff2), always light. The four-report `PDF_TWIN` button is gone: every report prints itself.
- **"The same point last year" is one window, `orgTime.samePointLastYear`, read through one source,
  `samePointLastYearSource` (server/reports/handlers.js).** The Board and the giving summary both call it, so they agree in cents.
  A running period is cut at today and compared day for day, and a finished one with the same dates a year earlier.
  Reports read the org's fiscal start month too (`reportYearBounds(year, mode, startMonth)`). (FIX-3 E)
- **A comparison of years counts the same days in every year, and says which (FIX-60).** The 3-year
  comparison and the annual report cut a running year at today and every earlier year to the same stretch
  through `orgTime.equalYearSpans` (samePointLastYear step by step, so a report's "same days last year" is the
  Board's to the day), and return `span.sentence` ("Jul 1 to Oct 30, each year"; across a Feb 29 it names the
  column that ends a day off). A finished year compares whole years. Every figure keeps its source, and the
  annual report's last-year figure is a `priorTotal` source of its own. `assertSurfacesAgree` holds the annual
  report's difference to the Board's. Four months against twelve once read "a change of -69%".
- **Results draw through `ReportTable` (ReportBuilder.jsx) and `reportFormat.js`.** Dates go through `shared/displayDate.js`,
  money is whole dollars unless it has cents, the totals row is the sum of the rows in integer cents, and a person row
  opens the person (`_pid` on builder rows, never a column). The CSV and PDF keep ISO dates and full values. (FIX-2 B)
- **Scheduled sends reserve a ledger row first (`digest_sends`, `saved_report_sends`) and release it on failure.**
  They ride the existing 5-minute tick, never a second scheduler. (BUILD-17, BUILD-98 P3)
- **A saved dashboard is tiles she picked, and a tile is a DECLARATION, never SQL (`shared/boardPack.js`).** One of
  three kinds, each already in the product: a `figure` (a `figureSources.js` source name), the one `chart`
  (`givingByMonth`), or a `list` (a standard or saved report, run through `savedReportFor`/`runSaved`). A kind,
  chart or source the registry does not hold is refused by `validateDashboard`. They live in the Dashboards group
  of the one rail, prefixed `sdash:`, beside the board pack and the tile picker: no second list, no new button. (REPORTS-3)
- **A dashboard's filters are authoritative and a tile's own params are the fallback.** `from`/`to`/`fund`/
  `campaign`/`owner` save with the dashboard and live in the URL. A filter a tile's source cannot honour is SAID on
  the tile (`ignoredFilterSentence`), never silently dropped under a heading that claims it was narrowed. (REPORTS-3)
- **ONE tile's failure costs that tile.** A source that cannot be read, a report that no longer exists, a chart
  that will not compute: each becomes a `missing` section where it sits and the rest of the dashboard still draws.
  It used to throw out of the composition and take the whole screen down. (REPORTS-3)
- **The board pack is ONE composition (`composeBoardPack`), and the PDF is drawn from it.** The screen and the
  paper read the same object, so a number cannot be one thing on one and another on the other. Its definitions are
  written in `shared/boardPack.js` for an ARBITRARY period and are deliberately NOT borrowed from
  `shared/dashboards.js`, whose sentences are written for the fiscal year: printing "since the first day of your
  fiscal year" over a quarter's number is the one thing the definitions page exists to prevent. (REPORTS-3)
- **A board pack goes to the org's own `board_pack_emails`, and the server refuses an address on file as a donor.**
  Staff and board, never donors. The schedule is one row per org, OFF until somebody turns it on, monthly or
  quarterly on a day between 1 and 28 (29 to 31 do not exist in every month), reporting on the last COMPLETE
  period through `orgPeriodBounds(org, period, -1)`. It reserves `board_pack_sends` before the first send and
  releases it when nothing was accepted, and rides the existing 5-minute tick. "Send a test to me" goes to the
  caller alone and reserves nothing. (REPORTS-3)
- **A scheduled report reaches named people as a PDF (REPORTS-6).** `server/reports/reportSchedules.js`: a saved or
  standard report, the board pack (monthly or quarterly) or the board deck, on the org's day (1 to 28) and hour, to the
  addresses an admin typed. The email's only link is Unsubscribe; the report is the attachment, drawn by the renderer
  Download PDF uses (`reportPdf.js`, or the pack's and deck's own). Staff mail (`report_schedule`), held by the Staff
  mail switch, the mail block and each address's Unsubscribe for that schedule. An address on file is refused unless
  the person is marked staff or board. `report_schedule_sends` is reserved first and names who it went to and who not.
- **"Do something with these N people" is one function (REPORTS-6).** `server/reports/reportPeople.js` `peopleOf` is the
  count, every action and a kept-in-step group's members (`groups.js` rule `report`). Rows that are gifts or funds act on
  the people behind them and the bar says so; a report with nobody behind it says so and offers nothing. Calls are
  POST /threads/plan; a mailing is a campaign draft, never sent.
- **Your dashboard reads each tile through its report's own route (REPORTS-6).** `server/reports/yourDashboard.js` asks
  `/reports/:key` or `/saved-reports/:id/run` in process as the viewer, so a tile is its report's number and a stored
  report is served only when nothing it reads has changed. An org with no saved reports opens Reports here.
- **The board deck is the Board view's numbers (REPORTS-6).** `server/reports/boardDeck.js` reads `computeDashboard("board")`;
  `assertSurfacesAgree`'s reports6 pass reads them back out of the PDF beside their own labels.
- **A figure still loading is a skeleton, never a 0; a read that failed is a dash.** Home's rail starts
  at `null`, not `||0`. (FIX-27)
- **A campaign has a page, and its list and page are on the census.** `CampaignsList.jsx` is in
  FIGURE_SOURCE_SCOPE, and `fix2-a-footing` runs that census. (FIX-27)

- **Every dated thing in Steward is on the Calendar.** A new kind of dated row joins `TYPES` in
  calendar.js in the same build, or it is not on the calendar (`tests/fix28-calendar-rule.test.js`).
  A person's own items (deadlines, steps, tasks, journey steps) go to her connected Google or Outlook
  calendar only when she turns it on (`push_dates`), one way, all-day, no attendees. (FIX-28)
- **The calendar reads; each item's own route writes.** `GET /calendar/items` never changes anything, and a
  drag is `shared/calendarMoves.js`'s request to the item's own route, so it is that route's one audit write;
  Undo is the same route with the old values through `offerUndo({ undoAction, message })`. Add a type to the
  calendar by adding its read to `calendar.js` and, if it can move, its route to `moveRequest`. (CAL-1)

- **A booked meeting changes the record, through `meetingEffects.js` only (FIX-33).** Next step = the meeting
  (an open step is taken over and given back on cancel or after the meeting is logged), a prep task the business
  day before, an after task on the day, timeline lines for booked / moved / cancelled, journey steps within three
  days moved to the business day after, and "Meeting set for 16 Oct" on the status line and drift rows. Moving or
  cancelling on either side (Steward or the synced calendar) goes through `applyMeeting` / `revertMeeting`.
  `meeting_effects` is the receipt and is in the merge's MERGE_REFS.

- **A report names a fiscal year one way: FY 2026–27 (SWEEP-5).** Server labels go through
  `reportYearLabel` (server/reports/handlers.js), client labels through `fyLabelFromEnd`; both read
  `shared/fiscalPeriod.js`. Never `FY${year}`.
- **A blank figure reads "None yet" and keeps its reason under it; a blank cell says what is missing
  ("No email", "Nobody", "No date"). "Not set" never reaches a report (SWEEP-5).**
- **A source that takes `measure` honours it.** `givers` with `measure: "sum"` is dollars; a figure that
  foots can still be the wrong measure, so a money figure is checked against its rows' dollars
  (reports4-foot §sweep5).
- **Reports' all-time total is the gifts source from 1900-01-01 to today**, the window Atlas's "ever"
  uses (`shared/askCatalog.js` all_time), on Top donors · Lifetime (SWEEP-5).

## Gotchas
- **A figure's params are the rows' params.** The client sends back exactly the `source` the server gave it; a new
  figure is a new source (or new params) in `figureSources.js`, never a number computed beside it. (FIX-2 A)
- **A deep link straight onto a report tab can crash on a first render that clicking in never hits.** Stale data
  after a switch has the wrong shape, which is why it is tagged `{key, d}`. Test the first render. (BUILD-98 P3, BUILD-02)
- **Wrapping `{fmtFull(` in a helper hides the figure from the number census.** Keep it inline at the render site. (BUILD-100)
- **Keep `/reports/:key` declared after `/reports/board*` in server.js.** Otherwise "board" matches as a key. (BUILD-02)
- **Logging a gift already opens a thread, so a walk that seeds gifts and then plans silently gets 409.**
  Check every write in a walk. (BUILD-85)
- **A test that steps the clock forward must land on a weekday.** Derive the expected count from the chosen
  date, or the weekend rule fails it on Fridays. (FIX 2026-09-18)
- **A RATIO source has no `measure` function.** `retention`, `giving-change` and `giving-difference` are computed
  from their two parts, so `sDef.measure(p)` throws on one. Ask `tileFigureKind` what kind of number a source
  makes. The default board pack is all sums and counts, so no server test saw this; the seeded dashboard's
  retention tile crashed the whole screen on the first browser open. (REPORTS-3)
- **A screen that swaps itself for a spinner while loading unmounts the control being typed in.** The saved
  dashboard returned a bare `<Spin/>` on every filter change, which destroyed the date input mid-keystroke: the
  filters could not be typed at all. Keep the header and filter bar mounted and dim only what is reloading. (REPORTS-3)
- **An uncompressed pdfkit PDF writes text as a KERNED array (`[<hex> -20 <hex>] TJ`), not as `(…) Tj`.** A reader
  that looks only for the second form returns nothing, and every "is this printed" assertion then passes
  vacuously. Assert the reader can tell two near-identical numbers apart before trusting anything it says, and
  pin a number to its own LABEL: "somewhere on the page" was satisfied by a coincidentally equal total elsewhere
  in the document and caught only one of six planted defects. (REPORTS-3)
- **An adapted donor carries `total`, not `total_giving` (`adaptDonor`, api.js).** Seed conversations with
  `TOUCH_TYPES` from `threadShape.js`, because invented touch keys are dropped silently. (BUILD-89)
## Every number opens (FIX-2 A)

Jonathan's rule from the 27 September walk: every number Steward shows is clickable, and clicking it opens the
rows that make it, the sentence that defines it, and a total that foots to the number on screen to the cent. A
number that cannot open does not ship.

- **The component.** `client/src/components/Figure.jsx`: `<Figure value kind label definition source blank
  blankShort variant>`, with `kind` one of money, count or percent and `variant` one of `tile` (a headline
  figure), `inline` (a number inside a sentence), `cell` (a row's figure) and `point` (a point on a chart, an SVG
  circle). Click, Enter or Space opens the panel. A figure without a source renders `data-no-source` and cannot
  open. A screen says how a person row opens that person once, through `FigureContext` (`openPerson`); the
  dashboards use the app's own `onNavigate("donors", {selectDonorId})`.
- **The one panel.** `MetricBreakdownPanel.jsx`. Given a `source`, it fetches the rows and shows the figure,
  its definition, the source's sentence ("Every gift dated Jul 1, 2026 to Sep 27, 2026."), the rows (50 a page,
  Previous/Next; a row naming a person opens that person) and the foot: the total of every row, which is the
  number on screen. A percentage shows its numerator's rows and its denominator's rows, each with its own total
  and paging, and the foot shows the arithmetic ("14 of 24" → 58%). A difference shows both halves. A blank shows
  the sentence saying what is missing and when it will appear, computed from the org's data (retention: the
  history floor and the prior-year cohort in `RETENTION_FLOOR`; the change on last year: a year after the first
  gift). Given `rows` instead, it is the older caller-supplied list Home's drill-downs use. There is no second panel.
- **The endpoint.** `GET /figures/:source/rows?<params>&page&pageSize` (server/reports/routes.js, by the dashboards).
  Tenant-scoped (the caller's org is the first argument of every source's query), read-only (a GET that writes
  nothing, proven by row counts), paginated (pageSize up to 200; the total is over every row, never the page), an
  unknown source is 404 and a malformed parameter is 400. Its shape: `{ key, params, measure, amountKind, label,
  sentence, value, cents, blank, blankShort, rows: [{ id, type, donorId, name, date, dateLabel, amount, detail }],
  page, pageSize, totalRows, parts? }`. `date` stays ISO for a machine; `dateLabel` is what a person reads.
- **One definition.** `figureSources.js` is a registry of named sources. A `sql` source is one SELECT; its value
  is SUM, COUNT or AVG over that SELECT and its rows page through the same SELECT, so the two cannot disagree. A
  `js` source (Drift among the top givers, the retention cohorts) aggregates the same array it pages. A `ratio`
  (a percentage) and a `difference` (the Board sentence) are computed from their two parts' values. The
  dashboards compute every metric through `figureValue`, and `composeActivityReport` (the Week in Review email,
  `/reports/activity`) reads the same activity sources as the People dashboard's This week.
- **The in-scope list.** `FIGURE_SOURCE_SCOPE` in `scripts/ci/build97-number-census.js`: the screens where every
  figure must carry a source. It starts with `components/Dashboards.jsx`; other screens join it in the commit
  that converts them to `<Figure>`.
- **Guard one, the census.** On an in-scope screen, a `<Figure>` written without `source=`, or a number drawn any
  other way (any site the census patterns find), fails `build97-numbers` §6 by file and line. Proven by planting
  both in a synthetic screen.
- **Guard two, the footing.** `tests/fix2-a-footing.test.js` builds an org with known gifts across this year and
  last, fetches the rows behind EVERY figure on all four dashboards (every page) and checks each foots in cents; a
  percentage through its numerator and denominator, a blank through its sentence. Proven by moving a figure one
  cent, one count and one point.
- **The dashboards live INSIDE Reports (NAV-1, 2026-09-30).** "Dashboards" and "Reports" were two
  nav items sharing one glyph and one question. The four dashboards are now the FIRST group of the
  Reports rail (`RAIL_GROUPS[0]`, id `dashboards`, ids prefixed `dash:`), filled from the server's
  own `GET /dashboards` list exactly as the saved group is filled from `/saved-reports`, so the
  rail cannot drift from what exists. `Dashboards.jsx` draws no rail of its own when it is given a
  `dashKey` — two left rails side by side is the scanning problem NAV-1 set out to fix — and is
  unchanged otherwise. **Nothing is deleted and every way in still lands**: `navigateTo("board")`
  is kept as a synonym that opens Reports on the board dashboard, `/dashboards` redirects to
  `/dashboard?report=dash:board` (main.jsx, the one mechanism the weekly email's link already
  used), and `tests/smoke-walk.test.js` opens the dashboards from inside Reports on every run, so
  folding them in did not quietly stop walking them.
- **The dashboards.** Each answers its question in a sentence at the top, whose numbers are figures too (Board:
  "We are $X ahead of this time last year.", its $X the two tiles' difference in cents). Board has the fiscal
  year month by month, this year in emerald against last year in brass, each point opening its gifts; retention
  with its cohort; designation as Restricted and Unrestricted with their funds. Dates through
  `shared/displayDate.js`; the PDF prints the sentence and no ISO date.

## Where the code is
- `client/src/lib/homeLayout.js` — section registry and merge · `shared/homeNote.js` — the Home note and its sentences
- `client/src/components/Dashboard.jsx` — Home and board render, Thread rows, `OneLineEmpty`, `goalHeadSub`
- `shared/threadShape.js` · `shared/threadRank.js` — step defaults and extraction · queue ranking
- `shared/dashboards.js` · `shared/numberCensus.js` — definitions for dashboard metrics · for every other screen
- `figureSources.js` · `client/src/components/Figure.jsx` · `MetricBreakdownPanel.jsx` — every number opens (FIX-2 A)
- `shared/reportBuilder.js` — custom-report catalogue and `STANDARD_REPORTS`
- `client/src/lib/reportsRail.js` · `client/src/lib/reportFormat.js` — the one rail and its resolver · how a report cell reads
- server.js `REPORT_HANDLERS`, `reportToCsv`, `sendReportCsv`, `reportBuntList`, `parseReportParams`
- `drift.js` + server.js `computeDriftForDonors` — Drift · `orgTime.js` — `orgPeriodBounds`, `orgReportYear`
- `shared/boardPack.js` — the pack's sections, the tile kinds, the schedule rules · server/reports/helpers.js
  `composeBoardPack`, server/reports/boardPack.js `renderBoardPackPdf`/`runBoardPackScheduleForOrg` · `client/src/components/SavedDashboards.jsx`

---

The sections below were moved verbatim from the old CLAUDE.md. Build entries they cite live in `docs/history/` (one file per brief).

## Database tables (moved from the old "Database — key tables and columns")

### Retention & stewardship (goals, impact metrics, milestone detection)
The system behind the pivot's staff-facing retention engine (see "Strategic pivot" at top) — notices patterns in donor data and drafts or suggests, a human always reviews and sends. No donor-facing surface, no donor login.

- `fundraising_goals` — id, org_id, period_start, period_end, goal_type (`lapsed_recovery`|`total_raised`), goal_amount, label, created_at. Only one goal is "active" at a time: `GET /goals/active` picks the most recently created row whose period contains today — creating a new overlapping goal replaces the prior one with no delete/deactivate step needed. `lapsed_recovery` progress is reconstructed live from gift history (a gift counts if it's a donor's most recent gift in the period AND followed a >365-day gap since their prior gift), not from a stage-history table. `POST /goals` is `checkWriteAccess`-gated.
- `impact_metrics` — id, org_id, name, dollar_threshold, outcome_template, active, created_at. Org-configured "at this cumulative giving amount, here's what it funded" copy — `dollar_threshold` doubles as cost-per-unit-of-impact used to compute `{n}` in the template (threshold=300 + donor total=1200 → n=4). Settings.jsx has a manager panel mirroring the Custom Fields UI pattern. `POST`/`PUT /impact-metrics/:id` are `checkWriteAccess`-gated.
- `milestone_drafts` — id, org_id, donor_id, sequence_enrollment_id, milestone_key, subject, body, status (`pending_review`|`dismissed`|`sent`), created_at, reviewed_by, sent_at. AI-drafted milestone/anniversary emails land here for staff review — deliberately never auto-sent. `MILESTONE_THRESHOLDS = [10000, 5000, 2500, 1000, 500]` (fixed checkpoints, separate from `impact_metrics` which is org-configured content for what to SAY, not when to fire) plus giving anniversaries (6-month, then yearly) detected in `computeMilestoneCandidates()`. `milestoneKey` (e.g. `threshold_1000`, `anniversary_year_3`) lets `autoEnroll()` tell a genuinely new milestone apart from one already handled, without a separate tracking table. `ensureMilestoneSequences()` lazily provisions one `trigger='milestone'` sequence per org that has configured ≥1 active `impact_metrics` row — content is generated per-donor by `generateMilestoneDraft()`, not from `sequence_steps.body` like other trigger types. Routes: `GET /milestone-drafts`, edit/dismiss/send under `/milestone-drafts/:id`.
- `note_reminders` — id, org_id, donor_id, sequence_enrollment_id, milestone_key, talking_points (JSONB), status (`pending`|`sent`|`dismissed`), created_at, sent_at, sent_by. Non-AI-drafted sibling of `milestone_drafts` — major milestones/anniversaries get a "write a personal note" nudge with real, computed talking points (`computeNoteTalkingPoints()`) instead of a drafted email. No note content is ever generated or stored — `talking_points` are reference facts only. `POST /note-reminders/:id/send` marks it sent and logs a `stewardship` interaction confirming a note went out (never writes the note's actual content); `POST /note-reminders/:id/dismiss`.
- `metric_snapshots` — id, org_id, metric_key, value, snapshot_date, created_at. UNIQUE(org_id, metric_key, snapshot_date) — re-snapshotting the same day updates in place. **`POST /metrics/reset-baselines`** (requireAuth + requireAdmin, org-scoped, BUILD-06 Phase E) wipes the org's own snapshot history and re-snapshots today from live data — the fix for post-purge baseline pollution (trends comparing real data against snapshots of deleted test donors); run against the prod demo org 2026-07-17. Generic daily history store shared by `stewardship_debt`/`first_touch_delay` and any future metric of the same shape (see "Product design patterns" below), rather than a bespoke table per metric. `GET /metrics/stewardship-summary` computes both metrics live on every call (never served stale-only) and persists today's snapshot as a side effect, on top of a periodic background snapshot job.

## Board Reports
- `board_reports` table: id, org_id, quarter, year, generated_at, generated_by, generated_by_name, metrics (TEXT/JSON), pdf_data (TEXT/base64)
- `GET /reports/board` — list past reports (no pdf_data in response)
- `GET /reports/board/:id/pdf` — stream stored PDF back as binary (requireAuth + org scoped)
- `POST /reports/board` — generate report: pulls live Finance/Donor/Grant/Comms/Task data, calls claude-sonnet-4-6 for 3-para executive summary, builds 5-page PDF via pdfkit (bufferPages: true), saves pdf_data as base64, returns PDF binary
- pdfkit installed: `pdfkit ^0.18.0` in package.json
- Board.jsx subtabs: "members" | "reports"; raw fetch() for binary PDF download (not apiFetch)
- **`GET /donors/:id/impact-summary/pdf`** (requireAuth) — one-page printable/mailable per-donor PDF: cumulative giving, milestones reached, org-configured impact translations from `impact_metrics`. Reuses the same pdfkit pattern as `/reports/board` (buffer-to-Promise, page-footer loop) rather than a new rendering system.
- **pdfkit footer bug, fixed in both routes**: footer text drawn at `y = page.height - 28` sits below pdfkit's default `maxY` (page.height − bottom margin), which silently auto-triggers a page break on each footer `.text()` call — the Impact Summary PDF was spilling onto 3 pages instead of 1, found via a live download test against the demo account (`fac46d4`), then the identical latent bug was proactively fixed in the older Board Report PDF too (`6159672`). Fix: pass an explicit `height` option on the footer `.text()` calls so pdfkit doesn't treat it as overflow.

## The two scores (ENGAGE-1)

- Engagement and generosity are computed only by `engagement.js` from the weights in
  `shared/engagementWeights.js`, stored in `donor_scores`, and recomputed on the six-hour tick and a
  few seconds after any write to a person, gift, conversation, event, shift or meeting.
- A score's parts always add to the score (largest remainder), and each part opens the rows it
  counted (`donor-engagement-part`, `donor-generosity-part`). Change a weight and its sentence together.
- Never from wealth or capacity data. No "hot" labels: a number, Close / Warm / Distant, and the reason.
- "Asked this year" means an `ask`/`solicitation` interaction, or a proposal opened or moved, since 1 January.
- **Things that need a person open a step through two seams.** `openCareThread(orgId, donorId, {label,
  dueInDays, path})` for a person (a lapsed membership, a missed shift, a won auction item not paid after
  two days), owned by the person's owner; `openAdminTask(orgId, {title})` for the office (a peer-to-peer
  page awaiting approval, an import's new duplicates, a giving source gone quiet), one open task per title.
  Both only write a row. The calendar shows memberships ending, auctions closing and campaign and page end
  dates, and a journey step or deadline that opened a Thread step shows once, not twice. (WIRE-1)

## REPORTS-4 · a report's numbers are its sources' numbers (2026-10-07)

- A report never states a number it computed itself. It names each figure's source in `reportFigures`
  (server/reports/handlers.js), which returns the value, the source and the sentence, and the screen draws a `<Figure>` from it.
- Footing has ONE rule, `figureSources.footCheck`: a sum to the cent, a count to the row, a mean as total over count,
  a median as the middle row, a percentage through its two halves. `tests/reports4-foot.test.js` walks every
  figure a report response carries (any `source`, any `figures` map, and the `*Source` / `*_source` fields) and
  checks it foots AND is the number on screen. A new report figure is covered the day it carries a source.
- Every figure's rows can leave the drawer as a CSV or a static Group (`KeepRows` in MetricBreakdownPanel.jsx).
- Every tile and inline figure has a "?" (`FigureWhy` in Figure.jsx). Table cells do not; their drawer opens on the
  sentence.
- Still bare, with their builds, in `docs/reports-4/figures.md`.


## THREAD-3 · what opens a step on its own (2026-10-07)

- **A donor's email that needs a reply.** Only mail logged from a connected mailbox, from a person on file, of kind
  `personal` (`mailKind` in shared/mailboxLog.js), from the last 14 days, with no reply one business day after it
  arrived. A reply is an outbound email, or a call, meeting or email logged by a person, written after the email and dated
  on or after its day (imported history written today is not a reply). One step per person; a task when a step is open.
  `mail_reply_steps` claims each email once.
- **An event's no-shows are one task per event**, never one per person (`openNoShowTask`, unique on `tasks.event_id`),
  with a "Missed you at" draft per person with an email in Drafts. Nothing is sent.
- **The calendar never shows one entry per plan.** Monthly gifts are one line a day from Stripe's `current_period_end`
  forward; a plan with no date is left off, never guessed. Failed charges and cards expiring this month show one by one.
- **No history yet is not cold.** A person with no conversation, note or meeting on file (gift lines do not count)
  reads "No history yet" on the profile, never "Engagement 0, Distant", and Home's "no recent contact" list skips
  them. `NOT_HISTORY_TYPES` in server/shared/crmCommon.js is the one list of interaction types that are not history. (IMPORT-2)
- **Calls to make skips no phone calls**, as well as deceased, do not contact and anonymous. It does NOT skip do not solicit: every row is a thank-you call, and thanking is not asking. Asking lists, appeals, Drift's re-engagement asks and the asking starters still leave do not solicit out (`solicitableSql`). (IMPORT-2, corrected by FIX-35)

## LIVE-1 · what an import told us, and what Steward learned (2026-10-12)

- A readout (`readout.js`, table `readouts`) is written when an import is recorded, a giving-source read
  finishes or a QuickBooks read is saved. Lines: came back, biggest ever, more than last year, new donors
  and new above the median, recurring started and stopped, now late for their own rhythm, crossed into a
  group, data problems. A line with a zero is not written. Each count is a `readout-line` figure that opens
  exactly its people; each line has a one-sentence Why naming the rows and the rule; each has one action.
- Lines about gifts read the person's whole history, including older gifts the same file brought, and
  only gifts dated in the last 90 days count as news. "Now late" never names someone new in that file.
- An action makes the real thing: tasks for today (thank personally, call, add to calls), thank-you
  drafts (only for gifts from the last 30 days: FIX-36's rule holds behind every button), or it opens the
  group or Data health. Nothing reaches a donor.
- Three dismissals of a kind in a row, with nothing done about it in between, move it to the bottom and
  the page says why; "Put it back" restores it. What worked counts gifts within 60 days after an action
  and says "gave after", never "because".
- The newest readout of the last 7 days is one row on the Thread (the stopped-card row's shape, no Done);
  the morning email has "What yesterday told us"; the Agent's context and Ask read the same rows.

## RECONCILE-1 · an old report is checked, never trusted or added in (2026-10-15)

- `reconcile.js` is the one check of an imported report against Steward. It reads only through
  figureSources, so each Steward figure it shows is a source that opens and foots.
- A reason for a difference is said only when it is computed from rows; whatever is left over is
  "Steward can't tell why", with the rows on each side. Never a guess, never the AI.
- A year a file calls fiscal is the organization's own (`oldReports.js` `yearSpan`); a plain year is January to December. The days shown are the days saved (FIX-243).
- An old report stands in for a comparison (giving summary, Board, board pack, Goals) only after
  "Use as last year's total" (`old_report_baselines`). Shown beside Steward's number, it needs no click.
- No step of the check, and no fix-it, writes a gift. Adding a missing person writes a person.
- Checkable kinds and the reason for each that is not are `CHECKABLE` / `NOT_CHECKABLE` in reconcile.js.


## HOME-3 · greeting first, then one move at a time (2026-10-28)

- Nothing renders above Home's greeting except the trial banner: org and greeting, the date, Ask, then Your moves (HOME-5 took the pace sentence out). On a phone: greeting, tabs, the card, then Today.
- ~~Pace is said once, in the greeting~~ (superseded by HOME-5: Home says no pace). The insights engine has no pace card.
- ~~Home's moves are the four-tab deck.~~ (HOME-7: Home leads with this week's five; the deck is its See all.) The deck is `insights.js buildDeck`: Keep (year-end, pledges, sponsors, lapsing), Grow (second gift, moving up), Major, Planned. One person, one move (the highest-value one; Planned never outranks money); the rest are "also" lines. Planned counts people.
- A move's button makes a task dated for its window (kind write, call or meeting) with the line and the ask in its notes, and records Done. Home never sends.
- Sentences treat one giver's gifts on one day as one gift (`giftDays`). Planned excludes organisations, foundations, companies and funds.

## HOME-4 · the rail, the bottom and setup (2026-10-28)

- The rail draws once, whole: its reads are `lib/homeReads.js RAIL_READS`, asked for in their own bundle at the same moment as the deck's, and nothing in the rail starts a read after Home's first paint (perf-app checks it). Until then `HomeRailSkeleton` holds its shape.
- Today is one card that never shows a zero ("Nothing due today." when nothing is); Calls to make shows three then "See all N", named by what it holds; To confirm is one line. On a wide screen the rail is sticky; the app root uses `overflow-x: clip`, never `hidden`, or sticky breaks.
- Under the deck: one row of chips (`MoveChips`), each hidden at zero. The Thread draws on Home only when it has rows. ~~Home has no Drift section~~ (HOME-7: Drift is a tab of Home's panel and a card in its bottom row, reading `driftPeople.js`): `insights.js withDrift` puts every person GET /drift lists (early signs too) into the deck, and the Drift chip opens Drift on the Donors page.
- Setup: `HomeSetup.jsx setupStage` places it: "first" (under Ask) for a new org, "rail" mid-way or after "I'll finish later", nothing when done or dismissed.
- Home reads `/insights?view=deck` (the deck, no cards); panels read the cards when they open.


## HOME-6 · one grid, and every name and number opens (2026-11-05)

- Home's layout is `home/homeGrid.js`: work and rail 7 : 3 from 1100 px, one spacing scale
  (8 · 12 · 16 · 24 · 32 · 40), one card radius and padding. A new Home card uses `.home-card`.
- Home's figures are whole dollars (`fmtWhole`); cents only on a single gift.
- The moves tiles are one row of equal widths, two by two in a narrow column, never three and one.
- A name on Home opens the profile. A count on Home opens a list of exactly that many.
- The drifting list reads Drift's own list through the deck (`server/insights/driftPeople.js`);
  no second rule for who is drifting. Each row leads with the usual gift (what is at stake, and
  what the list is sorted by), the last gift under it; an early sign is never called "at risk" (FIX-10).
- The setup steps are folded by default, remembered per person (reverses POLISH-4).
- The automatic email setting is in Settings only; there is no top-bar pill.

## EVENTS-3 · an event counts the way the guest list does (2026-11-01)

- An event's figures count **parties**, grouped by `COALESCE(household_id, donor id)` (a walk-in with no record by
  its own guest row), with the **people** beside each: "172 came · 252 people". Where a sentence uses one number it
  is parties ("95 came to the Finding Joy Dinner and didn't give"). Decided in FIX-60; this supersedes FIX-58/59's
  "each person once" below, whose sums still hold, in parties.
- One home: `shared/numbers/events.js` `eventFigures(query, orgId, { ids, from, to, asOf })`. Each list has a rule for
  the party and for each person under it (invited, registered, came, came and gave, came without a gift, said yes,
  declined, no reply, gave, gave without coming, gave without being invited). The guest predicates (EVENT_CAME,
  EVENT_REGISTERED, ...) and EVENT_GIFT_MATCH live there; figureSources re-exports them. The event page, After the
  event, `/events/:id/rows`, the Events list and single-event reads, the check-in door, Home's Grow and its week's
  event, Fundraising's lead card (`eventStory`), Ask and the `event-*` / `events-year-*` sources read it. Money is
  `numbers.eventsRaised`, unchanged.
- A figure opens one row per party, named the way the household reads ("Kim and Robby King"), its people under it,
  each a link; a party of one reads as that person. Grow makes one move per party.
- After the event is one tile look (the white figure tiles), every tile a `<Figure>` with a source; First-time givers
  (`event-first-time`) and Sponsors (`event-sponsors`) open their rows. Check-in: the door search is the page, the full
  list folds under it ("Show all 195 guests").
- The import reader's Import button leads with the people it will write and says the list's own count beside it
  ("558 people, 443 on the list"): a couple's row is one entry on her list and two people in Steward.

## IMPORT-5 · the guests who came and didn't give (2026-10-29)

- Who came and gave, who came and didn't, and who was invited and didn't come are one answer: `numbers.eventGuests`
  (predicate `figureSources.EVENT_GUEST_GAVE`, source `event-guests`). A guest gave when a gift (the event's own gift
  match) or a pledge is tied to the event for them or anyone in their household. The event page, Home and Ask read it.
- Home: each guest who came to an event in the last 120 days and didn't give is a Grow move ("Came to the {event} on
  {date} and didn't give. Thank them for coming."), no ask on the first touch, the action a thank-you-for-coming task
  with the note drafted. One person, one move (otherwise an "also" line). "See all N" opens the event page. Grow draws
  150 cards by dollars, so $0 thank-yous can sit past the cap, still counted on the tab.

## FIX-59 · an event's list adds up (2026-10-29)

- An event's list, each person once (FIX-58 + FIX-59, Jonathan 29 Oct): Invited is everyone on the list; Registered is
  each person who said yes or came (never a party size, never someone only invited or who declined); Declined said no;
  No reply = Invited − Registered − Declined. Came = Came, gave + Came, didn't give; "Said yes, didn't come" (once the day
  has passed) = Registered − Came. Gave is household-aware (FIX-58): Gave = Came, gave + Gave, didn't come. The
  predicates live once in figureSources (EVENT_INVITED, EVENT_REGISTERED, EVENT_DECLINED, EVENT_NO_REPLY, EVENT_CAME);
  `numbers.eventGuests` and `eventStory` read them, and the event page, its rows, the Events list, the check-in door,
  Fundraising's lead card, Home's Grow moves and Ask read those. `assertSurfacesAgree` checks every figure and the four
  sums.
- Came (and the door's "in") is marked attending OR checked in at the door; an undo at the door takes them out of Came.
  A walk-in row with no person record is a guest; a deleted person is nobody.
- A guest's Gift on the event page is what they gave for the event or pledged at it (`event-gave` per person), never
  `gift_amount` typed on the row. A table seated over its size says "13 seated at 10 seats, 3 over".
- Grow leads with second gifts (FIX-59): second gifts, then came-didn't-give, then the rest, by dollars inside
  each (`insights.js byGrow`); the tab reads "85 second gifts · 112 more". The 150-card cap now cuts from the
  rest, never a second gift first.

## FIX-58 · an event counts people once (2026-10-29)

- Registered is each person who said they were coming or came (status registered, confirmed, attended, no_show),
  once: never a party size and never a declined or merely invited row (`figureSources.EVENT_REGISTERED`, source
  `event-registered`). "Registered 263" on the dinner was 233 party places for 165 guests plus 30 who declined. The
  event page, its story, the Events card and the attendance sentence read it.
- Gave is each person with their own gift or pledge for the event, and each guest who came whose household gave
  (`event-gave`; `came=yes|no` splits it). So Came = came and gave + came and didn't, and Gave = came and gave + gave
  and didn't come; the story says so in one sentence (`numbers.eventStory` `addsUp`), and the truth check holds both.

## Counts (COUNTS-1)

- Every count on a screen comes from the same query or shared function as the list it labels. A badge is
  the count of the list it opens; a deliberate subset says so in its label or tooltip, and the page shows
  the same number.
- The Tasks badge is GET /tasks/counts?scope=mine, today + overdue ("due today or overdue"), re-read after
  every write (`client/src/lib/taskBadge.js`); the Tasks page shows the same line.
- A profile, its tab counts and Engagement re-read after any write that touches the person
  (`client/src/lib/profileRefresh.js`, fed by api.js `onWrite` with the write's path).
- Lapsed is 12 to 24 months; Lost is over 24 months (`lapseRule.LOST_MONTHS`, `shared/numbers/lapse.js`
  `lostSql`). Re-engage's Lost & Found tab and the "Lost: over 24 months" report count the same people.
- The truth check's `counts` pass (`tests/lib/countsKey.js`, `tests/lib/counts1Item3.js`) holds these.

## TRUTH-2 · one count per label, and donor-facing money is read when it is used (2026-11-05)

- **A donor count** (Fundraising, the Giving summary, the Board, a campaign) is the people with a gift above
  $0 dated in the span, not erased: `shared/numbers/money.js` `GIVERS`. A $0 row or a refund makes nobody a
  donor (Walk A: one person whose only row was $0 made Fundraising 363 and the Giving summary 362).
- **LYBUNT / SYBUNT** have one rule, `shared/numbers/bunt.js` (a gift above $0, hard credit, not erased,
  not sample): the report's header (figure source `bunt`), its rows, the group page, the Groups starters
  (`shared/numbers/starterCounts.js`) all read it. The report's header money is its rows' money; there is no
  row cap on the report.
- **A gift refunded in full is not "gave last year", and not "gave this year"** (Jonathan, 15 Dec 2026; LYBUNT-1). Every
  form of the rule in `bunt.js` reads `GIFT` or its part `KEPT`, never `amount > 0`. A gift part refunded is still given.
- **A figure in a draft to a donor** (milestone thank-you, note talking points, check-in, merge fields) is
  read from `shared/numbers/draftFigures.js` when the draft is made, never `donors.total_giving`. A stored
  draft is checked again at Send (`server/drafts/figureCheck.js`): a giving figure that is not the person's
  amount today, or a total that is not their lifetime or this year's giving, refuses the send with the
  figure named.
- The truth check (`tests/lib/surfacesAgree.js`, pass `bunt`) holds the donor count, LYBUNT and SYBUNT
  against the key.

## TRUTH-5 · amounts mean what their label says (2026-11-09)

- **A period question gets period amounts.** Every list of people an answer names reads each amount from
  `shared/numbers/periodAmounts.js` for the question's window (Ask's people, Atlas's list); Lifetime, when shown,
  is labeled "Lifetime". "How Steward read this" is `readWords(plan words, window)`, never written by hand. The
  rows are parts of the window's whole (`periodWhole` on the answer); `tests/truth5-amounts.test.js` §1 holds it.
- **A giving unit is a household; "gives through" is an affiliation.** LYBUNT/SYBUNT units join `household_id`
  (or the household whose primary record the person is) and `households.js UNIT_LINK_TYPES` (spouse, partner,
  household). Owner and Works at (`CONNECTED_LINK_TYPES`) never add money into another row: they are listed as
  `connected`, each person's own amount on their own row.
- **An organization's Through list is soft credit** on its own gifts (`shared/numbers/softThrough.js`), never the
  linked people's lifetimes.
- **A person's gift count is `giftCount.js DONOR_GIFT_COUNT`** everywhere it shows (Directory column, sort, filter,
  export, profile, Top donors). The stored rollup (`donors.gift_count`, an import's count plus later gifts) is not
  shown as a count.
- **LYBUNT, Lapsed and Lost each name one population** (`shared/lapseWords.js`: last fiscal year not this one; 12 to
  24 months; over 24 months), defined on hover wherever the word shows.
- **Fundraising Overview takes `period=this_fy|last_fy|custom`** (`server/reports/overviewPeriod.js`) and foots to
  Reports' Giving summary for the same days.
- **A pledge's schedule** is `shared/numbers/pledgeSchedule.js`: a pledge with no installments is one installment of
  its amount; payments are applied oldest first and each names the installment it paid.

## ASKS-1 · the street is a field wherever the address is (2026-11-10)

- People reports, the Donors list's columns and the donors CSV each offer Street address, Address line 2 and Full mailing address beside City, State and ZIP. The full address is written one way, `shared/mailingAddress.js` (SQL for the report builder, JS for the list and the CSV): street and line 2, then "City, ST ZIP" on a second line. A report cell keeps the line break; the one-line Donors list shows it as " · ".

## REPORTS-SPEED-1 · Stored report answers name what they read (2026-11-10)

- Retention, Annual and SYBUNT's common asks are stored per org (`server/reports/storedReports.js`); filtered,
  custom-range, older-year and CSV asks compute live.
- A stored answer may name the tables it reads (`orgSummary.cached(name, { reads })`, `org_summary.deps`); only
  a change row from one of them makes it stale. Without `reads` it depends on every watched table, as before.
- `donors.people` is the change row for a donor change that matters to a report: any column except the
  background-rewritten ones in `storedReports.PEOPLE_EXCEPT`. A column added to donors counts by default. A
  report that starts reading one of the excepted columns must take it out of that list.
- A new report joining the store: capture the SQL it sends (every table it reads goes in its list), add it to
  `KEYS`, and extend `tests/reports-speed1-stored.test.js` §1 and §2 to it.

## REPORTS-SPEED-2 · a report reads in few passes and shares a third of the pool (2026-11-12)

- **A report's statements take a place in the report lane** (`server/shared/reportLane.js`): a third of
  `DB_POOL_MAX` per process, shared by every report being read. `/reports/:key` and the saved-report run, CSV
  and PDF mount it ahead of `requireAuth`, so everything those requests send counts. A new report route mounts
  it too. Fan out inside a report freely (`Promise.all`); the lane, not the report, decides how many run.
- **Never hold a client across a report's JS work** (`withClient`, a transaction): it is outside the lane and
  shows in `/health` `pool.reportLane.heldPeak`. `tests/reports-speed2.test.js` §2 fails on it.
- **A report that runs past its limit answers 503** with "This report took too long to run. Try a smaller date
  range, or try again in a minute." (the lane sets the scope's sentence; `requestLimits.tooLong(sc)`), never a 500.
- **One pass over the gifts, not one per year.** Year-over-year's figures come from `byYear.orgYearsSql`: the
  org's money rows read once in person order off `gifts_person_counts`, one FILTER set per span. A report that
  needs a figure per year adds a span, not a statement. The drawer's rows stay `donorKindsSql`.
- **Not a cache.** Nothing here stores an answer; every number is computed on the read, as before.

## SPEED-4 · stored reports are current a moment after a gift (2026-11-27)

- **Each stored report names its own tables** (`storedReports.depsFor`, `DEPS_OF`): Three-year and Year over year
  joined Retention, Annual and SYBUNT in the store, and Giving summary's stored answer names its tables too (before,
  every logged call threw it away). A report joining the store: capture its SQL over each of its asks, give it its
  own list, and extend `tests/reports-speed1-stored.test.js` §1 and `tests/reports-speed2.test.js` §3.
- **Two refreshes, split by kind.** Answers that name their tables are recomputed by one folded job per org,
  `storedReportsRefresh` (`server/reports/storedRefresh.js`), queued at once when the relay moves the org's
  `gift.recorded` or `donor.changed` events (`outbox.onRelayed`), two at a time, quickest first, skipping any a read
  already stored fresh. Everything else stays with `orgSummaryRefresh`, 2 s later, which no longer touches named
  answers; `scheduleRefresh` asks for both, so a door with no event is covered. Inside a transaction it is asked for after the commit (FIX-233).
- **Work for a whole org is never a `handler:` job per event.** An import or a form fixture writes a `gift.recorded` per
  gift (2,125 in one suite), each handler job is one more row the queue must claim, and every write in a suite waits
  for `handler:` jobs to finish (`tests/lib/drainQueue.js`). As a handler the refresh made import9 take 42 s, not 7,
  and import8, import9 and integrity1 pass their 300 s deadline in CI. Use `outbox.onRelayed` and one folded job.
- **Nothing stale is ever served.** A read that arrives before the refresh lands computes the answer itself, as before.
- **The report lane is a third of the pool, rounded**: 3 of the web's 10, 2 of the worker's 5 (it was 1).
- **The load test judges a p95 only from 20 calls.** Each report has a fixed share of the reports turn (30 or more a
  run); under 20 calls a route is "too few to judge"; the table shows n beside p95 and how many came from the store.

## ASKS-2 · asks, card dates and look-alike review rows (2026-11-12)

- **A step up is never more than 1.5 × the anchor.** The step starts from the natural ask of the anchor, never from a rung the anchor was rounded up to (`smartAmounts.stepUpCents`). The profile, Home, Insights and the screening step all read it.
- **A button never names a day gone.** A card action's date is computed from the day the answer is built for (`server/insights/taskSpread.js`); after its day, tasks are due from today, spread like ATLAS-7's first calls.
- **Insights' stored answer carries the engine's version** (`insightsData.js` ENGINE). Bump it when `computeInsights` says something different for the same rows, or the day's answer built on the old code stays "fresh" after a deploy.
- **Look-alike "may not be gifts" rows are decided as a group, never automatically.** The group is the reason plus the memo's pattern (`shared/numbers/notGiftGroups.js`); a group click does exactly the row's own decision (`server/insights/reviewDecide.js`) to rows it re-checks are in the group, previews the change live, and has one Undo.
- **A group's decision is one transaction, its Undo header included (FIX-209).** `decideMany`/`undoMany` in `reviewDecide.js`: up to 2,000 rows in a
  fixed number of statements, and one row is the same function. Nothing that belongs to the decision (totals, roles, `writeEffects.begin`) is
  written after it; only `afterChange` is. A row that can't go is left with a sentence, never a throw in the middle.
- **A press on many rows keeps its Undo when it stops partway (FIX-209).** Two ways, picked by the work: all or nothing, with `writeEffects.begin`
  inside the transaction (groups, planned calls, client marks); or each item whole, with the header first and what it had saved before it
  changes (`writeEffects.saveBefore`: many tasks; thank-yous carry the batch on the draft). Never an Undo that exists only in the answer.
  An Undo reads the server's copy, changes only what still says what the press set, and says how many it left.

## POLISH-14 · all time, so far, and a backlog at real size (2026-11-27)

- **Finance and Donors name the money between them (FIX-63).** Finance keeps an erased person's gifts (the books do);
  Donors has no row for them. `allGifts.js` `erased` is that amount, said on both screens, and it opens its rows
  (`gifts-erased`, no names). Atlas's lifetime is Finance's figure.
- **All time is every gift on file dated to today, or with no date** (`shared/numbers/allGifts.js`). Reports' All
  time (Top donors, the `gifts-all` source) and Finance's gifts on file (the empty-ledger line) read it; a gift dated
  after today counts from its day, as every span reads it. Finance's Posted + Waiting + History keep every money row
  (a fund card and its rows foot on that), so they differ from All time only by a dated-ahead gift with no schedule,
  which no writer makes (TRUTH-6 schedules them). A
  gift with no date is in All time, in Lifetime and in Finance's Waiting to post (it cannot post without a date), and
  in no year's total; each figure's sentence says so (`undatedWords`). Atlas's "all time" is still a date span
  (1900 to today) and leaves undated gifts out: the next brief's to decide.
- **A year-to-date figure says "so far this fiscal year" and shows last fiscal year's whole year beside it.** The
  board pack's Financial Snapshot and Donor Dashboard tiles, its summary text and the AI prompt, and Home's retention
  tile (`lastYearFull`, the `retention-window` source over last year against the year before). The ledger in a span is
  `shared/numbers/ledgerSpan.js`. "Awarded YTD" was never a fiscal-year figure; it reads "Received on active grants".
- **The Acknowledgment backlog is a handler, not a builder filter** (`server/reports/ackBacklogReport.js`): the one
  backlog rule (`thankBacklog.js` WAITING) from Home's own start day (`reportHooks.thanksSince`) to today by default,
  its count and total first as figures (`unthanked` with `to`, and `measure: sum`), pages of 50 oldest first, a date
  range she can widen. CSV and PDF are the whole range. A standard report that answers `paging` gets the paged head
  (`components/reports/PagedReportHead.jsx`).
- **A date on a screen is the org's date in words**, the year only when it isn't the org's year: Home's heading,
  the import list and receipt (and the undo sentence's day), Add to calls (Insights' call-list name, Calls to make),
  The Thread's rows, the recurring plan's sentence and dates, and the pledge schedule preview
  (`scheduleWords(rows, today)`, semicolons once a date carries its year).

## HOME-7 · this week's five, and everything else in its place (2026-11-27)

- **This week's five** (`server/insights/weekFive.js`, `home/WeekFive.jsx`). On the org's Monday the top five of the
  deck (Drift and event guests in) across Keep, Grow, Major and Planned, one move per person, ranked by what is at stake:
  a major move's ask (the top of its range), else the person's last 12 months of giving (`units.l12Cents`). Planned never
  outranks money; the people she owns come first. **FIX-67:** what is at stake is one rule, `shared/numbers/atStake.js`
  (the ask, the gifts waiting for thanks, the last 12 months, or for someone lapsed the 12 months to their last gift), each
  read as a figure (`fiveStake.js`), and the five are SHOWN largest stake first (`byStake`) whatever order they were stored
  or drawn in; owning a person draws them in, never puts them first. The five listen for `insights` (home_week_five
  announces it), so Undo and Reopen anywhere show with no reload. The Thread is one line per person: records sharing an
  email are one person (`shared/numbers/onePerson.js`, the rule the five reads). Stored per user per week (`home_week_five`); a GET writes nothing (the
  first read is a preview, the page POSTs `/home/five/start`). Not now and Doesn't fit bring in the next in rank; Doesn't
  fit is also the deck's Doesn't fit. Done (the Done link, the move's Done in the deck, a call or meeting logged, a gift
  in since Monday) moves the person to the done strip and never brings anyone in. `tests/insights.test.js` §11.
- **See all** is the four-tab deck, kept whole as its own view (`/dashboard?moves=all`); the Planned card's See all
  opens it at Planned.
- **The panel**: The Thread (default), Thank-yous, Recent gifts, Drift; each tab's count is its list's; the last tab is
  remembered per person. Thank-yous is `thankBacklog.js` (Reports reads the same; the line about gifts from before Steward is here); Recent gifts is
  figureSources `gifts` over the last 7 days; Drift is the five's `driftPeople.js` list. The bottom row reads the same.
- **Finished gifts (FIX-108)** sits under the five and above the panel. `shared/numbers/finishedGifts.js` is the only place that
  says what finished means: thanked, receipted from $250 (tax receipts on; not a foundation or a donor-advised fund, and "Trust" in a name proves neither), and on
  Steward's own books (posting on; history counts). Never say QuickBooks. Its total is Acknowledgments' total, always. A made
  receipt counts unsent. Nothing on the card sends: Make the receipt passes `send: false`. It comes in `GET /home/cards`, so no
  new request. It replaced the rail's Thank-yous card.
- **Major gifts** shows only when Major Gifts is on the org's sidebar (NAV-2); its figures are `/major-gifts/dashboard`'s
  tiles (the pipeline tile now carries `people`). The stage line is the assigned people at each `donors.stage`, Lapsed
  left out (figureSources `pipeline-stage`). **Planned giving** is the deck's Planned tab, its sign sentence is the
  deck's own rule (not the mockup's, which named a note about an estate Steward does not read), and "N have told you
  you're in their will" counts people with a bequest under Planned giving (`planned-bequests`).
- **The rail**: Today (meetings, each with what the person gave this fiscal year), Year-end so far (since Nov 1, every
  fund, against last year by the same date; a goal bar only for a running goal named for year-end),
  Retention (`computeRetentionRate`, this year and last), Your givers (no unowned count), Connections (HONEST-3's badge).
  All one read, `GET /home/cards`, in `RAIL_READS`. Calls to make, To confirm and the inbox banner left Home's rail.
- **Gone from Home**: the tiles, "1 of 239", the "Also" lines, the unowned count, Home's Edit layout (the board keeps
  it) and the old section stack. On a phone: greeting, the five, the panel, the cards, then the rail.
- The truth check (`tests/lib/home7Checks.js`) holds Home's thank-yous, year-end, retention and Major gifts against
  their reports.


## HOME-8 · the new Home, finished to the mockup (2026-11-28)

- **Home's Thread tab is one line per step** (`home/threadCompact.jsx`): the day ("N days late" in brass, Today, a
  weekday this week, else the date), the name (opens the person), the step, and Done. Same rows, order and count as the
  Thread (Dashboard.jsx builds both from the one threads read); the full Thread rows (Log a touch too, Calendar, the menu)
  stay off Home. Logging a touch is in the rail's person view (a click on the line). The row is not `attn-row`, whose
  phone rules wrap a row into three lines.
- **Retention hides only when nobody gave last year.** Under the floor (`RETENTION_FLOOR`: fewer than 20 givers last
  year, or under 18 months of history) it shows the counts ("6 of 12"), each opening its half, and says why there is no
  rate (`retention.floorWhy`).
- **Your givers hides only when nobody has given.** While nobody owns anyone an admin is offered the top 25 (SWEEP-1);
  after that it says how many givers are hers (`GET /home/owners` `mine`, `givers`), or, for an admin who owns none,
  to choose on Donors.
- **Major gifts' three are people in the pipeline** (`server/reports/majorNext.js`): an open ask (an opportunity at an
  open proposal stage, the pipeline tile's rule) or a planned next move (an open plan-of-care touch). Each person's day
  is the sooner of the ask's expected close and the move's due day; earliest first (most overdue leads), then the larger
  ask, then the name. With nobody: "No open asks yet. Open the pipeline to add one." and the stage line stays. A Thread
  step on a staged person is not a pipeline move.
- **The five's rows stack on a phone** (≤ 600 px, `homeGrid.js .five-row`): the name, then the figure and the reason,
  then Open.
- **An action that offers Undo takes the last Undo down as it starts (FIX-65).** On the five, the fourth Done's Undo stayed
  up while the fifth was saving, and pressing it then took back the fourth. `WeekFive.jsx` `act` calls `dismissUndo()`
  first; a screen with repeated quick actions does the same (FIX-54's rule for imports, kept for every repeat).
- **A list of who gave closes to the period's total (FIX-211).** Somebody whose only row in the dates is a refund of an earlier gift gave
  nothing, so they are never listed, and the total never changes to match the list. The lines under the list (`closing`,
  `server/reports/topDonors.js`) say what is missing, each opens its people, and they add up to the Giving summary, on the screen and in every file.
- **A contact never marks a gift's thank-you done; with the place taken it is the gift's one task (FIX-285).** `server/thanks/contactStep.js` is the one rule for a
  meeting's note, a synced email and a gift that finds the person's step taken. A thank-you never holds a journey back: it gives up the place and goes on as a task. A step
  names, asks about and thanks for the same gift (`server/thanks/stepGift.js`). What she put away ("No thank-you needed", a step handled outside Steward, a deleted task) never
  comes back, and a monthly plan's own charge gets no task.
- **Whose name gets printed (FIX-200).** `shared/numbers/givenByName.js` says who gave by name, `server/reports/printNames.js` how each home prints.
  Somebody whose every gift in the year was anonymous is never named, not even beside a spouse, and somebody who gave both ways is placed by the
  gifts given by name alone. Paper can't be taken back, so a doubtful name is asked about and stays out of the list, the copy and the file until a
  person answers. An answer (`print_names`) is found by person, never by household, and holds only while who is shown, their names, who has died
  and the reasons for asking are the same; "Don't print" is never undone by anything but a person. Neither the copy nor the file is ever handed an
  amount. A remembered or typed name is looked through for anybody who gave only anonymously (`server/reports/namesIn.js`), and an anonymous gift
  hides its giver before anybody confirms the money. Top donors is a staff list and may name people who gave anonymously, so never print from it.
