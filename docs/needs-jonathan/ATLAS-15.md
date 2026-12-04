## ATLAS-15 · Gifts Atlas recorded without their cents (2026-12-03)

- **Prod, read only:** `DATABASE_URL=<prod> node scripts/ops/atlas15-dropped-cents.js` lists gifts recorded from an Atlas suggestion whose words held cents the gift lacks (ids and amounts, no names). Correct any it lists with Edit gift on that gift; the script never writes.
