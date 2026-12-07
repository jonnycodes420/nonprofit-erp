## SPLIT-4 · routes/finance.js becomes route families in server/finance/ (2026-12-07)

Move only, one PR per family, in order of least shared state: the books (ledger), meetings and
the calendar, the email tool, bookkeeping (with `connectionSeams.js`), the overview, and the
connections. Each family was one contiguous run of `mount()`, so each module's router mounts in
`routes/finance.js`'s `r0` at the place its routes held, and the rest of the file registers on
segment routers between them. `mountAll()` mounts each module after the ones it reads; what a
`mount()` returns, the next finds on ctx (SPLIT-1's way). Each PR proved it: `route-diff.js
--strict` empty, `house1-equivalence` with no diff, `readSource("server.js")` byte-identical.

| PR | Family | Module | Lines |
|---|---|---|---|
| 1 (#666) | the books | `server/finance/ledger.js` | 833 |
| 2 (#671) | meetings and the calendar | `server/finance/meetings.js` (+ `financeToday.js`, 7) | 768 |
| 3 | the email tool | `server/finance/emailMarketing.js` | 967 |
| 4 | bookkeeping | `server/finance/bookkeeping.js` (+ `connectionSeams.js`, 116) | 966 |
| 5 | Finance's overview | `server/finance/overview.js` | 545 |
| 6 | the connections | `server/finance/connections.js` | 881 |

`routes/finance.js` went from 4,146 lines to 64: it holds no route now, only the order the
modules' routers sit in, the order they mount in, and the exports other files read.

## Decisions worth knowing

- **The size caps (Jonathan, 7 Dec).** `routes/finance.js` can only shrink: it is in
  `split-shells`, capped at the size each move leaves it. The modules it moves to are not capped at
  their size. Each may grow to 1,500 lines, the ceiling every file has (`big-files`), so a fix to a
  finance route lands in its own family's file. The brief asked for both to "only shrink"; a cap at
  today's size would have sent every later one-line fix into a new file.
- **`connectionSeams.js` breaks a cycle.** The connections read the sealer, QuickBooks's engine and
  Intuit's revoke from the bookkeeping block, and bookkeeping reads `accessTokenFor` from the
  connections. Neither could mount first, so the six statements both read (two lazy modules, the
  signed state, the sealer, `qboSyncMod`, `revokeIntuit`) moved verbatim to a module with no
  routes, mounted before both.
- **SPLIT-3 built the same `readSource` grouping in the same week.** Finance joined it
  (`GROUPS`, `GROUP_TEXT`) rather than keeping a second copy. `groupText` used to turn every `./` in
  a piece into `../`, which read a sibling's `require("./finance")` in give.js back wrongly. It now
  reads each piece as it was written in `routes/` (`modulePieces` keeps that text as `own`).
- **Rebuilt, not rebased.** Every PR was cut by one generator from that day's main, never by
  rebasing the one before; when SPLIT-3 landed mid-way, PRs 2 to 6 were cut again. Each
  regenerated PR proved itself again (stitched source identical, route diff empty).
- **The last shell was written by hand.** After the connections moved, `mount()` had nothing
  left to mount, so the final `routes/finance.js` lists its modules in one `MODULES` array
  instead of the generator's BEFORE/AFTER pair. The order is the same.
- **A moved family must hand back what the file handed back.** Twice on 8 Dec a family
  moved its definitions but not the `return { ... }` that gave them to the families after it.
  PR 5's overview kept `ON_NO_DEPOSIT` and `payoutReconcile` from the ledger. Month close's
  "every check is on a deposit" query then failed, and its `.catch` read that as 0, so the
  tick said done; smoke-walk §sweep5 caught it. PR 6's connections kept eight values from
  meetings and the email tool, so those routes answered 500; house1-equivalence caught it.
  Route-diff sees neither: the routes and the stitched source are identical. The check that
  sees both walks the mount order and requires every name a family reads off ctx to come
  from server.js or a module mounted before it. Main passes it, and both bad trees failed it.
