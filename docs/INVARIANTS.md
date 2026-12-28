# Steward's sentences (GATE-1)

**Status: draft.** Jonathan reads this list and approves it before it binds a build
(`docs/needs-jonathan/GATE-1.md`). Until then it is the proposed list.

Each sentence is one thing Steward always does, said so a person can check it. Each one names
the tests that guard it, and each of those tests says so in a header line near its top:

```
// guards: INV-3, INV-7
```

`node scripts/ci/invariants-check.js` (CI's guards job, and `tests/gate1.test.js`) fails when a
sentence has no guard, when a test names a sentence that isn't here, or when this list and a
test's header disagree.

**A sentence changes only when Jonathan approves it.** A pull request that edits this file gets
the commit status `invariants/approved`, set to pending, and auto-merge waits for it. Jonathan
approves or declines the change on /ops (Invariant changes). No build sets that status itself.
Every brief says which sentences it touches ("Invariants touched: INV-…", `docs/briefs/TEMPLATE.md`).

**The fleet retests a rotating slice every night.** Each sentence has a `Retest:` night, Monday to
Sunday, three a night, so every sentence is walked on staging once a week and stays true after the
day it merged (`docs/architecture/HOW-WE-BUILD.md`, rule 7). The fleet reads tonight's slice from
this file: the sentences whose `Retest:` is tonight's weekday (ET). A new sentence takes the night
with the fewest.

The sentences come from CLAUDE.md's standing rules and the seven classes in
`docs/architecture/ARCHITECTURE.md` ("Classes of bug we design out").

## Money and numbers

### INV-1 · A figure a person sees is computed once, and every surface that shows it shows the same number.
Guarded by: `tests/surfaces-agree.test.js`, `tests/truth4-surfaces.test.js`, `tests/numbers-home.test.js`, `tests/reports7-same-count.test.js`
Retest: Monday
From: class 1 (one ledger layer); "Every number has a sentence".

### INV-2 · Every figure opens to the rows behind it, and those rows add up to the figure, to the cent.
Guarded by: `tests/reports4-foot.test.js`, `tests/numbers1-foot.test.js`, `tests/reports8-file-foots.test.js`
Retest: Tuesday
From: "Every number opens".

### INV-3 · A soft credit or a pledge is never received money.
Guarded by: `tests/build103-soft-credit.test.js`, `tests/pledge-math.test.js`
Retest: Wednesday
From: class 3 (types that can't collapse); ARCHITECTURE.md "Words".

### INV-4 · A gift is written by one path, and it reaches the books exactly once.
Guarded by: `tests/build88a-one-gift.test.js`, `tests/finance-gift-stamp.test.js`
Retest: Thursday
From: "One gift path".

### INV-5 · Every import balances: rows in = written + set aside + errored, and the dollars agree to the cent across the screen, the receipt, the PDF and the database.
Guarded by: `tests/import-invariant.test.js`, `tests/real-shaped.test.js`
Retest: Friday
From: class 4 (import invariants).

### INV-6 · Undo takes back exactly what the write it undoes put in, and nothing else.
Guarded by: `tests/fix52-import-undo.test.js`, `tests/undo1-effects.test.js`, `tests/fix95-undo-keeps.test.js`
Retest: Saturday
From: HARDEN-1 (import, delete, undo, merge).

### INV-7 · A day is the org's day: every date window is cut in the org's time zone, and the fiscal year is the org's.
Guarded by: `tests/clock-boundaries.test.js`, `tests/ledger2-money-figures.test.js`
Retest: Sunday
From: ARCHITECTURE.md "Tests set their own clock"; "one fiscal year".

## Who sees what

### INV-8 · Staff never receive billing data or major gift asks from the server without the permission.
Guarded by: `tests/access4-roles.test.js`
Retest: Monday
From: class 2 (permissions at the data).

### INV-9 · One org never reads or writes another org's rows.
Guarded by: `tests/tenant-matrix.test.js`, `tests/tenant-isolation.test.js`
Retest: Tuesday
From: class 2; "Separate database per worktree" is its test-side twin.

## Screens

### INV-10 · A screen never shows another query's answer.
Guarded by: `tests/stale2.test.js`
Retest: Wednesday
From: class 5 (freshness tied to the query).

### INV-11 · Every control does something.
Guarded by: `tests/smoke-walk.test.js`
Retest: Thursday
From: class 6 (no unwired control).

## Donors and mail

### INV-12 · Nothing reaches a donor without a person clicking send.
Guarded by: `tests/thread2a-no-send.test.js`, `tests/send-gate.test.js`, `tests/auto1-send.test.js`
Retest: Friday
From: "The line that is never crossed".

### INV-13 · An address on the mail block is never mailed, from any org.
Guarded by: `tests/mail-block.test.js`
Retest: Saturday
From: "Never email a prospect".

### INV-14 · A GET never changes state.
Guarded by: `tests/reports6-schedule.test.js`
Retest: Sunday
From: "A GET never changes state".

## The record of what happened

### INV-15 · Every write carries its actor: a person, or a named system path.
Guarded by: `tests/fix11-audit-trail.test.js`, `tests/edit2.test.js`, `tests/access1-roles.test.js`
Retest: Monday
From: "The actor on every write".

### INV-16 · Every change leaves one audit row, and nothing the application can reach changes or removes one.
Guarded by: `tests/fix11-audit-trail.test.js`
Retest: Tuesday
From: "One audit write".

## AI

### INV-17 · AI writes the sentence, never the facts, and with AI off the same answer shows in template sentences.
Guarded by: `tests/why1-sentence-check.test.js`
Retest: Wednesday
From: WHY-1.

### INV-18 · With an org's AI switch off, nothing reaches a model.
Guarded by: `tests/fix12-ai-switch.test.js`
Retest: Thursday
From: "AI goes through the AI switch".

## How Steward is built

### INV-19 · No test or script writes to prod unless it was written to, and it says so before it does.
Guarded by: `tests/script-guards.test.js`
Retest: Friday
From: the prod-write guard (BUILD-55).

### INV-20 · A bug the fleet found, once fixed, never comes back without failing CI.
Guarded by: `tests/fleet.test.js`, `tests/gate1.test.js`
Retest: Saturday
From: class 7 (builder and checker apart).

### INV-21 · Every sentence on this list has a guard, and every guard names a sentence on it.
Guarded by: `tests/gate1.test.js`
Retest: Sunday
From: GATE-1.
