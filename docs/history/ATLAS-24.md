# ATLAS-24 · One person counts once, in Atlas, Ask and every count Steward shows

**Invariant:** duplicate person records are never counted as separate people in an answer, and every count Atlas or
Ask gives uses the same definition as the screen that shows the same thing. Class 1 (a change, not a move).

**Why.** Jarvis (13 to 14 Dec, the walk org) found six problems:
- 119 emailable people against Audiences' 84 email donors out of 99.
- Ask's overdue at 158 against Tasks' 99.
- A top 5 with Ledger duplicates and a doubled $5,372.40.
- Threshold rows showing lifetime amounts under a this-year headline.
- 1 membership in grace against the page's 0.
- Duplicate pairs that were one record paired with itself, and a merge dialog that promised a doubled total.

And "How much of that was this year?" answered the org's year, not Fenwick's. All but item 4 were reproduced on staging (e97d16e, the walker) before any code.
Item 4 couldn't be reproduced because staging had no grace memberships; its cause was found in code and pinned by a fixture.

**Causes.**
- Item 1: no reader in code took "who can I email". Ask's query counted every record with an email, including people
  who never gave and each copy of a person. Audience counts donors through `shared/numbers/reach.js`.
- Item 2: ATLAS-16's plan bridge ran only between Ask and the Atlas panel. Home's Ask box answered the plan with its own
  count: every owner's tasks, voided ones, and a deleted person's tasks.
- Item 3: `sameName.js` grouped people only by Data health's open pairs. The walk account had dismissed the Ledger pairs,
  so they ranked twice. Show me's people carried `total_giving` (lifetime), so the rows said lifetime under "this year".
- Item 4: Ask's query read `status contains grace` on every membership row. The page reads the figure source
  `members`, which skips a deleted person's membership.
- Item 5: `findPairs` blocked a record under each of its emails and phones without de-duplicating. A record whose second
  email or mobile repeats its first (a merge leaves that shape) was paired with itself. Compare summed both lifetimes
  with no word about the identical gift. "Merging cannot be undone" is not in the source or the staging bundle: the
  truth is Undo for 30 days, now said in both merge dialogs.
- Item 6: `pickFollow.pronoun` read "they/them" but not "of that". Also, "Fenwick Holdings, Inc." split at its comma into
  two names.

**Fixes.**
- `server/atlas/reachAsk.js` reads Audience's split.
- `server/atlas/membersAsk.js` reads the Memberships page's `byStatus`.
- `planBridge.stepOf` sends emailable and membership plans to those readers.
- `server/atlas/askBridge.js` runs every Ask box plan through the same bridge (`routes/why.js` runQueryPlan).
- `sameName.identical` treats one name and one email as one person, dismissed or not.
- `server/atlas/showMePeople.js` makes Show me count people once and carry the window's money; `answers.listAnswer` shows it.
- `pickFollow.ofThat` keeps the person for "of that"; `givingTotal.splitNames` keeps ", Inc." and similar suffixes.
- `findPairs` never pairs a record with itself.
- `shared/numbers/sameGifts.js` gives `/data-health/pair` its `sameGifts`, `ifOneCents` and `undoDays`. CompareModal warns, and the
  old Merge duplicates confirm states the Undo.

**Judgment call (for Jonathan):** records with one name and one email are counted as one person in answers even after
someone marks the pair "Not a duplicate". The answer says so and points at Data health, and the records are never merged.

**Tests.**
- atlas16 §12 covers every quoted prompt (AI off), as admin and officer; §2 covers emailable, grace and the Ask box's
  overdue with AI on; §7 and §11 were moved to the people-once wording.
- clean1-merge §6 covers identical gifts: named, Lifetime if one gift, the merge keeps both, and Undo.
- All red on origin/main (4 failed: §7, §11, §12 and §2's ATLAS-24 line), green after.

**Existing rows:** no repair. The pairs are computed on read, the duplicate records stay for a person to merge, and the
answers now group them whatever the dismissals say.
