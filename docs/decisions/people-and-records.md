# People and records

Read this when you touch the person record: donors, organisations, non-donors, households, photos, merge and duplicates, deletion, the timeline, the profile, volunteers or events.

## Rules
- **One file adds a person: `server/core/newPerson.js` (FIX-98, 28 Dec 2026).** A door looks first for the person, in its own
  way and under its own lock; when it has to make them it calls `newPeople(run, { orgId, who, door, people })` with its own
  runner, and does its own recount, import mark and `afterChange`. Leave a column out for the table's default; pass null to
  save null. A new door adds its name to `DOORS`, a new column its name to `COLUMNS`. Moved so far: QuickBooks, To confirm,
  the history import, old reports, the grant import. The places left are arch-check's `person-inserts` baseline, which only
  goes down. A person's row put back whole by an Undo is not a new person and doesn't go through it.
- **A create a double-click can repeat carries one request key (SAFE-EDIT-1, 27 Nov 2026).** A form sends
  `requestKey` for as long as it is open (`client/src/lib/requestKey.js`) and its Save disables on the first click;
  `server/shared/requestKey.js` (`onceByKey`, table `request_keys`) answers a repeat with the first row. On
  `POST /donors` and `POST /tasks`; gifts and pledges keep their own `idempotency_key`. A new create route a person can
  double-click gets one too. Add person asks about an email already on file before it creates (`askFirst`).
- **Leaving an edit with changes asks, in Steward's dialog (SAFE-EDIT-1).** A form registers with
  `lib/dirtyGuard.js` (`useOpenFormDirty`, `useDirtyGuard`, release on a successful save); `navigateTo` and Settings ask
  through `leaveIfClean`. Never `window.confirm` for it.
- **A half-filled form keeps a local draft (FIX-66 item 5, `lib/formDraft.js`).** Every guarded form (the shared
  Modal, and a box from `lib/formLeave.js`: `LeaveGuarded`, `GiftForm`) writes the fields she touched to localStorage,
  one key per org, form and person; a dialog that edits one record names it (`Modal draft=… draftPerson=…`), otherwise
  the key carries what the form opened with. Leaving the page asks "Leave without saving? Your changes will be kept as a
  draft." and the form puts the draft back when it opens again (an in-place form opens itself: `hasDraft`). Its own
  save, or Cancel → "Leave without saving", clears it, and signing out clears every draft (an idle sign-out keeps them). Never a card number, a password or a file in a draft. A new form
  gets all of this by using the shared wrappers; it writes no draft code of its own.
- **A household goes to the trash with its last member, and comes back with them (SAFE-EDIT-1).**
  `server/donors/householdTrash.js`, from the one door out and back (`personTrash.js`). A household deleted by hand
  stays deleted on a person's restore. "Delete household" asks; one member leaves with "Remove <name> from household".
- **Data health's triggers are one list (SAFE-EDIT-1):** `server/dataHealth/triggers.js`; the CHECK is built from it.
- **The People list is one engine (LIST-6, 23 Nov 2026).** Its filters are one object, read only from the address
  (`client/src/lib/listFilters.js`; the names are `appUrls.js DONOR_LIST_KEYS`), and Clear filters empties all of it
  (Owner, stage, tag, chips, search, Everyone/Donors/Contacts, the view). Every filter runs on the server
  (`groups.js buildDonorFilter`): words in notes, About or tags are the `text` rule (`server/donors/textMatch.js`, the
  registry field "Notes or tags"); Team, Re-engage and Map ask `GET /donors/ids` with the same object, never filter the
  whole-org rows in the browser. Giving strength is the stored `donor_scores.generosity` everywhere (list, Re-engage,
  profile, sort), its hover written from the stored parts (`shared/givingStrength.js`); no screen computes its own.
  A saved view updates in place (`PUT /donors/list-views/:id`) and `?sv=<id>` with no other filter applies it.
- **One touch, logged to many people (EDIT-2, 18 Nov 2026).** `server/donors/touchBatch.js`: Donors' selection bar, or
  Log a touch's picker with several ticked. One transaction, at most 2,000 people, only people in the org and visible to
  the user; each gets one interaction (`touch_batch_id`), closes no follow-up and sends nothing; a task only when "Also
  add a follow-up task" is ticked. One Undo (`/touch-batches/:id/undo`) takes the batch back and voids its tasks; the
  audit row is one summary. "Who's already had it" and the Donors filter "Touch titled · has had / hasn't had" share one
  title test (`TITLE_MATCH`), and a deleted touch, having left `interactions`, never counts.
