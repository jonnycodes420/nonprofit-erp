# HOTFIX-FEE · needs Jonathan

- Decide about refunds. The count of prod gifts since the Ship that included a covered fee (counts and totals only, reads only): `railway run --environment production --service 799fdd60-1918-499c-84da-fd572d8abdef -- node scripts/ops/hotfix-fee-count-readonly.js`. Nothing is refunded by this build. It also counts repeating gifts started with a covered fee: those add it to every charge.
