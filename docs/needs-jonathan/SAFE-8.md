# SAFE-8 · needs Jonathan

- Staging, now: `railway run --environment staging --service web -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/safe8-erased-queues.js --org=org_stagewalk --apply'` (closes the 2 Atlas questions offering erased people; dry run found 2, all in org_stagewalk).
- Prod, after Ship: dry run `node scripts/ops/safe8-erased-queues.js`, then if it lists anything `node scripts/ops/safe8-erased-queues.js --org=<org_id> --apply --i-know-this-is-prod` (dismisses Atlas questions and bell lines waiting on erased people; never touches money).
