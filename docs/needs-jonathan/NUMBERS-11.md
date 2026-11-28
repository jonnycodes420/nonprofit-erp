# NUMBERS-11 · needs Jonathan

- On prod, run `DATABASE_URL=… node scripts/ops/numbers11-stale-moves.js` (a dry run, it writes nothing). For each org it lists, run `--org <org id> --apply --i-know-this-is-prod` to rewrite the open thank-you drafts that thank a day's gifts as one summed gift. Staging's dry run found 1 draft in org_stagewalk. Staging re-seeds, so it needs no apply.
