## YEAREND-1 · 2026-12-15

- Prod, after Ship: dry run `node scripts/ops/yearend1-statements.js`, then if it lists anything `node scripts/ops/yearend1-statements.js --org=<org_id> --apply --i-know-this-is-prod` (voids older year-end statements that still name someone erased; never touches money, deletes nothing, sends nothing).
