# FIX-93 · needs Jonathan

- Run the read-only count on prod (Railway production is outside what I may run). Per org it prints how many online gifts and running plans landed on a person already in the Trash, with dollars; no names, no emails, and it changes nothing: `railway run --environment production --service web -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/fix93-gifts-in-trash-readonly.js'`. A plan it lists moves to a live person with its next charge. A gift it lists comes back when somebody at that org brings its person back, from the Stripe card's line.
