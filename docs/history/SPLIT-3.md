# SPLIT-3 · routes/give.js becomes route families in server/give/ (2026-12-07)

`routes/give.js` was 7,819 lines: 168 routes, three small modules it mounted, and the helpers only they
read. It is now a 76-line file that only mounts things. Nine PRs, one per family, in order of least shared
state first: public #665, p2p #667, sources #674, checkout #677, recurring with `helpers.js` #678, pages #680,
portal, accounts, portalSettings. Largest new file: `server/give/recurring.js`, 1,432 lines.

Why portalSettings went last (it was planned seventh, #681, closed). With it moved and portal and accounts still
in `routes/give.js`, `ci-speed1-affected` failed twice in CI: its §1 sample is `routes/give.js`, which must pick
tenant-matrix (and list it as skipped: heavy, CI runs it). `scripts/ci/affected.js` ties a route file to the
suites that call its routes, and the one route that tied give.js to tenant-matrix is in portalSettings. While
give.js still registers a route, the import walk stops at it; once it registers none (the last PR), the walk
goes through it into every family and picks tenant-matrix again. So portalSettings moved last, and the test
passed at every state. Nothing in the test or in affected.js changed.

How it stayed a move. A one-time generator (not committed, as SPLIT-1's) cut `mount()` the way `readSource`
cuts it and copied each statement byte for byte; a relative require was rewritten from `server/give/`. Every
family but "public" was already one contiguous stretch of the file, so each family is one router placed where
its routes were; "public" (an invitation request on r0, the open pixel, a demo request) has three. While a
family was still in `routes/give.js`, the stretches left there were their own routers (`routers.r1_1`…) in
the same ordered layout, so every intermediate PR kept Express's order too. The only state two families share
(the recurring product, the portal's cookie helpers, impact matching, the widget checks, the portal starters)
went to `helpers.js`, mounted first, which hands those names back on ctx. `parseVideoRef` stays in
`routes/give.js` (routes/media.js reads it) and reaches the helpers on ctx, so nothing requires give.js in a cycle.

Proof per PR: `route-diff --against origin/main --strict` (1,911 routes, 76 overlapping pairs in order,
stitched `readSource("server.js")` byte-identical, diff empty), `house1-equivalence` and `tenant-matrix` in
CI. The generator dry-ran all ten moves before the first PR and the stitched source was identical after each.
route-diff was red-proven on the moved code (a dropped limiter). A plant that swapped two stretches of r1 stayed
green, correctly: no route in one stretch can answer a request a route in the other can.

readSource. SPLIT-1's crm.js grouping is generalised (`GROUPS`): give.js's pieces, wherever they live, are laid
out by `splitOrder.json["routes/give.js"]`, written once from main's file with `groupOrderOf`.
`readSource`/`splitText("routes/give.js")` return the file as it was, so clock-boundaries' pinned recovery-year
windows still read from `routes/give.js`; flows18 reads it through `splitText`.

The rule going forward: a new giving route goes in its family's file or a new module beside it.

The size caps (changed during the build, on Jonathan's word). The brief asked for routes/give.js and server/give/
at their new sizes, only shrinking, and PRs 1 and 2 shipped that: every moved file was in `split-shells` at the
size the move left it. From PR 3 on, only `routes/give.js` is: it only mounts the families, so it only shrinks
(76 lines at the end). Each moved file's ceiling is the 1,500-line rule instead, not its current size, so a
fix in a family's file can add lines without moving code out first. `big-files` already enforces that (an
unlisted file over 1,500 lines fails), so the moved files simply left `split-shells`. Proven both ways on PR 3:
routes/give.js +1 line went red (split-shells); server/give/sources.js +200 lines (1,191) stayed green; +600
(1,591) went red (big-files). routes/finance.js was left alone (SPLIT-4).

Not fixed (a move never carries a fix; for the next brief): nothing new was found in the moved code.
