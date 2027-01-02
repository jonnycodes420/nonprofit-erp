# Agents and AI

Read this when you touch anything a model or an automation does: drafts, the Anthropic gate, `askClaude`, workflows, or system actors.

## Rules
- **No screen prints a model's text as it came (FIX-89).** A paragraph goes through `askProse` (`checkedProse`,
  `shared/suggestionGuard.js`), a sentence beside a record through its own check: a figure, date or name the record doesn't
  hold drops the sentence, never corrects it. The Call List's people, order and facts are Steward's; notes are never sent.
- **A question in parts is answered in every part (FIX-88).** `briefing.listed` is read before any reader that would take one part
  for the whole, and before the fixes. A part no reader knows is named with AI off and goes to the model with AI on; never dropped.
  A new reader that answers one part of a briefing adds a facet there. "Our biggest risk" is late money, ranked by dollars, never added
  together (`riskAsk.js`), and "Who should I call today?" is answered in code in both modes.
- **A follow-up works on the list just given, read before any model (FIX-77, 21 Dec 2026).** "Name the sixth", "the first
  three", "just the ones in Lexington" are read in code (`server/atlas/listFollow.js`, from `firstReaders`) on the stored
  list's ids in their order, never a new search; with no list in the conversation Atlas says so. A briefing on an area
  ("planned giving", "lapsed donors") is a topic (`briefing.js` TOPICS), never a name. An answer naming a ranking's head
  carries `head`, so its footer reads "The top N of M people".
- **Atlas never denies what Home shows (ATLAS-11, 25 Nov 2026).** "How is the Annual Fund doing" names a campaign,
  appeal or fund by any part of its name (whole words, a prefix, one letter off, the year left out;
  `server/atlas/campaignAsk.js`), read before any model. One match answers with Home's own goal card
  (`goalCard` in `server/reports/helpers.js`, the function `/home/annual-goal` draws); two ask "Did you mean";
  none lists the closest names, and only when she said a campaign word. A lifetime is one figure in any phrasing
  ("Margaret's total", "lifetime for Margaret", "how much has Margaret given", the brief). LYBUNT says count,
  households and dollars, each the report's own. Tell me more adds only what the answer before it didn't say: a
  person's contact and gift history, a goal's givers (its figure's rows, footing), a list's next ten.
- **An answer is shown only to somebody the page would show it to, then and later (FIX-232).** What an answer read is kept
  with it (`voice_memos.read.took`), and the bell, the conversation, a page's notes and a follow-up ask again before they
  show it (`server/atlas/whose.js`).
- **The conversation is kept, per person and org, for 7 days (ATLAS-11).** It is the chain of her own requests
  (`read.atlas.follows`), read back by `GET /atlas/conversation`; Start over marks the latest as the end
  (`read.atlas.threadEnd`), deleting nothing. Nothing stored goes to a model: a new ask's read sends only its words.
- **AI off is said once, in the dialog's header (ATLAS-11).** "Answers use templates while AI is off"
  (`LIMITED_HEADER`); no answer repeats it, and the refusal says only what still works (`AI_OFF_REFUSAL`).
  Settings > Atlas keeps the longer `READING_OFF` line.
- **A person brief always comes (ATLAS-10, 25 Nov 2026).** "Brief me on", "Can you brief me on", "Tell me about",
  "Prep me for", "What's the next step for" and a name are one brief, read in code, so it answers with reading off
  in template sentences: open asks, gifts not yet thanked, the next meeting, the next move, giving with donor
  since. The next move is the profile's (`server/insights/nextMoveOf.js`). Tell me more re-reads it in full.
- **Draft an email opens with the About note (FLOWS-18, 17 Nov 2026).** Atlas's draft, AI and template alike, puts the
  note's detail in the lines after the greeting (`shared/draftAbout.js`); a model draft whose opening lines name none of it
  is not used, and the template is. Brief me, Call script and the draft read the same facts.
- **Atlas proposes, she saves (SENDS-1, 7 Nov 2026).** A call, a note, a follow-up or a draft Atlas would write is one
  proposal card listing exactly what will be written, with Save and Edit (`server/atlas/proposal.js`,
  `client/src/components/atlas/ProposalCard.jsx`). Nothing is written until `POST /atlas/:id/save`, which claims the
  proposal by its id in one UPDATE, so ten Saves write each item once. A draft is signed with her signature block
  (`senderSignature`), and an email makes the draft only: no Thread step and so no task, unless she ticks "remind me".
  Atlas's `create_task` writes one follow-up: when it opens the person's Thread, the Thread's own task is the follow-up.

- **One helper, Atlas, and one door: `POST /atlas` (AGENT-5).** Home's box (a non-question), the floating mic,
  the rail and the profile all open the same panel over the page, never a navigation. The model only READS
  her words into steps (`shared/atlas.js` ATLAS_TOOL, strict, her words copied); code resolves every name,
  place, amount and date (`donorMatch.js` for whole names, then first names, nicknames, a family's household,
  and a near miss, which is always asked). Every question is asked at once, one click each, and the request is
  kept with its steps, so an answer resumes all of them. Low-stakes steps run as their own Agent run (each its
  own Undo); money, the receipt and a held-back detail are Tell Steward cards (one tap each, Do all of this);
  "send it now" is a draft and a one-line refusal. The six personas' limits are rules on the tools
  (`ATLAS_RULES`, shown in Settings > Atlas). The name is `ATLAS_NAME`, read from `/atlas/status`.
- **One activity log: `atlas_actions` (AGENT-5).** Every line Atlas did or readied is one row: who, what (line,
  kind, state), where (place, place_id, link) and Undo (run_id or card_id). The page notes, the bell (its count
  is only `waits`), the profile and Recent changes read it. A note is marked seen by a POST from the page that
  showed it. Later automatic actions (AUTO-1 sends, captured email, check photos) write the same row.
- **The read is the faster model; the eval is the gate (AGENT-5).** `ATLAS_MODEL` (default claude-sonnet-4-6)
  reads; `tests/atlas-eval/` holds 25 messy requests with exact results, run against the real model only in
  GitHub Actions (`nightly-ai.yml`, suite atlas, the $2-capped proxy). 24 of 25 exactly right and every miss
  safe (asked, or did less) is the bar. `ATLAS_EVAL_STANDIN=1` replays ideal reads locally to prove the code.
- **The Agent reads the objects too (AGENT-3).** Under each person in a plan or a draft batch are their grants
  (and the next open milestone), memberships, open pledges, gifts to campaigns and giving pages, peer-to-peer
  pages and auction wins (`agentObjects`, org-scoped, those people only). Each row's id may be cited and each
  amount may be used; the run re-reads them before it checks citations. The find gained `grantReportDue`
  (days), `memberExpiresFrom/To`, `auctionWinner` (any/unpaid), `fundraiser=pending`, and Show me reads
  `closeness=cooling` for every way of saying gone quiet (gone, went, going quiet, stopped giving, slipping,
  drifting, haven't heard from). A draft carries its `purpose` (thank_you, membership_renewal,
  funder_update, auction_pay, p2p_approval); a funder update starts from the org's own `grant_funder_update`
  template. A grant task carries `grantId`; a peer-to-peer approval reminder is a task for staff, never a
  message to the fundraiser.
- **A task lives on the person, like a draft (AGENT-3).** `create_task` opens their Thread when nothing is open
  and writes one timeline line, in the run's transaction, both undoable.
- **Any plan size finishes (AGENT-3).** Past `PLAN_BATCH_SIZE` (10) found or named people, the plan call runs
  ten people at a time, three at once; a batch cut short refuses the whole plan. Drafting was already batched.
- **No silent fallbacks (AGENT-3).** Every attempted AI call that gives way to the non-AI path calls
  `recordAiFallback(orgId, surface, err)` (aiClient.js): one log line and one `ai_fallbacks` row. The nightly
  real-AI run fails on any fallback during the run whose reason is not `ai_off`.
- **A plan's status is one rule (AGENT-3).** `agentShape.planListState` decides the list word from the run's
  steps; `/agent/plans` sends it as `listState` and the screen shows that.
- **A "find" is a list, not a plan (AI-FIX).** "Steward, find donors in North Carolina I haven't reached out to"
  is read with the donor list's own filters (`agentFindPeople`: the templates, then the model's filter form
  whenever the templates could not read every word) and answered as a read: how many match, the filters in
  words, the first twelve names. Nothing is written. A leading "Steward," is ignored. The filters gained
  `state` (postal code; a record written "NC" or "North Carolina" matches, `shared/usStates.js`) and
  `noContactSince` (no call, meeting, email or stewardship logged since; "a while" is six months). A plan's
  `cannot` never talks about rows or data; one that does is replaced with a plain sentence.
