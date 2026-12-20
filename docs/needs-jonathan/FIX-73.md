# FIX-73 · needs Jonathan

- After Ship, the old rows on prod. First read what it finds (writes nothing, prints ids only): `railway run --environment production --service nonprofit-erp -- node scripts/ops/fix73-second-thanks.js`. If the list reads right, the same with `--apply --i-know-this-is-prod` sets second drafts aside and closes open thank-you steps of people marked do not contact. No gift is changed. The lists already hide those drafts, so nothing is urgent.
