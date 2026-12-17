# MIGRATE-1 · needs Jonathan

- Re-seed the demo so Harborlight shows a signed move from DonorPerfect. Staging: `BASE=<staging API> railway run --environment staging --service web -- node scripts/ops/staging-seed.js --staging`. Prod, after Ship: `DATABASE_URL=<prod> BASE=https://nonprofit-erp-production.up.railway.app node scripts/ci/seed-demo.js --i-know-this-is-prod`.
- For the next brief, found here and also on main: somebody whose latest gift was refunded in full reads "On track" on their profile and Lapsed in Donors and Re-engage, and the sentence under Average gift counts the refunded gift. `tests/migrate1-sheet.test.js` prints these lines without failing on them.
- When the first real DonorPerfect or Bloomerang move is done, tell us what its reports were called, so `docs/migrations/RUNBOOK.md` can say it exactly.