- **The Agent does the work through the screens' own routes.** A real action (contact details, owner,
  stage, groups, household, a logged call/meeting/email, the next step, make a volunteer, a shift, hours,
  start or stop a journey, a free event's guest list, mark a gift thanked, propose a merge) is the route a
  person's click calls, made in-process as the person who confirmed (`agentCall.js`). The route's own
  checks apply, and `middleware/auditTrail.js` records each write with the Agent as actor ("Agent, approved
  by"), from a header signed with the server secret, and the instruction as the summary. No raw SQL for a
  new tool, and no new money path: a gift is still only prepared, and `recordGift` runs on the person's
  press. (AGENT-2)
- **Done means Steward looked.** Each executor reads its result back (the volunteer record, the group
  member, the plan, the interaction, the gift to the cent) and returns `{ failed }` with the reason when it
  is not there. `OUTCOME_FAILED` is never counted Done, and the plan list says "Failed" or "Partly done".
  The run holds no transaction (`withClient`): each step commits and is its own undo. (AGENT-2)
- **No substitutes.** The planner may not put a note, tag or task in place of an action a tool can do; a
  part no tool can do goes in the plan's one-sentence `cannot`. An identity-confirming task ("which Ada")
  is dropped at plan time; two matches ask before planning. Every id a step uses must come from the lists
  Steward gave the model (staff, groups, households, journeys, shifts, events, gifts), or the step is
  dropped. A strict tool schema allows only 16 nullable fields, so new fields are plain types. (AGENT-2)
- **"Every gift in a window" is planned from the gift rows, not by the model guessing.** One `create_task`
  per gift, due dates from `dueDays` resolved on the server in the org's calendar, behind the AI switch and
  the plan sheet. A plan cut off at `max_tokens` is refused (422 `plan_truncated`), never half-run. (PARITY-1)
- **Journeys start themselves, and send nothing unless a person turned one email step on (AUTO-1).** Triggers: first gift, first recurring gift, next
  gift, membership payment, becomes a prospect, joins a group, giving anniversary, birthday, and (JOURNEYS-3)
  membership ending or lapsed, monthly gift failed or cancelled, card expiring, volunteer hours, first
  event, grant awarded, peer-to-peer goal. Ready-made journeys for those arrive off; their email steps are
  review drafts from the org's own EMAIL-1 templates. A live trigger respects the journey's audience and `trigger_filters` (amount, fund,
  campaign). `cultivation_plans.trigger_event` with a unique index enrols a donor once per event.
  `tests/parity1-groups-journeys.test.js`. (PARITY-1)
- **A journey on the organization's own date starts inside a window, never after the date, and follows the date (FIX-116).**
  Trigger `field_date`: the rule and its words are `shared/fieldDate.js`, read by every door. The plan keeps the date it began
  from (`field_date`); the sweep, not the routes that write custom fields, notices a moved or cleared one and closes what waits.
  The event key holds the date's year, never today's. No step of it can send by itself. Archiving its field asks first
  (`server/donors/customFieldUse.js`). `tests/dates1.test.js`.
- **Every model call goes through `aiClient.js`, and it asks the org's AI switch first.** `anthropicFor(orgId)`
  for Anthropic, `transcribeAudio(orgId, …)` for OpenAI. No `new Anthropic()`, `@anthropic-ai/sdk` or provider
  URL anywhere else in the server; `tests/fix12-ai-switch.test.js` fails on one and proves zero calls with the
  switch off. Off reads "AI is turned off for your organization" and takes the non-AI path where one exists. (FIX-12)
- **A workflow recipe never emails a donor. Steward drafts it; a person sends it.** Recipe emails land in
  `milestone_drafts` (Communications → Drafts to review: Send, Mark reviewed, Send all reviewed). A leftover
  `send_email` action drafts too. Pinned by `tests/fix12-recipe-drafts.test.js`. (FIX-12)
- **Every waiting item has a door, and the door is not a send.** `POST /agent/waiting/:kind/:id/
  approve` and `/skip` dispatch to the path that already exists for each kind, so there is no
  second place a thank-you can be marked sent. Approve on a thank-you logs the interaction in
  HER name, marks the gift acknowledged and closes the thank-you thread; on a renewal note it
  logs the drafted note and closes the thread; on a drafted note it marks it `approved`, which
  is deliberately not `sent` because Steward does not send it. A GIFT is refused by name: money
  is confirmed by running its plan, and a generic approve button over a queue is exactly the
  shortcut that rule exists to prevent. Skip takes an optional reason and never does the thing.
  `tests/fix6-approval.test.js` drives the whole queue with a live mail sink and asserts the
  sink stayed empty. (FIX-6)
- **Reading the queue is not acting on it.** `GET /agent/waiting` writes nothing, asserted
  directly: three reads leave every draft unsent, unskipped and unlogged. (FIX-6)
- **A draft varies with the record, and invents nothing.** `thankYouDraft` chooses its sentence
  from facts the CALLER passes: first gift, monthly, months since the last gift, how many came
  before, the fund or campaign. A fact it is not given is a fact the letter does not mention, so
  there is no "your continued support" for somebody whose history we were not told. This is the
  template layer and it works with the Anthropic key off: the audit's three identical thank-yous
  were the template, not the AI. (FIX-6)
- **Refuse money by absence: `AGENT_EXECUTORS` has no executor for any `needsHuman:"always"` tool.** That means
  record_gift, refund, create_pledge, change_subscription and issue_receipt. `build97-agent` asserts the
  tool table and executors agree both ways; never add a "guarded" money executor. (BUILD-97)
- **Every agent instruction defaults to `AUTH_DRAFT`; `AUTH_SEND` is her signature on one instruction, and
  money never gets it.** The run path currently writes `sent=0` unconditionally. (BUILD-97)
- **Show the plan before the run, and refuse a plan that names a tool she did not sign for.** Do not trim it,
  or she runs a plan she did not read. (BUILD-97)
- **Route every agent write through `agentWrite`.** `agent_writes` keeps before/after so undo restores from
  `before` for 30 days, never by overwriting the whole row and undoing a human's later edit. (BUILD-97)
- **Stamp non-human writes with a system identity.** `AGENT_ACTOR` (`system:agent`), `system:workflow:<recipe>`,
  `system:stripe-webhook`, `system:auto`; never null. (BUILD-75, BUILD-97)
- **Hand the model rows Steward selected, never a database handle, SQL, HTTP or a route.** `agentReadPeople`
  is the whole surface: org-scoped and capped. (BUILD-97)
- **Put every Anthropic call behind `aiGate(orgId)`.** `ai_no_key` means the control is absent (503, never
  500); `ai_disabled` is the org's Settings switch (`orgs.ai_enabled`, undefined reads as ON). The agent adds
  `agentGate` for pause. (BUILD-96, BUILD-97)
- **Never pass the AI provider's own status to the browser.** Its 401 reads as a dead session and signs the person out,
  over and over. The error handler answers 503 `ai_unavailable` (`isProviderError`, aiClient.js). (MAIN-FIX-AI-REFUSED)
- **A read needs no drafting.** Opening a report, finding a person, counting and explaining a number are
  routed without a model (`agentShape.readIntent`) and answered by `POST /agent/instructions` with
  `{ read }`, writing NOTHING (no instruction row, no run, no audit). A sentence that asks Steward to DO
  something to people (draft, send, tag…) is never a read. A count is the report's own (`reportHooks.run`,
  the handler `GET /reports/:key` runs). (FIX-2 D)
