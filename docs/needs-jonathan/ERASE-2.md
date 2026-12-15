# ERASE-2 · needs Jonathan

- Staging, now: `railway run --environment staging --service web -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/erase2-open-work.js --org=org_stagewalk --apply'` (closes 2 tasks, 2 Thread steps and 3 thank-you drafts about erased people and takes their words out; no screen shows them, but a draft can still hold the name).
- Prod, after Ship: dry run `node scripts/ops/erase2-open-work.js`, then if it lists anything `node scripts/ops/erase2-open-work.js --org=<org_id> --apply --i-know-this-is-prod` (closes open work about erased people, by system:erase-2; never touches money, deletes nothing).
