# ERASE-3 · needs Jonathan

- Staging, after the merge deploys: dry run `railway run --environment staging --service web -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/erase3-backfill.js'`, then the same with `--org=org_stagewalk --apply` (writes one "Recorded after the fact" record per erasure from before ERASE-3; changes nothing else, deletes nothing).
- Prod, after Ship: dry run `node scripts/ops/erase3-backfill.js`, then if it lists anything `node scripts/ops/erase3-backfill.js --apply --i-know-this-is-prod` (one record per older erasure, in every org but org_creo and org_b72demo; prints ids and record numbers, never a name; a second run finds nothing).