- **An instruction that names one person reads that person, and a first name names somebody.** `agentShape.namedIn`
  matches whole tokens in any case; a first name that is an ordinary word ("will", "grace") only when capitalised; a
  token inside a whole name she wrote belongs to that name. One name matching several records answers `{ which }`
  BEFORE any plan and writes nothing; `personId` (one per ambiguous name) must be one of those records. Never a plan
  with a "Confirm which" task. (FIX-3 B)
- **News about one person is recognised by Steward, not a model.** A gift she tells it about, and "X became a
  volunteer (and wants N hours a week)" (`agentShape.volunteerNews`): the Volunteer role (`mark_volunteer` →
  `markVolunteer`), her availability as a volunteer internal note (`note_volunteer` → `volunteer_notes`, never
  `interactions`), and one welcome draft. (FIX-3 B)
- **A plan's headline is one short sentence** (`compilePlan`): a clause per kind of step, a person named once, at most
  three clauses (the rest fold into "and take N more steps"), at most `HEADLINE_MAX` characters. The steps list carries
  the detail, and the withheld count is its own line. (FIX-3 B)
- **Say which gate is shut.** `agentShape.draftingState` orders the causes: no `ANTHROPIC_API_KEY` first
  (one line that names the key, never the organisation's permission), then `orgs.ai_enabled`, then pause.
  Drafting off says what still works, what drafting adds, and shows Turn on drafting to an admin (it opens
  Agent → Guardrails → Drafting) or names the admins to anyone else. `GET /agent/status` is the read. (FIX-2 D)
- **One drafting switch.** Settings → Data and Agent → Guardrails both write `PATCH /org/ai-settings`
  (admin only), which audits who turned drafting on or off (`fin_audit_log`, entity `ai_drafting`). (FIX-2 D)
- **Check the gate after the org-ownership check.** A cross-tenant probe must get 404, not 503. (BUILD-99)
- **Build the gate before `new Anthropic()`.** The constructor throws without a key. (BUILD-99)
- **Any new feature that sends org data to Anthropic joins the one disclosure:** steward-data-handling.md, the
  agreement's subprocessor table, the Settings line and the same gate. (BUILD-96)
- **Assert AI safety properties without a key.** Legs that need a key skip by name, because a property that
  needs a paid key goes unchecked. (BUILD-96, BUILD-97)
- **Give model output schemas no numeric field; Steward renders every figure from rows.** Every sentence cites
  a row it was handed or is dropped AND counted, and the page says how many. (BUILD-99, BUILD-100)
- **Refuse capacity language and outcome claims whatever they cite; send a numeric rule through
  `shared/thresholds.js`.** A document row says Steward has NOT read the file. (BUILD-99, BUILD-100)
- **The model transcribes and Steward does the arithmetic.** A cheque amount fills in only when box and line
  agree to the cent; the schema cannot express a fund, donor, confidence or resolved amount. (BUILD-95)
- **Never ask a model how confident it is.** Ask for independent evidence and compare it. (BUILD-95)
- **Use strict tool use (`additionalProperties:false`, every field required and nullable) for model output.**
  (BUILD-95, BUILD-97)
- **Keep models off the sequence send path and out of merge fields.** Personalization is her data and her
  per-track copy. (BUILD-94)
- **Steward never sends a draft.** Thank-you drafts, tribute notices, `threads.draft_note` (pledge,
  membership), `agent_drafts` and `milestone_drafts` wait for a human; `note_reminders` store facts, never
  note text. (BUILD-88b, BUILD-98, BUILD-101)
- **Thank-you drafts lift her greeting and sign-off verbatim and nothing else; one per gift.** No draft for a
  small pledge payment, anonymous, deceased/do-not-contact or sample donor. (BUILD-88b)
- **Hand a drafting module only what it may state.** The tribute notice gets no amount, so it cannot state one.
  (BUILD-98)
- **Sample, deceased and do-not-contact people generate no drafts or work** (`getDraftFor` returns null on
  `is_sample`). (BUILD-83, INCIDENT 2026-09-22)
- **AI stays invisible.** No chat surface; labels read "Suggest"/"Suggested"; client AI streams through
  `/ai/stream` via `askClaude` (= `streamAI`). (Strategic pivot)
- **Fire workflows only on new live events; never call `fireWorkflows` from an import, backfill or migration.**
  The lapse sweep fires only when the lapse happened while the donor was live in Steward. (BUILD-25)
- **A recipe with a journey equivalent is a journey (FIX-49).** `workflowsToJourneys.js` turns each running
  failed-card, first-gift, major-gift and lapse recipe into the journey that does the same (or joins a running
  journey on the same event) and switches the recipe off; turning one on through `PUT /workflows/:id` does the
  same. The team's gift alert (`instant_gift_thanks`), `quiet_past_pattern` and `pledge_due_soon` have no journey
  equivalent and keep running. Every outcome is a `workflow_conversions` row with its reason.
- **Workflow recipes ship disabled.** Only `provisionNewOrgWorkflows` turns on `instant_gift_thanks`, and only
  at registration. (BUILD-13, BUILD-36)
- **Recipes added since BUILD-76 may not email a donor, and automated transactional donor mail does not
  grow without a deliberate decision.** Pinned in `workflows-e2e` §B76. (BUILD-75, BUILD-76)
- **Reserve the run row first (`ON CONFLICT (workflow_id, dedup_key) DO NOTHING`), keyed on the event's
  natural cycle id, and wrap each action so one failure does not abort the rest.** (BUILD-13)
- **A pass with a limit counts what it did, not what it looked at (FIX-310).** `server/mail/sweepPass.js`.
- **Fire workflows fire-and-forget from webhooks; `recurring_failed` fires only on a new failure cycle.**
  Recipe #1 now drafts rather than sends (FIX-12), so dunning's own day-0 email always goes. (BUILD-13)
- **When automation gives up, hand over to a human with a thread, never silence.**
  `openSustainerLapseThread` opens one when the dunning cadence is exhausted. (Recurring recovery 2026-09-11)
- **Do not build the visual workflow canvas without new direction.** (BUILD-13)

- **A drafted message claims only what the record holds.** Every model-written draft for a donor or a
  segment goes through `guardDraft` (shared/suggestionGuard.js, record from draftCheck.js): a video only
  when one is ready for that person and with its own link; links, gift amounts, dates, meetings and events
  from the record. A failed draft is the template sentence, never an edit of the model's words. (FIX-27)
- **The Agent finds people through the one filter.** `agentFindPeople` reads the WHO in her words with
  Show me's templates (the model's filter form only when a campaign, event or ask is named) and hands the
  model exactly those people. (FIX-27)

