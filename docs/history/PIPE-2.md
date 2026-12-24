## PIPE-2 · Two builds never conflict over a file a script writes, a build finds its own failures before it pushes, and a green build merges itself (2026-12-23)

Good work was waiting on the machinery. #899 to #906 each went round CI two or three times.

**Files a script writes.** `docs/architecture/products.md` and `route-map.md` were generated and committed, so two builds in
neighbouring products conflicted on a count, and any two were stale after a merge. Both are now written to `.generated/` when
somebody wants to read them (`node scripts/ci/products.js`, `node scripts/ci/route-map.js`; `--print` for the route map) and
the checks refuse a committed copy. `suites` and `touches` in products.json were script-written too (about 1,070 lines) and are
worked out when read. What the check protects is the same: a module or table with no product still fails, by name.
`change-lane.js` used to see those lists move; it now works out the move itself (`suiteMoves`), and an answer it cannot get is
the full battery. `support/index.json` stays committed, because the backend deploys without `docs/`; its count block is gone.

**Why `affected` missed clickability on #903.** A suite whose own file changed always runs, and its time was charged to the ten
minutes. #899, #901 and #903 all edited smoke-walk (1,249 s), so nothing was left for a two-second suite. #900 and #901 failed on
Home's size, which `affected` never measured: perf-app and page-budget were always CI's. Now a suite that reads a changed file by
its path always runs, first; a long own suite runs last and is charged to nobody; and a `client/` change measures Home.
It also took minutes to plan a big diff; it takes about two seconds.

**What it still leaves to CI:** the browser walks that load a page and do not name the changed file (give3-pages, pages1 and
polish9 on #899, stale2 on #903) and perf-giving's paint time.

**Home, 329 KB to 318.** Every Home downloaded the public site's stylesheet (11.5 KB, render-blocking), whose every rule is under
`.mk`. app.html now carries that link switched off, and `lazySite.jsx` switches it on when somebody goes from the app to a public
page. "Switched off" took three tries, each found by looking at what a browser asked for and not at the total. Naming the file in
a meta tag was not enough: Vite's own loader fetched it with App.jsx's chunk, because no stylesheet link
with that address was on the page. A `disabled` link fixed that, and perf-app read 318 KB, but Chrome's look-ahead ignores
`disabled` and fetched the file after perf-app had stopped counting. `media="not all"` stops that too, and perf-app now fails if
Home asks for the file at all. The prerender stops the build if the file ever holds a rule outside `.mk`. The limits did not move.

**Green means merged.** The rule is in `docs/architecture/HOW-WE-BUILD.md`; `held-green.yml` comments on a green PR held for 15
minutes with no `Hold:` line. Taking `no-automerge` off did nothing before, because automerge.yml did not listen for it. It does now.
