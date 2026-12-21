# FIX-74 · needs Jonathan

- Re-seed the prod demo (Harborlight, `org_b72demo`) with `scripts/ci/seed-demo.js` on the guarded prod path, after Ship moves prod to the FIX-74 merge: the seed now gives each person their own notes, calls and meetings, and stops itself on shared lines or more than five overdue tasks.