- **Whoever has given is a donor (FLOWS-18, 17 Nov 2026).** `shared/numbers/isDonor.js` `IS_DONOR`: marked Donor (or a
  NULL roles column) OR has given by the profile's rule (`HAS_GIVEN`). The Donors tab, its counts, Groups, portfolios,
  appeal audiences and Everyone's breakdown read it; a giver typed contact or organisation gains Donor on read
  (`typesOnRead`) and nothing stored changes. `assertSurfacesAgree` checks it (`tests/lib/flows18Checks.js`).
  DEFINE-1 narrowed it to "has given"; LIST-6 made `typesOnRead` follow both ways, so a never-giver marked Donor
  loses Donor on read (the profile's line says Contact) while the stored role, which the + menu toggles, stays.
- **FLOWS-4 (9 Nov 2026): a person search answers in one order.** The exact full name first, then the name
  starting with the whole query as words, then starting with it, then containing it, then any other match; ties by
  the most recent gift, then the record's last change (`personMatch.RANK_ORDER_SQL`). Enter opens the top one, and
  people who share a name carry a type chip (Donor, Contact, Volunteer). Never rank by giving or recency first.
- **FLOWS-4: the Trash is Settings → Trash (n).** Empty trash lives inside it; the Donors list, Your Data and Imports
  link to it, and search finds it by trash, deleted or restore. A stored note is shown dated ("Mar 2025 note:")
  under a line computed from current giving (`profile/NotesBanner.jsx`, `donors.notes_at`).
- **Every action happens once (SENDS-1, 7 Nov 2026).** "Skip the next step" logs the conversation and closes nothing,
  the follow-up it was opened on included; every log path asks `server/tasks/logClose.js`. An owner change writes one
  "Reassigned" line, from `PATCH /donors/:id/assign` under the person's lock and only when the owner changed; no screen
  writes its own. A gift has one thank-you: an open thank-you step on the Thread, or else one task keyed to the gift
  (`tasks.thanks_gift_id`, unique per gift, `server/shared/thankYouOnce.js`); the gift's step voids a task written for
  the same gift a moment earlier.

- **PEOPLE-1 (2026-11-04): deceased is one flag, and every list reads it.** `donors.deceased` (the importer's field,
  or the profile's More → Mark as deceased, `server/donors/deceased.js`) keeps a person out of every ask, next move,
  Home move, thank-you queue, lapse and Re-engage list, journey, sequence, campaign and send. A new list of people to
  ask, suggest or mail filters `deceased IS NOT TRUE` (`LIVING(d)`). Their gifts, totals, receipts, tributes and
  household are never touched; marking closes asks and journeys, and Undo reopens what it closed except journeys.
  Deceased is the person, never the address: a send passes `donorId` to `donorMailDecision`, so a living
  spouse who shares an email still gets mail addressed to them.
- **PEOPLE-1: Partner pools exactly as Spouse does.** One household, one giving unit for the lapse rule
  (`lapse.js UNIT_LINK_TYPES`: owner, works_at, spouse, partner), family not duplicates in Data health.
- **PROFILE-2 (2026-10-29): the profile is a page, not a panel.** It sits in the content area and the window
  scrolls it; only the rail sticks, without a scrollbar of its own (`lib/stickyRail.js`). The header holds at most
  two tags from the one tag set (`donorStatus.js`), never the ladder's rung chips; "this year" on the profile is
  the org's fiscal year, labelled with its dates, in every number and sentence. Where each old feature lives now:
  `docs/profile-1/inventory.md` (the `Now` column, walked by `tests/profile1-everything-clicks.test.js`).
- **PROFILE-3 (2026-11-01): the profile's columns scroll on their own; every other page still scrolls as one page.**
  Above 768px the profile fills the window under the top bar and the page itself never scrolls: the main column and
  the rail are each a scroll box (`components/profile/columns.js`, the `.dp3-*` rules in `shared.jsx`), and the
  header band, the numbers and the tabs stay pinned at the top of the main column. At 768 and under it is one column
  that scrolls as a page, in PROFILE-2's phone order. This replaces PROFILE-2's one-page scroll for the profile only;
  the event page, the grant profile and every other screen still scroll as one page. Held by
  `tests/smoke-walk.test.js` (`everyPageScrolls` for the rest, `tests/lib/profileColumns.js` for the profile).
- **PROFILE-3: one grid.** The main column has one left edge, 40px from the sidebar (`--dp-gutter`): the back link,
  the avatar, the numbers' first column, the first tab and the timeline start on it; the name, the tags and the
  contact line share a second edge; the actions sit on the name's row. Nothing else invents its own indent.
- **PROFILE-3: empty is calm.** A number with no value is an em dash in ink at 40%, with nothing under it. A tab
  shows a count only above zero. A person with nothing logged gets one start card in the main column, and no rail
  section that would be empty is drawn, except Next step, Journeys, About (which carries "Link someone" and the
  group picker until those sections have something) and Contact, which with nothing in it says "No contact
  details yet · Add" (Add opens Edit record). (CONTACT-1)
- **The Contact tab reads; Edit writes (CONTACT-1).** The profile's Contact tab, after Conversations, shows every
  way to reach the person and writes nothing. Its mailing block is `shared/ackLetter.js addressLines` (the window
  envelope's), never a second formatter, and a partial address gets no Copy. A joint addressee names only the
  people at that address (`addresseeHere` on `GET /households/:id`), never a household member who lives elsewhere.
  It uses no emerald, so Log a touch stays the one green button.
- **The five do-not marks have one save (FIX-123).** Change on the Contact tab and Tell Steward's card both call
  `server/donors/contactMarks.js`: only what changed is written, nothing is sent, and no journey a mark ended comes back. Do not
  mail leaves a person out of event and campaign letters by name, and their waiting thank-you starts unticked.
- **Contact is read from the person's own columns first (CONTACT-1).** `shared/contactDetails.js` builds the
  address line and answers "is there anything", for the rail read and the profile alike, so the section never
  waits on `GET /donors/:id/rail` and never misses `mobile` or `email2` (the workbook import fills them). Every rail section is one white card
  under a brass small-caps label (`RailSection`, `RAIL` in `ProfileRail.jsx`). A person with no gift carries no
  giving tag and is not called a Donor on their own record.
- **PROFILE-3: the profile is parts.** `DonorProfile.jsx` holds the state and the frame; the header, numbers, tabs,
  dialogs, start card and each rail section are files in `components/profile/`, none over 1,500 lines. A suite that
  reads the profile's source reads every part (`scripts/lib/readSource.js`).
- **SPLIT-2: the profile's state is hooks.** `DonorProfile.jsx` is the shell: its imports, six `useProfile*` calls in
  `components/profile/` (record, actions, pipeline, giving, files, rail), in the order the state was written, and
  the frame. A hook reads only what earlier hooks return, so hooks run in the same order every render. New state
  goes in the hook it belongs to; the shell is capped at its size (`split-shells` in the arch-check).
- **SECURE-2 (2026-10-29): a form's email and phone.** Forms refuse an email that is not one
  (`shared/contactCheck.js`, with a "did you mean") and store a phone in one format (`phoneNormal.js`).
  An import never refuses a row for this: it keeps the value, and the profile and the preview say
  "Check this email".
- **The first Volunteers number is "Active volunteers": everyone with the Volunteer role whose status is Active, new ones
  included (FIX-31, VOL-3).** Paused and former are named beside it, not counted. Served in the last 90 days is the line
  under it. Ask's volunteer count and its figure definition are the same rule (`shared/numbers/volunteerStatus.js`).
  Each of the four header numbers is a Figure that opens its rows (`server/volunteers/volunteerSources.js`).
- **A volunteer has a status: Active, Paused or Former, with the day and who set it (VOL-3).** `volunteer_records`, one
  row per volunteer, written only by `server/volunteers/volunteerRecord.js`; no row is Active. Taking the Volunteer
  role off is Mark as former: the role, hours and history stay, and Undo restores the previous status with its own
  day and setter. A former or paused volunteer gets no "we miss you" draft.
- **Volunteer hours count on or before the org's today (VOL-3).** Every hours read splices
  `shared/numbers/served.js` `SERVED`; a shift dated tomorrow is listed on the profile as "not counted yet".
- **The tags under a donor's name are computed, never stored, from one definition.** `donorStatus.js`
  `statusSql` gives the giving level (General, Mid, Major on the last 12 months against
  `orgs.giving_level_mid_cents` / `giving_level_major_cents`, Settings, Giving levels; defaults $1,000 and
  $10,000), the lifecycle (New, Current, Recaptured, Lapsed; Recaptured only when the first gift in the last 12
  months came after a whole calendar year with no gift, so a yearly giver whose dates wander stays Current, FIX-30) and Retained (last
  calendar year and this one). The profile, the list filters, Groups, the dashboard's level chart and the
  `donors-by-status` source all read it. A refund comes off the 12-month total but never counts as "gave".
  `tests/parity1-donor-tags.test.js` pins the edges. (PARITY-1)
- **"Gone quiet" is Lapsing plus Lapsed, and nothing else.** No screen keeps its own day count for quiet:
  Communications' "Lapsing or lapsed" reads `donorStatus.quietIds`, the going-quiet move suggestion and
  Home's re-engage list read `lapseRule.js`, and a gap of 365 days or more is a lapse everywhere. (FIX-51)
- **A pledge is giving activity.** A pledge made in the last 12 months (open or fulfilled), or an open pledge
  on schedule however old, holds a person off Lapsed and Lapsing; "made" is the earliest of the day it was
  recorded, its due date and its first installment's due, so an old system's pledge imported today is not fresh.
  An open pledge with an installment past due and unpaid is its own tag, Pledge payment overdue, never lapsing.
  One rule in `lapseRule.js` (`pledgeHold`, `pledgeHoldSql`), read by the tags, list filters, closeness (a held
  person is On track, not Cooling), the ladder, Home's lapsing card, the sweep and journeys. An automatic Lapsed a
  pledge outlived goes back to Stewardship, logged; a Lapsed placed by hand stays. Drift already left out open
  pledges. `tests/real-shaped.test.js` §D: nobody who pledged at the dinner reads Lapsed or Lapsing. (FIX-60)
- **One lapse answer, in SQL and in JS.** The tags, Communications' segment and the nightly check give one
  answer per person: the SQL is `shared/numbers/lapse.js`, and JS reads the same inputs through
  `lapse.inputsFor` and `lapse.stateOf` (the giving unit's last gift and pledges, the stored on-time date).
  A last gift is a gift (money.js `isGift`: never refunded in full), on or before today, for a linked person
  as for the person. `tests/numbers7-lapse.test.js` holds all three to `lapseRule.lapseState` over 5,000
  generated histories. (NUMBERS-7)
- **A machine flag in `donors.tags` is never shown as a tag.** `donorTags.js` lists the internal flags
  (`has-refused-rows:N`); every read the API returns (list, summaries, profile, CSV export) passes through
  `visibleTags`, and `PUT /donors/:id` keeps the flags the client never saw (`keepInternal`). The unread
  import rows are a plain line for admins ("2 rows from your import couldn't be read. See them"), opening
  `GET /donors/:id/refused-rows`, which reads the rows the importer keeps on its run
  (`imports.summary_json.refusedRows`). (FIX-33)
- **One scale, called Engagement on every screen (FIX-88).** Close, Warm, On track, Cooling, New: the list, the profile, the
  filter, Groups and the export all print `CLOSENESS` / `closenessLabel` (shared/engagementWeights.js). `closeness` stays the
  stored key and the address. "Distant" is an internal band and is never on a screen. No score is a dash beside the word, never
  a word of its own. What the Donors list is sorted by from its menu is always shown on it.
- **The closeness word is ENGAGE-1's band in words.** Close and Warm are the bands; Distant reads New
  when the person's first gift, conversation or shift is in the last 90 days, On track when their giving
  is inside their OWN usual gap (drift.js `assessDrift`, stored as `donor_scores.pattern` by the score
  compute), otherwise Cooling (`closenessFor` in shared/engagementWeights.js; `closenessSql` in
  donorStatus.js for lists). Cooling is never judged against the calendar: a once-a-year donor who gave
  on pattern is On track, and so is a person whose gifts in the last 365 days number at least their own usual year
  (`drift.js aboveOwnPattern`): giving more than their pattern is never Cooling. Never a second score. (PARITY-1, WIRE-1 addendum, FIX-33)
  FIX-34: that rule lives inside `assessDrift` now (a drift past the gap with a full year of gifts is `ok`), so the badge,
  the reason line, the closeness word and the score card's band word (`engagement.closenessNow`, read on the gifts, never the
  stored `donor_scores.pattern`) give one status.
- **Engagement counts what a person does FOR the org,** not only what the org does to them: a
  peer-to-peer page they run (5), an event ticket (3), an auction they bid in (3) and a membership year
  (3) sit beside meetings, calls and shifts, each from its own table and each opening its rows through
  `donor-engagement-part` (shared/engagementWeights.js `TOUCH_POINTS`). (WIRE-1 addendum)
- **Engagement is touches, never gifts, and says so (ATLAS-10, 25 Nov 2026).** With no touch in 24 months the
  profile reads "No touches in 24 months · last gift <date>", never "Nothing in 24 months" beside a recent gift;
  gifts count in Generosity.
- **The two kinds of rescoring take turns, on one lock.** The full pass (everybody: every six hours, after an import, after an
  Undo) and one person's (after a gift, a call, an edit) each hold `donor_scores:<org>` from their first read to their last
  write, so neither writes what it read before the other wrote. One person's never waits for it: it puts its people back on the
  queue (`schedule`, about 3 s later) and fails if it can't, so they are never dropped. Its lock and its work share one
  connection: a job that holds one while it waits for another can freeze the worker. A full pass that finds the lock taken
  asks again in 30 s. Anything new that writes `donor_scores` takes the same lock. (SCORES-1, FIX-145)
- **A role can be removed, never the last one (ATLAS-10).** Each role in the profile's role menu has Remove,
  with Undo. Removing Volunteer takes the role off; their shifts, hours and history stay on file. "Mark as former"
  (RULES-1) stays the way to keep the role and stop counting them active. A person always keeps one role.
  An application from someone who already volunteers closes itself (`server/volunteers/alreadyVolunteer.js`).
- **A Group is an `audiences` row.** `kind` 'dynamic' keeps `rules` (the donor list filters, evaluated
  live by `groups.js buildDonorFilter`, so membership is never stored); 'static' keeps its people in
  `group_members`. No second list table. (PARITY-1)
- **A starter group reads a definition that already exists.** `groups.js STARTERS` names the rule;
  each rule key reads the Reports, Home or Ask definition (`reportHooks.buntPredicate`, `yearWindows`,
  `thanksSince`), never a copy. A starter meant for asking carries `solicitable` and says how many it
  leaves out. A new starter needs a rule key that reuses a definition, not a new one. (GROUPS-2)
- **An event's figures are people, live, and its after-the-night tools are counted first (SWEEP-4).** No
  figure on the event page counts a deleted person; a past event's seating chart is who came; follow-up
  tasks say how many before they are made, never duplicate an open one, and have Undo; the public event
  page reads Not open yet until payments are connected.
- **An event's save names only the fields that changed (FIX-168).** `PUT /events/:id` writes the fields the request
  names (named blank, a field is cleared) and leaves the rest, in one transaction with the event's row locked
  (`server/events/eventSave.js`). Several people work on one event at once, so a screen sends what she changed since
  she opened it (`client/src/lib/eventChanges.js`), never the row it read: that put a canceled event back on sale.
- **Every public door of an event asks one question first (FIX-192).** Is its page still taking people? `ctx.eventPageOpen(event)`
  (`server/events/pageOpen.js`) answers for the page, register, the waiting list, a ticket (the event page, `/give/<org>?event=` and
  a direct post to `/donate`), a gift and an offered place. Archived takes nobody; past its last day takes gifts only. A new door
  asks it too. The Stripe webhook never does: whoever was already paying keeps their gift and their place.
- **A free ticket needs no payments; only what takes money waits for them (EVENTS-4).** A ticket may be $0 (a
  sponsorship may not). Registering for it, on the public page or by staff, goes through `registerForEvent` and writes
  the guest and no gift, pledge or receipt. The public page opens when payments are connected or the event has a
  current free ticket; a paid ticket or sponsorship on it with no payments says so on its own card and offers no form
  (`server/events/freeTickets.js`). Nothing is emailed for a free registration. Check-in search reads the invited and
  the waiting list by name and email before it offers Add (`server/events/doorSearch.js`). A shift is removed through
  removal.js, published or not: its active sign-ups are cancelled with it and Undo restores them.
- **An event has a GOAL, and what it RAISED is never typed.** `events.goal_amount` is what the
  night is measured against; raised is summed from gifts stamped `gifts.event_id`, which
  registration sets. Before this the only link was the campaign NAME, so a renamed event lost its
  money; the campaign match survives as a fallback for rows written before the column. (EVENTS-1)
- **Every event figure opens its rows, from the same SQL.** `EVENT_ROW_SQL` holds one query per
  number and both the figure and `GET /events/:id/rows` run it, so a count and its list cannot
  drift. The raised rows foot to the figure to the cent. The report says in its payload that it
  does not claim the event CAUSED a gift. (EVENTS-1)
- **A named guest is a person with a seat and NOT a second place.** A guest brought on somebody
  else's ticket carries `quantity 0` and `guest_of`. Counting them needs `quantity == null ? 1 :
  quantity`, never `quantity || 1`, which turns every zero back into a place. (EVENTS-1)
- **The public registration page is a REQUEST, not a payment.** `/e/:slug` wears the org's band
  from the one public shell (`shared/publicPage.js`, shared with the volunteer page), frames like
  a donation form, states the deductible part before the button, and says plainly that nothing is
  charged there. A registration lands as an attendee the office confirms, and confirming it runs
  `registerForEvent` — the one writer that turns a registration into a gift with its split. Taking
  the card inline is a Connect checkout plus a webhook branch that completes the registration, and
  half of that charges somebody for a seat they do not get. (EVENTS-1)
- **A name tag carries a name and a table and nothing else.** A badge that prints somebody's
  giving level tells the room what they gave. (EVENTS-1)
- **Record a second role on the same row, never a second record.** Donor, Volunteer, Staff and board, and
  Other are values in `donors.person_types`. (BUILD-94, BUILD-98) Guest is the fifth: a guest typed onto an event
  who matches nobody is added through the one Add person path (`server/donors/addPerson.js`) as a guest, so search
  finds them and Everyone counts them. (FLOWS-3)
- **Let `normalizeTypes` validate person types.** It drops unknown keys, and it sets an empty list to
  `["other"]`, never `["donor"]`, because calling a mailing-list contact a donor corrupts giving totals. (BUILD-94)
- **Splice `donorOnly(alias)` / `donorOnlySql` wherever "donors" means money.** The predicate treats NULL
  as a donor. `solicitableSql` means contact permission only; never fold "is a giver" into it. (BUILD-94)
- **A gift makes the person a donor inside `recordGift`, and it replaces "other".** Logging hours marks the
  person a Volunteer (`markVolunteer`). Someone created from a volunteer file is a Volunteer, never a donor. (BUILD-94, BUILD-98)
- **Say "people" in a count sentence once a non-donor is on the page.** When every row is a donor, keep
  the output byte-identical ("donors"). (BUILD-94)
- **Treat an organisation as a donor.** `donors.kind` is person, organisation or anonymous (NULL means a
  legacy person). A person named beside the organisation goes in `contact_name`, never into the donor's name. (BUILD-84)
- **Treat a funder's EIN as identity.** `donors.funder_ein` is unique, and an `ein_already_on_file` 409 is
  a merge, so present it as one. (BUILD-100)
- **Never move hard credit.** Household totals and household soft credit are derived at read time from the
  same gift rows. Never store either on a column. (BUILD-14)
- **Store a gift soft credit as a row pointing at the gift (`gift_soft_credits`).** Nothing that totals
  money reads it. Reports stay hard unless `?credit=soft`, which adds a column and changes no total or
  rank. (BUILD-98)
- **Keep households loose.** A person belongs to at most one. Deleting a household unlinks its members
  (SET NULL) and never cascades. Only one proposal per fund may be open per household. (BUILD-14, BUILD-99)
- **A household is theirs only when everybody in it is, on every surface (FIX-232).** For staff who see only their own
  people, somebody whose household isn't theirs reads exactly as somebody in none, and nothing says more. A read that
  names, counts or adds up a household asks `server/donors/theirView.js` or `server/auth/portfolio.js` first.
- **A household can be a row; its people keep their own.** A place on the Top 100 is a person
  (`portfolio_members.donor_id`) or a household (`household_id`), never both (a CHECK). A household's row is its
  people's money added at read time (`shared/numbers/householdGiving.js`: Lifetime is the `household-giving`
  source, This year is `household-span`, the capacity is the higher Wealth Score), never a stored total. Its owner,
  stage, ask and plan of care are its lead person's (the primary while live), one of each, never a second copy.
  Adding one person of a household offers the household instead; adding a household whose person is listed takes
  that place at its rank. The Donors list's "Show households together" (per person, off by default) pages by giving
  unit through the same filter (`server/donors/householdList.js`). Each person keeps their own email, phone, photo
  and contact preferences: an export with households together brings in the household's other people as rows of
  their own, with a Household column and an Addressee line, and an email, call or mail list still leaves out
  anyone whose own preference says no. Never merge a couple to see them together; a merge within 30 days splits
  back into a household from the profile (`server/donors/householdSplit.js`, Data health's own Undo, one
  transaction). (HOUSEHOLD-1)
- **A merge is Data health's `mergePeople` (routes/dataHealth.js), and every person pointer is in `MERGE_REFS`.**
  `POST /donors/merge` delegates to it. A new column that points at a person (REFERENCES donors, or named
  donor_id / person_id / *_donor_id / *_person_id) goes into `MERGE_REFS` in the same commit, or into
  `NOT_MOVED` with the reason; `tests/clean1-merge.test.js` reads db.js and fails otherwise. A row that
  would break a unique key is set aside whole (the kept person's twin wins) and comes back on undo; a table
  where both rows are real records a person must end first (current membership, year-end statement, open
  proposal per fund, active plan, a source's recurring gift) is `refuse` and the merge stops with a sentence.
  The money foots inside the transaction or nothing is written. Undo restores both people and every row
  exactly for 30 days. Never merge two people from different households in bulk. (BUILD-08, BUILD-98, CLEAN-1)
- **A merge keeps the other email as `email2`, "Second email" (FIX-87).** No send path reads it. A person makes it the main one
  (`PATCH /donors/:id/contact { swapEmails }`), which a suppressed address refuses.
- **A record and the timeline line that tells of it are deleted together (FIX-87).** `server/donors/ownLine.js`; a line about
  something kept elsewhere offers "Remove this line" (`shared/timelineEcho.js`), never Delete.
- **A person search ignores apostrophes, hyphens, periods and accents on both sides (FIX-87).** `personMatch.js` `NAME_HOLDS`.
- **A loose reading of a name is offered in the top bar only, and never decides who a list, a gift or an import means
  (FIX-101).** `closeSpelling.js`, read only for `GET /search?close=1` and only when the exact rule found nobody. Enter never
  opens one. `personMatch.js` stays exact: lists, select-all, pickers, groups, the Trash and imports act on whom it names.
- **Undo takes back only what the merge put there (FIX-275).** Newer merges are taken off and made again in the same step; an edit goes to the person
  whose detail it replaced. What a gift started since the merge goes back with the gift (FIX-282). A new `donors` column is named in `mergeUndoKeeps.js`.
- **A merge asks about a gift both records hold (FIX-63).** `shared/numbers/sameGifts.js` is the one rule: the same
  payment id, or the same day, amount, fund and source unless each carries its own payment id. Compare lists each pair as
  "Same gift?", starting on Same gift; one copy goes, kept whole in `donor_merges.gift_undo` for Undo. A copy with a
  receipt, refund or pledge never goes, and staff can drop only a gift they entered (SECURE-1). A door with no compare
  screen (bulk, Accept, an event pair, `POST /donors/merge`) refuses and says to press Compare. Each product does its own part
  of a merge (`server/donors/mergeParts.js`): Money the receipt and ledger line, Outreach one thank-you draft per person.
  The audit row is the kept person's, names nobody in its sentence, and is one per merge.
- **Steward suggests; staff apply.** Data health (`dataHealth.js` is the pure rules) proposes duplicates,
  address tidies (offline, `parse-address`, flagged rather than guessed whenever a word would be lost),
  email fixes and change-of-address moves; each change is a POST a person pressed. "Not a duplicate" is a
  `data_health_dismissals` row by the two ids, so it survives every later import. A bounce mark clears only
  on a separate confirm. The old address is kept in `donor_address_history`. (CLEAN-1)
- **Titles and suffixes that contradict are two people (FIX-294).** Mr. and Mrs., Sr. and Jr.: never a duplicate pair, whatever else they share. When only one
  side has "Mrs." or a suffix, or a plain name sits beside both, the pair is at most medium and says why, so no single press merges it. One reading
  (`shared/importShape/twoPeople.js`), asked through `server/dataHealth/writtenApart.js` by every list, bulk press and assistant answer. Work out who is apart
  before looking at "Not a duplicate". A new way to merge without a person looking at both records must ask it too.
- **Staff see how the file wrote somebody; donors never do (FIX-294).** When the file gave a title the saved name doesn't have, the profile, the search and Data
  health say it ("In your file: Mrs. Sam Reed"), through `server/dataHealth/inYourFile.js`. It is never a name, a salutation, a greeting, a letter or an envelope.
- **A sure pair is one person's records; anything less is shown, never pressed through (FIX-307).** Two first names count as one only when they are the same or a
  sure nickname (`shared/nearNames.js` `surelyOneFirst`; a short name that fits a man and a woman isn't). Two different middle names, a couple's own record beside one of them, or a short name between two
  people, are never sure. The pair is still offered, at most medium, and says why (`server/dataHealth/mayBeTwo.js`). Names a merge set aside still count.
- **"Not a duplicate" goes with a person through a merge (FIX-307).** The row in `data_health_dismissals` is never rewritten: readers follow `donor_merges` in
  force (`server/dataHealth/answered.js`; in SQL, `ANSWERED` in `shared/numbers/sameThanks.js`), so an Undo in any order puts the answer back. A new reader uses one of the two.
- **A name or an email already on file is shown before a second record is made (HONEST-16).** `server/donors/personOnFile.js`
  asks (409 `person_on_file`) for + Add, Record a gift's + New person, To confirm's new person, Add a volunteer and a voice
  memo: Open them, or Add anyway (`confirmNew`). A form sends `askFirst`; an import keeps its own matching.
- **Data health counts duplicate GROUPS (`server/dataHealth/groups.js`, HONEST-16).** Three records of one name are one group
  of three. Accept merges the whole group into the first added; "Not a duplicate" answers every pair in it.
- **Search says when the Trash holds a match (HONEST-16).** A person in the Trash is never listed in search; `inTrash` on
  `GET /search` counts them, and the top bar says so with a link. Not for a portfolio user.
- **Spouses are a family, never a duplicate (FIX-59).** Two people of one surname with two different full first
  names (not one cut short, not a short name a letter off) who share an address, email or phone are offered under
  Data health's "Possible families" (Make one household / Not a family), never as a pair. A shared phone with two
  different names is nothing. A near-duplicate by name alone (`shared/nearNames.js nearDuplicate`, the import's own
  reader) is a low pair that says "name only". Two spellings on one event's list are asked as the import asks ("Is
  Fran the same as Frances?"): Same merges through `mergePeople`, Different is a `pair` dismissal; both undo.
  A name with markup or a bracketed note is cleaned on her click, the note moved to Notes (`name_fixes`
  kind `name_notes`, Undo restores name and Notes). Data health re-runs in the background after an import, its
  undo, a merge, a merge's undo and a bulk delete (`recheckSoon`), and says when and why.
- **Compare and merge starts on the kept record (ADDRESS-1).** Every field, the street and apartment among
  them, starts on the KEPT record's value (`dataHealth.js keptFirstChoices`); a field the kept record leaves
  blank starts on the other's, so nothing is thrown away by default, and the address moves as one piece.
  "Keep the other record instead" starts every field on that one's (`choicesFor`). The button names the record
  the merge makes ("Merge into <the picked name>"). The bulk merge, where nobody looks, keeps `defaultChoices`
  (the newer non-empty value).
- **A mailing address is edited where the person is edited.** The Edit form and + Add carry Street address and
  Apt, suite above City; `PUT /donors/:id` touches `address`/`address2` only when the request carries them, and
  a change is kept in `donor_address_history`. Every field in those forms has a visible label. (ADDRESS-1)
- **Splitting a couple gives both people every "do not" the couple had** (FIX-179, `server/dataHealth/coupleSplit.js`). The marks
  come from `NOS` in `mergeMarks.js`, the merge's own list, so a new mark is added there once; they go in with the INSERT. An
  unsubscribe by link counts, one from before FIX-146 too. Email, phone, gifts, notes, tags, groups, owner, board and pipeline stay
  with the first person. The records are read and held inside the save, so a second click makes nobody. Any later path that adds the
  second person keeps this. **Undo of a name fix leaves alone a record where anything was added or changed since** (`nameFixUndo.js`,
  which reads `MERGE_REFS`); a table Steward fills by itself about everybody goes in its `BY_ITSELF`, with the reason. Couples split before it: `scripts/ops/fix179-split-couples.js`.
- **A Data health fix is a row in Recent changes for 30 days, and its Undo never writes over a later change** (FIX-291, `server/dataHealth/recentFixes.js`, `server/pledges/healthDates.js`): a new kind of fix gets its words there; a pledge and its installments go back together or not at all; an Undo that would bring on reminder emails says how many donors and waits for a yes.
- **A merge keeps every "do not" either record had, and Undo and Cancel never lose one** (FIX-137, `server/dataHealth/mergeMarks.js`).
  Never wins over Always, with who set it and when. A wrong-number mark stays with its number and a returned letter with its
  address; the other record's bounce comes across only with its email, and the kept record's own bounce stays (FIX-136). A new true-or-false column on `donors` is named there or `clean1-merge` fails. Undo puts both records
  back, and a do not (or client) set since the merge goes on **both**; deceased set since stays on the kept one alone, with its
  date and note, and so does the Never a death sets, unless somebody living is back at that email (the send gate reads Never by address). The audit line names what was kept, except the client mark; the timeline has no line.
  An unsubscribe by the link is a mark like the others (FIX-146); pressed while merged, Undo leaves it on both. The Merge window stays
  until she closes it, whichever record was kept: the page's move to the kept record waits for it (`useDonorGone`'s `hold`).
- **Check every client-supplied donor, member or household id with an org-scoped ownership check**
  (`orgOwns`). A foreign id is a 404 and writes nothing. (BUILD-14)
- **An email's attachment stays in the mailbox it came to.** Mailbox sync counts attachments and
  never stores them (the sentence a person agrees to when connecting says so). Every count the app
  shows links to the message in that Gmail or Outlook mailbox, on the email and under the
  Attachments filter (`routes/finance.js mailFileOf`). Storing them would change that promise: a
  decision for Jonathan, not a build. (FIX-22)
- **A file on a conversation or a note is a row in `interaction_attachments`, and its bytes live in the
  asset seam.** `assetStore.js` under kind `ixfile`: the S3-compatible bucket when `PORTAL_ASSETS_S3_*` is
  set, Postgres (`portal_assets`) otherwise. The cap is 10 MB of decoded file, and it and the 16mb body
  parser on `POST /interactions/:id/attachments` are one decision (move both or neither). The types are a
  closed list (PDF, PNG, JPEG, GIF, WebP, HEIC, Word, Excel, CSV, plain text; never SVG or HTML) and the first
  bytes must match the declared type where a signature exists (`interactionFiles.js`). A file opens only
  through `/interaction-files/<assetId>?e=&s=`, a thirty-minute link minted per read for signed-in staff of
  the org, always as a download with nosniff. Delete is soft (`deleted_at`); the bytes age out through the
  90-day retention sweep, and a live row keeps them (`collectLiveAssetRefs`). **Nothing scans these files for
  viruses**: Railway offers no scanner and Steward runs none, which the form says. Adding one means a ClamAV
  sidecar service (or a hosted scanning API) called between the byte check and `putThemeAsset`, with the file
  held back until it answers clean. (PARITY-1)
- **Serve person photos only through the signed, expiring `/person-photos/<assetId>?e=&s=` link.** The HMAC
  covers the org id on the stored row. Expired and wrong-org both get the same 403. Never use
  `/portal-assets`. (BUILD-94)
- **Store a photo as a 512px square WebP, typed by its content, and discard the original.** SVG is refused. (BUILD-94)
- **Keep every bare asset-id pointer, including `donors.photo_asset_id`, in `collectLiveAssetRefs`.**
  Otherwise the 90-day purge deletes a face that is still on a live profile. (BUILD-94)
- **Draw a person with `PersonMark` everywhere**: the photo, or else initials on `var(--org-accent)`, and
  never a grey silhouette. Row surfaces read `GET /people/photos` once through `PhotoContext`, and the
  profile signs its own link. (BUILD-94)
- **Fetch a URL that a spreadsheet supplied only from a drainable queue, outside the import transaction.**
  Pass it through `checkRemoteImageUrl` and check again on `r.url` after redirects. Each row ends with a
  terminal status and the reason stored on the row. (BUILD-94)
- **Geocode once, at write time** (imports and `PUT /donors/:id`), through `markDonorsForGeocoding` and
  `processGeocodeQueue`. Never geocode from the browser. Skip rows whose `geocode_key` is unchanged, and
  dedupe addresses before spending a request. (BUILD-84)
- **Geocode through Geocodio (`GEOCODIO_API_KEY`) or a self-hosted `GEOCODE_NOMINATIM_BASE` only.** The code
  refuses the public Nominatim host. With neither set, no address leaves the server. The map always renders
  and states in a sentence what it lacks. (BUILD-84)
- **Match names with `shared/textMatch.js`, respecting word boundaries.** "Ann Lee" sits inside "Joann
  Leewood", so substring matching lands a gift on the wrong person. (BUILD-84)
- **A gift's timeline entry links to it (`interactions.gift_id`) and holds no copy of the amount.** If it
  does, the profile shows the gift twice. (BUILD-88a)
- **Write event attendance to a person's timeline once,** after claiming `event_attendees.attendance_logged_at`. (BUILD-98)
- **Record an event ticket as a gift through `recordGift`, with `quidProQuoValue`.** A fair-market value
  above the price is refused. The fair-market value is the org's number to enter, and Steward never
  estimates it. (BUILD-98)
- **Record an unpaid sponsor as a pledge with one instalment, never as money.** (BUILD-98)
- **Whoever logged an entry, or an admin, may edit or delete it** (`mayEditLogged`, server/shared/trash.js).
  Conversations (`PUT /interactions/:id`), next steps (`PUT/DELETE /threads/:id`) and tasks. An edit
  stamps `edited_at/edited_by/edited_by_name`; the previous values live only in the audit row, which
  the "Edited" marker reads (`GET /records/:id/history`). A calendar meeting's time and place belong
  to the calendar: Steward refuses to change them and links there (`PUT /calendar/events/:id` edits
  only the note, next step and people). (FIX-14)
- **A delete that offers Undo moves the row to `deleted_records`** (`trashRow`) and Undo puts it back
  whole (`POST /deleted-records/:id/restore`). No reader learns a deleted_at column. (FIX-14)
- **Once a person is deleted, nothing shows them or counts their money (FIX-52).** A person's delete stays soft
  (`donors.deleted_at`, the Donors page and bulk delete); their gifts, pledges and attendance stay as rows. Every
  reader that counts or lists rows hanging off a person asks `NOT_DELETED(alias)` (campaignMatch.js), the same
  question the Donors list asks: Events (list, page, attendee list), campaign and goal pledged, the Home lead card,
  Today, /impact, search tasks and the export sheets. `/org/export/full` stays a whole-table dump on purpose.
  A new reader of gifts, pledges or attendance carries it. Undoing an import finishes removing the people it made
  that were deleted by hand, and says how many.
- **Someone deleted stays deleted (FIX-54).** Only a person's own Undo (the toast, Recent changes) or an
  import preview's Bring them back, each pressed by her, clears `deleted_at`. An import that names a person
  deleted by hand (ID, email or exact name; a record merged away does not count) makes nothing for them and
  sets their rows aside. Bulk delete takes the count she confirmed and refuses any other. Opening Import
  takes the last delete's Undo toast down.
- **A person who comes back closes every deletion record of theirs (HARDEN-2).** Every door that clears
  `deleted_at` calls `bringPeopleBack` (personTrash.js), which closes all their open `deleted_records`
  rows in the same transaction. An id taken again by a new row closes its open
  rows (trigger `steward_person_row_forgets_trash`, db.js); records are closed, never deleted. Old leftovers: count with
  `scripts/ops/stale-deletions-readonly.sql`, close one org at a time with `scripts/ci/close-stale-deletions.js`.
- **Every Undo toast comes from the one host** (`offerUndo` in `EditHistory.jsx`, mounted on
  document.body). A screen never renders its own toast: one drawn inside the screen dies when that screen
  re-renders away. The ten seconds stop while the pointer or focus is on it or the tab is hidden. (FIX-25)
- **Pledges, asks, relationships and households follow the same rules** (owner or admin, `edited_*`,
  delete via `trashRow` with an `undoId`). Rows that go with a row (a pledge's instalments, a
  household's members, a calendar meeting's `interaction_id`) ride in `row_data.__with` and Undo puts
  them back (`TRASH_WITH` / `RESTORE_WITH`). A pledge with any payment applied is never deleted: 409
  with a sentence; write it off instead. (FIX-14 Part 2b)
- **The audit log has one name for each kind of thing (FIX-121, `server/shared/auditNames.js`).** A new removable kind gets a
  `KIND_NAME`, the same name its edit route logs. An old row is read by `AUDIT_TYPE_SQL` and `AUDIT_ACTION_SQL`, in the
  column, the filter, its choices and the CSV alike. Two different things never share a name.
- **An audit row's Description is built on read** (`auditTrail.describeAuditRow`, names resolved by
  id in `auditPeople`), and an edit carries `changes.record.donor_id` so it stays findable by person.
  The log's home is Settings, Audit log; Finance, Exports links there. (FIX-14)
- **A volunteer file is FOUR column families, not one.** `shared/volunteerImport.js` reads people,
  contact details, hours history, and the two dated things that decide whether somebody may work
  (waiver, background check) out of one file. Five presets: VolunteerHub, SignUpGenius, Wranglr,
  Bloomerang Volunteer, and a plain spreadsheet, which is what a small organisation usually has.
  The vendor preset maps first and the plain reader FILLS WHAT IT DID NOT NAME, because a real
  export has been edited: a "Waiver Signed" column somebody added to a SignUpGenius report was
  silently dropped until it did. A credential cell that is a TICK ("yes", "signed") and not a date
  is refused by line and reason, never given today's date: what a screening is worth is its date.
  A shift dated in the future is a sign-up, not hours worked, and is refused too. (VOL-2)
- **The preview writes nothing and the import re-plans.** Same shape as the donor and grant
  imports: the browser parses with `parseFileToSheets`, the SERVER decides everything in
  `POST /volunteer-hub/import/preview`, and `POST /volunteer-hub/import` re-plans from the rows
  rather than trusting the screen. People are matched by EMAIL FIRST, then by name when exactly
  one person has it, so a volunteer who already gives is linked to the record they already have.
  (VOL-2)
- **The undo is exact, by import id.** Every row an import creates is stamped with its
  `imports.id` (`volunteer_shifts.import_id`, `volunteer_credentials.import_id`,
  `donors.volunteer_import_id`), and the undo deletes by that id alone: a "remove everything from
  the last five minutes" undo would take the shift a coordinator logged by hand while it ran. A
  person the import merely MATCHED has no stamp and is never removed. A person it created but who
  has given, or has a shift it did not write, is KEPT and named with the reason. (VOL-2) A volunteer
  coordinator reads one reason for every kept person: "they have something on their record now". (FIX-172)
- **Nobody who arrives through Volunteers is a donor.** Add and import both write
  `person_types ["volunteer"]`, no gift, no donor tag. The record says donor when they give and
  not before, and the screens say so in words. (VOL-2)
- **Opened from Volunteers, a person is a volunteer first.** `GET /volunteer-hub/person/:id`
  answers with upcoming shifts, hours, waivers and checks, and groups; GIVING is the last field,
  present only when they have actually given, and absent from the payload entirely for the
  volunteer coordinator role. The role is a security boundary, so the server decides it rather
  than the screen choosing what to draw. (VOL-2)
- **A shift reminder is a DRAFT, and so is a shift's thank-you.** The hourly sweep writes one reminder
  draft per person confirmed on tomorrow's shifts, and check-in writes one thank-you draft (the org's
  COMMS-2 volunteer template, with the SURVEY-1 link) into `milestone_drafts`, keyed `vol:<kind>:<signup>`
  so a second pass writes nothing. Staff send them from Schedule, To send, in one tap, through
  `sendMilestoneDraft`, so every mail rule applies at the press; a refused one is marked failed with its
  reason and is not retried by the next press. Nothing reaches a volunteer without a person pressing Send.
  `volunteer_reminders_enabled` no longer decides anything. (PARITY-3, replacing VOL-2's sending sweep)
- **A shift has roles, and capacity is decided per role.** `volunteer_slot_roles` (name, needed); a sign-up
  carries `role_id`, and `signUp` counts and waitlists per role under the same slot lock, so a freed place
  goes to the first person waiting for THAT role. A shift with no roles keeps its one capacity. Every
  number under a shift (needed, scheduled, short, waitlisted, hours) is `VS.shiftFooter`, computed once
  in `scheduleRows` and read by the calendar, the roster, the public page and the CSV; short is counted
  role by role. A conflict is one person with a place on two shifts that overlap; back to back is not
  one. A draft shift (`published = false`) is the coordinator's: the public page and Your page cannot see
  or join it. (PARITY-3)
- **Check-in writes the hours, from the shift's own times, dated the day they are here** (the org's today, never the planned date, so an early check-in cannot write hours in the future). Linked to the opportunity and
  shift (`volunteer_shifts.opportunity_id/slot_id`), editable after on the person's record. Check-out
  only marks the sign-up done. (PARITY-3)
- **A place given up is said to staff and drafted for, never sent (FIX-216).** A volunteer's own cancel makes one task,
  to whoever made the shift (while they are staff with Tasks), else the first admin. Whoever moved up from the waiting
  list gets one draft in To send, for a volunteer's cancel and a staff one alike, set aside once they lose the place or
  the shift passes. An archived event's shifts take nobody new from a public page or a volunteer's own; staff still can.
- **An event has a volunteer team.** A shift made from the event page carries `volunteer_slots.event_id`
  (through the one shift write, POST /volunteer-hub/slots with eventId); the page lists its shifts and who
  is on them (`server/volunteers/eventTeam.js`). (VOL-3)
- **An erasure is about the person and every record merged into them (FIX-241).** `server/erasure/family.js` says who that is, once;
  a new step of `erasePerson` takes its `ids`, never the one id. It holds the `merge:<org>` lock that merge, Undo and Split hold.
  Undo and Split refuse once either side is erased, and a record merged away is erased through the one kept. A product's own table
  that holds a person registers with `server/erasure/alsoErase.js`. Whoever was marked do not email goes on the do-not-email list.
- **Erasing a person takes their volunteer applications** (theirs, or nobody's and sent from one of their addresses), their
  volunteer record and page sign-ups. An approved application whose person is gone shows a Delete; a live
  one's is refused. (VOL-3)
- **A group signs up on a screen now.** Volunteers → Schedule → Groups. A group is a LABEL on a
  set of sign-ups, never a person: every member is their own record with their own hours, and
  capacity is still decided by the database, so a group of twelve at an eight-place shift gets
  eight confirmed and four waitlisted. (VOL-2)
- **A birthday is a month and a day; the year is optional.** `donors.birth_month/birth_day/birth_year`,
  whole or empty by a CHECK, one parser for every door (`shared/birthday.js`: the profile, both import
  paths, the server's re-check). A cell it cannot read is refused, never guessed. February 29 is
  remembered on the 28th in a year without one, and the Birthday journey fires on the org's own date. (PARITY-3)
- **The volunteer record lives on the person.** The profile's Volunteering section (main column with
  hours, under More without): this year and lifetime through the one `volunteer-hours` figure source, the
  hours log filtered by dates and opportunity with its CSV, hours given as hours, hours and minutes, or
  start and end (`VH.validateShift`), edit and delete through the audit write, qualifications
  (`volunteer_qualifications`: skill, certification with expiry, tag), checks and waivers, application
  answers, and notes kept `internal` or shown to the volunteer on Your page. Each logged shift is on the
  timeline as Volunteer service. The glance line opens the same source. (PARITY-3)
- **Make a volunteer through `makeVolunteer`, and only through it.** The profile's More > Make a
  volunteer, Volunteers > Add a volunteer (which searches people on file and links the one picked)
  and the Agent all call it. It never makes a person: it marks the Volunteer role and keeps their ONE
  `volunteer_records` row with hours a week, days and roles (and makes a paused or former volunteer
  active again); a second call updates that row. It never writes an application: Applications are only
  what came through the volunteer page. That row is what puts them in the Volunteers group. The fields
  are edited on the profile's Volunteer tab. (FIX-24, VOL-3; a pre-VOL-3 staff application is read as
  the record until `scripts/ops/vol3-staff-records.js` moves it)
- **A public address names its organization, or is refused when anybody holds it (FIX-306).** An opportunity is at
  `/volunteer-with/<organization>/<opportunity>`, written only by `volPath` and read only by `opportunityAt`
  (`server/volunteers/address.js`), which takes the organization. Addresses shared before (`/volunteer/<word>`) still
  answer: one organization, straight there; more than one, a page asks which; a form already open goes by its shift. `apply` is the
  application form's. Events take the other half of the rule: their address is refused when it is taken.
- **A volunteer applies; a coordinator approves.** `volunteer_applications` holds what the public page
  sent and is not a person. Approve matches by email under `withAdvisoryLock('donor:org:email')`: one match
  is that person (a donor stays one record, now also a Volunteer); two or more and staff choose; none and
  a person is made. Decline sends nothing. The page's words are stored only after `sanitizeRichText`
  (an allowlist: headings, lists, links to the web or mail, `/portal-assets/` or https images, YouTube
  and Vimeo players). A waiver upload is stored as kind `volapply`, never written into a public page, and
  served to signed-in staff only. (PARITY-3)
- **Show me's rules are donor list rules too.** `notGaveFrom`/`notGaveTo` (no gift above zero in the
  range; a refund is not a gift), `notDeceased`, `monthly` (a running monthly recurring gift), `city`
  (case-insensitive, whole name), `gaveEvent` (a gift stamped with that event) and `gaveOver` (more than N
  dollars in all, counting only gifts to `gaveEvent` and inside `gaveFrom`/`gaveTo` when those are set)
  are `buildDonorFilter` rule keys, so the list, its export and a Group run them. (PARITY-4)
- **The Volunteers list is the donor list's filter.** The volunteer rules (opportunity, on a shift in a
  range, hours over or under N in a range, gave in a range, qualification, application answer,
  availability, active) are `buildDonorFilter` rule keys, so a Group saved from the list is the same rows.
  A coordinator gets no giving column and a giving filter from one is refused (403). The default
  Volunteers group (rule `volunteer=1`: a logged hour or an approved application) is made by a POST from
  the screen, and its page adds "Volunteers who have never given" (`group-never-gave`). (PARITY-3)
- **Count volunteer hours in integer hundredths.** A shift must be more than 0 and at most 24 hours, enforced
  by the route and a CHECK. An imported shift is unique on (person, day, hours, role). (BUILD-98)
- **Staff copy the volunteer self-log link; Steward never sends it.** It is an HMAC over org, person and a
  180-day expiry. Its GET only renders, and a bad token is a 404. (BUILD-98)
- **Leave `stage` NULL until a human places someone,** and keep inferred stages in `suggested_stage`. Boards
  and portfolios read `COALESCE(stage, suggested_stage)`, and the card says which one it shows. (BUILD-83)
- **Show the first name everywhere through `firstNameOf`.** Keep the wealth score hidden until
  `WEALTH_SCORE_DEFINITION` and `WEALTH_SCORE_SOURCE` hold real strings. A vendor wealth screen is kept as
  text and never feeds `wealth_score`. (BUILD-88a, BUILD-99)
- **Put a hard bounce or a complaint on the person, with the date and reason, on the profile and the
  timeline.** `email_unreachable` blocks transactional mail too. (BUILD-94)
- **Serialise live donor creation per email with `withAdvisoryLock('donor:org:email')`.** Never add
  UNIQUE(email). (BUILD-27)
- **Never create a donor from inbound email.** Mail to an address that several people share (a couple, for
  example) waits in Unmatched. (BUILD-87)
- **Give each profile panel its own "couldn't load" state.** Do not swallow a failed fetch into an empty
  read (`.catch(()=>setX([]))`). Report a failed async stream in its panel. (BUILD-84, BUILD-98)
- **"Meetings with this person" is `meetings.js` and nothing else.** Calendar meetings not logged
  afterwards plus meeting interactions, each dated by its civil day in the ORG's zone (never the UTC
  day), held when it has happened. Last met, Meetings this year, the rhythm strip, the timeline's
  Meetings chip, Coming up, No meeting since, meetings per staff, Visits YTD and the meeting brief
  all read it. A conversation date is the day the person chose, and a client "today" is
  `client/src/lib/orgToday.js`, never `toISOString()`. (FIX-14, `tests/fix14-meeting-counts`)
- **A note's suggestion is a chip, never a write.** Next step, spouse to household and planned-giving
  prospect come from the after-meeting engine (AI switch, the simple reader as fallback) and change
  nothing until a person presses one (`POST /interactions/:id/chips`). (FIX-14)
- **The profile is one header, one row of tabs and a full-height rail (PROFILE-1 header, 14 Oct).** The
  seven numbers are in the header and nowhere else; the tabs replace the old chips; the rail's cards come
  from one read (`GET /donors/:id/rail`) and a card with nothing to say is not drawn. Anything added to the
  profile gets a row in `docs/profile-1/inventory.md`, which `tests/profile1-everything-clicks` reads.
- **The profile has one of everything.** One timeline (the list tabs and Lately, calls and notes included),
  one next step (the rail, with Edit/Delete/Undo), one ask (the Overview's card; every row on Asks & pipeline), one
  Rhythm panel (past touches from the timeline's sources, planned journey steps and next steps, the
  journey picked or changed there). An empty section is one line with its add button. Drafting,
  Suggested, Brief me, Add a task, Erase and Delete are under More. (FIX-14 Part 3)
- **The profile's numbers foot.** Lifetime is every gift row, refunds negative; the gift count is the rows
  above zero; Average gift is Lifetime over the count (figure source `donor-average-gift`, measure
  `per_gift`), and its line names a refund it took off or an imported total it leaves out. Soft credits
  and pledges are in none of them. A booked meeting is never counted as a meeting held, so engagement
  agrees with Last met. "Everything with" opens on All for every record; the filter is not remembered.
  Phone numbers render through `shared/phone.js` (`<Phone>`), formatted with a tel: link. The stage
  `steward` is labelled "Ongoing care". The header is the same with or without a photo: Back on its
  own line, the mark top-aligned with the name. (POLISH-1)

- **The Donors list is one registry and one filter (LIST-1).** Columns and filters come from `donorList.js`
  (`FIELDS` plus the org's custom fields); a filter is `where` JSON compiled into `groups.js buildDonorFilter`,
  never a second query. A new filterable field is added there, reusing a buildDonorFilter rule when one exists.
  A number in a column is the profile's (stored totals the NUMBERS-1 checker guards, or the same figure source
  set-wise), never a new computation. Layouts are per person; only an admin sets the org default. A filter
  Steward cannot run is refused with a sentence, never dropped.
- **The Donors list shows what she asked for (LIST-2).** The address holds every filter (stage, owner, tag,
  chips, sort and its direction), so a reload and Back keep them. A money filter and the Lifetime cell read
  `shared/numbers/` (the profile's sum), never the stored copy. A column sorts by its own value with `id` as the
  tiebreak; Name is last name then first; people with no gift sort last either way (`donorList.sortSql`). While
  a new filter's answer is coming, the list says "Updating…". A person search (top bar and the list's box) is
  one rule, `server/donors/personMatch.js`: name, email, phone, contact person, household and linked
  organization, case and accents folded. A profile opened by id shows "Loading this person…", or "We couldn't
  find this person", never a record drawn from a bare id. Data health's "People and their businesses" counts
  each person and organization once, and a domain two organizations share proposes nobody.
- **One row of controls, then the donors (FIX-102).** Beside the title: Log a touch, Record a gift, Add a person, Import.
  Under it one row, never two: search, her tabs, More lists, Filters, List options (`client/src/components/donors/ListRow.jsx`).
  A tab that doesn't fit goes into More lists; under 1024 px one button names the open list. A new control goes in the menu
  it belongs to, never above the list: how to pick people is More lists, what narrows them is Filters (each filter once),
  how it looks and the export are List options. Every filter that is on is a chip on the line under the row, which is there
  only then. The menus are `MenuPanel.jsx` (Esc, a click outside, or opening another closes one; focus goes back) and their
  contents load when opened (`panels.js`), so Donors' first download doesn't grow. Owner totals are Team's, from
  `GET /portfolio/officers`, never a sum in the browser. A long explanation goes behind `HelpLine`'s "?", a button and not a
  hover title.
- **A custom field column sorts by its value (LIST-4).** `server/donors/cfSort.js`, from `groups.buildDonorFilter`:
  the `cf:<key>` key is looked up among the org's own fields and only the stored key reaches SQL. Number and money
  by value, date by day, select in the field's option order, text case-insensitively, checkbox Yes first descending,
  blanks last both ways; multi-select does not sort. SQL patterns hold no `?` (the db layer reads each one as an argument).

- **An open pledge sits at the top of the profile (IMPORT-5).** `OpenPledgeBanner.jsx`: "Open pledge: $20,000 · $0
  received · next due Dec 31, 2026 · 2 more installments", each installment with its state, Record a payment (the gift
  form on that pledge, the one gift path) and Send a reminder (a task with the reminder drafted; nothing sends). Its
  figure is Fundraising's `pledges-open` source for that person; `assertSurfacesAgree` checks profile = Fundraising =
  Home ("pledges"). The Donors list column is "Open pledge" (`pledge_balance`) with the "Has an open pledge" filter.

- **"About them" is a column, not a Note (DATES-1).** `donors.about_them`, 500 characters at most, read first at the
  top of the profile's About box, edited in place (`PATCH /donors/:id/about-them`). It is in the export and erased with
  the person, in Brief me and Atlas's drafting context, and importable; it never appears in the Notes tab or timeline.
  FLOWS-18: a draft email opens with its detail (`shared/draftAbout.js`); DATES-1's "for tone only, never stated" was why
  Draft an email stayed a form letter. The draft is hers to edit before anything goes.
- **"Mail came back" is about one address, never the person (FIX-183).** `donors.address_unmailable`, its reason and its day.
  Whatever writes an address asks `server/donors/addressMark.js` `isMove`: another street, apartment, city, state or ZIP, or none,
  takes the mark off (`clear`); St for Street, capitals, Maine for ME and a ZIP+4 don't. An Undo that puts an address back puts the
  three columns back with it. No database trigger: a merge and an Undo write both together. The test lists every file that
  writes an address. Nobody else in the household is marked. By hand: `POST /donors/:id/mail-came-back`.
- **A marked address gets no letter, label or place on a mailing list, and whoever is left out is named (FIX-183).** `held(d)` in
  `letterSet.js`, `householdExport.js` (a mailing also needs a full address; no list holds somebody deceased; "Everyone" holds
  all), `weekNotes.js`, the one-person letter, and `reach.js` (no email and a marked address is no way to reach them). A paper
  opened for one person alone still prints.
- **A spouse or partner's name on file is shown with how letters greet them (FIX-316).** About, `PATCH /donors/:id/spouse`.
  `partnerIn` (`shared/partnerName.js`) says what is a name, `shared/greeting.js` how it is greeted, and paper reads it through
  `spousesOnPaper`. Cleared is `""`, never NULL: NULL is "nobody ever said".

## Gotchas
- **An `<img>` backend path missing from vercel.json fails exactly like "no photo uploaded".** Proxy
  `/person-photos` and every bare backend path before the SPA catch-all. `scripts/ci/local-preview.js`
  derives its table from vercel.json. (BUILD-95)
- **An `http://169.254.169.254` fixture is refused by the protocol check** and never exercises the
  metadata rule. Use an https URL for that case. (BUILD-94)
- **A `//` comment inside a SQL template literal is SQL.** It raised 42601 inside `recordGift`. Put the
  comment above the `await run(`, or use `--`. (BUILD-94)
- **A fixture that deletes an org with `.catch(() => {})` hides an FK failure** that surfaces as a
  duplicate key on the next run. Reuse the org with `ON CONFLICT DO UPDATE`. (BUILD-94)
- **An untracked new root module (`geocode.js`, `personPhoto.js`) fails in prod with `ERR_MODULE_NOT_FOUND`.**
  `git add` it before `deploy-shape` will pass. (BUILD-84, BUILD-94)
- **The donor profile fires an AI "next move" stream every time it opens.** Its failure is handled in the
  panel. Changing it to fire only on the button is Jonathan's decision. (BUILD-98)

## Where the code is
- `shared/personType.js` — the four types, `normalizeTypes` and `donorOnlySql`; `donorOnly(alias)` in `server.js`
- `server.js` `recordGift` — the one gift path, which also sets person types and writes extras
- `server.js` `POST /donors/merge`, `GET /donors/duplicates`, `householdView` — merge, duplicates, households
- `personPhoto.js` — photo sign/verify/initials/SSRF guard; `PersonMark` in `client/src/components/shared.jsx`
- `assetStore.js` `collectLiveAssetRefs` — the list of live pointers that the purge respects
- `geocode.js` — geocoding provider seam; `server.js` `markDonorsForGeocoding` / `processGeocodeQueue`; `GET /geocode/status`
- `shared/volunteerHours.js`; `server.js` `markVolunteer`, `signVolunteerToken` / `verifyVolunteerToken`
- `shared/eventShape.js` — tickets, levels and fair-market value; `shared/giftCredit.js` — soft credit
- `shared/textMatch.js` — boundary-respecting name matching

---

The sections below were moved verbatim from the old CLAUDE.md. Build entries they cite live in `docs/history/` (one file per brief).

## Database tables (moved from the old "Database — key tables and columns")

### donors
- wealth_score (integer), capacity_tier (text), score_confidence (text), score_last_updated (timestamptz), score_rationale (text) — wealth scoring system (automatic, 1 to 10; NOT the Wealth Score)
- wealth_rating (smallint, 1 to 5, check), wealth_rating_set_at, wealth_rating_set_by, wealth_rating_set_by_name — the Wealth Score a person sets (WEALTH-1, major-gifts.md); never in a JSON answer under this name
- stage (text), total_giving, last_gift_date, last_gift_amount, gift_count, tags (jsonb), notes
- status (text) — giving tier: new/mid/major/lapsed (separate from stage!)
- assigned_to (text), assigned_to_name (text) — MGO portfolio assignment
- city, state, zip — for Donor Map geocoding
- planned_giving (boolean) — set true when first planned gift is indicated
- stripe_customer_id (text) — captured at subscription checkout completion; needed to build a card-update Checkout session without the donor logging in (see "Recurring gift recovery" below)

### Donor deletion (soft delete + purge)
- `DELETE /donors/:id` (requireAuth + requireAdmin) — **also a soft delete** as of 2026-07-16: sets `deleted_at=NOW()` exactly like bulk-delete (it was a leftover hard DELETE that threw FK violations for any donor with gifts — a recurring Sentry error). 404 on unknown/cross-org/already-trashed. Hard deletion is purge-trash's job only.
- `POST /donors/bulk-delete` (requireAuth + requireAdmin) — soft delete: sets `deleted_at=NOW()`. "Trash." Directory/reports/donors.csv exclude trashed donors, but their gifts/interactions stay in the DB (and appear in exports via LEFT JOINs).
- `POST /donors/purge-trash` (requireAuth + requireAdmin, no body, API-only — no UI yet) — **permanent** hard delete of every trashed donor in the org plus all donor-scoped children, in FK-safe order inside one transaction: receipts + pledges first (they FK both donors AND gifts), then milestone_drafts/note_reminders/donor_materials/planned_gifts/custom_field_values/sequence_enrollments/payment_recovery_events/recurring_subscriptions/tasks/interactions, then gifts, then donors. Volunteers are unlinked (donor_id→NULL), not deleted; event_attendees keep the attendance record (FK is ON DELETE SET NULL); donor_relationships/campaign_recipients cascade themselves. `fin_transactions` deliberately untouched (org bookkeeping; has no donor_id column — see Finance tables note). Returns `{purged, children:{table:count}}`. Idempotent. Like all DELETE-shaped routes, never `checkWriteAccess`-gated. Built 2026-07-16 for the CREO test-donor cleanup (the "future permanent-purge" the bulk-delete comment anticipated).

### Duplicate merge (BUILD-08 Phase C — 2026-07-17)
Data-hygiene tool in the Donors area ("⇆ Merge duplicates" toolbar button → `MergeDuplicatesModal` in Donors.jsx). Reference pattern: Givebutter Data Hygiene — merge into the chosen primary, keep the non-primary's data.
- **`GET /donors/duplicates`** (requireAuth, staff-level, org-scoped, read-only) — candidate groups, two tiers: `email` (same email case-insensitive, the confident tier) and `name` (same normalized name, or edit distance ≤2 within a first/last-token bucket so detection never goes O(n²) org-wide). Declared BEFORE `/donors/:id` (Express order). Caps at 50 groups.
- **`POST /donors/merge`** `{primaryId, secondaryId}` (requireAuth + `checkWriteAccess` — staff-level deliberately, matching the everyday-hygiene bar of note-reminder sends, not the admin bar of purge; write-gated because its purpose is consolidation, not deletion, so the DELETE-routes-ungated convention doesn't apply). 404 on unknown/cross-org/trashed donors, 400 on self-merge. One transaction: plain `donor_id` reassign across gifts/interactions/pledges/receipts/milestone_drafts/note_reminders/donor_materials/planned_gifts/payment_recovery_events/recurring_subscriptions/tasks/volunteers/campaign_recipients; the three UNIQUE(x, donor_id) tables (`custom_field_values`/field_id, `sequence_enrollments`/sequence_id, `event_attendees`/event_id) resolve conflicts as **primary's own row wins**, secondary's duplicate dropped, non-conflicting rows moved; `donor_relationships` re-points both sides then drops now-self-referencing rows; blank primary scalar fields fill from the secondary (never overwrites non-blank — the officer chose the primary for a reason), tags union, `planned_giving` ORs; secondary is **soft-deleted** (trash, recoverable until purge-trash); a merge note is logged as a `note` interaction on the primary with reassign counts. `recalcDonorSummary` runs after commit (its `parseInt` on total became `parseFloat` with the Phase B NUMERIC migration).
- UI: candidate groups with SAME EMAIL / SIMILAR NAME badges → expandable side-by-side compare table → radio "keep this record" → confirm → merges every other record in the group into the primary via sequential pairwise calls. `isReadOnly`-gated merge button with the standard tooltip. Warm empty state when the list is clean.
- **Verified** (tests/donor-merge.test.js — committed, local scratch stack): **50/50** — detection both tiers, all 13 plain child tables + 3 unique-constrained tables reassigned with conflicts resolved correctly, relationship self-reference dropped, fill-blanks/preserve/tags-union, aggregates recalced ($140.50/3 gifts incl. a cents amount), soft-delete + merge note, pair disappears from duplicates after merge, cross-org 404 both directions with no side effects, trial_expired org 402. Plus a live UI pass driving a real merge through the modal. Screenshots: docs/donor-merge-2026-07-17/.

### interactions
- type: call | meeting | email | gift | event | note | stewardship | stage_change | planned_gift | material | email_open
- created_by (user_id), logged_by_name (user name display string)
- metadata JSONB — Gmail interactions store `{gmail_message_id, from, to, subject, direction}`; stewardship stores `{stewardship_type, detail}`
- `DELETE /interactions/:id` (requireAuth, org-scoped, 404 on zero rows; no `checkWriteAccess` per the DELETE-routes convention) — removes a mis-logged touchpoint. Everything is deliberately deletable, including Gmail-synced rows: the route records the message id in `gmail_sync_exclusions` first (see Gmail integration → Tables) so the deletion sticks across sync passes. UI: hover-reveal 🗑 (class `tp-del-btn`, always visible ≤768px) on `TouchpointTimeline` entries (Overview tab) and the Activity Log cards in Donors.jsx — browser-confirm, optimistic removal, refetch on error. Grants.jsx also renders `TouchpointTimeline` but for `grant_interactions` rows — it passes no `onDelete`, so no icon there (this route only handles `interactions`)

### Voice memo capture (shelved)
Backend, Whisper transcription, and extraction logic are fully built and functional — **shelved from the UI only** (2026-07-12) as an unproven-adoption-assumption bet, not a broken feature. Re-enable by uncommenting the `VoiceMemoModal` import/state/button in App.jsx and Donors.jsx (marked `// SHELVED — ...` at each site).
- Two-step, human-in-the-loop flow: `POST /voice-memos/transcribe` uploads audio + transcribes via Whisper + runs one narrow Claude extraction pass, but **saves nothing** — the officer reviews the transcript and suggestions client-side first. `POST /voice-memos/save` (checkWriteAccess) is the only route that persists anything (the interaction, and optionally the extracted detail/follow-up task, only for whichever the officer confirmed).
- Requires `OPENAI_API_KEY` (Whisper) — was never actually added to Railway, so this was never live end-to-end even before being shelved. If unset, `/voice-memos/transcribe` returns a clear 500 rather than failing silently or stubbing a fake transcript.
- `VoiceMemoModal` component still lives in shared.jsx, unused but intact.

### DonorProfile tab system (left panel)
- Tabs: Overview | Gifts & Pledges | Funds | Materials | Activity
- Overview: stat cards, giving history chart, tags, notes, tasks, touchpoint timeline (unchanged)
- Gifts & Pledges: full gift table with inline edit/delete, Add Gift form with campaign attribution, CSV export, planned giving section
- Funds: fund affinity bars, restricted vs unrestricted split, suggested ask callouts
- Materials: drag-and-drop upload, base64 <1MB, view/delete grid
- Activity: mode toggle (Activity Log | Stewardship Timeline); type filter pills; Log Stewardship form (8 types); vertical timeline with auto-detected milestones

### Events tables
- `events` — id, org_id, name, event_type (gala/cultivation/site_visit/board_meeting/volunteer/webinar/other), date DATE, end_date DATE, location, description, capacity INTEGER, status (upcoming/completed/cancelled), revenue NUMERIC, cost NUMERIC, notes, created_at. PARITY-2 adds start_time/end_time (civil HH:MM, org zone), hero_image_url, hero_video_url, gallery JSONB [{path, caption}]; `event_levels.benefits` JSONB (one line each, sponsor cards).
- **Check-in at the door is the one kiosk (`EventKiosk`), reachable from both guest lists.** Fundraising > Events opens it from "Check in at the door"; it is not rebuilt per screen. (PARITY-2)
- **The drawn room extends the FIX-11 rows, never a second seating model.** `event_tables.shape` (round/long), `event_attendees.seat_no` (the chair) and `vip`. `seatPlaces` (shared/eventShape.js) decides who is on which chair for the screen, the print sheets and `applySeating` alike; a guest with no `seat_no` takes the lowest free chair. A chair someone else is on is refused by name, never swapped. (PARITY-4)
- **The camera reads the ticket; the server decides.** The kiosk uses the browser's BarcodeDetector where it reads QR, and jsQR where it does not (Safari, Firefox; loaded only when the camera starts, FIX-26), with the code box beside it, all into one handler that posts the whole string to `POST /events/:id/scan`. A second scan of a checked-in ticket (and a second check-in by name) answers `already_in` and writes nothing. (PARITY-4)
- `event_attendees` — id, event_id (FK→events CASCADE), org_id, donor_id (FK→donors SET NULL), name, email, status (invited/confirmed/attended/no_show/cancelled), gift_amount NUMERIC, notes, UNIQUE(event_id, donor_id). PATCH to 'attended' + gift_amount > 0 auto-logs gift to donors/gifts/fin_transactions.
- Event type colors: gala=#8b5cf6, cultivation=#10b981, site_visit=#3b82f6, board_meeting=#0d5c3a, volunteer=#f59e0b, webinar=#ec4899, other=#6b7280
- Routes: GET/POST /events, PUT/DELETE/GET /events/:id, POST /events/:id/attendees, PATCH/DELETE /events/:id/attendees/:attendeeId, POST /events/:id/follow-up, GET /donors/:id/events
- **A line on the timeline is written by `timelineLine.js`, once.** Every system act that lands on a person
  (came to, registered for, became a member, pledged, started giving, started a fundraising page, a grant's
  stage or award on the funder, joined or left a household) writes one `interactions` row through it, keyed
  by `metadata.line_key` so the same act never writes two. System lines use type `activity`, which is not
  a contact type: a line Steward wrote never counts as somebody talking to the donor. (WIRE-1)
- **An event's lines on a profile are the guest row as it stands now.** A status change rewrites the
  attendance line ("Came to X." / "Registered for X and did not come.") or removes it and clears
  `attendance_logged_at`; removing a guest (one, or the bulk Remove) takes its `event_registration` and
  `event_attendance` lines into the trash with it, and the guest's Undo brings them back; deleting an event
  drops any line still naming it. One module: `server/events/attendanceLines.js`. A new door that changes a
  guest's status calls `syncAttendanceLine`. (STALE-2)
- **A person arriving by any door is matched by `personMatch.js findPersonId`.** Email first (lower-cased,
  the oldest record when two share it), then a name only when exactly one person has it and no other email.
  Event registration, staff add-attendee, and the volunteer doors use it; the donation webhook, mailbox,
  auctions and peer-to-peer already matched by exact email. Never `LIMIT 2 ... length === 1` then create:
  two records sharing an email made a third. (WIRE-1)
- **Merge and purge follow `MERGE_REFS`, and so does nothing else.** `REF_SHAPE` covers array pointers
  (`calendar_events.person_ids`: swap, or drop when the kept id is already there; undo restores the array
  exactly) and entity pointers (`agent_writes`, `custom_field_events` when the entity is a donor). Purge
  walks the same list: the person's own rows go, money, ledger and history rows keep the row and lose the
  pointer. A new person pointer joins MERGE_REFS or `tests/clean1-merge.test.js` fails. (WIRE-1)

## THREAD-3 · deleting a person with a live plan; archive (2026-10-07)

- **Delete is refused while a recurring plan is live** (active, past_due, recovering, recovered or paused), alone or in a
  batch: "[Name] has a $X monthly plan. Cancel it first, or archive them instead." Steward never cancels a Stripe plan as
  a side effect of delete, merge or archive. Jonathan to confirm this default.
- **Archive** (`donors.archived_at`, `POST /donors/:id/archive` and `/unarchive`) takes a person off the Donors list and
  every Group and changes nothing else: the plan keeps charging, gifts keep counting in every figure, search and links
  still open the record. `/donors?archived=1` lists only archived people. Unarchive is the Undo.

- **The Trash confirm says it first** (FIX-93): `POST /donors/trash-check` returns `plans` and `planSentence` ("[Name] gives
  $15 a month. Their card will keep being charged unless you stop the plan."), with Stop the plan and Archive instead.
- **Emptying the Trash leaves whoever's card can still be charged** (FIX-161, `server/donors/trashHolds.js`): a card plan running or
  paused, or a Stripe subscription only their own record names. Never a sample. `purgePeople` decides, in its own transaction with
  the people locked, and skips anybody restored since the list was read; the count, the sentences, the audit rows and the clear-out
  read the `ids` and `stay` it answers, never the list they asked with. A clear-out that takes nobody writes no audit row.
- **Erasing somebody whose card can still be charged is refused until a person says so** (FIX-161): `erasePerson` asks under its own
  lock and answers `{ planLeft }`, the route 409 `active_plan`, unless `planStays` is exactly true. Never blocked outright. The record
  counts the plans left running (`plans_left`). The words are `trashHolds.eraseSentence`.
- **Cancel the plan is one confirm and one route** (FIX-161, `client/src/lib/cancelPlan.js`): Recurring, the Trash and the Erase box.
  Add no second cancel. Whether they are emailed is `planTold.whoIsTold`, said before and kept to after.
- **A new online person whose email is on somebody in the Trash** (FIX-93): their page and Home ask "Someone with this email
  is in Trash. Bring them back and merge?" (`server/donors/trashTwin.js`). An admin's yes opens
  the Merge screen, and they stay in the Trash until Merge (FIX-137, `server/dataHealth/mergeFromTrash.js`): the pair and the merge
  take a record from the Trash only when it is that person's own match. Cancel changes nothing. Undo puts them back with the same
  day and the same Trash row, unless it holds money it didn't have then (compared row by row, never by date), another merge into it still stands, or its 30
  days ran out: then it stays on file.
  "Leave them in Trash" is Data health's own "not the same person". An erased person is never offered.
- **Work that waits names the gift; the person is read from the gift when it runs** (FIX-282, `peopleNow` in `server/shared/outbox.js`).
- **A new person keeps the do-not marks of a deleted record with the same email** (FIX-104). It is a rule on the table, so no
  route shows it: `trg_new_person_keeps_marks` and `trg_kept_marks_line` on `donors` (`server/db/changes/2026-12-28-fix104.js`).
  Every way of adding a person has it. It reads the same organization's Trash and merged records, never an erased person or a
  staged import's hidden people. Deceased needs the same name too.
  - From somebody an undone import added, only what somebody else marked on them counts, never what the file said
    (`steward_marks_that_count`: `person_changes` has a row for every mark set after the person was added). So a door that
    adds a person writes the file's marks in the INSERT, never in an UPDATE after it.
  - An import that brings back the same records an undone one made asks that function too, before they are live again
    (`personTrash.dropUndoneMarks`). Do not email also stays for anyone
    who unsubscribed at any address they have or had (the function reads their history). The drop isn't saved as the new
    file's change, so its Undo doesn't put it back.
  - An import from before FIX-95 (`imports.keeps_people` is NULL) can't be told apart from a person, so every mark counts.
  - It runs when a row is added and never again: a mark she takes off stays off.
  - `donors.marks_kept_at` and `marks_kept` say when and which; one timeline line (`system:kept-marks`) says why. The client
    mark is carried and never said.
  - That line is Steward's own, so code that asks "has anything happened to this person since?" leaves it out.
  - Once somebody leaves the Trash for good, their marks are gone with them.

## Last contact (COUNTS-1)

- Last contact is the latest of a call, a meeting (logged, or a held calendar meeting), an email sent or
  received, a handwritten note, a text, a gift sent, an event invite, any touch logged through "Log a touch"
  (an org's own kind included, `metadata.touch_kind`), an ask, a stewardship touch, a note marked as a
  conversation, or an event they came to, on or before the org's today. A plain note, a newsletter line or
  a gift on its own is not one (TOUCH-1 widened it from calls).
- One function: `meetings.js` `conversationsWith` / `lastContactWith`. The header (figure source
  `donor-contact-gap`), About's sentence and Engagement's sentence read it; the conversation log returns it.
- A follow-up set while logging a conversation belongs to the person who set it, not the person's officer.

## TRUTH-2 · an erased person counts nowhere (2026-11-05; their gifts left every total in FIX-66)

- An erased person (TRUST-2, `personData.js`: the record is "Erased person" with `erased_at` set) is in no
  count and on no list: not Everyone or Donors, not a group or a starter, not the volunteer roster or list,
  not Drift, not LYBUNT or SYBUNT, not a donor count or top donors. The one rule for "a person who counts" is
  `shared/numbers/households.js` `PERSON` (not deleted, not sample, not erased); the directory filter
  (`groups.js` `buildDonorFilter`) and `server/donors/peopleCounts.js` read the same.
- ~~Their gifts stay in every money total, as anonymous gifts.~~ **Reversed by FIX-66 (2026-12-18):** their gifts
  stay on the books as anonymous gifts but are in **no total**: not Finance, the Monthly Breakdown, a fund, Reports,
  the year-end reconciliation, "Not yet on a deposit" or Atlas. They show only on Finance's named erased line
  (`shared/numbers/allGifts.js` `erasedIn`), and Tax receipts' "Left out, and why" says what they gave. The rule is
  `shared/numbers/countsInTotals.js` `PERSON_COUNTS` (money-and-gifts.md, FIX-66).
- The org's whole-data exports (`/org/export`, the zip) keep the erased record, because it is what holds
  those gifts. No screen counts it.

- **Every erasure leaves one record (ERASE-3).** `erasePerson` writes an `erasure_records` row in its own transaction
  (`server/erasure/records.js`): number, day, who erased and their role, who asked (one of `ASKED`, never typed words), the
  gifts kept by `allGifts.erasedOf`, and the counts its own deletes took. No name, email, address or typed words; append-only
  by trigger. Privacy, Trash and Atlas read `records.line`/`list`/`one`; a new table an erasure deletes from that a person
  would call "removed" gets its count in `records.counts`. Steward never sends the certificate.

## INTEGRITY-1 · Everyone, one owner, one email (2026-11-07)

- **Everyone** is `shared/numbers/everyone.js` `EVERYONE(d)`: not trashed, not erased, not archived. Never a user's
  login. The Directory's tabs and list and the `/donors/summaries` people total read it; Donors + Contacts = Everyone.
- **The owner is `donors.assigned_to`.** Every face names the owner from `users` by that id
  (`server/donors/ownerName.js`); `assigned_to_name` is only a fallback for an id with no user. Meeting staff likewise
  come from `users` by `created_by`, never the text typed when a meeting was logged.
- **An email belongs to one active person per org.** A save that puts an address already on another active person
  answers with a `warning` naming them (`server/dataHealth/integrity.js`), and Data health lists it ("One email on two
  people"). It is not refused: a family inbox is real, and a person decides.
- **A household is reported once in retention reports.** LYBUNT and SYBUNT keep `rows` (one per person: the header
  counts people) and add `units` (one per household, gives-through or spouse link), which the screen lists; units foot
  to the same money. Data health lists a person and household in one unit whose gifts are identical.
- **Current through someone else says who.** `server/donors/currentThrough.js`: "Current through <name> (household |
  gives through | employer)" when their own last gift is older than 12 months and no pledge holds them.
- **One pending invite per address**: unique index `invites_one_pending_per_email` (`server/db/race1Indexes.js`).

## TOUCH-1 · Log a touch, in her own words (2026-11-10)

- "Log a touch" is the one dialog for recording something she did (`LogConversation.jsx`, kept under its
  old export name so every door opens it): the profile, Home's moves, the Top 100's rows, the plan of care,
  Atlas's "log" step and the onboarding board. The kinds are `shared/touchKinds.js` (Call, Handwritten note,
  Email, Visit, Meeting, Gift sent, Event invite, Text, Other) plus the org's own (`org_touch_types`,
  Settings → Your words → Kinds of touch, admins). The profile's Note button is still a plain note.
- Her words are the note, required only for Other. The day is today or earlier (a touch already happened;
  the server refuses a later day). "Who did it" is stored as `metadata.by_name`; the actor stamp stays the
  person who wrote the row. A Gift sent is never money (type `gift_sent`, no gift row).
- The request names `touchKind`; a request with only the older `touch` key (FinishSheet, Atlas, tests)
  takes the old path, unchanged. The next step is optional: an empty box is `{ skipped: true }`.
- A planned touch (a plan-of-care task) of a matching kind is completed by logging it
  (`completesTaskId`, `server/donors/touchTypes.js`), early or not: the task keeps its due day and gets
  today's completed_at. The care-touch trigger writes no second "(plan of care): done." line when a logged
  touch completes the task. Ticking a planned touch in Tasks or the plan of care offers to log it.
- Any task can be marked done on any day. There is no rule against an early Done; do not add one
  (`tests/touch1-log-a-touch.test.js` §4).
- **Erased means erased (FLOWS-12).** An erased person is offered by no picker (`/donors/pick`, which every
  person picker asks), joins no household, and is in no portfolio count or total: `shared/numbers/pickable.js`,
  read by `/donors/pick`, `crmCommon.portfolioMembershipSql` and `/portfolio/officers`. A lookup by id still finds
  the record and labels it "Former donor (erased)". A new picker asks `/donors/pick`, or reads `PICKABLE`.

## TRASH-1 · one meaning of delete (2026-11-23)

- A person in the trash is in no money figure: gifts by `LIVE("d")`, and every ledger read by `LEDGER_LIVE` (shared/numbers/money.js), which `LEDGER_FUND_ROWS` carries inside. A ledger row's person is its gift's donor, else its own `donor_id`. Nothing is deleted, so Restore brings the money back to the cent. A new `FROM fin_transactions` total uses one of the two.
- Trashing a person with live receipts asks first ("3 receipts were issued to Ana. Void them?", `personLinks.receiptQuestion`); `DELETE /donors/:id` answers 409 `receipts_live` until `?voidReceipts=1` (the bulk delete: `voidReceipts: true`). They are voided in the trash's own transaction (`trashPeople({ voidReceipts })`); Restore never un-voids one.
- A delete that carries money or people goes through removal.js: the old routes answer through `routes/removal.js` `removeThrough(req, res, kind, id)`, with kinds in `server/removal/moneyKinds.js` (grant, transaction, opportunity, program, journey, volunteer_hours). `scripts/ci/delete-scan.js` (CI guard) fails a new `app.delete(` that hard-deletes a table with money or person ids without it; its ALLOW list says why each exception stands.
- A grant's money on the funder (its award pledge and the gifts that paid it) is named in its confirm with two ways forward; "Remove them too" runs the one gift delete and the one pledge delete first, so receipts are checked as for any gift.
- Staging's walkers' trash is tidied by `scripts/ops/staging-trash-tidy.js --staging` (dry run; `--apply` purges through `purgePeople`).

## DATA-1 · Data health suggests; a field shows its history (2026-11-28)

- **Data health is a queue of suggestions** (`server/dataHealth/suggestions.js`): one row per suggestion, the count
  at the top is the length of the list, and a new kind of check adds a kind there, not a second list. An accept goes
  through an existing write (a merge, `name_fixes`, `donor_address_history`, the record) and the after-change step;
  it never invents a value: a ZIP or address is proposed only when the record or a neighbour on file holds it.
  Five digits that number a box, a unit or a road are not a ZIP (`zipIn`, FIX-271).
- **A dismissal is keyed by the value it was about** (`data_health_dismissals`), so it never comes back for the same
  reason and comes back if the value changes. A duplicate's dismissal is the `pair` one the duplicates line keeps.
- **Accept all of duplicates is the bulk merge's rule**: high confidence, one household, each person once.
- **A field's history reads the audit trail and nothing new.** The trail keeps no copy of a person's name, email,
  phone or address (FIX-12); History says who changed it, when and from where, and says plainly that the values are
  not kept. Never add those values to the audit log to fill the gap.

## SAFE-7 · an erased person is reached by nothing (2026-12-13)

- **The server refuses, once.** `middleware/erasedGuard.js`, mounted right after `express.json` above every router,
  answers any POST/PUT/PATCH/DELETE that names an erased person (path `/donors/:id/…`, `/people/:id/…`, `/drift/:id/…`,
  `/pipeline/:id/move`, `/funders/:id…`, `/recurring/:id/resend`, `/sequences/tracked/:id/enroll/:id`,
  `/top100/members/:id…`, `/custom-fields/kept-raw/:id`, or a body's `donor_id`/`donorId`/`person_id`/`personId`/
  `relatedDonorId`/the plural lists/`person.donor`) with 410 and `server/erasure/erased.js` `REFUSAL`. A new route is
  covered by default. Open on purpose: reads, `POST /donors/:id/erase`, the trash (delete, restore, purge), the books by
  their own ids (`/gifts/…`, `/pledges/…`, `/receipts/…`, `/finance/…`, `/refunds/…`), and `/atlas`, `/ask`,
  `/report-builder/run`, which answer for themselves. A route that sends to a person by name and email only must also
  send the person's id (the payment link does since SAFE-7).
  A bulk change's `ids` count too (FIX-241): name a new list of people in a body with a key the guard reads (`BODY_MANY`).
- **Whoever changes a gift holds its person first and then the gift,** and from there uses the person the held gift names (`holdWithPeople`, FIX-249). A row written
  after a merge for somebody it took away joins that merge (`join`, `server/dataHealth/mergeGiftRows.js`), or its Undo leaves the row behind.
- **What is added to somebody who was merged goes on the record that was kept; a change to that record is refused (FIX-251).** `middleware/mergedGuard.js` decides, not the
  route. A new route is refused by default: put it in `ADDS` only if it adds and changes nothing. In the Trash, both are refused.
  In the instant of the merge itself the save asks: `recordGift`'s statement and `writePledges`
  write only on a person who is on file, and otherwise on the one who was kept
  (`server/dataHealth/mergedMeanwhile.js`). A new way to write a gift or a pledge goes through those two.
- **A new table that names a person goes on the erase list with its rule (FIX-283):** `server/erasure/everyTable.js`, and its trigger in
  `server/db/changes/`. A check is red until it does. A press on several people counts the rows the database gave back, never the ids sent.
- **A new table that can name a person goes on the one list in the same pull request (FIX-241):** `server/erasure/personTables.js`, with what an erasure does there and its part of the person's copy. A check names the table until it does.
- **Describing an erased person** (Atlas, Reports Ask, Brief me, Next move) says `ONLY`: "This person was erased on
  <date>." and no fact. No name lookup finds them (`shared/numbers/pickable.js` `NOT_ERASED`).
- **No suggestion points at them:** insights moves (`insights.js` strips erased ids from every card but the gift
  review), the week's five, the thank-you backlog (`thankBacklog.js` `WAITING`), thank-you drafts and Thread steps,
  workflows, and journeys' audiences. Their gifts stay in every money figure (TRUTH-2).
- **The profile** for an erased record is `profile/ErasedProfile.jsx`, chosen at `Donors.jsx`'s one profile door:
  the banner, "Their gifts stay in your totals because your books must keep them.", "Never included: this person was
  erased." and Back. No control and no figure; the rail stays.
- Erasure closes what was still waiting (unsent journey email, give links, video thanks, the week's five, journey skip
  lines, portal links). Older rows: `scripts/ops/safe7-erased-leftovers.js` (dry run; `--apply`).

## SAFE-8 · an erased person appears nowhere (2026-12-14)

- **A row that carries their money or hours keeps it and loses them.** `shared/numbers/giftPerson.js` is the rule:
  SQL `PERSON_NAME(d)` / `PERSON_ID(d)` / `PERSON_FIELD(d, expr)` for a reader that joins the person, and
  `hideErasedRows` for rows already read. A gift, ledger line, pledge or receipt says **"Anonymous gift"** (the gift
  form's `ANON_MARK`) with no person id; a shift says **"Erased volunteer"**. The amount, date and fund stay, so every
  total is what it was.
- **The one place a figure row gets its person** is `server/figures/engine.js` `hideErased`, after `shapeRow`: Home's
  Recent gifts, every drawer, Atlas's lists and each figure's CSV. Readers with their own SQL use the fragments:
  Finance Transactions (`ledgerLines.js`), the report builder's gifts, pledges and recurring, Fundraising's recent
  gifts, the exports. An anonymized figure row carries `erased: true` and a `countKey` so a count of givers stays put.
- **No link without an id:** `DonorLink` renders plain text when `id` is empty, everywhere it is used.
- **A list of people or a queue leaves them out** (`NOT_ERASED`): donors.csv, the JSON and full exports' people, the
  Donors export, a volunteer group's list and CSV, Tasks and their counts, journey rows. Atlas's waiting questions drop
  erased choices at read time (a question with no PERSON left goes, whatever buttons like "Both" remain; one with
  people left is asked again from them, never in its frozen sentence) and a question left with none is not waiting; bell lines about them are not listed
  (`server/atlas/erasedQuestions.js`). Older rows: `scripts/ops/safe8-erased-queues.js` (dry run; `--apply`).
- **Shifts:** `/volunteer-hub/shifts` marks the row `erased`; Records shows no Edit or Remove, and
  `server/volunteers/erasedShift.js` refuses PATCH and DELETE with 410 (neither route names a person, so the guard
  can't see it).
- **The export manifest** says how many people were left out because they were erased (`exportFooting.zipFooting`
  `erasedLeftOut`, and the `leftOut` sentence on `X-Steward-Export-Manifest`). HONEST-13: a file reaches the zip only through
  `server/org/exportZip.js` `add()`, which lists it; nothing that is not a file is ever in the list. donors.csv has no Erased column any more.
- **Sign-out leaves nothing behind:** every API read is `no-store` (`middleware/noStore.js`, GET and HEAD: an unread
  no-store POST body stays in flight in Chrome, and a POST answer is never reused anyway), the app shell is `no-store` (vercel.json), and `client/src/lib/signOutClear.js` is the one clear for both doors out
  (the token, the Ask rail's conversation, the mic's asks, kept reads, the service worker's copies) plus a `pageshow`
  check that sends a page restored by Back after sign-out to /login.

## ERASE-2: one way to name a person on a row (15 Dec 2026)

- **Three kinds of row, one file** (`shared/numbers/giftPerson.js`, the only place the words or the stored name are
  written). Money, hours and grants keep the row and lose the person: `PERSON_NAME(d)` / `PERSON_ID(d)` in SQL,
  `personOnRow` / `hideErasedRows` in JS ("Anonymous gift", "Erased volunteer", "Anonymous funder", "A past fundraiser",
  "A past bidder"). A list or a count of people, and a queue of work, leaves them out: `d.erased_at IS NULL`, or
  `NOT_ERASED_ID(column)` with no person joined.
- **A count of people never counts an erased one; a sum or a count of gifts always keeps theirs.** "How many people
  gave" and "how much was given" therefore foot to different rows, and a givers list shows anonymous rows with no id.
- **Atlas says** "an anonymous gift (from someone since erased)" (`ANON_GIFT_SAID`).
- **A name typed on a row is still a name:** `grants.funder` (`GRANT_TYPED`, `hideErasedFunders`), `auction_bidders`
  (`BIDDER`), `peer_fundraisers` (`FUNDRAISER_NAME`).
- **Nothing opens for them.** `steward_erased_stays_closed` (`server/db/ddl/builds/2026-12-15-erase2.js`) stores a task,
  Thread step, thank-you, milestone draft or journey inserted for an erased person closed, by `system:erase-2`. It reads the
  person `FOR KEY SHARE`, so it waits for an erasure still being saved (ERASE-2b); don't make that a plain read. Rows from
  before: `scripts/ops/erase2-open-work.js`, which also takes their words out.
- **A stored answer names people too.** Anything cached (Home's deck) has erasures in its fingerprint and filters on read.
- **The guard:** `erased-name` in arch-check (`node scripts/ci/erased-name.js [file]` lists the lines). It only goes down.

## FIX-65 · their name in somebody else's words reads "an erased person" (17 Dec 2026)

- **Inside the erasure, while the name is known** (`server/erasure/eraseWords.js` `takeOut`, called by `erasePerson`): every
  task title and note, Thread step and activity line in the org that names them, whole name or email address, reads
  "an erased person". Their own work is still deleted (ERASE-2); this is the work and notes of others ("Ask Orrin to
  introduce an erased person"). A first name alone is not matched.
- **The audit log stays append-only.** A row that named them gets a redacted copy in `fin_audit_redactions`, and the log is
  read through it: `resolveAuditNames` overlays it for every reader, and the log's search matches the copy, so their old
  name finds nothing. A copy of a row about them keeps none of the words typed on it (`PRIVATE_KEYS`), as the record doesn't.
- **Cost:** a substring prefilter (the name's longest word, their addresses) before the pattern; about three seconds for an
  org with a million audit rows.
- Rows from before: `scripts/ops/fix65-erased-names.js` (dry run; `--apply`). It reads a name only where a pre-FIX-12 audit
  row still holds it, and reads an audit row about their own task as "A task about an erased person".

## FIX-65 · a note is up to 5,000 characters, and nothing is cut (17 Dec 2026)

- **One limit, `shared/noteLimit.js` `NOTE_MAX`.** A note about a person (the Note and Log a touch dialog, an edit, a
  logged entry, a touch for many) saves whole up to 5,000 characters. Over it, the composer says `cutSentence` ("Cut 1
  character to save it.") and holds Save, and the server refuses with the same sentence (`note_too_long`). Never
  `.slice()` a note: the doors each cut at 4,000, 8,000 or 20,000 without a word. A synced email's body is the email's and
  is not a note.

## FIX-71 · History keeps from what to what; one person search (19 Dec 2026)

- Every field change on a person is a row in `person_changes`, written by a trigger on `donors`, so no route can forget. The audit
  log still keeps no personal detail; History (`personChanges.js`) joins the two. An erasure deletes the person's rows.
- Going to the Trash or being merged away is not an edit: the trigger skips that update.
- `personMatch.js` is the one rule for finding a person by typed words, the Trash included. It needs the org id. A search that
  fails says it failed, never "No matches".

## FIX-96 · A donor's page asks only about what they have (28 Dec 2026)

- **A read on the page may be skipped only on a check that is wider than the read.** The check (`server/core/personHas.js`)
  names the organization and the person and nothing else: no date, no status, no type. Too wide costs one empty read. Too
  narrow makes a gift, a pledge or a "do not contact" disappear. A read that finds rows by anything but this person's id
  (a household, a guest with no donor id) is not skipped unless the check counts those rows too.
- Each product registers its own check beside its reader (`HAS.register`), so Core never names a product's table. A new kind needs
  a person with one row of it in `tests/lib/fix96Page.js`, or the suite is red.
- All the checks are one statement, asked once per request and never kept. If it fails, every read runs.
- **A fact about the whole organization is kept until something it reads changes, never on a timer** (`server/orgs/orgFacts.js`):
  the caller names the tables it reads, the change log says whether one has changed, and the log is asked once per open. In
  TEST_MODE the plan is read, and a table left unnamed is an error. A table outside the change log can't be kept.
- **Never keep a permission.** Who is asking is read live, once per request (`server/auth/whoAsks.js`).
- **One rule for who is greeted after a death** (`server/core/livingSpouse.js`, FIX-302). Every greeting built from `spouse_name` or `salutation` passes its rows through `greetable`; the record itself is never changed. The closest record decides (linked, then household or address, then name and last name), a saved greeting is never judged by the last name, and a waiting draft is rewritten whichever way the death came (`server/core/afterDeath.js`: `sweep` from the after-change step and merges, `around` for every Undo).
