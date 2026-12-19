# HOTFIX-FEE · needs Jonathan

- Decide about refunds. The count of prod gifts since the Ship that included a covered fee (counts and totals only, reads only): `railway run --environment production --service nonprofit-erp -- node scripts/ops/hotfix-fee-count-readonly.js`. Nothing is refunded by this build. It also counts repeating gifts started with a covered fee: those add it to every charge.
