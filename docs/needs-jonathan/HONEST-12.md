## HONEST-12 · THANK-YOUS MARKED NOT THANKED WHILE THEIR TASK STAYED DONE (2026-12-13)

1. **Dry run** after you Ship, from `~/nonprofit-erp` after `git pull`: `railway run -- node scripts/ops/honest12-thanks-repair.js` (writes nothing; lists each draft that Mark not thanked brought back while its thank-you task or step stayed done). Staging's dry run found one, the build's own test person in org_stagewalk.
2. **Apply**: `railway run -- node scripts/ops/honest12-thanks-repair.js --apply --i-know-this-is-prod`. Run it **before** any re-run of `money3-thanks-repair.js`, which now leaves these drafts alone. A second run writes nothing.
