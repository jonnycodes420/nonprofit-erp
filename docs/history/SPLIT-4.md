## SPLIT-4 · routes/finance.js becomes route families in server/finance/ (2026-12-07)

Move only, one PR per family, in order of least shared state: the books (ledger), meetings and
the calendar, the email tool, bookkeeping (with `connectionSeams.js`), the overview, and the
connections. Each family was one contiguous run of `mount()`, so each module's router mounts in
`routes/finance.js`'s `r0` at the place its routes held, and the rest of the file registers on
segment routers between them. `mountAll()` mounts each module after the ones it reads; what a
`mount()` returns, the next finds on ctx (SPLIT-1's way). Each PR proved it: `route-diff.js
--strict` empty, `house1-equivalence` with no diff, `readSource("server.js")` byte-identical.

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
