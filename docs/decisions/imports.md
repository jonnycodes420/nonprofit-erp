# Imports

Read this when you touch file import (CSV, xlsx, workbooks), shape detection, the column mapper, money or date parsing, dedupe on import, exclusions, or export files.

## Rules
- **The importer's own words decide what a donor is told about tax (FIX-180).** The keys `benevity:` and `grant:` (also as `file:benevity:`, on a typed gift answered "Same gift"), the type `daf` or
  `ira`, and the note "Method in your file: ..." are read by `shared/numbers/deductibleElsewhere.js`. Change one there too.
- **A date Steward can't read is set aside by name (FIX-89),** even when it is the file's only date; a blank stays undated. A
  second date column that isn't used is said on the check page.
- **The verification sheet is worked out from the file's own rows (MIGRATE-1).** `import_file_rows` holds every money row
  of a spreadsheet import as the file said it, written in the import's transaction by `server/imports/migrations/keepRows.js`.
  `shared/numbers/migrationSheet.js` is the one place a difference is worked out and named: the parts plus Not explained are
  always the difference. A new reason for setting a row aside needs its group there (`groupOf`), or it reads "Set aside for another reason".
  What a report counts is hers to say; never choose it to make a total tie. A signed sheet is never updated, only signed again.
  Salesperson's steps: `docs/migrations/RUNBOOK.md`.
