# For the fleet · GATE-1 (30 Nov 2026)

A process build: no customer screen changed. What changed is /ops (super-admins only), the staging
walk, CI and the docs. Every check below has its ID; give each one a verdict on its own line
(`- GATE-1-F2 PASS: …`), or one for the build (`GATE-1 verdict: PARTLY — …`), and import the report
on /ops at any hour. It shows under **Fleet verdicts** as soon as it's imported.

**From tonight, check IDs and the rotation.** Each build's `docs/fleet/<BRIEF>.md` names its checks
`<BRIEF>-F1`, `<BRIEF>-F2`, … at the start of their lines. `docs/INVARIANTS.md` gives every sentence
a `Retest:` night: each night, retest the three whose night it is (tonight's weekday, ET).
`docs/fleet/ids.json` is the ledger of every FAIL ID and what became of it; a FAIL a build fixes gets
a test in `tests/fleet/` quoting your words and inputs, so quote them exactly.

**Messy files to import, in org_stagewalk only:** `tests/fleet/fixtures/messy/` (five made-up CSVs,
each with its key in the folder's README). Undo each import when you are done.

## Surfaces changed
- /ops → Machine: **Ship to customers** (a "Not verified by the fleet yet" list, and a tick-box in the confirm), **Invariant changes** (new), **Fleet verdicts** (new), **This morning** (says a verdict-only upload as verdicts), **Import a walk report** (reads build verdicts and check IDs).
- The staging walk (`staging/walk` on each merge commit): step 7, a messy import and its Undo; step 8, the officer's role checks.
- org_stagewalk: a second person, the officer (staff, without Major Gifts).

## Checks
- **GATE-1-F1** · Read-only, as the officer (`officer@walk.staging.invalid`, staff without Major Gifts, once Jonathan has set her password). Home draws with no error. Major Gifts opened by its address shows no one's stage or ask. Settings → Billing shows her no invoices. A donor's profile shows no Giving strength. (The staging walk checks the same at the API on every merge, step 8.)
- **GATE-1-F2** · Needs a write (org_stagewalk). As the walker, import `tests/fleet/fixtures/messy/14-amounts-as-text.csv`: the preview reads 5 gifts, $3,575.50 ("1k" is $1,000, never $1). Import it, then Undo: the five people (Alma Arnold, Theo Bennett, Priya Castillo, Jonah Dawson, Omar Ellison) are gone and Everyone is back to its count before.
- **GATE-1-F3** · Needs a write (org_stagewalk). Import `20-pledge-list.csv` from the same folder: 5 pledges, $2,500.00 promised, no gifts; Tamsin Holloway's profile shows her $2,000 pledge and Lifetime $0. Undo it.
- **GATE-1-F4** · Off the happy path. Import `15-excel-serial-dates.csv`: six gifts dated 2026-02-03 to 2026-02-08, never a year like 46056. Undo it, then try to undo the same import again: it is not offered, or it says the import was already undone, and nothing else changes.
- **GATE-1-F5** · Read-only. On GitHub, open `docs/INVARIANTS.md`: 21 sentences, each with "Guarded by" and a "Retest" night; each guard file named there opens with a `// guards: INV-…` line naming the sentence back.
- **GATE-1-F6** · Read-only. On GitHub, any open pull request's checks list `invariants/approved`: "No sentence changed" for a PR that leaves `docs/INVARIANTS.md` alone.

## What could have broken nearby
- /ops's Import a walk report: a nightly walk report and the lead's summary must import exactly as before (the board, This morning's fails and tiers).
- The staging walk's first six steps (sign in, Home, a profile, a gift, the one-person import and its undo, Reports).
- The Ship card's Roll back, which reads the same card.

## Needs a write
GATE-1-F1 to GATE-1-F4, in org_stagewalk. Never Harborlight.
