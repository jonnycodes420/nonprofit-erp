# HONOR-1 · waiting on Jonathan

**Wait for FIX-144 to be live on production before either step.** Before it, the repair's list holds living donors whose note says "Husband passed away", and `--apply` would mark them deceased. If you already ran it with `--apply`, say so: each organization's audit row lists every id it changed.

- Run the read-only census on prod once: `DATABASE_URL=<prod> node scripts/ops/honor1-census-readonly.js` (counts by org, no names: people an imported note calls deceased or do not contact who are not flagged, soft credits set aside, undone imports with no gift ID record).
- If it lists people under 1 or 2, run the repair's dry run, read it, then apply: `DATABASE_URL=<prod> node scripts/ops/honor1-repair.js`, then `… honor1-repair.js --apply --i-know-this-is-prod` (marks them as their note says, one audit row per org). From FIX-144 on, a note counts for deceased only when it says the donor died, and two people one import put in one household are listed for a person to check, never marked.
