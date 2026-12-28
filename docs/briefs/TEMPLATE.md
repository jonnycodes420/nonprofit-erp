# Brief template (GUARD-1)

Every brief from 29 Nov on is built on this. The standing rules a brief shares (reproduce first,
the testing rule, How, Safety, For the fleet, REPORT) are the footer below; a brief's own items go
above it. The seven classes, their rules and their guards are in
`docs/architecture/ARCHITECTURE.md`, "Classes of bug we design out".

## The head of a brief

```
# <BRIEF> · <one line a person understands>

**Class.** Class <n> of the seven: <the class's name>. The rule: <one sentence>.
**Guard.** <the arch-check ratchet or the CI suite, by name> fails when the rule is broken;
this build plants the defect and sees it red.
**Invariants touched:** INV-<n>, INV-<n> (docs/INVARIANTS.md), or "none". A brief that changes a
sentence's words says so here; that PR waits for Jonathan's Approve on /ops (GATE-1).
**Fleet IDs closed:** W-<MMDD>-<Area>-<n>, … (each gets tests/fleet/<ID>.test.js and its line in
docs/fleet/ids.json), or "none".
**Move or change:** one, never both (docs/architecture/HOW-WE-BUILD.md, rule 4).
```

The title is the invariant sentence the build makes true (HOW-WE-BUILD.md, rule 1). Jarvis's
acceptance checks go into the brief verbatim, each with its ID (`<BRIEF>-F1`, `<BRIEF>-F2`, …): the
same IDs the build's `docs/fleet/<BRIEF>.md` carries, which the fleet's verdicts name.

A brief that fixes something no class covers says so ("Class: none; a candidate for an eighth:
…"), and the report says whether it should be one.

## The footer (every brief)

- **The class and its guard.** The report names the class this build served and the guard that
  enforces it, and shows the guard going red on a planted defect before it trusts the green.
- **Fleet IDs become tests, verbatim.** Every fleet FAIL ID this build fixes adds
  `tests/fleet/<fleet ID>.test.js` (for example `W-1128-Fundraising-T1.test.js`). It opens with a
  block quoting the fleet: its words (`// fleet: "…"`), its inputs (`// inputs: …`: the clicks, the
  Atlas prompt, or the file, whose contents go under `tests/fleet/fixtures/<ID>/`, always made-up
  data), and this build (`// fixed by: <BRIEF>`). It reproduces the fleet's steps against an org of
  its own at the API or in a browser. Its line in `docs/fleet/ids.json` says `fixed`, the build and
  the test; an ID no test can reach is `unreachable` with why. `tests/fleet.test.js` runs them in
  CI and `scripts/ci/invariants-check.js` holds the ledger. These files do not count against the
  one-new-test limit.
- **Invariants touched.** A test that guards a sentence names it in a header line
  (`// guards: INV-3`), and the sentence lists the test. CI fails a sentence with no guard.
- **Fleet checks have IDs.** Each check in `docs/fleet/<BRIEF>.md` opens its line with its ID
  (`- **<BRIEF>-F1** · …`). The build is done when the fleet verifies every one on staging (/ops,
  Fleet verdicts), not when it merges.
- **Every other way in, listed.** List every other way to do this (bulk press, Undo, scheduled job,
  Atlas, connected app, second screen), found by searching for the table it writes or the email it
  sends; test each, or say why not.
- **The sentence when it doesn't work.** For each step that can fail, be skipped or be held back,
  write the sentence she sees; the test makes it happen and checks that sentence against what was
  saved or sent.
- **Every control answers.** A new control has its behaviour (arch-check `unwired-controls`), a
  disabled one says why (`disabled-no-reason`), and smoke-walk's every-control leg clicks it.
- **The findings table** has these columns: ID · class · how it was reproduced · cause · fix ·
  the test that was red on main · existing rows that need a repair.
- **The verification table** ends every report, one row per `<BRIEF>-F<n>`, filled in by the
  fleet, not the builder:

  | Check | What a person does and sees | Fleet verdict | Date | Notes |
  |---|---|---|---|---|
  | <BRIEF>-F1 | … | (the fleet fills this) | | |
- **Mockups and screenshots.** A brief that changes a screen names its mockups (`_briefs/<BRIEF>-mockups/`, every state Jonathan approved). The PR shows each changed screen on staging beside its mockup, at 1440 and on a phone, and names any difference (HOW-WE-BUILD, "Finished, not just working"). The fleet adds `<BRIEF>-D<n>` design checks from `docs/fleet/README.md`.
- Reproduce first, the testing rule, How, Safety, For the fleet (`docs/fleet/<BRIEF>.md`) and
  REPORT are as in the brief's shared footer.
