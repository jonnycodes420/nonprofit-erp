# FIX-85 · Needs Jonathan

- Run the read-only suggestions check on prod after Ship (Railway production is outside what I may run). It prints counts and record ids, never a name, and changes nothing: `railway run --environment production --service web -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/fix85-suggestions-readonly.js --ids 20'`
