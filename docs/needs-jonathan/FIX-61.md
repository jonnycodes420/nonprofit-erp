## FIX-61 · 2026-12-16

- Staging, any time: `railway run --environment staging --service web -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/fix61-stale-draft-gifts.js'` is a dry run (8 open thank-you drafts in org_stagewalk name a gift that is gone, 16 Dec). Add `--apply` to tidy them.
- Prod, after Ship: the same dry run, `node scripts/ops/fix61-stale-draft-gifts.js`, then if it lists any `node scripts/ops/fix61-stale-draft-gifts.js --apply --i-know-this-is-prod`. It takes the missing gift ids off open drafts; no words, gifts or statuses change and nothing sends. Nothing breaks if it is never run: the delete no longer fails on these rows.
