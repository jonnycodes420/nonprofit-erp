# HONOR-1 · waiting on Jonathan

- Run the read-only census on prod once: `DATABASE_URL=<prod> node scripts/ops/honor1-census-readonly.js` (counts by org, no names: people an imported note calls deceased or do not contact who are not flagged, soft credits set aside, undone imports with no gift ID record).
- If it lists people under 1 or 2, run the repair's dry run, read it, then apply: `DATABASE_URL=<prod> node scripts/ops/honor1-repair.js`, then `… honor1-repair.js --apply --i-know-this-is-prod` (marks them as their note says, one audit row per org).
