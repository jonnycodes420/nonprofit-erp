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

## Writing a brief (approved by Jonathan, 17 Dec 2026)

Learned on 16 and 17 Dec: HONEST-16's huge-gift rule switched itself off after one large gift, FIX-63's replacement fired on every small org's normal gifts, no build's fleet checks carried an ID Ship could track, and a flaky suite held FIX-63 off staging while the fleet tested the old build. Each was a brief that could have been better. From now on:

1. **A rule is worked on real numbers before it is written.** Any threshold, window or formula is run in the brief against three shapes: the staging walk org as it stands (outliers and test gifts included), a tiny org (a pantry with $25 to $500 gifts), and a large one ($3M a year). The brief shows where the rule fires for each, and says what keeps it from switching itself off or firing on normal work.
2. **Six items at most, each with one sentence it makes true.** An item that is a build of its own (a merge redesign, a new screen) gets its own brief. Each item quotes the fleet's exact clicks.
3. **Every fleet check carries an ID.** `docs/fleet/<BRIEF>.md` starts each check line with `- **<BRIEF>-F1** · …` (server/admin/gate/fleetChecks.js reads them). A check without an ID cannot be tracked on Ship.
4. **One brief, one product.** A build stays inside one product's folder where it can (docs/architecture/products.json). A brief that must cross products says so at the top and names the other tab it may meet.
5. **Fix the class, not the instance.** For each finding, the brief asks where else the same shape lives (every count missing its window, every card that says Connected, every guard keyed to a single maximum) and fixes the shape once.
6. **Done means staging serves it.** A merge is not done until `/health` buildSha on staging is the merge SHA or later. If main is red, staging does not move, and the first job is the main-fix. The fleet confirms the SHA before testing and reports a check whose build is not on staging as BLOCKED, never FAIL.
7. **Ideas come from customers.** New work is weighed by what the pilot directors actually do in Steward and what January's prospects will ask, ahead of the sprint list's order.
