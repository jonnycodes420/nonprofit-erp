# MONEY-1 · An amount is read to the cent, every time, from one reader

30 Nov 2026. ATLAS-14 found Atlas's reader taking "$6,345.50" as $6,345, and GATE-1's CI found undoing a
25,000-person import took 900 s in one shard against 94 s in another.

- **Eighteen readers, one grammar.** Text became money in the import grammar (`normalizeMoney`), the write seam
  (`money.toCents`), Atlas (`amountFromWords`), the deposit slip (its own copy, written to dodge Atlas's bug), voice
  memos, meeting notes, agent instructions, the adaptive reader's cells, statement presets, connection fields,
  membership levels, the check capture card, giving-page suggested amounts, the free tools page, admin quotes and
  orders, and wealth ranges. Each had its own pattern. They now call `shared/numbers/amount.js`.
- **What the copies got wrong.** Atlas, voice memos and meeting notes stopped at a comma group ("$6,345.50" →
  $6,345, a meeting-note chip read "Pledge $6,345"); a voice memo heard "6345.5 dollars" as $5; an agent instruction
  read "$1.5k" as $1,000 and "$2.5 million" as $2.50; a workbook's gift sheet rounded every gift to the dollar
  (`Math.round(amtVal)`); the write seam stripped every comma, so a pledge typed "6345,50" was $634,550 and
  " 1 200,00 " was $120,000; and the gift form refused "$6,345.50" outright (`isNaN(Number(amount))`, the guard
  BUILD-88b had already fixed on pledges).
- **European only on evidence.** `1.234,56` reads only when the column's other amounts are European. A lone one in
  a US file is set aside with its reason (the adaptive reader already asks which way the file writes money).
- **Rows already stored.** `scripts/ops/money1-cents-census-readonly.js` counts, by org, gifts stored as a whole
  dollar whose receipt, note or Atlas sentence shows the cents, and imports whose file had cents while every gift is
  whole. `scripts/ops/money1-cents-repair.js` is a dry run unless `--apply`.
- **Planted.** The suite compiles the reader with its cents dropped and checks §1 goes red on exactly the three
  cases that carry cents; against main's code 15 checks were red.
- **The 900 s Undo was a kept plan, not other orgs' rows.** The donors.people statement trigger joins old rows to
  new; PL/pgSQL planned that join once per connection and kept it. On a connection whose first donors update was
  one person, the 25,034-person trash UPDATE ran it as a nested loop (5,000 people: 0.9 s fresh, 72 s after a
  one-person edit). The UPDATE branch now runs through EXECUTE (planned per statement), and the Undo recomputes
  kept totals 500 people a statement through the one writer, not one per person. perf-app's workbook leg asserts
  the Undo is under 120 s; its deadline is unchanged.
- **Two stalled main-fixes.** #621 closed (main had the same wrap fix, 1b5cc18); #617 merged main in (one
  conflict in staging-seed.js, both accounts kept) with auto-merge on.
