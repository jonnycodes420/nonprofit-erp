## YEAREND-2 · 2026-12-16

- Prod, after Ship: dry run `node scripts/ops/yearend2-no-ein.js` (counts and run ids of year-end statements made with no real EIN; reads only), then if it lists anything to void `node scripts/ops/yearend2-no-ein.js --apply --i-know-this-is-prod` (voids those runs and their unsent statements; leaves any a donor already has; never touches money, deletes nothing, sends nothing).