- **Tell Steward (VOICE-1).** A memo is an instruction with the Notes persona, run by `agentRunPlan`; the
  conversation, Thread step, interest and draft are done for her with one Undo, and money, contact changes and
  personal details are cards. The model never supplies a date, an amount, a fund or a person: `shared/voiceMemo.js`
  and `agentNamedIn` do. A sensitive sentence is held back from everything filed until she saves it in neutral words.
- **One mic, three kinds of talk (VOICE-3).** `POST /voice/talk` splits what she said (`shared/voiceTalk.js`
  `splitTalk`, in code; `INTENT_TOOL` only when the words carry no sign, and only parts that are her own words count):
  what happened goes to `fileMemo`; something to do goes to `/agent/instructions` as her own request, so it is a plan
  that runs only on her Confirm; a question goes to `/ask` and writes nothing. A mixed memo files first, then plans
  the to-do on the memo's person ("send her" becomes the name). When nothing says which, the screen asks "Did you
  mean to log this, or have Steward do it?" and her button sets `as`. Meeting mode (VOICE-2) is gone: no transcripts
  are kept anywhere (`voice_meetings` is dropped).
- **Before your meeting (VOICE-3).** `GET /donors/:id/before-meeting`: the next meeting with the person today or
  tomorrow on the org's day (a calendar meeting until it ends, a hand-logged one dated ahead), with `meetingBrief`.
  The profile, the calendar's meeting card and Home's lead slot all draw `BeforeYourMeeting.jsx`. Clients never.
- **Tell Steward does it all (VOICE-4).** A memo only CREATES tasks or finishes the ones tied to its meeting; it never
  rewrites another task or step (`set_next_step` only when no step is open). "Log the gift" is never a task: the money
  is the card. The gift card's Yes goes through `POST /donors/:id/gifts`, the Add Gift route, as her; "send her the
  receipt" becomes one card that sends the receipt and the drafted thank-you on one Confirm (thank-you first, through
  a thank-you task's own Send). A meeting she says happened is matched to that person's calendar meeting today (or the
  latest in two days, the only one that day even if the words differ) and logged, linked and closed with its step and
  tasks (`closeMeeting`). Low-stakes plans (`LOW_STAKES_TOOLS`) run at once inside a memo; money and personal details
  wait. "Do all of this" (`/voice/memos/:id/all`) never includes a personal detail or an email draft. One Undo
  reverses the whole memo, her yeses too (a receipt it issued is voided first); what was sent stays sent. A group or
  journey name that is not one offers the closest two (`matchName`) and never makes a new one. After any of it the
  sheet calls `told()` (`client/src/lib/stewardTold.js`) and the profile, Thread, Tasks and Calendar re-read.
- **The person she chose answers "which one".** A memo from Margaret Chen's profile that
  says "Margaret" never asks which Margaret, and a pick list's answers build up (`picks`), never replace each other.

## Gotchas
- **A strict tool may hold at most 16 union-typed params and 24 optional ones**, or the API refuses the whole
  request (400). One nullable field per filter is the shape that breaks it; use one array of `{ field, value }`
  with an enum. `tests/fix29-tool-schemas.test.js` counts every tool, and a new `input_schema` must be listed
  there. A non-strict tool has no such limit (FIX-29)
- **A model call's catch that falls back silently hides a rejected request.** Log it; in the Agent, stop the plan
  with one sentence, because a failed find plans for everybody. (FIX-29)
- **An outcome-claim filter that only refused uncited lines had no teeth.** Prove a refusal fires on a line
  that DOES cite something. (BUILD-100)
- **The donor profile auto-fires a "next move" stream on open.** Catch a failed stream in the panel; whether
  to fire only on press is Jonathan's call. (BUILD-98)
- **Production has no `ANTHROPIC_API_KEY` yet.** Both Anthropic features are absent, not broken, until it is
  set with a spend cap (MANUAL-STEPS). (BUILD-96)
- **`notify_owner` on an owner-less donor falls back to the ED and records `assignedFallback:true`.** Do not
  drop the alert. (BUILD-25)

## Where the code is
- `aiGate` / `agentGate` (server.js) — the one gate in front of Anthropic
- `shared/agentShape.js` `AGENT_TOOLS` — the closed tool set and its `needsHuman` column
- `AGENT_EXECUTORS`, `agentWrite`, `agentReadPeople`, `AGENT_ACTOR` (server.js); `/agent/*` routes
- `shared/briefShape.js`, `shared/grantOutline.js`, `shared/thresholds.js`, `shared/chequeRead.js`
- `shared/draftNote.js` — thank-you drafts
- `WORKFLOW_RECIPES`, `fireWorkflows`, `processWorkflowSweeps` (server.js)
- `tests/build97-agent`, `build96-ai-gate`, `workflows-e2e` suites

---

The sections below were moved verbatim from the old CLAUDE.md. Build entries they cite live in `docs/history/` (one file per brief).

## The line that does not get crossed (moved from the old CRITICAL WORKING RULES)

- **THE LINE THAT DOES NOT GET CROSSED (BUILD-75 C.2): agents read, draft and propose. A human commits anything that moves money or reaches a donor.** No automation, workflow, AI feature, or future agent may charge/refund/reprice money or send donor-facing communication without a human having committed that specific action — the existing transactional exceptions (receipt auto-send, failed-card dunning, recurring-change confirmations) are documented product decisions about TRANSACTIONAL mail made by humans in advance, and the set must not grow without the same deliberate decision. An agent emailing the wrong thing to a major donor costs a relationship built over ten years, and there is no undo for that.

## The Setup persona (ONBOARD-1)
- **SETUP is a persona with no engine tools.** It is reached only from `/setup` and does a fixed list of steps
  (`SETUP_STEPS` in `shared/agentPersonas.js`, run by `setup.js`), each through the route a person's click uses
  (`agentCall.js`). Its instruction is an `agent_instructions` row (persona `setup`) and every write it makes is an
  `agent_writes` row with a before-image; "Undo all of setup" walks them newest first.
- **Facts are read in code, never by a model.** `setupSite.js` reads the website with patterns and says what it
  did not find as a question; `shared/setupFiles.js` counts and totals the files. AI may only rephrase the three
  thank-you drafts (`thankYouWords`), keeps every `{{token}}`, adds no number, and falls back to template words.
- **A website fetch never reaches a private address.** http(s) only, DNS checked against private ranges,
  redirects followed only on the same host, robots.txt honoured, four pages, 600KB each. `SETUP_SITE_ALLOW_LOCAL=1`
  is the test seam and is refused when `NODE_ENV=production`.

