## FIX-62 · What waits on Jonathan (2026-12-17)

- **Look for half-saved gifts on prod (after Ship).** A deadlock in the code since Dec 8 could save a gift and skip its ledger row and timeline line. `node scripts/ops/fix62-half-saved-gifts.js` lists them and writes nothing; add `--apply --i-know-this-is-prod` to write the two missing rows. It also names any pledge payment to look at by hand.
