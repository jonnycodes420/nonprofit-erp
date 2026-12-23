# FIX-84 · needs Jonathan

- Prod, after Ship, erasure certificates (FIX-84 item 7): dry run first `railway run --environment production --service web -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/erase3-backfill.js'`, then for each org it lists `railway run --environment production --service web -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/erase3-backfill.js --org=<org_id> --apply --i-know-this-is-prod'` (writes a "Recorded after the fact" record for each erased person with none; deletes nothing; a second run finds nothing). Staging had 0 to write.
- Staging, if you want them gone: the 190 archived made-up orgs earlier walks left (listed in the PR, read-only). Nothing deletes them; from this build each new walk removes only its own.
