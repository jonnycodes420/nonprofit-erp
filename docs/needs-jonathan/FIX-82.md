# FIX-82 · Needs Jonathan

- Run the read-only fund-name dry run on prod before this merges (Railway production is outside what I may run): `railway run --environment production --service web -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/fix82-fund-names-readonly.js'`, and tell each org it lists.
- Re-seed the demo on prod and staging after merge: the seed now gives the demo's three page funds public names.
