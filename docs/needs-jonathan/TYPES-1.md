# TYPES-1 · waiting on Jonathan

- Jarvis's four fixture files from 28 to 29 Nov were not on this Mac; the suite's named cases are rebuilt from the brief's words. Drop the four files into `tests/fixtures/import/types1/fleet/` and the next build pins them verbatim.
- Run the read-only census on prod once: `DATABASE_URL=<prod> node scripts/ops/types1-census-readonly.js` (no --apply; it lists rows stored before TYPES-1 that break the new rules, and sheet imports whose refunds were set aside).
