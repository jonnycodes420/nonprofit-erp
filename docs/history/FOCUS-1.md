# FOCUS-1 · A script names only the host; one brass focus ring (2026-12-22)

1. **Database addresses.** `tests/helpers.js`, pointed at staging by mistake, refused to run and printed staging's whole
   address, password included. Staging's password was changed the same day. `scripts/lib/dbHost.js` is now the one thing a
   script prints about a database: its host. Two more refusals printed the whole address (`seed-many.js`,
   `seed-loadtest.js`), and fourteen ops scripts printed it with the password starred out by a pattern that missed any
   password holding "/" or ":". Guard: `tests/script-guards.test.js` runs the three refusals and reads every script.
2. **The focus ring.** Safari doesn't focus a button that is clicked, so when the Settings menu then focused "All settings"
   it counted as the keyboard and drew its blue ring. The browser's own ring was also what nearly every button showed from
   the keyboard (80 of 91 controls on Finance). The rule is in `docs/decisions/design-system.md`. Rings a screen already drew
   for itself, such as the emerald ones on the Reports list, are unchanged.
