# How we build Steward (approved by Jonathan, 30 Nov 2026)

This is the standing loop for every build. It formalizes how the class builds (LEDGER-1, ACCESS-4, TYPES-1, FRESH-6, GUARD-1) and HOUSE-1 were run.

1. **One invariant, one sentence.** Every build is titled with the rule it makes true, in words Jonathan can audit ("every figure is computed once", "a GET never changes state"). If the sentence can't be written, the build isn't understood yet and doesn't start.
2. **The fleet repro comes first.** Jarvis writes the findings and acceptance checks from live failures, before the build, and they go into the brief verbatim. A build is done when those checks pass on staging, not when the code looks right.
3. **Claude architects, builders build, Jarvis verifies, Jonathan ships.** Whoever writes the code never grades it, and a build doesn't close on the builder's word. When Jarvis and Claude disagree on priority, it goes to Jonathan as one line.
4. **Moves never mix with changes.** A refactor is a pure move with an equivalence proof, done one domain at a time and run solo (like HOUSE-1). Logic fixes are their own builds.
5. **Rules live in machines, not in taste.** CI holds the line: the root ratchet, the route map (the build fails if it goes stale), the role matrix as tests, and the fleet's import fixtures as permanent regression tests.
6. **Numbers are born once.** Any new figure names its single source before it ships. The route map's "Two sources" list is the burn-down: it only shrinks, and a PR that adds an entry doesn't merge.
7. **The invariant list is the constitution.** `docs/INVARIANTS.md`. Jarvis proposes additions, Jonathan approves them, and the fleet retests a rotating slice every night, so an invariant stays true and isn't only true on the day it merged.

**Rhythm.** Rank the fleet's findings first. Write briefs against the architecture and the build order. Foundations come before features. Run one big solo refactor between waves, never alongside feature work that touches the same files. Expect follow-ups. A build that needs the same follow-up twice earns a deeper invariant build for its whole class.

**Realtime verification (from 30 Nov).** Jarvis watches staging continuously. When a build lands, Jarvis tests the domains it changed right away and issues a GATE-1 verdict (PASS, PARTLY or FAIL), so verdicts don't wait for the nightly fleet.

**How a build merges (QUEUE-1), for every brief's footer.** Push, and when the PR's own checks are green it joins the merge queue, which tests it on top of main plus everything ahead of it and merges it. Builds stop merging main in by hand to stay current; they merge main in only when there's a real conflict. A PR the queue ejects gets the merge report as a comment and goes back to its author.

**What every brief carries:** the invariant sentence as its title; "Invariants touched"; the class; Jarvis's acceptance checks verbatim, with fleet IDs; "Fleet IDs closed"; whether it's a move or a change (never both); and, for any new figure, its single source.
