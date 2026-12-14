# SAFE-7 · needs Jonathan

- Prod, after Ship: dry run `node scripts/ops/safe7-erased-leftovers.js`, then if it lists anything `node scripts/ops/safe7-erased-leftovers.js --org=<org_id> --apply --i-know-this-is-prod` (closes open tasks, drafts, journeys and contact put back on erased records; never touches money).
