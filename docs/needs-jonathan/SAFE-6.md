# SAFE-6 · needs Jonathan

- Clear saved reports still on the Monday email after their last schedule was removed, and live schedules of deleted reports, on prod: from the main checkout, `railway run --environment production --service nonprofit-erp -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/safe5-leftovers.js'` (dry run, ids only), then the same with `--apply --i-know-this-is-prod` added after the script name.