- **Atlas never does arithmetic in the model (TRUTH-3).** Every amount and count Atlas states is read from
  shared/numbers (the profile's functions). A question about several people resolves each name alone, asks
  "Which Walter?" with each match's lifetime when a name is ambiguous, never merges them, and sums in code
  (`server/atlas/givingTotal.js`).


## ATLAS-6 · No ungrounded numbers (2026-11-11)

- An amount for a period reads `shared/numbers` for the window `shared/atlasDates.js periodOf` read from her words.
  Lifetime only when no period was named, and then labeled.
- A gift Atlas names is quoted from a row the answer fetched, and the row ids stay on the answer.
- Every reply that carries model words passes `server/atlas/grounded.js groundedIn`: each $ amount and date must be
  one the answer read, or the template sentence goes instead. A new place Atlas or Ask shows model words runs it too.
- Org facts (executive director, signer, EIN, address, fiscal year, time zone) come from settings and the team's titles.
- A compound question is split; each part answered in plain words; the question is never echoed.

## ATLAS-7 · A group ask, the journey she described, one confirm (2026-11-11)

- "Done." heads Atlas's reply only when at least one action ran. All refused or failed is "Nothing was changed."; only
  waiting says what waits. A proposal's or plan's own line is not an action (`shared/atlas.js spokeFor`).
- A request naming a group is read in code before any model (`server/atlas/groupAsk.js read`), and the group's words go
  through Show me's reader, so a group is only ever the Donors list's filters. `no_who` is for a one-person ask; a step
  whose words name a group says so instead.
- "Gave over $X" with no window asks once, with each window's live count from the Donors list's own `/donors/ids` for
  those exact rules (`shared/numbers/gaveOver.js`). One gift over $X is the list filter `giftOver`.
- A journey she named that doesn't exist is offered first as "Create '<name>': <steps in her words>", made by hand
  through `POST /journeys` (steps are tasks; nothing sends). Existing journeys follow.
- Nothing is written before Do it on the one confirm card. Enrolling more than 10 spreads the first step over the next
  ten working days, largest givers first. Undo all of it: enrollments out, the new journey archived when nobody else is
  in it, the list adds off.
- **Brief me works with AI off (FLOWS-12).** The same rows `briefRowsFor` would hand the model, in Steward's own
  sentences (`server/donors/briefTemplate.js`), finished by the same `completeBrief` (the About note first, whole),
  with a line saying AI is off. It is on the More menu whatever the AI switch says. A test of an AI feature runs
  with AI off too, because staging has no key and that is what the fleet walks.

## ATLAS-9 · Atlas reads a population however it's asked; the brief leads with what's open (2026-11-23)

- A population question is read by `server/atlas/populationAsk.js readPopulation`, keyed to the registry
  (`shared/populationWords.js`): each id has the words people use for it, plus its own name. It is a population
  question only when nothing is left once those words and the plain words of asking are taken out; anything left
  ("in Lexington", "how much") stays with Ask. Add a phrasing to `CUES` and to the §7 table in
  `tests/atlas6-grounded.test.js`; never a new whole-sentence regex.
- "Lapsed" said with a fiscal year is Lapsed and LYBUNT: both answer, each named.
- A call question about a population lists that population's askable twin (`lapsed_askable`, `lybunt_askable` …),
  ranked by lifetime and labelled "lifetime"; without a population, who to call stays why.js `call`.
- The brief leads with what is open (`server/atlas/briefOpen.js`: open asks by `proposalShape.OPEN_STAGE_KEYS`,
  gifts `thanks.js awaitingFor` (AWAITING) since `shared/numbers/stewardStart.js`, the next meeting), then the next step, giving,
  conversations, About.
- A ranking by money over a period (top donors) shows each person's period total from Ask's own rows, never the last gift.
- The reading-off line is `shared/atlasReading.js READING_OFF`; the dialog, the Home Thread and Settings > Atlas read it.

## ATLAS-13 · Atlas names its period, speaks in whole sentences, reads one next move (2026-11-28)

- Every Atlas count of lapsed, LYBUNT, SYBUNT or retention names its period in words from the span the report itself
  used (`server/atlas/periodWords.js`), never "last fiscal year" alone. Lapsed is rolling 12 months; a year said with it
  is LYBUNT for that year, and the answer says why.
- A total for a period (calendar year, fiscal year, since a date, month, quarter, range) is `server/atlas/orgTotal.js`,
  read before any campaign name, and its figure is the `gifts` figure source. "This year" alone stays with Ask.
- Every line of a brief (Atlas's and Brief me's) passes `server/donors/briefWhole.js sentenceProblem`; a failing line or
  section is the template's. A stored Atlas line is cut after a whole sentence (`cutWhole`), never mid-word.
- The brief's Next step is `nextMoveOf(…, { withStep: true }).step`, the profile rail's first open item. No other read.
- A question in the Ask box that names the Top 100 while it is off gets the panel's off line (`routes/why.js`).

## ATLAS-14 · Atlas in context: it sees the screen, proposes the fix, does it on Approve (2026-11-30)

- **Every page tells Atlas what it shows.** The dialog sends `screen` with each question (`client/src/lib/atlasScreen.js`
  `readScreen`): what the page registered with `useAtlasScreen` (the record open, the list's rows and picked rows, the
  duplicates on Data health, the import receipt open) and every `<Figure>` drawn (its source, params and cents, read off
  the page). The server holds it to its shape (`server/atlas/inContext/screen.js clean`) and never trusts a value in it:
  each figure is asked again of its own source through `GET /figures/:source/rows` as the person, and a stale screen
  figure is said beside the live one. A new page that shows a record, a list or a receipt registers it the same way.
- **A fix is a card, then the write.** `server/atlas/inContext/fixes.js` works out the change in code and returns the
  card (every row before and after, the totals that follow) and the plan. `atlas_fixes` stores both; nothing runs before
  `POST /atlas/fixes/:id/approve`, which claims the row in one UPDATE. Each call in a plan is a route a person's click
  uses, called as the person with the signed agent header (`via: "atlas"`), so the audit row is `agent:approved_by:<user>`,
  named "Atlas", with a summary that starts `system:atlas`. Undo runs the stored undo calls the same way.
- **The five fixes and their routes:** a gift's fund or campaign (`PUT /gifts/:id`); a deposit matched to the cent
  (`POST /finance/deposits/record`, Undo `POST /finance/imported-deposited/undo`); a recurring gift that missed (SENDS-1's
  proposal: a draft and a task, saved by Save, never sent); set-aside import rows (`POST /imports/:id/set-aside/fix`,
  `/unfix`); duplicates on screen (`POST /data-health/merge`, Undo `/data-health/merges/:id/undo`). A sixth fix adds its
  route to `hardLines.js ROUTES` or Approve refuses it.
- **The hard lines** (`server/atlas/inContext/hardLines.js`): no send, no charge or refund or Stripe change, no mail block
  edit, no other org's data. Each is refused in one sentence before anything is read, and `allowedCall` holds every
  Approve and Undo to the five fixes' routes whatever the stored plan says.
- **Who gets a card.** A viewer gets the words, never a card. A portfolio user gets cards only for people they can open,
  and none for a deposit or an import (they read the whole org). The officer never gets a major-gifts figure explained.
- **AI off changes nothing here.** The facts, the card and the write come from code; the sentences are templates.
- **One home for "Not yet on a deposit".** `server/finance/notYetDeposited.js` is Finance's set, the deposit match's
  candidates and the record route's check.

## ATLAS-15 · Atlas says the screen's number, and a gift waits for a confirm (2026-12-03)

- A count Atlas states is read through the route the screen calls, as the person asking (`server/atlas/screenCount.js`),
  and the answer names the screen and links to it. No `COUNT(` query is added to `server/atlas/` (arch-check
  `atlas-counts`). A new count family adds its screen to `screenCount.js`.
- An Atlas gift suggestion is written only with the person's confirm of its amount and date (`server/atlas/giftConfirm.js`);
  the amount is her words read by `shared/numbers/amount.js`, never the model's. Do all never records a gift.
- A rate Atlas or Home's Ask states is the Reports figure; under 10 people in either year it says the group is too small
  to call a trend and gives the counts (`retentionAsk.js`, `homeAsk.js`).

## ATLAS-19 · The model never sums, and one person filed twice is said once (2026-12-06)

- The model never adds, averages or counts rows itself. (Until AGENT-6 it was handed none; the section below says what it
  reads now and what checks its words.) A POST /ask plan that adds up gift money is never stated as the plan computed it: dates only is Reports' `gifts` figure,
  no condition is the lifetime total, anything else is "Here's the closest figure I can stand behind: …"
  (`server/atlas/closestFigure.js`, called as `CF.guard(` in routes/atlas.js after planBridge).
- A ranked or threshold list groups the records Data Health calls likely duplicates (its own `GET
  /data-health/duplicates`, never a new rule; `server/atlas/sameName.js`), shows each group once at its first record
  with "filed as N records, see Data Health", and never adds two records' amounts. "Counted once each" only when true.
- Year-end is the Year-end card's own read (`GET /home/cards` → `yearEnd`, `server/atlas/yearEnd.js`).

## AUDIT-3 · Every background job that writes is a system actor with a line in the audit (2026-12-14)

**The rule.** A periodic job is registered with `jobQueue.define` (or `every` in routes/jobs.js, which calls it).
`define` runs it through `server/jobs/jobTick.js` `tick`, the one seam, which does four things:
- It refuses a job that is not classified in `jobAudit.js` as JOB_WRITES or JOB_READS_ONLY.
- It writes a `tick_log` row.
- It writes one "background job · ran" audit row, by `system:job:<name>`, for each org the job changed.
- It makes `jobTick.current()` the job for everything the job does.

**Tasks.** Every change a job makes to a person's tasks has its own audit row, by `system:job:<name>`, whichever
statement made it. Inside a job, `server/db/query.js` runs every write to `tasks`, `threads` or `grant_milestones`
with `steward.actor` set for that statement (`server/db/jobActor.js`). The trigger `trg_task_system_audit`
(`server/db/ddl/builds/2026-12-14-audit3.js`) then writes the row for each task it opens, closes, voids, reopens,
renames or deletes, and notes the org. So a job that returns no org list still gets its "ran" row there. A task
any `system:` creator opens outside a job (the webhook, a journey step) gets its row from the same trigger.

**Closing.** A job never voids or deletes a task a person can see. It closes it with
`server/tasks/systemTasks.js` `closeTasks(orgId, ids, reason)`, which sets `closed_reason "Closed by <job>: <why>"`
(shown in Done and on the task) and writes its own audit row with the reason. A person's Reopen clears the reason.

**Run now.** A person pressing a job's Run now (`POST …/run`, `…/run-*`, `…/sweep`) is the record type
"background job", action "ran", by that person (`server/shared/auditTrail.js`). Rows written before
AUDIT-3 read the same way (`auditLog.js` `JOB_RUN_TYPE_SQL`).

**Where the seam does not reach yet (for the next build that touches each):**
- Statements sent on a raw `pool.query` or `client.query`.
- `queryTx` on an `onThePool` client.
- Enqueued handlers (`jobQueue.handle`: mailboxSync, journeyBatch, importRecent, the `handler:*` lanes). Each
  follows a person's own audited write, except mailboxSync, which `syncMailboxes` fans out.

The census below shows the actor on the job's other rows. Tasks are covered for every job by the rule above.

### The census of writing jobs (AUDIT-3, read from the code on 14 Dec)

"Orgs" is whether the job's return hands the seam an `orgs` array. "Noted" means the task trigger supplies the
orgs for task changes when the job hands none.

| Job | Writes | Actor on its rows | Orgs | Note |
|---|---|---|---|---|
| giftStartSteps | tasks (opens; closes with a reason) | `system:job:giftStartSteps` | array | the job from item 1; voided tasks before AUDIT-3 |
| sweepQuietConnections | tasks (admin task), giving_sources; notifies | `system:giving-source` | array | |
| processUnansweredMail | threads or an admin task | `system:mailbox/needs-reply` | array | |
| processAuctionUnpaid | threads, auction_items | `system:auction-unpaid` | array | |
| processSmartMoves, processSmartMovesNightly | donors.stage, moves, interactions | moves "Steward (automatic)" (officer_id null); interactions name only | array | **gap:** no `created_by` on its interactions |
| runConnectionChecks | connection_checks | `system:connections/checks` | array | |
| processQboAutoSync | gift_bookkeeping_syncs | `system:qbo/auto-sync` | array | |
| readStripePayouts | gifts (the payout and its day, only where both are empty; taken off again when the bank sent that payout back), processor_payouts | `system:stripe/payouts` | array | its own sentence per org (FIX-314) |
| processReportSchedules | report sends; sends | `system:report-schedules` | array | |
| processRecordBands | org_record_months; clears old `orgs.tier_notice_*` | none | array (orgs whose notice it took down) | **gap:** no actor on the orgs row. Never a price (FIX-293) |
| expireAtlasGroups | deletes audiences | (delete) | array | |
| syncHubspotCloses | close_links | `system:hubspot-close` | `[]` on purpose | platform org only |
| processGivingSources | gifts (recordGift: its own audit rows), threads | `system:giving-source`, `system:auto` | count | noted |
| processGrantMilestones | threads, grant_milestones | `system:auto` | count | noted; the milestone trigger swaps the task (its rows show it) |
| processMembershipRenewals | memberships, threads | `system:auto` / `system:membership-lapsed` | count | noted; **gap:** no actor on memberships status |
| processPledgeInstallmentReminders | threads, pledge_installments | `system:auto` | count | noted |
| runJourneySweep | plans, steps, threads, interactions, drafts | `system:journey` | count | noted |
| processJourneyAutoSends | journey_sends, threads (close); sends | `system:journey-auto` | count | noted; its own row per send |
| processTrackedSequences | enrollments, sends, interactions; sends | `system:sequence` | count | |
| processEmailMarketing | marketing tables, donors flags, interactions | `system:email-marketing/<provider>` | count | |
| deliverWebhooks, retryFailedNotifications | delivery rows; sends | none | count | outbound only |
| trashAutoEmpty | purges people (tasks, threads, gifts …) | `system:trash/auto-empty` | count | its own row per person; noted for tasks |
| atlasQuestionsExpire | voice_memos, atlas_actions | `system:atlas/expire-questions` | count | |
| processDunning | subscriptions, recovery events, threads; sends | `system:auto` on threads | none | noted |
| processWorkflowSweeps | workflow_runs, tasks, tags, drafts | `system:workflow:<recipe>` | none | noted |
| processQboAutoRead | gifts via recordGift | `system:qbo/auto-read` | none | recordGift's rows |
| processXeroAutoSync | gift_bookkeeping_syncs | `system:xero/auto-sync` | none | |
| processScheduledCampaigns | campaigns, recipients, interactions; sends | the campaign's creator or `system:auto` | none | the send a person scheduled |
| processCardExpiry | subscriptions, recovery events; sends | none | none | **gap:** no actor |
| processPledgeReminders | pledges, interactions; sends | none | none | **gap:** interactions without `created_by` |
| processSequences | enrollments, interactions, reminders, drafts | none | none | **gap:** interactions/drafts without `created_by` |
| processThreadNudges, processStepReminders, processDigests | digest_sends; sends to staff | none | none | staff mail only |
| processSavedReportSchedule, processBoardPackSchedule | send rows; sends | none | none | staff mail only |
| runVolunteerRemindersTick | milestone_drafts (drafts only) | `system:volunteer-reminders` | none | sends nothing |
| syncMailboxes | enqueues mailboxSync; disconnects a mailbox whose owner left the team (its own history line) | `system:mailbox-close` (the handler: `system:mailbox/<provider>/<user>`) | none | the handler is not under the seam |
| checkTrialExpiry | orgs.subscription_status | none | none | **gap:** no actor |
| salesMailboxRead | sales_* | `system:sales-mail` | none | platform org; `job` payload never passed |

The **gaps** are rows other than tasks that carry no actor. They are listed for the build that next touches each job,
and they are not fixed here: AUDIT-3's invariant is tasks.

## FIX-206 · Adding a list to a journey finishes or says it stopped, and its Undo takes out everybody (2026-12-29)

- **The mark is written as each person starts.** `cultivation_plans.batch_id` is in the INSERT that starts them
  (`shared/journeyStart.js`), which adds nobody once the add is being undone. It is the only record of who an add started:
  the next try, the numbers and Undo read it (`outreach/journeyAddPeople.js`). Never keep that list in memory.
- **One person is all or nothing**: the new journey, its steps, its line and the end of the journey it replaces are one transaction.
- **The add and its job are saved together** (`outreach/journeyBatch.js`). Up to 2,000 people the request works for five seconds;
  the job takes the rest, or all of it 30 seconds after the press if the web server is gone. A stopping server hands the job back
  between two people. The place reached is saved only where it is still the place that runner read.
- **Stopped is worked out when read**: `running` with no job waiting or running. Nothing restarts it by itself. A person undoes it, or
  adds the same people again. Somebody who fails twice is counted and passed over; three in a row send the add back to the queue.
  Whoever carries the mark started, even if their first step couldn't open or another runner of the add started them: ask the mark
  before counting anybody as not started.
- **Undo goes by the mark**, 25 people to a transaction, and carries on after a cut-off. It says the whole number. It gives way to
  whoever is saving one of those people, and tries again. Inside it `advanceCultivationPlan` uses `ambientClient()`: a second
  connection would wait on the first for ever. Only inside a transaction (`inAmbientTransaction()`): a job that keeps one connection
  has none open, and its name in the change log needs one.
- **From the press on Undo nothing of that add's is mailed**, however far the Undo got: its waiting sends are skipped in the save that
  sets `undo_started_at`, and scheduling, drafting and sending each ask `beingUndone` (`outreach/journeys.js`).
- **One person never stops an Undo.** A group that fails is taken one at a time; whoever fails alone is passed over and named, and the
  add stays open to press again.
- **An Undo never puts somebody back into a journey whose own add was undone.** It goes on to the one that journey had replaced. And it
  removes only what journeys opened: a call somebody planned while the add ran stays.
- **The box makes the add's id before it sends** and looks it up when the answer is lost. The same id with another journey, other
  people or another choice is refused (409).
- **What a gift started is found and taken out by `giftStarts.js`; a start for a gift that is gone is refused (FIX-270).** Ask `server/core/giftStarts.js`.
- **A door that takes a gift away calls `stop`, and its Undo calls `putBack`** (FIX-272), in its own transaction and before the gift goes. `takeOut` is only
  for undoing the act that brought the gift in. A gift that paid for a membership is asked about through `server/core/renewalBack.js`.
- **A journey moves in one save, and an automatic email asks whether its Thread is still open just before it goes** (FIX-258:
  `oneSave` in `effects/planEffects.js`, `notWaiting` in `outreach/autoSend.js`). A door answers after that save, never inside it.

## FIX-240 · Undo takes back all of what Steward did, and says what it can't (2026-12-29)

- **A new action in `AGENT_EXECUTORS` names its way back in `server/atlas/undoWays.js` in the same commit.** `tests/agent5-atlas.test.js` §16 goes
  red without it, and wants a case that does it, undoes it and finds every row as it was, and one with somebody's change in between.
- **All three doors call `takeBack`** (`server/atlas/undo.js`): a line, `/agent/writes/:id/undo` and a voice memo. Never write a fourth way.
- **Press the screen's own route, as the person who pressed Undo.** A direct write is only for putting back a column or removing a row no
  route does, through `server/core/takeBack.js`, whose list of tables is closed.
- **Journeys first.** What an action starts is found by `trigger_event`, that person and the moments of the run, never "their newest journey".
  An action that can start one gives its keys to `withJourneys`, which looks again after the row is gone.
- **Ask before putting back.** A row or a column that no longer says what Steward wrote stays: throw `stay("a whole sentence")`. The line then
  keeps its tick and its Undo. A row that is gone already is done, so a second press finishes one that was cut off.
- **An executor that finds the thing already so answers `skipped`** and writes no line. A line for something that was there before would let
  Undo take away somebody else's work.
- **Undo never says it worked over an email that had gone.** `doneSentence` names it. The email's line on the timeline stays.

## HONEST-13 · The Privacy tab says what goes to a model (2026-12-15)
- A new kind of data sent to a model adds its line to `shared/aiDisclosure.js` in the same commit, and stays in step with
  `shared/subprocessors.js`. The card names Atlas, Anthropic and OpenAI, and links the one switch in Your Data.

## AGENT-6 · Atlas answers by looking, and states only what it read (2026-12-16, Jonathan's decision of 15 December)

- **Atlas is the one conversational agent.** Everything else that calls a model stays a narrow task. The loop is
  `server/atlas/agent/loop.js`: up to 10 look-ups, then one reply.
- **The model may read rows through tool results. It may never state a number, name or date that is not in a tool result
  from that turn, and it never adds, averages or counts.** Every reply passes `server/atlas/agent/ground.js`. One miss:
  the model is told which words failed and answers again. Two: the rows go out under a sentence code wrote. Arch-check
  `model-states-only-what-it-read` (hard; it replaced ATLAS-19's `model-sums`) fails a file that hands a model a
  `tool_result` and never calls `ground(`.
- **Every tool only reads, and none takes an organization.** The server supplies it, with the person's own sign-in, so a
  tool sees what that person's screens see. A new tool adds its probe to `tests/lib/agentToolsCross.js`, or that suite fails.
- **A total, count or rate comes only from `figure`, `reasons` or a list's own total**, each a figure the app already shows
  with its rows. People come from the Donors list's own filters (`server/donors/donorList.js`).
- **Why giving is up or down is worded by code** (`server/atlas/agent/why.js`), from the groups of `givingMoves.js` that foot to
  the difference, each with its people and amount. The number check can't see a cause that holds no number. The model picks
  who to show and the next step. One about a fund or another year is not this question.
- **Any "why" about one person or one gift is worded by code too** (`server/atlas/agent/whyPerson.js`): "Steward can't see why;
  here's what changed.", then what they gave in this stretch and the year before it, each gift with its amount and day, and the
  difference, each a figure that opens. Who is meant is read from her words against the Donors list. A name that fits two
  people is a question back to her. It answers the same when the model steps aside or can't be reached.
- **Every amount says its period and what it counts, on the answer.** Both are written by `server/atlas/agent/basis.js` from
  the figure's own source, never by the model, and name the Finance figure when the number is one Finance prints. An amount in
  the sentence has its figure drawn under it whether or not the model pointed at it.
- **"Monthly donors" is the people with a running recurring plan** (`recurringPlans.js runningPeopleIds`), so the count and
  the monthly money are one set of plans. "Gives monthly" in the Donors list is wider and says so.
- **A thank-you for a gift she named says its amount and its day** (`server/atlas/draftGift.js`), or the template is used.
- **"Our largest donor" is a person to draft to** (`server/atlas/topDonorDraft.js`, FIX-81): the Donors page's Lifetime ranking
  unless she names a period, and the answer says who and by what. The thank-you is about their newest gift still waiting for one.
- **A word with no entry in `shared/atlasTerms.js` is a question back to her, with choices.** Each entry names the
  `shared/numbers/` function that works it out. Settings > Atlas shows the same list.
- **Notes and imported text reach the model as `{ untrusted: … }`.** They are data. An instruction in one is never followed.
- **Nothing is written before Save.** A next step is the same proposal card as before (SENDS-1).
- **The switch is `orgs.atlas_agent`.** Unset: on for staging, the demos and Steward's own organizations, off for a
  customer until Jonathan opens it (`scripts/ops/agent6-atlas-agent.js`). Off, AI off, or past
  the day's AI budget, the path before AGENT-6 answers. The older handlers stay for exactly that.
- **The AI budget: one a day, one rule, one sentence** (`server/org/aiBudget.js`, FIX-63). An organization has 2,000
  model calls (`AI_DAILY_CALLS_PER_ORG`) and 2,000,000 look-up tokens (`ATLAS_AGENT_DAILY_TOKENS`, input-token
  equivalents, about $4) a day; whichever runs out first is the budget running out, for every AI feature. It starts
  again at midnight UTC, said in the organization's own time. The last tenth is kept for briefings. Spent, Atlas and Ask
  say the sentence, answer what code can count, and name the page for the rest. They never say the figure isn't in
  Steward, because they didn't look. The Atlas panel shows what is left before anything is asked. No other file words it.
  **Why these numbers:** a question costs about 7,600 tokens on staging, so the budget is about 260 questions a day. On
  17 December the fleet and the walks together used 500,000 tokens and 436 calls by 5:17 AM Eastern, which was the old
  limit. Staging sets neither variable, so it has the same limits as production.
- **The gate is the eval:** `gh workflow run nightly-ai.yml --ref <branch> -f suite=agent`. 95 in 100 exact (78 of 82)
  and every miss safe. Twelve of them ask what Jarvis asked on 16 December of the walk org's own rows (`walk-rows.json`),
  and 28 are ATLAS-27's arithmetic (`arith-cases.js`). Run it after any change to the prompt, the tools or the model. The
  same cases run against the stand-in model on every push, as §0 of `tests/atlas27-arithmetic.test.js`: every one exact.
- **"How many thank-you drafts are waiting" is the drafts count, read in code before the agent (FIX-76).**
  `server/atlas/firstReaders.js` sends it to `screenCount` (which "drafts"), AI on or off, and the line says drafts
  ("N thank-you drafts are ready to review in Acknowledgments"). On staging the agent had answered with the gifts in the queue.
- **How many campaigns are active, and which raised the most, is code's** (FIX-121-F2): `firstReaders` sends both to
  `campaignCount.js`, the Campaigns page's own count, before the agent, which has no tool for them and denied Steward knew.
- **Atlas never does a sum in its head** (ATLAS-27). Arithmetic is `shared/numbers/compute.js`, in whole cents, with its
  working ("$20,000 − $250"). Amounts she typed are answered by code before the agent (`server/atlas/typedSums.js`); the
  agent's `compute` tool takes only a figure ref from this turn or an amount written in her question, so its result is
  grounded by what was read, and the figures it used are drawn under the answer, each opening its rows.
- **"More than" is strict; "at least" and "or more" include the amount** (`shared/numbers/threshold.js`), and the answer
  says which it used. A list over a period shows each person's amount for that period, labelled with it, never lifetime.
- **Every gift total ends with what it leaves out** (`server/atlas/includes.js`): the erased people's gifts dated in its days,
  which are on Finance's erased line and in no total, or that none are.
- **The questions directors ask most have one source** (`server/atlas/groundTruth.js`, ATLAS-28): lifetime, erased, a threshold,
  a goal, a month, the thank-you queue, who to thank first, and (ATLAS-29) a fund's balance, gifts waiting to post and LYBUNT. `POST /atlas`, `POST /ask` and the agent's `ground_truth` tool all
  read it, so a new reader goes there and never behind one door. Each gives the screen's figure and its printed sentence; a
  read that fails is one plain refusal, with no number and no model asked instead. The erased line is
  `allGifts.erasedLine`, word for word: no other file words it or takes it off a total.
- **Every staging deploy asks the same seven questions five times** (`scripts/ci/atlas-consistency.js`), against figures read
  from the screens and never from Atlas. The result is the `staging/atlas` status and a row on /ops. It must cost no AI
  (FIX-44), so a question added to it must be one code answers.
- **A fund's balance is the books', never the bank's** (`server/atlas/fundBalance.js`, ATLAS-29): the fund's card, "on the books,
  every year", with a link to it. It is never what the fund received, and Atlas never says Steward doesn't track it.
- **Help says what a feature is doing now** (`server/core/featureStates.js`). The product that owns the feature registers its
  state, in a sentence; Help shows it above the answer, and it wins over what a help page says.
- **"The other one" is a question back,** with the two or three people the last answer named (`otherOne.js`). Atlas never
  guesses a person to act on.

## FIX-265 · Which changes start a "joins a group" journey (2026-12-29)

- **One list says it: `STARTS_JOURNEYS` in `server/effects/afterChange.js`.** Every door in `DOORS` is marked. What somebody does today starts
  one: a gift, a check-in, hours, a call, a pledge, a link between two people, a Wealth Score, a tag, a card confirmed, a connected tool.
- **What was already so starts nobody:** a file, a first read, Bring back, the Trash, an Undo, a merge, a Data health repair, marking somebody
  deceased. They are marked seen, so the hourly look starts nobody either.
- **A door shared by both says which it is.** A file passes `history: true`. An Undo, or anything that puts right what was so, passes
  `starts: false`. A door that isn't named starts nothing, and fails the test.
- **A write that puts people in a group by rule and never calls the after-change step is taken for a join by the hourly look.** A new file
  or bulk repair must call the step, or `GR.settle`.
- **Seen is written after the start** (`GR.join`), under the person's journey lock. Never insert into `group_sweep_seen` anywhere else.
- **The look never goes ahead of a step still waiting** (`stillToRun` in the outbox).
- **Mail and calendar:** only when everything one sync logged for the person is from the last two days, or the meeting is new to a calendar read within the last two days.
- **"Apply to people who already qualify" on a group's journey is everybody in the group now** (`qualifyingDonorsByTrigger`), behind the count and
  the confirm. A group has no window, so whoever has been in the journey before stays out. A start nobody can look back at returns null, never an
  empty list, and the screen says so in words.
