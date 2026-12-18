# FIX-65 · needs Jonathan

- Staging, now: `railway run --environment staging --service web -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/fix65-erased-names.js'` (dry run), then the same with `--org=<org_id> --apply` for each org it lists (task titles, notes and audit rows still naming someone erased before FIX-65; ids and counts only).
- Prod, after Ship: dry run `node scripts/ops/fix65-erased-names.js`, then `--org=<org_id> --apply --i-know-this-is-prod` for each org it lists (rewrites words only; never touches money; deletes nothing).
- Demo, after Ship: the migrate-1 seed's signed sheet now stores In Steward minus your file; re-seed Harborlight (`scripts/ci/seed-demo.js`) when you next do, so its signed copy reads the new sign.
