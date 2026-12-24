# FIX-91 · Needs Jonathan

- Decide whether pledges already imported with the wrong due date should be changed. Count them first, one org at a time; it prints counts only and changes nothing: `railway run --environment production --service web -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/fix91-pledge-due-readonly.js --org <org id>'`
