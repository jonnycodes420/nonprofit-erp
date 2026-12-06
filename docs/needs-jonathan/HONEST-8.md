# HONEST-8 · needs Jonathan

- Press Ship on /ops to move prod's frontend: prod's backend is 8785f1e but www.stewardapp.dev serves 04716c0, so /status on prod has no "Last checked" line yet.
- Optional, after Ship: relabel status checks stored "unknown" after passing. Dry run: `DATABASE_URL=… node scripts/ops/honest8-repair.js`, then `--apply --i-know-this-is-prod` (staging first: 12,325 rows on 6 Dec).