- **A difference is In Steward minus your file, with its sign (FIX-65).** On the sheet, its PDF and its headline, every
  difference (the line's, each named part's and Not explained's) is Steward's number less the file's: +$1.00 means Steward holds
  a dollar more. One sentence over the totals says so (`words.js` `DIFF_SENTENCE`). The fleet read −$1 for a gift raised $1 in
  Steward, because it was the other way round. Never flip a sign on the screen only: flip it in `migrationSheet.js`.
- **A sheet signs off on what was imported (FIX-77).** With a report setting the totals, the Totals open with "What you imported":
  the files' own total beside Steward's, footed by the same parts, so the sheet foots to what came in whatever a report says.
  Each line carries `sign` (`words.js` `signOf`): it can be signed and why, or it can't, why, and what fixes it. A line whose
  parts can't foot (FIX-71) is never signed as if it did: Sign off names it as not signed, on the screen, in the stored sheet
  (`notSigned`) and on the PDF. Sign off waits only for an import still running or a What you imported that doesn't foot.
  Edits made in Steward after the import ("changed") are shown apart (`sinceImport`), never as a fault in the import. A sheet
  is signed, and frozen, while every gift, file, report and count reads as signed (`state_key`); any change says so.
- **An import's check page is one money table (FIX-65).** `server/imports/checkTable.js`: Your file · In Steward · ✓, a row for
  the gifts Steward holds as the file says them (a refund on the row of the gift it took back), one for gifts that were already
  here, and one per named difference (`groupOf`'s groups). Each figure is source `import-check`, the sum of exactly the rows it
  opens, so each column foots to the page's own totals; a column that doesn't adds a Not explained row, never hidden. Pledges
  and soft credits stay named under the table, in neither total. An import from before Steward kept its rows keeps the old lists.
- **Every row is accounted for (IMPORT-6).** `understand`'s `rowLedger`: rows read = written + set aside, and
  every row set aside is on the preview with its line and reason. A row with only a name is a person. A new
  rule that skips a row adds it to the set-aside list with its reason; `tests/import6.test.js` §1 runs the
  invariant over every file in `tests/fixtures/import/`, so a new fixture is covered by adding it there.
- **Who a row or a check is from is `donorMatch.js`'s answer (CHECK-2).** `matchDonor(orgId, { name | names,
  email, line1, postal })` returns matched (with the reasons and history in one sentence), choices, or none.
  Signals in order: email; every name on it against records of the SAME last name only (same first name with
  or without a middle initial, a nickname, or a first initial that points at one person; a different middle
  initial is somebody else; a first name alone never matches); the spouse on file or a household member for a
  joint name; the street number and street, or the ZIP. None is never a silent new person: a person chooses
  "New donor". IMPORT-3 and capture call this; do not write a second matcher. `properCase` is for names read
  off paper in capitals only; a name a person typed keeps its capitals.
- **An old spreadsheet comes in through one door (SHEETS-1).** `POST /sheets/read` says what a sheet is
  and writes nothing: grants (a funder column and an amount column, read by shared/grantImport.js) or a
  table of numbers (a column mostly numbers). Neither is refused, never guessed. Grants go through
  `POST /grants/import`, the one grant importer, which keeps the file and every unplaced column's values
  line by line in `stored_sheets`; the file is checked before anything is written. A board report keeps
  its table exactly and its file (`stored_sheets.asset_id`, in `collectLiveAssetRefs`).
- **Build every vendor or statement format as a preset on the one mapper, never as a second importer.**
  Presets live in `shared/*Preset(s).js`, `grantImport.js` and `membershipImport.js`. (BUILD-89S, BUILD-98)
- **Let a preset claim a file only when two of its own signal columns are present.** A tie is a question
  for the person, not a guess. Every preset stays "documented-not-walked" until a real export is checked. (BUILD-98)
- **Another system's export is a known shape on the one reader, never a second reader (IMPORT-5).**
  `shared/exportShapes.js` names each system's own headers and places its columns (Salesforce NPSP Contacts and
  Donations, Bloomerang, DonorPerfect, Little Green Light, Neon, eTapestry, Raiser's Edge, Givebutter, Donorbox,
  PayPal Giving Fund, QuickBooks Sales by Customer). Two signals claim a table, every role is still checked against
  the cells, her answer still wins, and the preview says "Read as a … export." A system's own codes (DonorPerfect's
  record type G/P) read as status words. A pair (Contacts + Donations) is one import: the screen takes both files,
  and setup's plan shows them as one line (`pairExportFiles`). Fakes in `tests/fixtures/import/systems/`.
- **Split a header into tokens before matching it** (`normalizeHeader`/`headerTokens`). Never run `\b` over
  a raw header, because `_` is a word character and `\bzip\b` misses `zipcode`. (BUILD-84)
- **Match a header as a whole header, never by substring**: exact, a trailing word-run, or a leading run
  that is not followed by a qualifier (code, confidence, score, estimate, band, tier). (BUILD-83, BUILD-84)
- **Do not treat a numeric column as money.** A column is money only when at least 20% of its cells carry
  a currency mark or its header has a money word, and never when it has a measurement qualifier.
  `amountColumnEvidence` makes the call. (BUILD-84)
- **Report each money column with its own subtotal and reason, and never merge them into one total.**
  `inFile` stays null unless a single column is unambiguous. (BUILD-84)
- **A row can be named by a person's name, an email or an organisation.** `resolveDonorIdentity` is the
  only test, and every path calls it. A row that fails it is set aside with the `NAMEABILITY_REASON` string. (BUILD-84)
- **Never drop input silently.** Every column is mapped, deliberately ignored or unrecognised
  (`classifyColumns`), and each set-aside row is listed by line number with its reason. (BUILD-58, BUILD-78)
- **Balance the column axis.** Columns counted at parse (`countPhysicalColumns`) must equal the disposition
  ledger (core, custom-existing, custom-new, flag, discarded, refused), or import-combined answers 409. (BUILD-78)
- **Send exclusion-shaped columns (deceased, do not contact, remove from appeals) to the core flag family,
  never to a custom field.** (BUILD-78)
- **Every custom-field write goes through `validateCustomFields`.** Type rules live only in
  `shared/customFieldShape.js`, values are keyed by the field's immutable key, and money is stored in cents. (BUILD-78)
- **The mapper creates no field without an explicit accept, and saved mappings store field ids, not labels.**
  A proposed `select` field must carry its options, or the seam returns 400. (BUILD-78, BUILD-83)
- **Use the one column-target dropdown, `ColumnTargetSelect.jsx`, for every shape.** Two columns may not map
  to one target, and "Guess from contents" may only fill a target nobody has claimed. (BUILD-83)
- **Treat an import as history.** It posts nothing to the ledger, fires no workflow, opens no thread and
  sends nothing. When Finance and Reports disagree, `hasUnledgeredGiving` explains the gap; never show a
  bare $0. (BUILD-25, BUILD-26, BUILD-81, BUILD-83)
- **An import writes `suggested_stage`, never `stage`, and only where `stage IS NULL`.** An explicit stage
  column still wins. `stageAssignmentBasis` derives the basis sentence from the fields it actually used. (BUILD-83, BUILD-84)
- **An import never assigns donors to the importer.** Owners come only from a mapped owner column on Team,
  and `buildAssigneeResolver` checks each against this org. A pending invitee is held as `invite:<id>`. (BUILD-30, BUILD-36)
- **Give every imported gift a fund and a payment method.** A named fund matches the org's funds
  case-insensitively, otherwise it is created unrestricted. `fundNameFromCell` refuses a money-shaped cell.
  The payment method is its own field, never the gift type. (BUILD-88a)
- **A gift is a duplicate only when the source id, donor, amount and date all match.** A colliding id imports
  as its own gift with `external_id` NULL and is counted. No two gifts in one payload may share a source id. (BUILD-83, BUILD-88a)
  On the one reader IMPORT-13 goes further (below): a known ID that differs is never added.
- **Giving-source and funder files never match a donor by name alone.** Use an exact email, an EIN or an
  external id, or create a new record and report it. A funder name that matches a person is refused by line. (BUILD-89S, BUILD-100)
- **Send `identityResolved` when the client has already resolved identity.** Without it, the server's email
  fold undoes a household that named one person. (BUILD-82, BUILD-88a)
- **Judge "future-dated" against the org's civil today** (`orgCivilToday`, `localCivilToday`), never UTC
  `new Date().toISOString()`. No `|| today` fallbacks: `scanTodayFallbacks` is pinned at 0. (BUILD-79, BUILD-84)
- **Decide dd/mm or mm/dd per column from the evidence.** A column that mixes conventions blocks the import
  rather than being guessed. (BUILD-80, BUILD-84)
- **Parse money through the one grammar.** `(1,000)` and a trailing minus are negatives. A constant formula
  (`=250*1`) is a number flagged as computed; any other formula is refused with its text. (BUILD-58, BUILD-80, BUILD-83)
- **Every amount is read by one reader, in integer cents (MONEY-1).** `shared/numbers/amount.js` (`readAmount`,
  `centsOf`, `amountInText`) is the grammar; `normalizeMoney`, `money.toCents` and every reader of a sentence call it.
  A European `1.234,56` or `2000,00` is read only with `convention: "eu"`, which comes from the column's own amounts
  (`moneyOptsFor` / `conventionOf`); anywhere else it is set aside with a reason. Anything readable two ways
  (`1.234`, `6,345` in a European column) is set aside, never guessed. arch-check `money-parse` ratchets
  `parseFloat`/`Number(`/`parseInt` on a money field outside `shared/numbers/`.
- **Read payment statuses as stage words.** Paid or succeeded means received. Refunded, failed, pending,
  voided or chargeback is set aside by name. "Partially refunded" with the amount given back is the gift with a refund of
  that much on it, as a live connection records it; with no amount it is set aside and says so. (BUILD-98, FIX-112)
- **Build the pre-write summary and the write from one source** (`buildWorkbookSubmission`). The receipt
  reads back every `IMPORT_PROMISE_FIELDS` key from the database, and an unread one shows in red. (BUILD-82, BUILD-83)
- **Store the import's summary on its `imports` row and never recompute it.** A mismatch in cents is a
  finding on the row. `importSentence.js` says "accounted for" only when the cents balance, and a fold is not a set-aside. (BUILD-87)
- **Size batches as a round-trip budget**: about 1,000 donors and 2,000 gifts per batch, capped by
  Postgres's 65,535-parameter limit. (BUILD-83)
- **Resolve import extras (soft credits, tributes, matches, proposals, memberships) by name after the import
  transaction commits.** Memberships ride the last chunk so every person already exists. (BUILD-98, BUILD-99, BUILD-101)
- **Never let a bare "Amount", "Score", "Rating" or "Level" claim an ask, a wealth screen or a membership.**
  Anchor those regexes on their qualifying word. A vendor wealth screen never feeds `wealth_score`. (BUILD-99, BUILD-101)
- **Import an unsubscribed contact as unsubscribed in both `do_not_email` and `email_suppressions`.** Match a
  tag only as a whole tag: "Board Game Night" is not a board member. (BUILD-94)
- **Normalise imported names with `normalizeName`** (server and client kept in lockstep). A human-cased name
  stays as written, and a manual edit is never re-normalised. (BUILD-26)
- **Serialise an org's import dedupe with `withAdvisoryLock('import:'+org)`.** Never add UNIQUE(email),
  because duplicate donor emails are legitimate. (BUILD-27)
- **Pass every export cell through `reportCsvCell`'s formula-injection guard.** Org export routes are
  admin-only and never `checkWriteAccess`-gated, so a lapsed org can still leave with its data. (BUILD-03, BUILD-98)
- **Make the bookkeeper export foot in cents before a byte is written, or answer 409.** It is a report key
  on the one file layer, not a new route. (BUILD-87)

- **A vendor preset that names both a date and an amount outranks the generic shape guess.** A preset
  claims a file only on two of that vendor's own signals, so it is stronger evidence than a heuristic over
  header spellings. A real DonorPerfect gift export read as "one row per donor (totals)" and landed no money
  at all. (TRANS-1)
- **The old system's own id matches FIRST, when the row's name or email fits the person who has it (IMPORT-15)**, then email, then name.
  Any name or email the record has had counts (`server/core/everyName.js`), since a file goes on saying the old one. A new person never gets an ID somebody has.
  Otherwise the ID is somebody else's: `whoseId` (`shared/sheetRead/whoseId.js`) is the one rule, for every door, and nobody is taught it. `external_donor_id` was written on the way
  in and never read, so correcting an address in the old system and re-exporting created a second person. A
  person matched by email who carries a source id is taught that id, fill-missing only. (TRANS-1)
- **Every import path records its run.** The run id is minted by the client BEFORE the write and passed to
  both `/donors/import-combined` and `POST /imports`, so gifts and new people carry `import_id` and a Move
  Report can scope to a file. Only the workbook flow used to record a run at all. (TRANS-1)
- **A Move Report's two sides measure the same thing: the whole move, not one run.** A re-export is the org's
  whole file again, so a per-run held side made the second report read "8 fewer gifts than your file" about a
  move that had lost nothing. Both sides also key identity the same way (source id, then email, then name). (TRANS-1)
- **What a Move Report holds is live people's gifts, and its headline names its scope.** A deleted person's
  gifts stay as rows and are not held (`moveHeldFacts`, `NOT_DELETED`). The headline opens "From this file,
  Steward holds…" for one run, or "Across the whole move from <vendor>, N imports so far, Steward holds…"
  when the held side covers earlier runs. (HARDEN-1)
- **Under one source id, a couple form that names the person is the same record** ("Jeffrey & Jessica Morales"
  beside "Jeffrey Morales" under D10530). An email or a name alone still never folds a couple into a person. (FIX-33)
- **Two different source ids join by email only with a compatible name.** Otherwise which twins merged depended on
  the 500-donor chunk they fell in. Uncertain pairs stay two records and wait in Data health. (FIX-33)
- **A trailing currency code is money** ("125.00 USD"), like a leading one. Headers are matched as written and as
  tokens, so "E-mail Address", "Phone #", "ST" and "Fund/Designation" reach their standard homes. (FIX-33)

- **A file the mapper would dead-end on goes to the adaptive reader, never to "shape unclear" (IMPORT-3).**
  `shared/sheetRead.js` finds the table anywhere and reads columns by contents; `wantsAdaptiveReading` sends it
  files with no date column (unless one row per donor with totals), a paid/pledge-total column, a pledge list,
  couples with no email, subtotals, yearless dates, several tables on a sheet, or an unknown sheet. The preview
  and the write are one plan (`/sheet-import/understand` writes nothing, `/sheet-import/commit` writes it through
  `recordGift`, shape `sheet` undoes whole). A model may only propose a column's role; the cells decide amounts.
- **A row with no name is a total only when it says "total" or foots to the cent.** Otherwise it is a row set
  aside by line ("no name"), never a gift and never a silent drop. (IMPORT-3)
- **A person is created only when the file gives them a gift or a pledge, or the file is a list of people.**
  A refunded or withdrawn line alone makes nobody a record. (IMPORT-3)
- **The messy-file set grades the reader, so its answer key never comes from the reader.**
  `tests/fixtures/import/messy/make.cjs` computes each key from the rows it writes. (IMPORT-3, after BUILD-77)

- **An import reads in layers and loses nothing (IMPORT-4).** `understand()` in `shared/sheetRead/plan.js` builds
  People (sheets that list the same people merge: a shared ID first, then email when the names fit, then the exact name with no
  contact detail that disagrees), Roles (donor, pledger, event guest, prospect, volunteer, board, staff, else a
  contact; a person with no gift is never a donor), Money, Engagement (invited, RSVP, attended, table, party size,
  logistics; opted out, do not contact, do not mail, do not call, each with its source) and Everything else.
- **Every column is mapped, kept or skipped with a reason; never "Don't import" by default.** A column Steward has
  no field for is kept as a text custom field under its own header (`created_source` `import:<file>`); past the
  40-field limit, as a note on the person. The only column that still blocks is a money-shaped one on a sheet with
  no amount yet, because guessing would make up money. The preview states `columnAccount` (total = mapped + kept +
  skipped). This replaces BUILD-78's "no field without an explicit accept" for this reader: the Import button,
  which names the kept columns, is the accept.
- **A gift with a person and an amount always lands; a date Steward can't read is asked (IMPORT-13, replacing
  IMPORT-4's "a blank or unreadable date is an undated gift").** A **blank** date is an undated gift (`gifts.date IS
  NULL`), never a set-aside row ("12 gifts have no date"). A date Steward **couldn't read** ("next Friday", "not a
  date") is set aside by default and listed with its words ("5 gifts have dates Steward couldn't read: 'not a date'"),
  each opening its rows; "Import them undated" (`answers.unreadableDates = "undated"`) is one click. The receipt and the
  check page count them on their own line (`rowChecks.unreadable`). The gauntlet's key followed BUILD-77 (unreadable is an
  error) and IMPORT-4 said undated; neither rule is switched silently: the two are separated and she decides. An undated
  gift is in no dated figure (this year, last year, LYBUNT). "Oct 2026" is the 1st with the file's words kept; "FY26" is
  undated with its words kept. `POST /imports/:id/date-undated` dates a run's undated gifts in one click.
- **A shared ID links sheets.** A gift sheet's ID column whose values are the people sheet's IDs is the person,
  and gifts attach by it, never by name. Matching an org's existing people tries that ID first (TRANS-1).
- **An email or phone on three or more people with different last names is a placeholder**: never used to tell
  people apart and never copied onto anyone.
- **A column that totals the gifts ("Gave at dinner") is skipped only when it foots person by person**; otherwise kept.
- **Dates are asked, never invented (IMPORT-5).** A file that names an event (a guest list, a title row, or, for a file
  with no date column, an event word in its name) and holds no dates asks the event's date, and Import waits for it
  ("When was the Dinner? · 106 rows, no dates"); "This file isn't from an event" (`answers.notEvent`) is the way out for
  a list with no attendance. Then two more answers, each once for the file: "Use the {event} date for these 63
  gifts?" (`answers.useEventDate`, true or false: No leaves them No date) and the pledges' due dates
  (`answers.pledgeDue`: `event` is Dec 31 of the event's year, then each Dec 31, for one-year and multi-year pledges
  alike, so nothing is overdue the week after the event (FIX-58, Jonathan's rule of 29 Oct); `choose` with `pledgeDueDate` is that day, then yearly; `none` is "No set due date", `due_date` NULL). The
  import day is never a due date. An installment with no set date counts in the event's raised by its place: the first
  is pledged, the later ones later years (`EVENT_PLEDGE_OPEN`). Existing pledges were not changed;
  `scripts/ops/import5-pledges-from-import-day-readonly.sql` counts the ones counted from an import day.
  FIX-91: `shared/pledgeDates.js` says which column is the due date and which is the day it was promised, for every door. The
  promised day goes on the note and is never a due date; with no due date given, none is made up and the import isn't held.
  Pledges an older import dated from the event's own day are a Data health Review item ("N pledges have a first
  installment dated the event day · Move to Dec 31", `/data-health/pledge-dates`): before and after per pledge, applied
  on her click, each date it changed kept in `pledge_date_fixes` for Undo. Nothing moves at deploy.
- **An event the file shows is created even without a date** when she says so (`events.date_unknown`, on the import's
  day, "Date not known" on its page, never "Coming up"). Its name comes from a title row, the file name, or a question that blocks
  only when Steward cannot guess one. Attendance is one `event_attendees` row per person (a couple's row is two people, one household); the event counts the household once (EVENTS-3).
- **The button says what will exist afterwards** (`importButtonSentence`); over 5% of people or dollars set aside,
  it says "Review N set aside first" until the list is opened.
- **An import refreshes the database's statistics before it reads its own rows back (FIX-126).** In `routes/sheetImport.js` that is
  `analyzeAfterImportGuarded`, right after the commit and before Data health's duplicate check. One that can't run is skipped and
  never fails the import. A check that compares gifts with gifts goes through `querySetwise`, so it is quick either way.
- **Undo puts a person who was already here back as they were, and keeps what somebody changed since (FIX-95).** A value goes
  back only if it is still what the import wrote. `server/core/importPeople.js` holds the rule and every door uses it:
  - A door that changes someone already here calls `PEOPLE.mark(run, importId)` once in its transaction. A trigger then keeps what
    was there and what was written in `import_person_changes`; never save it in a summary, never ask the browser for it. A door
    that puts gifts on people calls `snapshot` first, so the stage can go back.
  - A new column an import may write on a person goes in `BLOCKS`, or Undo can't see it. `server/db/changes/2026-12-27-fix95.js` ran
    and is never edited, so write a new change that makes the two triggers again, and point `importPeople.js` at its `BLOCKS`.
  - An address is one block, and a phone goes with its "doesn't work" mark. Roles and tags are lists: only what the file added comes off.
  - A value somebody has said since stays, even though it reads the same. `import_person_changes.theirs` names them: a trigger
    writes it for every change that isn't an import's or an undo's, and a merge adds what the other record held.
  - A door that can read a do-not mark or "deceased" calls `PEOPLE.said` with what its file says, so a mark the file only repeats
    is one more reason it stays.
  - An import from before FIX-95: with no History row of its own, a value stays; every do-not mark and "deceased" always stays.
  - The confirm, the write and the result read one statement (`decideSql`). "Nothing else was touched." is said only when true.
  - Attendance, suppressions, timeline lines, kept values and the fields and funds the run made go with it.

- **The preview matches set-wise and is budgeted (FIX-55).** The matcher's reads come from the org read once
  (`donorMatch.orgSnapshot` + `snapshotQuery`, for matchDonor, jointFor and findPersonId): the same matcher, never a
  second one. First preview under 4 s and each re-read under 2 s, at prod's round trip (`TEST_DB_LATENCY_MS=17`),
  in `tests/perf-app.test.js`. The first preview returns `fileKey`; a re-read sends the key and the answers, and a
  409 `file_needed` sends the cells again. The model is asked once per file and set of unplaced columns.
- **The preview on screen is the answers' preview, or it says it is updating (FIX-55).** From the moment an answer
  changes (same render) the numbers dim and Import reads "Updating the preview…". A suggested answer is outlined;
  only a chosen one is filled.
- **The move plan hands every spreadsheet to the one reader (FIX-55).** Its line is `/sheet-import/understand`'s,
  the import happens on SpreadsheetImport, and Start imports nothing. Volunteer rosters still use their own reader.
- **Pledge money says which number it is (FIX-55).** `shared/pledgeWords.js`: this year's unpaid installments,
  then the open total over N years. Never one bare number for a multi-year pledge.
- **Empty trash is the only way out of "deleted" (FIX-55).** `GET /donors/purge-trash/preview` counts first;
  `POST /donors/purge-trash` needs `confirm: "empty"`, skips records merged into another, and its audit row says how
  many, never who. The 30-day clear-out is the same purge, and both leave whoever's card can still be charged (FIX-161).
- **A spreadsheet import is a job, written in one transaction (FIX-52).** `POST /sheet-import/commit` writes a
  `sheet_import_jobs` row and the write runs behind it inside `db.withAmbientTransaction` (every `query`/`run`,
  `recordGift` included, goes to one client), batched by table. A failure rolls back the whole file and the job says
  why; a half-import cannot exist. The modal and the Imports list read the job (`GET /sheet-import/jobs/:id`), never
  a dropped request. While a job runs, the same file and preview (or the same run id) is that job, never a second
  write; once it is done the same file is a new run that adds nothing. `background: true` answers 202; without it
  the request waits for the same job and answers as before.
- **Match an org's people set-wise before asking the matcher (FIX-52).** `orgPeopleIndex` reads the org once; CHECK-2's
  `matchDonor` is still the one matcher and is skipped only where nothing shares an email, an ID or a word of the
  name, so it can only answer "none". The model is asked during the preview only; its proposals ride the commit as
  overrides (`modelOverrides`). On 27 Oct the commit was about 6,800 statements, each its own round trip.
- **A receipt counts pledges (FIX-52).** Rows = gifts + pledges + set aside + errored; dollars the same
  (`summary.pledgesCreated`, `summary.pledgeDollarsCreated`). A row already here is set aside as such. A pledge is its
  own row's amount, never a total column.
- **Every receipt that reverses as a whole offers Undo for its window, reconciled or not (FIX-52).** `importUndoWindow`
  says so; the sheet window is 30 days. Undo confirms with counts first (`GET /imports/:id/undo-preview`). People the
  file made that were deleted by hand since stay in the trash as they are and are counted as "already deleted".
- **An import undo never destroys a person (INTEGRITY-3).** It puts every person back to the state they were in before
  that import: the people it CREATED go to the trash (restorable for 30 days, a trash row with `__created` and the
  import), the people it RESTORED from the trash go back on their ORIGINAL trash row (who, when, why; reopened, never a
  new one), and a person who was here and active is untouched. Nothing an undo does is a hard delete; a person leaves
  for good only through Empty trash or the 30-day clear-out. Every person an undo moves is one audit row (id,
  from-state, to-state), and so is every person Empty trash or the clear-out deletes. The one exception: a staged
  import's people (ONBOARD-1), never shown, are discarded with the preview, each with its own audit row. The deleted
  people a re-import is asked about (FIX-54) leave out the people an undo trashed because their file created them, so
  the same file imports again as it always did. The code is `server/imports/undoMoves.js`; the trash count is
  `shared/numbers/trash.js`, read by the Trash page, the Everyone breakdown and Empty trash.
- **A notes sheet is not people (FIX-52).** A table with a reviewer's columns ("What to check", "How matched") and no
  money, whose rows mostly name people another sheet lists, is notes: not imported, its columns not kept, unless she
  says "Import it anyway" (`answers.notesSheets`). Counts written above a header ("People 443") are notes, and the
  preview's counts are checked against them by row and by person (`figureChecks`).
- **A person the file creates starts at the stage their role says (FIX-52).** Gave: `steward` (Ongoing care). Only
  pledged: `solicit` (the stage list's own reading of "pledge pending"). Otherwise `prospect`. A person already here
  keeps their stage.
- **A column about the gift lands on the gift, never the person (HARDEN-1).** On a table of gifts, a "Category" (or
  Class, Gift category, Income category) is read cell by cell (role `category`): only an event or appeal label
  ("Bourbon & Breeders Gala", "Gallop & Glow 5K", by `EVENT_APPEAL_WORDS`) becomes the gift's campaign
  (`gifts.campaign`); an accounting label ("Business Contributions", "Direct Public Support") stays on that gift's note
  as "Category: …" and never names a campaign (Jonathan, 27 Oct). Any other column
  whose value differs between one person's gifts goes on each gift's note under its header (role `giftNote`). Memo is
  the gift's note. Kept on the person, a donor who gave to a gala and a 5K kept only one. An event-like category
  ("Bourbon & Breeders Gala") is a campaign name, not a new event: the event's raised figure already falls back to the
  campaign name, and making events from a category would invent dates and attendance.
- **A comma is "Last, First" only when what follows can be a first name (HARDEN-1).** A company ending after it
  ("…, Inc", "…, LLC", "…, U.S.A") is an organisation; a person's suffix ("Perel V. Warville, Jr"), a place in capitals
  after a mixed-case name ("…, OAKWOOD"), or three or more words before it keep the name exactly as written.
- **A business's own words make an organisation, as whole tokens (HARDEN-1).** `isOrgName` in `sheetRead/names.js`: ORG_WORDS
  plus `ORG_TOKENS` (store, farm, services, realty, construction, excavating, inn, community, unlimited, cafe, …), dots
  dropped first. Initials joined by "&" ("S & S Westford") are a business, never two people of one initial. A Last
  Name of two or more words with no First Name is an organisation, its words as written (the farms in a contacts
  file); one word alone ("Foxland" on a dinner list) is a family's surname and stays a person.
- **A name-only match to someone deleted is a question (HARDEN-1, after FIX-54).** "Is this the same Stephen Gray you
  deleted?": Same person (default, stays out) or Different person (imported as new), in `answers.deletedPeople`,
  which rides the commit. A match by the old system's ID or by email stays blocked with no question.
- **Every import door opens the one reader (HARDEN-1).** Donors' "Import a spreadsheet", Settings, Imports, onboarding
  and Home's openImport all open `SpreadsheetImport.jsx`. The old "Import Donors" mapper (DonorImport, GiftHistoryImport)
  is no longer rendered; its code stays for the shared parsers. Its past runs (shapes `aggregate`, `wide`, `workbook`,
  `both`) undo whole from their receipt for 30 days. A run with no gift rows is counted in people on its receipt
  ("656 rows of people in the file = 589 added + 61 already here + …"), never "0 rows in the file", and a run with no
  gift from the 30 days before it never shows the thank-you answer. Undo also removes the open "Review N possible
  duplicates from the import" task its Data health run opened.
- **A method the reader cannot name keeps its words (HARDEN-1, IMPORT-3).** "Online (Miss)" is method Other with
  "Method in your file: Online (Miss)" on the gift; it is still a received gift when Completed says Yes. A pledge has no payment-method column, so how it will be paid
  ("Stock", "Foundation", "Retirement Dist") rides its note. A monthly word ("Reccuring") is kept on the gift's note
  and flags the person as a monthly giver for her to confirm; no plan and no pledge is made from it.
- **A negative row whose words say money went out is an expense, not a refund (HARDEN-1).** "Purchase of Oakwell
  Horse" (-$4,800) is set aside as "money paid out … an expense, not a gift" (`PAID_OUT_RE`).
- **The real-shaped files grade the reader (HARDEN-1).** `tests/real-shaped.test.js` imports
  `tests/fixtures/import/real-shaped/` (scrubbed from a real customer's files; the only customer-shaped files allowed)
  into an empty org and checks them to the cent against `expected.json`, whose `years` are net of the negative rows.
- **Column answers are saved per org and header set (IMPORT-5).** On commit, the one reader saves her column answers
  (and the assistant's proposals she imported with) by header in `import_shape_mappings` (`kind='sheet'`, shape key
  `sheet:` + every table's normalised headers, order and sheet names ignored). The next file with that header set
  applies them before the model is asked, asks nothing they cover, and says "Using your saved mapping from …· Change"
  (`answers.savedMapping: "off"` for one preview). Settings, Imports lists, edits and deletes them (`/import-mappings`).
  The old mapper's rows are `kind='mapper'` and only `/import-shapes/match` reads them.
- **"Alex, Brad Hollins" is a couple, not "Last, First" (IMPORT-5).** One first name before the comma, a first name
  and a surname after it (the last word not itself a first name, `shared/givenNames.js`) reads as two people in one
  household; "Alex, Brad" in a First Name column too. Records already here never change at deploy: Data health's
  "Couples written with a comma" line proposes them (the typed form, or "Brad Hollins Alex" on an imported record),
  fixes them only on her click (`/data-health/couples/apply`: the record becomes the first person, the second is made
  beside them, one new household, gifts stay put) and undoes the click whole (`name_fixes`). **Both people keep every
  "do not" the couple had** (FIX-179, `server/dataHealth/coupleSplit.js`), and a record marked deceased is never proposed: nobody
  can say which of the two died.
- **One person spelled two ways on two lists of one event is a question (FIX-59).** When an event's file brings in more
  than one list (a guest list and a seating chart), a name on a later list that `nearNames.nearDuplicate` reads as a
  spelling, a nickname or a couple's form of someone on an earlier list is one grouped question
  (`answers.nearDuplicates`, keyed `"<earlier name>|<later name>"` in lower case): Same person by default, shown and
  never holding Import, reads the row into the earlier person and keeps that spelling; Different makes a new person.
  Within one list the old near-miss rule (kept as two people) stands.
- **Notes are not people (FIX-59).** Every name cell goes through `nameAndNotes`: markup and parenthetical notes come
  off the name onto a note on the person ("Neil (husband) Martha (daughter) Lyle" is Neil & Martha Lyle, note
  "husband; daughter"); a row whose name cell is a note ("1 Celiac Diet") is a note on the person on the row above
  it, or set aside with the reason when there is none. Notes are timeline notes carrying the run, so Undo takes them.
- **An event's lists land as the event (FIX-59).** A guest-list row with no reply and no mark is `invited`; a name only
  on the seating chart is `registered`. An imported attendance mark is a check-in at noon on the event's day in the
  org's zone (the moment of the import for a "Date not known" event). Each table label becomes one of the event's
  `event_tables`, sized to the people the file seats there, and its guests are linked (`table_id`); Undo removes the
  tables it made (`summary_json.tablesCreated`).
- **Imported gifts are already deposited unless she says No (FIX-59).** `answers.giftsDeposited` (Yes by default,
  shown): the run's received gifts get `deposited_on` = their date, stock and in-kind excepted, and never a
  `deposit_ref` (QuickBooks' deposit mode groups by it, and would post a made-up deposit). Finance's "Not yet on a
  deposit" leaves out a gift with `deposited_on` (`ON_NO_DEPOSIT` in routes/finance.js).
- **An event's name keeps the file's punctuation (FIX-59).** "Hollow Creek_s" from a download is "Hollow Creek's"; a copy's "(1)"
  is not part of the name.
- **Couples written as one name, all of them (FIX-59).** The comma reader also takes a second first name off the
  list when nothing else reads ("Josh, Kesi Tanabe": two capitalised words after a known first name that is not a
  common surname). Data health's couples line takes "Randy or Jessamy Barlow" and "X and Y Last" too ("&" is
  Steward's own joint name and is left), and a record already in a household: its fix joins that household and
  makes no second person the household already holds.

- **An import foots in rows AND dollars, once (MONEY-4).** `server/imports/footing.js` is the one footing: "File $X = imported $Y + set aside $Z (future-dated …; matches deleted people …)". The receipt's lines, its findings and the Imports list's flag all read it, so they cannot disagree; never a stored "reconciled".
- **A file with no gifts foots in what it brings (FIX-138).** Notes: rows = history lines + open tasks + set aside. Volunteers: the people and
  shifts read are the ones saved or already here. `noGiftRows` in `footing.js`; it still warns when something wasn't saved, never by silence.
- **A gift sheet keyed by the people sheet's ID is gifts, with or without a name column (IMPORT-11).** A table of amounts
  with no name whose ID column holds a people table's IDs is that list's gifts (`shared/sheetWorkbook.js`), read by
  the one reader (`wantsAdaptiveReading` sends it there, never to the workbook screen). The preview says "60 people
  and 136 gifts ($8,005.00) joined on Constituent ID", names every sheet set aside and why, and she can correct
  each sheet: People, Gifts or Leave this sheet out (`answers.sheetKinds`).
- **Every gift row clears four checks, each listed under its own heading (IMPORT-11, `shared/importRowChecks.js`).**
  Over $100,000,000 (`money.js` MAX_CENTS) is set aside, "over $100,000,000, the most one gift can be in Steward".
  An exact copy of another row (every cell) is set aside by default on a sheet with dates ("Skip the copies"), and
  imported on a sheet with no date column (two $25 cash rows at a dinner are two gifts); `answers.copies` decides
  either way. Far outside the pattern (`server/imports/outliers.js`, the gift form's rule) is listed and imported
  unless she says "Set them aside" (`answers.outliers`). Future-dated rows are listed with their dates. The receipt
  (`summary.rowChecks`) and the import check page count all four whichever way she chose.

- **What the old system knew about a gift lands where Steward keeps it (IMPORT-12, `shared/giftExtras.js`).** In a
  known system's export, a negative row, or a gift its file marks refunded (Bloomerang's Is Refunded), is a refund
  against the person's gift. Since IMPORT-13 a spreadsheet no system claims does the same (the gauntlet: "a migrated
  org's lifetime totals overstate against its old system"); HARDEN-1's expense rule ("money paid out") is unchanged. The gift a refund stands against is: the
  one it names, else the latest earlier gift of that amount, else one at least that large. It is written as a negative
  row with `refund_of`, and the gift is marked refunded in full when the whole gift went back, as "Record a refund" does.
  A refund with no gift to stand against is still set aside. A soft credit, from a column (Soft Credit Name(s)) or a row
  of its own (DonorPerfect S, LGL "Soft Credit"), is a `gift_soft_credits` row and never money. A tribute, the anonymous
  mark and a pledge link (PLINK, Pledge ID) are written onto the gift (`server/imports/giftExtrasWrite.js`).
- **Anonymous has one list of headings and one list of yes words (FIX-257).** `shared/anonymousWords.js` holds both; a heading is matched whole,
  with a closing "?" or "(Y/N)" taken off; never match the word anywhere, or "Not Anonymous" marks a gift. A cell that isn't a clear yes or no stays in
  the note. Notes from older imports are read only through `shared/numbers/anonymousGifts.js`, and not once somebody has settled that gift's mark.
  A soft credit's row puts its words on the note of the gift it credits.
- **A system's people file is a known shape of its own, paired with its gifts file (IMPORT-12).** Bloomerang
  Constituents, DonorPerfect Donors and Neon Accounts join their gift files on the system's own ID, as Salesforce's pair
  does. A system's codes are read as its manual gives them: DonorPerfect's record type M is a split's main row (set
  aside: its parts carry the money), S a soft credit; NOMAIL_REASON DE is deceased; Bloomerang's Status Deceased and
  Email Interest Type Opted Out are flags. An Opportunity with no contact is its Account's (an organisation's) gift.
- **A person exported twice under two IDs answers to both (IMPORT-12).** The second ID is kept on the person
  (`external_donor_ids`), so the gifts under it still find them.
- **The full-size exports grade the reader (IMPORT-12).** `tests/fixtures/import/systems-full/make.cjs` writes each
  system's export at a real size from one made-up org, with its key computed from the model. `tests/import-systems.test.js`
  holds every system to that key to the cent. Each writer cites where its headers come from. eKYROS publishes none, so
  its fixture is invented and says so.

- **A messy migration lands right, not just close (IMPORT-13, `shared/importGiftRules.js`, `server/imports/knownGifts.js`).**
  Graded by `tests/fixtures/import/gauntlet/` (eight passes in order on one org, `tests/real-shaped.test.js` §I13):
  · **A gift ID is one gift.** Inside a file the second row with an ID is set aside by line ("gift ID ST-001 is already on
    row 2 of this file"). The one reader now stores the ID (`gifts.external_id`). A known ID with the same person, amount
    and date is already here; one whose amount, date or person differs is never added: "changed since your last import:
    ST-001 was $250.00, the file now says $999.00", set aside by default. "Update to the file's amount"
    (`answers.changedGifts = "update"`) edits that one gift's amount and date (`summary_json.giftUpdates` keeps the
    before; Undo puts it back). A file never moves a gift to another person.
  · **Twins with no ID are counted, one rule everywhere.** Identical rows with no gift or person ID are each a gift,
    in a file and across files: three $125 rows when the org already holds two from earlier imports is one more. A copy
    that carries an ID is IMPORT-11's exact copy, skipped by default on a dated sheet.
  · **Identical rows in one file are asked about, and the preview says what the commit does (FIX-76).** Two or more
    no-ID rows with the same person, amount and day are the question `identicalRows` ("2 rows look identical: $30 from
    Rufus Bell on Dec 3, 2026. Two gifts, or one?"), suggesting each a gift; "One gift" keeps one and sets the others
    aside, naming the line each repeats. A row already here (its ID, or a twin the org holds) is not in `counts.gifts`:
    the preview says "N gifts $X already here, not added again" and the commit skips the same rows
    (`server/imports/knownGifts.js`).
  · **A refund matches its gift or is listed.** A negative row that matches an earlier gift for the same person (its
    ID, otherwise the same amount on or before its date, in the file or among the org's gifts) is that gift's refund
    (`refund_of`). An unmatched one is "a refund with no gift to match" by name, set aside.
  · **Only people become people.** A total line ("TOTAL CONTACTS: 3", no email, phone or address) is set aside on any
    sheet. A person's row with an email and no name asks once, "3 people have only an email. Use the email as their name, or set
    them aside?", set aside by default (`answers.emailOnly = "name"`). A row that carries a "do not" is not part of that question: it marks (FIX-189, below). A GIFT with an email and no name has its own rule (FIX-212, at the end of this file). HONOR-1 replaced "Mark them as the notes say,
    never ticked" on the one reader: see "What a file says about a person" below.
  · **On gifts joined by ID, the ID names the person**, so a row equal to the rows above it is a gift, never a "total row".
  · **A workbook's Pledges sheet keyed by name writes its pledges** (the name and email ride with the ID), through the
    one pledge writer. The workbook screen holds Import while any sheet doesn't add up, and a receipt whose
    figures don't add up says "Not finished: …" as its headline.
  · **What was shown is written, already here, or waiting for an answer (FIX-138).** Every line of that receipt is
    `shown = written + here + waiting` (`shared/workbookReceipt.js`), and anything else is a difference. "Written" is read
    back by the ids the request wrote, the queue of this month's gifts included (`server/core/importSaved.js`), never by
    who was new or by an organization's totals. A gift whose ID is on file is "here" only when it is the same person's.
    `workbookEnd` in that file decides everything the last screen says, and the screen only draws it. "Not finished" is only for a
    line that doesn't add up; a line with a gift waiting or a person to check has no check mark. A gift from this month that fails
    after the answer is named there, with its amount; its job keeps the donor's id and never the name.
  · **A mark in the file is kept on somebody already here (FIX-138).** Deceased, the four "do not" marks and the monthly
    giver mark are added on every import screen and never taken off by a No or a blank. "Deceased" goes on only when it is
    surely one person (`surelySamePerson`: title, middle initial and Jr. included), because two people can share an email; the
    receipt lists the rest (`written.notMarked`). A note about a relative or a bequest puts "deceased" on nobody. Two rows joined into
    one keep both rows' marks. The monthly mark never goes on somebody whose card Steward already charges. Undo takes off what was added.
  · **The receipt says one thing.** Its footing counts "already here" as its own part, the same list the headline
    counts; a refund is said as a refund ("37 gifts $5,620 · 1 refund -$45"); the set-aside dollars by reason add to the
    whole. **One undo window**: 30 days for every file (a bank deposit 24 hours), `shared/importUndo.js`, its date from
    the run's `committed_at` in the org's zone, read by the preview, the receipt and the Imports list. The re-import
    question says "Gifts already here are skipped" and dates the earlier import in the org's time. A partial undo says
    "Undone, except 1 person you kept: Leah (a note was added Nov 27)", and the confirm names them first.
  Rows from before: `scripts/ops/import13-gauntlet-rows.js` (read only, counts by org).

- **The migration finishes, whatever the file and whatever's already there (IMPORT-14).** Graded by
  `tests/fixtures/import/gauntlet/round2/` (`tests/real-shaped.test.js` §I14, `tests/lib/import14Round2.js`):
  · **A candidate needs evidence** (`server/imports/matchEvidence.js` over CHECK-2's one matcher). The numbers in a name
    are part of it (`donorMatch.nameFit`: "Scale2000 Donor 0031" is not "Scale1000 Donor 0031"). The same email or the old
    system's ID is a sure match. A name match is sure when nothing disagrees; when the file's email and the record's differ,
    the address, phone or ZIP must agree too, else it is a question when the full names are the same and someone new when
    they are not. Questions carry their group ("More than one person in Steward has this name", "Same name, different
    email"), each answered at once (`answers.peopleGroups = { sameName | otherEmail: "new" | "suggested" }`), and "Treat every
    remaining one as someone new" (`answers.peopleRest = "new"`) sits at the top. Every match is listed with its reason
    (`u.matchedList`), counted from the same members as the People line, so nobody is matched unshown.
  · **Restore says what comes back** (`server/donors/restoreWords.js`). An import's Undo removes its gifts; each trash row it
    writes keeps what it took (`__giftsRemoved`), and the Trash row, the restore confirm (`GET /trash/people/restore-preview`)
    and the restore's answer read one sentence: "Donor 0003 and 25 gifts, $412.50", or "Donor 0003. Their 25 gifts ($X) were
    removed when you undid the import on Nov 27; import the file again to bring them back."
  · **The same file after its Undo brings its people back** (`server/imports/trashedByUndo.js`): a person an undo of their own
    file trashed is matched by the old system's ID or the email (never a name), counted on the preview ("N people come back
    from the trash"), brought back inside the import's one transaction and stamped for this file, so its Undo puts them back.
  · **A plain file's pledges and soft credits are real** (`shared/importTypeWords.js`). A Type, Gift type or Kind that says
    pledge, commitment or promise is a pledge through the one pledge path; a later "Payment" row of the same person pays it.
    A soft-credit name no one in the file carries is a person of their own (matched or created), so the credit is a
    `gift_soft_credits` row, never money and never a note.
  · **A soft-credit-only row credits the gift it names (FIX-76).** A row is a soft credit, never a gift, when its Type says
    soft, its "Credit Type" column says Soft, or its amount column is headed Soft Credit Amount. It lands on the gift it
    names: by gift ID ("Original Gift ID", "Hard Credit Gift ID", "Credited Gift ID"…), or by the hard donor ("Hard
    Credit Donor", "Original Donor", "Gift From"), date and amount matching one gift. Otherwise it is set aside with the
    reason and what to add ("Add the ID of the gift it credits, or the donor, date and amount of that gift"). No dollars,
    and no person made for a credit set aside (`shared/giftExtras.js`, `server/imports/softCreditsHeld.js`).
  Rows from before: `scripts/ops/import14-funds-and-restores-readonly.js` (read only, counts by org).
- **A file never invents a fund (IMPORT-14, replacing BUILD-88a's "otherwise it is created unrestricted" for the one reader).**
  A fund name the org doesn't have (an active fund's name or a merged fund's alias, trimmed, any case) is listed in the
  preview, "2 funds aren't in Steward yet: Fund That Does Not Exist 2099, Buidling Fund", each with Create it or Put
  these gifts in… (a close existing name suggested, at most 2 edits: Buidling → Building), and Import waits until each is
  answered (`answers.newFunds`: per name "create" or a fund id, or "create" for all). `server/imports/fundsAsked.js` holds
  the question and the commit's resolver, so the preview lists exactly what the write would create. Undo removes the
  funds a run made. A campaign is a label on the gift (`gifts.campaign`), never a record an import creates. When one has that name the gift gets its ID too (`campaignByName.resolver`, FIX-124), and the words stay as the file had them. A known
  system's "Transaction Fund" / "Gift Campaign" heading is its own Fund or Campaign (`shapeColumn`), and
  `tests/lib/import14/funds.js` checks every system in `exportShapes.js`.

## Gotchas
- **A catch inside the mapper's memos turned a TDZ bug into "No rows ready — map a column".** Make
  `rethrowProgrammerError(e)` the first line of those catches, and use `errorMessage` in async handlers. (BUILD-84)
- **Hand-built fixtures split `$1,000.00` into two cells.** Read fixtures through `analyzeCsvText`, never a
  naive split. (BUILD-98)
- **Clock-dependent goldens go red on a calendar day.** Pin a pure golden to its fixture's `anchorDate`.
  Point a suite that asks the server about "now" at `civilToday()`. (BUILD-84)
- **Never round-trip a timestamp read off a row back into a comparison against that row.** Postgres keeps
  microseconds and a JavaScript `Date` holds milliseconds, so `committed_at <= ?` made a run EXCLUDE ITSELF.
  Order in SQL and cut the list by id. (TRANS-1)
- **The grep wrapper can return nothing on the import shape files (`shared/importShape/`).** Use `/usr/bin/grep -a` or node. (BUILD-79, BUILD-82)
- **`shared/package.json` (type: module) is load-bearing.** `importShape` and `customFieldShape` form a
  deliberate ESM cycle, so use call-time bindings only. (BUILD-79, BUILD-82)
- **Calling `onImported()` on completion closes the import modal at once.** Fire it from the Done button only. (BUILD-82)
- **Sending workbook folds as a string made every undo record skip silently.** The payload must be an array
  that carries each identity's gift ids. (BUILD-83)
- **A variable collected inside `withTransaction` and read afterwards must be declared outside it.** (BUILD-98)
- **The receipt crashed on a file with extras but no column ledger.** A browser leg must listen for the
  ErrorBoundary's console line, because a swallowed crash raises no page error. (BUILD-101)
- **New org-child tables (for example `import_merges`) must join every suite's org-reset DELETE list.** Clear
  `fin_transactions`, `budgets`, `accounts` and `fin_funds` before deleting orgs. (BUILD-58, BUILD-80)

- **Two components were both called SheetImport for an hour.** `SheetImport.jsx` is SHEETS-1 (grants and board
  reports, on Grants and Reports); the any-spreadsheet screen is `SpreadsheetImport.jsx`. Check a name with
  `git ls-files` before creating a component. (IMPORT-3)

## Where the code is
- `shared/sheetRead.js` + `routes/sheetImport.js` + `client/src/components/SpreadsheetImport.jsx`: the adaptive
  reader for any spreadsheet (IMPORT-3), read in layers (IMPORT-4); `tests/import3.test.js` with
  `tests/fixtures/import/messy/`, `tests/import4-layers.test.js` with `tests/fixtures/import/import4/`
- `shared/sheetRead.js` is the index of that reader (SPLIT-5); the code is in `shared/sheetRead/`: `workbook.js` and
  `csv.js` (a file into grids), `tables.js`, `columns.js`, `names.js`, `cells.js`, `words.js` (every header, status and
  method it knows), `giftWords.js`, `events.js`, `plan.js` (`understand()`), `mapping.js` (saved mappings, the model's tool)
- `shared/importShape.js` — the index of the pure layer (SPLIT-5). Import from it; the code is in `shared/importShape/`,
  one part per job: `headers.js`, `cells.js` (money, dates, emails), `flags.js` (`classifyColumns`), `readText.js`
  (`decodeSpreadsheetBytes`, `analyzeCsvText`), `columns.js`, `detect.js` (shape), `owners.js`, `people.js`
  (`resolveDonorIdentity`), `giftWords.js`, `ledger.js` (`buildTransactionRows`), and the workbook in
  `workbookCells.js`, `workbookSheets.js`, `workbookFields.js`, `workbookRows.js`, `workbookSubmission.js`
  (`IMPORT_PROMISE_FIELDS`). The index is capped (`split-shells`); each part may grow to 1,500 lines
- `shared/importShape/systems/` — one module per source system: its export's columns (`SHAPES`), its answers for the
  column mapper (`MIGRATION`), its statement file (`STATEMENT`). A fix to one system's file touches only its module.
  Salesforce's mapper preset is `npspPreset.js`
- `shared/textMatch.js` — boundary-respecting matching (`containsTokenRun`). Never search stringified JSON.
- `shared/customFieldShape.js` + `customFields.js` `validateCustomFields` — the one custom-field seam
- `shared/migrationPresets.js`, `sourcePresets.js`, `mailchimpPreset.js`, `npspPreset.js`, `grantImport.js`,
  `membershipImport.js` — the presets (`migrationPresets.js` and `sourcePresets.js` list the systems' modules in order)
- `shared/exportShapes.js` — which known export a table is (IMPORT-5), over the systems' modules; used by `sheetRead.js`
- `shared/importSentence.js` — the receipt's one sentence
- `client/src/components/Donors.jsx` `DonorImport`, `WorkbookImport.jsx`, `ColumnTargetSelect.jsx` — the old mapper's UI,
  no longer opened by any door (HARDEN-1); `SpreadsheetImport.jsx` is the one import screen
- `server.js` `POST /donors/import-combined`, `/donors/import-semantics` (fold undo via `import_merges`),
  `recalcDonorSummaryBatch`, `importGiftExtras`
- `bookkeeper.js`, `reportToCsv` / `sendReportCsv`, `GET /org/export/csv`, `GET /org/export/full` — exports
- `client/src/lib/domainError.js` — `rethrowProgrammerError` / `errorMessage`

---

The sections below were moved verbatim from the old CLAUDE.md. Build entries they cite live in `docs/history/` (one file per brief).

## One-file import and workbooks (moved from the old CRITICAL WORKING RULES)

- **One-file magical import — auto-detects file SHAPE, builds donors + individual gift history in one pass (FIX, 2026-07-21).** The exported `DonorImport` (Donors' "↑ Import" button AND onboarding step 2, `withHistory`) now detects the uploaded file's shape via `client/src/lib/importShape.js` (`detectImportShape`, JSX-free + Node-testable, ONE source of truth for `YEAR_HDR_PAT`) and adapts: **aggregate** (one row/donor with Total/Last-Gift — seeds one gift/donor from total+lastGift when `withHistory` so onboarding gets queryable gifts rows), **transaction** (one row per GIFT, donor repeated — `groupTransactions` groups by donor email-else-name, creates each donor once, attaches EVERY row as an individual gift → the big unlock: a raw gift export becomes donors + full history), or **wide** (year columns → a gift per funded year, reuses `buildCombinedRows`). A gold **"We detected: …"** banner states the shape with a one-tap override select; the smart-stage preview + messy-row tolerance + mapping UI are unchanged. All three build the `{donors, gifts:[{donorIndex}]}` payload `/donors/import-combined` already consumes (server dedupes by email org-scoped, attaches, recalcs, re-infers stage). **Large imports no longer hang**: (1) the server's per-donor `recalcDonorSummary` loop in both `/donors/import-combined` + `/gifts/import-history` was replaced by ONE set-based `recalcDonorSummaryBatch(donorIds, orgId)` query (the N+1 was cheap locally but exploded under remote-DB latency — 1,490 rows went 1,167ms→160ms locally); (2) the client submits in **500-donor chunks with a live progress bar** ("Importing X of Y…"), each chunk self-contained (its gifts re-indexed) so no single request can time out and cross-chunk email dedup works (chunk N sees chunk N-1's committed rows). Re-running is idempotent (existing donors deduped → their gifts dropped). Guarded by `tests/import-shape.test.js` (16 — detection of all three shapes + edge cases + grouping) + `tests/import-combined.test.js` (30 — transaction ledger→donors+history+smart-stage, batch-recalc last-gift correctness, idempotent re-run, 1,500-donor import <10s, org isolation). DSF3 screenshots: `docs/import-magic-2026-07-21/`.
- **Multi-sheet workbooks offer "Import both" — donor sheet + gift sheet linked in one pass (FIX, 2026-07-28).** The most common real CRM export is one `.xlsx` with a **Donors** sheet AND a **Gift History** sheet. Previously the multi-sheet picker forced picking ONE sheet (import the other "separately afterward"). Now `DonorImport` runs `detectImportShape` on **every** sheet (via `detectWorkbookRoles` in `importShape.js`): when one reads **donor-shaped** (aggregate/wide) and another **transaction-shaped** (gift ledger), it recognizes a "donors + gift history" workbook and shows a prominent green **"Import both — donors + their gift history"** CTA ABOVE the per-sheet "Use this / Select" options (kept as the one-at-a-time fallback). "Import both" links each gift row to its donor by a shared key — **email → donor name → a donor-id column** (`pickMatchKey`, priority order; `findDonorIdHdr` probes "Donor ID"/"Constituent ID"/bare "ID" etc.) — shown with a one-dropdown override (same spirit as the shape banner). It imports **in one pass**: donors from the donor sheet (NOT history-seeded — the real history is the gift sheet, so seeding would double-count), each gift-sheet row attached to its matched donor as an individual dated gift, then **smart-stage** runs server-side on the real linked history (Jane's recent gift → steward, Bob >365d → lapsed, Carol $1500@120d → solicit). **Messy-row tolerance (never silently drops):** a gift whose donor isn't in the donor sheet becomes a **minimal donor created from the gift row** (deduped by its own email-else-name) so its history survives — surfaced in the counts ("N gifts → M donors · K unmatched → J new donors · W warnings"); a gift row with no amount / no donor identity is counted as skipped, not attached. All of this builds the same `{donors, gifts:[{donorIndex}]}` payload and reuses the **500-row chunked submit + progress bar + email-dedup idempotency** (re-run = 0 dupes, org-scoped) — `buildBothPayload` (Donors.jsx) + `linkGiftsToDonors` (importShape.js, JSX-free) are the only new logic. **Onboarding uses this path** (the exported `DonorImport`) so a first-timer drops one workbook and gets a full CRM. Single-sheet flows (aggregate / transaction / wide-year) are unchanged. Guarded by `tests/import-both.test.js` (32 — role detection incl. two-donor-sheets→not-both, match-key pick + donor-id probe, email/name/donor-id linking, unmatched→minimal-donor never-dropped, no-identity→skipped, and the server contract: linked payload → smart-stage per donor, idempotent re-run 0-created/4-dupes, org isolation).

## REPORTS-5 · old reports are kept, and their numbers are history, never gifts (2026-10-07)

- An old system's report is kept as a file, always (`stored_sheets` kind `old_report`). Its numbers come in only when
  the person maps them, and only as `historical_totals`. Nothing in an old report becomes a gift or a person.
- The reader is `oldReports.js`: CSV and PDF are read on the server (a PDF by its text; a scan is kept and its
  numbers are refused, never OCR'd), Excel in the browser. A table's Total line is set aside and checked.
- History reaches a screen only through `figureSources.historicalGiving` and the `historical-totals` source, so it
  opens and foots, and every screen labels it "from your old system". It sits beside Steward's numbers, or stands in
  for an empty period; it is never added to them.
- One import is one batch, and undoes in one step: files and totals together.
- **Notes and history come in through one wizard (IMPORT-2).** `shared/historyImport.js` judges every row (kind,
  date, author, task, preference, match) and `routes/historyImport.js` previews and writes from that one plan. Match
  by the old system's id, then email, then name; more than one person or nobody waits for a person. A preference
  found in a note is proposed and set only when confirmed. Every row carries the run (`interactions.import_id`,
  `tasks.import_id`, `donor_relationships.import_id`), and `/imports/:id/reverse` undoes the `history` shape whole.
- **In a history file, read a date month first, and day first only when it cannot be month first (20/10/2023).**
  Every such row is listed in the preview. This is Jonathan's rule (8 Oct 2026) and is per row, unlike the gift
  importer's per-column evidence rule above, because notes files mix exports from years of different settings.
- **A folded person keeps every old id.** Two rows of one person under two ids keep both: the first in
  `external_donor_id`, every id in `external_donor_ids`. A history file naming the second id must find them. (IMPORT-2)
- **A Notes, Comments or Background column in a donor file becomes a dated note on the person**, once per person per
  wording, dated by its gift row, tagged with the run so the run's undo removes it. (IMPORT-2)

## LIVE-1 · a CSV gift behaves like every other gift (2026-10-12)

- Both gift import routes split a file: a gift dated in the last 30 days (historyGifts.js) goes through
  `recordGift` with `history: true` after the batch commits, so it gets a thank-you draft and can start a
  journey; an older gift stays in the batch writer and starts nothing. Recent gifts run in four lanes, one
  donor per lane at a time, with `importGiftContext` hints so recordGift skips checks that cannot fire.
- The preview says how many thank-yous a file will draft (`POST /imports/thank-you-preview`), before saving.
- Every import calls the after-change step once per chunk (`afterChange.js`), never once per row. The
  donors-only CSV passes `recalc: false`: its totals are the file's, with no gift rows behind them.
- A file maps itself: the answers are saved against the header shape (`import_shape_mappings`, "d:" a
  donor field, "t:" a gift field), and a later file whose headers include every saved column is filled in
  and asks only about the new ones. Value answers ("CHK" is Check) live in `import_value_mappings` and are
  applied by the server to every later file.
- Undo removes the journeys an import's gifts started (`cultivation_plans.started_import_id`) and its
  readout. An "Import + History" file (shape `transaction`) now undoes as a whole within 7 days; fields
  it filled on people who already existed are not reverted.

## FIX-37 · an import never floods the thank-you queue, and big files don't wait (2026-10-12)

- Before saving, an import whose file would draft thank-yous asks "Have the gifts from the last 30 days
  already been thanked?": "Yes, don't draft thank-yous" / "No, draft them all" / "Only gifts of $___ or
  more". The default is decided in ONE place, `importThanks.js` (`defaultAnswer`): "Yes" for an org's first
  import (no run on file that was not undone), for a file recognised as another system's export
  (Bloomerang, DonorPerfect, Neon, Little Green Light, Kindful through the mapper presets, Salesforce through
  the NPSP preset, Raiser's Edge by its own description columns), and for more than 50 recent gifts;
  otherwise "No". `POST /imports/thank-you-preview` returns it; an import that arrives with no answer (an
  API caller, the workbook flow) is given the same default by the route.
- "Already thanked" is `recordGift({ alreadyThanked: true })`: the gift is recorded and counted, with no
  thank-you draft, no gift journey and no gift sequence. The answer is saved on the run
  (`imports.thanks_answer`) and shown in Settings, Imports.
- An org's first import writes the readout "What your history shows" with no "new donors" lines, and
  keeps lateness for everyone (their rhythm comes from the file's dates). Later imports are unchanged.
- The recent-gift work runs BEHIND THE SCREEN. In the import's own transaction the recent gifts are written
  as work rows (`import_recent_work`) under one job per run (`import_recent_jobs`); after the response,
  `runRecentWork` in server/imports/recentGifts.js records them through recordGift and then runs the after-change step for
  everyone the run touched. Progress is `GET /imports/:id/progress`. A restart resumes running jobs from
  their work rows. Undo cancels the job, waits for the gift in flight, clears the work rows, then removes
  what was written. The readout is written by whichever of the job's end and `POST /imports` comes second
  (`readout_claimed`). This is the one place import work runs in the background; SCALE-1 moves it to a
  queue.
- A recent gift is keyed by its work row (`import-work:<work id>`), and the row goes last, after everything it said is written.
  Every gift of the file goes in first; then its credits, tributes, matches and custom fields, 50 rows at a time, each 50
  cleared as they are written. Never write those before the last gift: a row can name a company's check further down, or a
  person in the file's next part. The key says which row, never "same person, amount and day": two real gifts are two rows.
  A gift somebody deleted stays deleted. "Two gifts" on a row from a file is keyed by its question
  (`same-gift:<question id>`). (FIX-163)
- A gift that was in when a restart came gets the rest of its own steps from `server/money/finishGift.js`: the donor role, the
  timeline line, the pledge payment, the renewal, the audit row. `recordGift` takes the same steps (the pledge payment
  from `server/core/pledgePaid.js`), so a step added to one is in both. It is told by its `gift.recorded` event, which isn't `ready`, never by what is missing: a finished gift can
  rightly have paid no pledge. It reads the pledge as it is now, so one she closed stays closed. (FIX-163)
- What an older gift's row credits, dedicates or matches (more than 30 days old, `server/imports/combined.js`) is saved in the
  file's own transaction (`import_owed_credits`, `server/imports/owedCredits.js`), written after the response 50 at a time, and
  cleared as each 50 is in. A restart finishes what is left. Undo forgets it. Nothing a file said is ever held only in memory. (FIX-163)
- Whether a spreadsheet is in is asked of its `imports` row, which is written in the file's transaction: never of the job's progress, and
  never of its gifts (a list of people has none). `readJob` (`server/imports/sheetFinish.js`) is the one reading of a job; it writes nothing.
  Nothing that runs after the commit may say "rolled back". What is left to do is saved in the same transaction (`import_finish`) and
  taken by the import, or by the `importFinish` job when its server stopped. A step added there is safe to run twice or claimed with
  `once()`, sends nothing, and never keeps "done" from her. Undo wins. (FIX-237)
- **After a COMMIT that lost its answer, ask Postgres how the transaction ended** (`howItEnded`), never whether the row is there yet: it can
  land seconds later. What a newer file or a person can change since (her column answers) is saved in the file's own transaction,
  never by the last steps. (FIX-237)
- **Every import writes its `imports` row in the file's own transaction** (the workbook, notes and `/gifts/import-history` doors through
  `server/imports/runSaved.js`: `door`, `before`, `sure`, `saveRun`). A new way in does the same, and never leaves it to the browser. What the
  browser would still have asked for goes in `import_finish`, and `runFinish.js` does what it didn't. (FIX-237)
- **A step taken after the file is saved never looks a person up by name or email again.** Their id is settled in the file's transaction
  (`server/core/rowPeople.js` `settle`), and `now` follows a merge. What can't be placed is said on the Imports list (`semantics.js` `notPlaced`). (FIX-237)
- **An import's id is made once for each preview and sent with every press.** The same id again is answered from what is saved. After a
  lost connection the screen asks `/imports/:id/standing`; it never guesses. (FIX-237)
- Undo now also removes the timeline lines an import's journeys wrote ("Journey started", each step), so a
  person the file created is removed rather than kept alive by them.

## FIX-58 · one accounting on every import receipt (2026-10-29)

- A spreadsheet receipt says every part of its gift rows and the whole: "106 rows · 100 gifts $111,790 · 6 first
  payments on pledges $12,500 · $124,290 in all" (`summary.giftLine`), each part a figure opening its rows
  (`import-gifts`, `part=gifts|first`). A pledge's paid first year is a gift row, so the preview's count is the receipt's.
- "Dollars in" on the Imports list is what came in as gifts and what is still pledged, never one sum ("$45,340 given ·
  $104,050 pledged"); it is never the file's net. The gift history read $566,183.93 (its 287 rows with the refunds
  set aside) while its 278 gifts are $571,129.93. The truth check holds a spreadsheet import's "given" to its gifts.
- An undone import says Undone, never a finding; Who is the person's current name; the date reads "Oct 28, 2026".

## IMPORT-8 · choices from columns, a gift once, an Undo that says who stayed (2026-11-04)

- **A communication choice, deceased or do-not-contact flag comes only from a column that names it, or from her answer.**
  Free text never sets one unseen and never clears one: a note that reads like a preference is listed for review; on the
  one reader a note's deceased, do-not-contact, do-not-mail or do-not-email words are HONOR-1's ticked question (below),
  and on the workbook screen applied only when she ticks "Mark them as the notes say". A Mailing list column's own cell ("please remove me") is the column's word.
- **When a workbook has a gift sheet, an amount on the people sheet is a check, never a gift.** The preview says both
  sums and flags the people who differ. A people-only file keeps reading the amount as one gift, and says so.
- **The workbook preview and the write match people by one rule** (`existingFor`, server/imports/combined.js): the old
  system's ID, then email, then a name only one person in the org has when no email says otherwise.
- **Undo names everyone it keeps, with why, and offers to remove them too.** It never says "Undone." alone when anyone stayed.
- **A file name never makes an event or a date.** A phone is dropped only when it is the org's own or on more than 10
  people. A source system is named only when one of its own columns is in the file.


## IMPORT-9 · Undo puts back the people it brought back, and the reader says what it guessed (2026-11-05)

- **An import's Undo reverses every person it touched.** Created people are removed; people it brought back from the
  trash ("Bring them back") go back to the trash with a trash row of their own; people it changed get their pre-import
  fields back, unless somebody changed them since (FIX-95, above). Someone with a gift, note, call or task added since stays and is named. The trail is in
  the trash rows (`deleted_records.row_data.__bringBack`, claimed by the import as `summary_json.restoredFromTrash`),
  never a new table (`server/imports/restoredPeople.js`).
- **A date column that could be month first or day first is a question, once per column, that blocks Import**
  (`answers.dateOrder[<table>|<column>]`, `shared/sheetGuesses.js`). A column that settles it (a 13/3/25, or a 3/13/25)
  or a known US export (Bloomerang, DonorPerfect…) is read that way and says so. A column that writes its dates more
  than one way lists the rows written differently.
- **Every amount the reader tidied is counted in the preview** ("We tidied 6 amounts. See them."). Plain is a number,
  `75`, `75.50`, `$75`, `$75.50`, `$1,250.00`; anything else (a comma, one decimal, a word, a k) was tidied.
- Leftovers from undos before this build: `scripts/ops/import9-undo-leftovers.js` (dry run first; `--apply`; `--undo=<audit id>`).
- **Every CSV cell goes through `server/shared/csvCell.js`** (REDTEAM-1). A cell starting with = + - @, a
  tab or a CR gets a leading apostrophe and quotes; a plain number stays a number. Never write a cell
  escaper of your own: four exports had none and six missed the tab. `tests/redteam.test.js` §1 opens
  each file and fails on any live formula.

## INTEGRITY-1 · An undo removes only what its own import created or restored (2026-11-07)

- **The invariant.** An import's undo removes only the people that import created (`created_import_id`) or brought back
  from the trash for that same file. A person who was live before the import is never trashed, merged or hidden by its
  undo, whatever else runs at the same time (`tests/integrity1.test.js` §1, two imports and two undos at once).
- **A bring-back names its file.** `POST /sheet-import/bring-back` takes the preview's `fileKey` and stamps it on the
  trash rows it closes (`__bringBack.file`); only an import of that same file (`fileFingerprint`) claims them. A stamp
  with no file is never claimed. Undo re-reads the trash rows and trashes only people whose closed row names its run.
- Leftovers from before: `scripts/ops/integrity1-find-vanished.js` (dry run first; `--apply`; `--undo=<audit id>`).

## ONBOARD-1 · "Preview first": a staged import (2026-11-09)

- Offered only for an org's first file (nobody live), on the one reader (`/sheet-import/commit`, `preview: true`).
- The batch is hidden inside the import's own transaction: its people carry `deleted_at` AND `staged_import_id`, so every read that already leaves out a deleted person leaves them out. Never add a second "staged" filter to a count; add `staged_import_id IS NULL` only where the TRASH itself is shown (trash list, its count, Empty trash, bring-back).
- If any of the file's gifts would land on someone already live, the import rolls back whole and says why.
- Accept (`POST /imports/:id/accept`) clears both columns, runs the after-change step, stamps `orgs.data_in_at`; a super-admin or support session must type a reason. Undo before Accept is the ordinary undo.
- The Verify page's file side is taken from the reader's plan at commit (`summary_json.verifyFile`, `server/onboard/sheetVerify.js`) and never recomputed.

## ASKS-1 · an auction sheet is gifts, each deductible over the item's value (2026-11-10)

- The one reader knows an auction sheet (`shared/auctionSheet.js`): Bidder (or Winner, Buyer) is the name, Winning bid (or Amount paid) the amount, Item the auction item, Value (or FMV) its fair market value. A Value column on a sheet with no item column is kept as written, as before.
- Each row is a gift of what was paid, `type = 'auction'`, `quid_pro_quo_value` = the value, `quid_pro_quo_desc` = the item (IRS Pub 1771: only what was paid over the value is a gift; the whole amount is revenue). `recordGifts` carries the three columns with recordGift's own rule (deductible never below zero).
- No value column is ONE blocking question ("What were these items worth?"): a value per item, or "$0 value (fully deductible)". Never assumed.
- With the gala linked, each item is matched by name in the gala's auction or made there, marked paid by its gift; an auction made for the gala is made already closed. What the import made carries `import_id`, and Undo removes it (`server/events/auctionImport.js`).
- Linking an auction sheet to an event on the calendar dates its gifts on the event's day, so each gets a receipt.

## DATA-1 · the receipt to forward, and an import's own clean-up (2026-11-28)

- `GET /imports/:id/receipt/pdf` prints `importDetail` (the receipt's own answer) and `verifyDetail` (the check
  page's). It computes no figure; a new figure on the receipt goes in those answers first. `tests/real-shaped.test.js`
  reads the PDF's text back against both.
- The receipt's "N suggestions for the people this file brought in" is Data health's queue filtered to the people the
  import created (`?importId=`); it opens Data health at `/donors?view=health&dhImport=<id>`.

## TYPES-1 · a soft credit can't become a gift, and a date can't become a note (2026-11-29)

- One word rule for a row's kind (`shared/importRowKind.js` `kindOfWords`), any case and spelling ("soft_credit",
  "Soft-Credit", "SC", "pledge_payment", "Pledge Pmt"), read from the Type, Status or Method column alike. The old
  mapper's `classifyGiftType` and Gift history call it; Gift history, which writes gifts only, sets a soft credit, a
  pledge or a negative row aside by name.
- A column is the gift's date when most of its cells read as dates (half or more), and the amount when most read as
  money; the cells that don't are set aside by name (IMPORT-13), never the reason the column became a note or a field.
  Her choice of Date given stands when any cell reads as a date. A column of dates on a gift list with no date yet is
  the date, never "On each gift's note".
- A row with more or fewer cells than its header says so when it is set aside ("this row has 5 cells where the header
  has 4, so its columns read shifted"). A quote after a space opens a quoted cell (`, "Ortiz, Ben"`).
- The rows in the file are the rows the reader read: never the header, never a blank line. The browser no longer says
  "Read N rows" before the reader runs.
- A note whose words say deceased ("Deceased 2024", "Passed away") is offered with do-not-contact's question; the
  default leaves it as it is.
- An old-mapper "Pledge Payment" is stored as cash until import-semantics links its pledge, so no payment points at nothing.

## What a file says about a person (HONOR-1)
- **A flag a file carries is asked once per flag, ticked by default.** A Deceased, DNC, Do not mail or No email column, or a
  note's plain words ("deceased", "passed away", "do not contact", "asked not to be contacted"), make one question per flag,
  the way an unknown fund is asked: "3 people are marked deceased in this file. Mark them deceased in Steward?", its rows
  listed (`shared/importPersonFlags.js`, `answers["personFlag:<flag>"] = "yes" | "no"`). Yes sets the flag, which the one
  send gate (`donorMailDecision`) honors; on a person already here the import only adds it, never clears it. Her answers
  are kept on the run (`summary_json.personFlags`). This replaces IMPORT-13's "never ticked for her".
- **Deceased goes on the person who died, or on nobody (FIX-144).** A note marks the donor only when it says the donor died
  (`noteSaysDonorDied`, `shared/importShape/people.js`); "Husband passed away" and "Not deceased, returned mail was a mistake"
  don't, and neither does anything under a heading about somebody else (Spouse Notes, Family, In memory of). A row marks only
  the person it names (`surelySamePerson`, `cells.js`): the name on that row is compared with the record in Steward it
  matched, however it matched, and a nickname isn't sure. A row for two people marks neither. `shared/sheetRead/deaths.js`
  keeps what each row says, never used up, so the answer is worked out again once people are matched
  (`server/imports/personMarks.js`): the question, the button and the write are one answer. A row that says somebody died
  and marked nobody is a line on the timeline: "Check this record. From your import of …, row 4: …". So is every note with a death
  in it that the rule turned down; only a plain no ("Deceased: 0") is left out. First and Last name a row when both are there, never a
  Preferred Name, a Household Name or a spouse's columns. Title "Mr. & Mrs." is a row for two people; a Salutation isn't. Never write
  a second rule for who died. She sees the same rows before the import, in a box with nothing to press (`deathsHeld`, `personMarks.js`).
- **A cell that names a "do not" counts, whatever words it uses (FIX-153).** `shared/doNotWords.js` is the one list: the headers of
  each mark, read by the everyday screen and the workbook screen both, and the words a cell uses ("DNC", "No mail please"). In a
  do-not column a yes, an x or a date sets the column's mark, and a cell that names a "do not" sets the column's mark and the one it
  names. A plain no, "N/A", "Active" or "OK to solicit" sets nothing. A mark
  taken back ("DNS, not DNC") takes back only itself. The header decides what the column is: it is refused only when
  it's mostly money. Two columns that mean the same are both read (`SAID_TWICE_ROLES`). A cell nobody could read is never dropped in
  silence: `u.unreadMarks` lists it with its row above the Import button, and it never holds up the import.
- **"Do not solicit" is do not ask for money (`do_not_solicit`), never do not contact (FIX-153).** They still get the news, receipts and
  thank-yous. An import never takes a mark off, so somebody already Do not contact gets both. When she picks "Do not contact" for that
  column herself, on this file or a saved one, that is her answer. Marks made before are added to by
  `scripts/ops/fix153-do-not-repair.js`, which a person runs and which never clears one.
- **A soft-credit row finds its gift in Steward.** By the gift ID it names (a Gift ID or Parent Gift ID column), else the one
  gift of that amount on that day from someone else; it lands as a soft credit, never money. One that finds no gift is set
  aside as "No gift in Steward matches this soft credit: $500 on Mar 3, 2026, credited to …", and a person the file names
  only on such rows is not created (`server/imports/softCreditsHeld.js`). Undo removes the credits it put on gifts that
  were already here (`summary_json.giftExtras.heldSoftCreditIds`).
- **A soft credit's email is the credited person's (FIX-66).** A Soft Credit Email column (`shared/giftExtras.js`
  `softCreditEmail`, one email per credited name in the same order) is never a custom field on the giver: the credit is
  matched by that email first (someone in the file, else the person Steward already has), then by ID, then by name, so a
  name spelled another way ("Okafor, Daniel" for Dan Okafor) never makes a new $0 contact. The preview shows each credit as
  a line under its gift ("Row 2: $2,500 from …, soft credit to Mara Ellison (already in Steward)"), and someone the file
  names only as a credit is not one of its people: the People count, the People line and the button leave them out
  (`server/imports/softCreditLines.js`). Undo's header counts the soft credits it takes ("Undo removes 3 gifts, 2 soft credits").
- **A gift ID Steward has seen stays known.** `import_gift_ids` keeps every external gift ID an import writes (source, ID,
  amount, date, the import, `undone_at`); Undo marks it undone and never deletes it. The same ID at another amount after an
  undo is "changed since your last import" with the original amount and the undo said; the same amount lands again
  (`server/imports/giftIdLedger.js`, read by `knownGifts.js`).
- **A file that isn't people or gifts is refused in one sentence.** No column readable as a name, email, amount or date:
  "This file doesn't have any columns Steward can read as people or gifts." No mapping question; the commit answers 422.
- **A row with only an email and a "do not" marks everybody with that email (FIX-189).** Same question per flag, same default. Each person is named
  beside the email, except a client, who is left alone and never counted or named. Nobody is added. An inbox many people share marks nobody.
  A list of nothing but emails is asked about first and holds the import (`answers.emailList`; `emailList:<sheet>` for each, when a workbook has more
  than one); its title is not an answer. A row's ID says whose it is before its email does. "NC" is a mark only in a column about contact
  (`shared/sheetRead/addressMarks.js`, `server/imports/addressMarks.js`; what is kept, `server/core/keptAddresses.js`).
- **An email nobody has is remembered (FIX-189).** `kept_address_marks`, one row per email and import, written only when the import is real ("Preview
  first" writes none until it is accepted). A trigger on `donors` marks whoever turns up with it, by any door, as `system:kept-marks`, with a line naming
  the file. Never add the look-up to a door. The send gate refuses the address, and refuses when it can't read the marks. A mark staff took off
  stays off. Undo takes the marks and the remembered emails, and a mark a second file also gave stays until that one is undone too.
- **A company in a second name column is read (FIX-189).** Little Green Light's Constituent Name, eTapestry's, Bloomerang's and Donorbox's, only when the row has no person's name.
- **A greeting column tells two people at one email apart (FIX-307).** Salutation, Greeting or Dear: a single title goes with the name as written and is
  compared by FIX-152's rule. It is never saved as their greeting and never read for who died.
- **A Spouse column fills only a blank (FIX-316).** `spouse_name` NULL is a blank; "" is a name somebody cleared and stays. `partnerIn`
  (`shared/partnerName.js`) reads the cell on both import screens: "None" is nobody, "(deceased)" is a timeline line. `server/core/spouseFill.js` is the
  one writer. It skips an organization, a partner already linked, and a partner with a row of their own, and counts a name it kept.
- **A row with only an email and nothing else is asked about**, whether the email is in the Email column, the Name column or alone on the
  row; with no readable amount it is a person with no gift. With an amount it is a gift, and FIX-212 (at the end) says whose. Only a row wider than its header "reads shifted".
- **The receipt foots to the file.** It starts from the file's own Amount column and names each part not counted: "File
  total $4,310 · total row $2,155 not counted · 1 email-only row with no amount" (`server/imports/fileTotal.js`).
- **"Done" is the last thing an import writes (FIX-62).** Her column answers, and the after-change step (totals, Lapsing, On track), are written before the job says done. A restart between the two lost them.

## FIX-71 · big jobs, batched undo, Total rows (19 Dec 2026)

- Over 10,000 rows a job is big: Home's card, the bell and the undo box all read `server/imports/bigJobs.js`. An estimate is given
  only once enough is done to base it on. The starter is emailed only if staff email is on.
- An undo works in batches. No statement per person: `server/core/importPutBack.js` and `server/pledges/afterUndo.js`.
- A file over 5,000 rows is read on a worker thread (`readFile.js`), with the same reader.
- `shared/totalRows.js` decides what a Total row is, for every reader. It is set aside and named, never a person.
- The verification sheet's Not explained comes from `foot()` (`shared/numbers/migrationSheet.js`) and is never more than the
  difference. A line whose parts contradict each other is named, and the sheet can't be signed.

## FIX-112 · reports from the companies that send money (28 Dec 2026)

- **A report's own lines are not its rows.** `shared/sheetRead/reports.js` finds the line of column names under a report's
  label-and-value lines. In a report Steward knows, never in an ordinary list, it marks the ones under the last row. When most of a list's names are column words the file isn't
  ready: it asks `Which line has the column names?`. Never let a reader guess past that.
- **A known report says its own rows.** A shape in `shared/importShape/systems/` with `adaptive: true` is read by the one
  reader, never the column mapper; `rows()` lets it give a line two gifts (`part`) or name the giver from an answer. A line
  is still one row in every count.
- **Workplace giving (Benevity).** The person's gift and the company's match are two gifts. The match is on the company, an
  organization, and the employee has a soft credit for it (`house.md`), unless their name is hidden. Its ID is the
  transaction's with `:match` after it. It pays an expected match (`pledges.is_match`) on that company for the same cents.
  "Not shared by donor" is `Anonymous at <company>`. Only a known label with nobody named is the report's own line: a line
  with a giver or money but no transaction ID and no date is set aside with its money, and so is a match with no company.
- **A fund's grant list.** The gift is the sponsor's; whoever recommended it has the soft credit (`recommender`). No sponsor
  column: it asks once, and nothing comes in until it is answered. A sponsor that recommended its own grant has the gift and
  no credit. The same grant number, amount and day under another sponsor's name is not added: already here when the names
  differ only by "Inc." and the like, set aside when they are two names.
- **A gift that isn't coming in takes its refund with it** (`refundsWithTheirGift` in `knownGifts.js`), wherever it is held back.
- **A gift ID from a known report carries whose it is** (`stripe:ch_…`, `benevity:…`, `grant:<sponsor>:…`), written the way
  the live connection writes it, so a file and a connection are one gift whichever is first. `knownGifts.js` also knows a
  payment by its second key (Same gift) and by the PaymentIntent of Steward's own pages. On a
  gift already here, a refund on a row of its own is a recorded one of the same amount, or new and written whole; it is set
  aside when it doesn't fit what is left, never written in part. "Amount refunded" on the gift's row is a running total: only
  the difference is written. The gift is refunded in full on the total, and a refund waits when its gift waits.
- **Fees are said, never kept.** Imports have no place for them, and the gift is the whole amount.
- **A bank statement is refused in one sentence** (`BANK_STATEMENT`), whatever its columns are called by the person.
- **A time that names its zone, or stands under a UTC header, is the organization's day** (FIX-210, `shared/sheetRead/moments.js`). A cell with only a
  day keeps it. A row carries the day as written (`fileDay`), and matching by ID reads both. Without an ID, the import a saved gift
  came from says which day it saved (`summary_json.giftDays`, `server/imports/savedDays.js`). Never match on either day: two evenings in a row mix up.

## FIX-236 · what an old total covers (29 Dec 2026)

- **One rule, `lifetime.js` `AFTER_IMPORT`** (or `IN_IMPORT`), says which gifts an old system's total already holds. Never write it out again, and ask `IS NOT TRUE`, never `NOT`: with no date it answers null. The one copy by hand is `check-numbers.js`, on purpose.

## FIX-212 · gifts with an email and no name, and gifts saved a day late (29 Dec 2026)

- **Whose a nameless gift is, in this order** (`shared/sheetRead/onlyEmail.js`, `server/imports/namelessRows.js`): the donor its payment is already on; the one
  person in the file with that email or Stripe customer number; the one person in Steward with it, first or second email. Two or more, the file's and
  Steward's counted together: set aside, both named. Nobody: she is asked (`answers.emailGifts`, "email" or "aside"), nothing is suggested, and Import waits.
- **Never a guessed name.** Somebody added under an email is tagged `needs-name`, and a later file's name fills in and drops the tag. An email address is
  nobody's first name: every greeting asks `shared/spokenName.cjs`, and opens "Hello".
- **The row's key uses the email as its name and must not change,** or the same file comes in twice.
- **A gift saved a day late** (an import from before FIX-210) is listed when its file comes in again, and moves only when she presses the button and Import
  (`server/imports/lateDays.js`). When two saved gifts could be the row's, it is said and not moved.
- **A saved gift's day or amount is changed by `moveGift` and nothing else (FIX-212).** `server/donors/moveGift.js` carries it to the books, pledges and drafts in
  the same transaction, and `giftBooks` in the truth check compares each gift with its line. Correct a gift's day and `server/imports/savedDays.js` must know, or
  the next import of its file brings it in again.

## FIX-292 · what people give each month (31 Dec 2026)

- **A sheet of monthly givers is a list of people, and never makes a gift** (`shared/monthlyGivers.js`). It says how often, has nearly one row a
  person, and has a plan's own day or a name that says so. The day of the gift itself makes it gifts. A name alone, a check number or transaction ID, or any other day
  is asked, and Import waits. Never pick gifts, or monthly givers, without saying so. A CSV has no sheet name, so its file name counts as one, but only to ask, until the rows say how often.
- **`monthlyFact` is the one rule** for who gets the mark and the two tags (`card-failed`, 60 to 200 days; `stale-frequency`, 100 days). `keepMarks` is the one save.
  A mark already there is left alone. A row that marks nobody is on the receipt with its line and what the file said.
- **A workbook's Recurring row finds its person by ID, then email, then a full name only one person in the file has** (`shared/importShape/workbookRecurring.js`), by
  FIX-152's name rule. Two people on one ID are told apart by email or name, or listed. The sheet's own amount wins unless the gifts show a monthly pattern.
- **A gift comes in once whichever door it came by (IMPORT-15).** A row with no gift ID that matches a gift from an EARLIER import (same
  person, cents, day and kind (money, goods or a credit), one for one: `server/imports/giftTwins.js`) is left out and said on the receipt (`server/imports/earlierTwins.js`). Every
  door that writes a file's gifts calls it. When both name a fund or a campaign and they differ, it is asked about, never skipped. Twins inside one file are all kept, and a typed gift is still asked about.
- **"Match Eligible" says a gift COULD be matched (IMPORT-15),** so on a person it is their own money; only on a company is it an unpaid match.
- **A workbook's people are counted in two parts (FIX-194), `workbookUnbalanced`:** the People sheet's rows are people, folded rows and rows set aside; the
  people about to be written are those and the ones only another sheet names. Never one total: a skipped row and a missing giver would cancel.
- **`linkWorkbookGifts` (`shared/importShape/workbookPeople.js`) is the one place that says whose gift, pledge or monthly row it is:** ID, then email, then name, over
  the people who come in, the ones she skipped and the ones only another sheet names, together. Row order never changes the answer. Two IDs are two people, and the ID is kept so the
  server finds somebody already here. Somebody with only an email is named by it, as typed, and tagged `needs-name`.
- **"Skip these rows" holds on every sheet (FIX-194).** Somebody skipped on People isn't brought back by their gift, pledge or monthly gift; those are listed with their dollars.
- **A "do not" beside only an email in a workbook is kept (FIX-194, `server/imports/workbookEmailMarks.js`),** with FIX-189's `whose()`, `kept_address_marks` and Undo. Nobody is added for it.
- **A second sheet of people, pledges or monthly gifts is never dropped (FIX-194).** One of each is read; Continue waits until she leaves the other out (`secondSheets`).
