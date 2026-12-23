# PHOTO-1 · Needs Jonathan

- After Ship, cut Home's sizes for photos orgs chose for Home before PHOTO-1 (Railway production is outside what I may run). Dry run first, then apply: `railway run --environment production --service web -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/photo1-home-cuts.js'`, then the same with `--apply --i-know-this-is-prod` at the end. Run it from a checkout of main at or after the PHOTO-1 merge (`railway run` runs the local script).
