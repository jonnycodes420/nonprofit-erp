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
```

A brief that fixes something no class covers says so ("Class: none; a candidate for an eighth:
…"), and the report says whether it should be one.

## The footer (every brief)

- **The class and its guard.** The report names the class this build served and the guard that
  enforces it, and shows the guard going red on a planted defect before it trusts the green.
- **Fleet IDs become tests.** Every fleet FAIL ID this build fixes adds
  `tests/fleet/<fleet ID>.test.js` (for example `W-1128-Fundraising-T1.test.js`): it quotes the
  fleet (`// fleet: "…"`), names this build (`// fixed by: <BRIEF>`), and reproduces the fleet's
  steps against an org of its own at the API or in a browser. `tests/fleet.test.js` runs them all
  in CI; a fixed bug can only come back by failing it. These files do not count against the
  one-new-test limit.
- **Every control answers.** A new control has its behaviour (arch-check `unwired-controls`), a
  disabled one says why (`disabled-no-reason`), and smoke-walk's every-control leg clicks it.
- **The findings table** has these columns: ID · class · how it was reproduced · cause · fix ·
  the test that was red on main · existing rows that need a repair.
- Reproduce first, the testing rule, How, Safety, For the fleet (`docs/fleet/<BRIEF>.md`) and
  REPORT are as in the brief's shared footer.
