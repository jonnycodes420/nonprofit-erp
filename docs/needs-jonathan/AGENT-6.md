## AGENT-6 · Atlas as an agent (2026-12-16)

- **Blocks the merge: replace the `ANTHROPIC_EVAL_KEY` repository secret** (GitHub, Settings, Secrets and variables, Actions). Anthropic answers "invalid x-api-key" to the one set on 13 October, so the forty-question eval can't reach the model. Then: `gh workflow run nightly-ai.yml --ref agent-6 -f suite=agent` (capped at $2).
- **Before any paying customer has it: confirm what the Privacy tab may say about Anthropic's data terms** (zero data retention, or the API's default retention). It now says the rows Atlas reads go to Anthropic to answer and are not kept beyond the API's retention.
- **Then open it, one organization at a time:** `node scripts/ops/agent6-atlas-agent.js --org=<id> --on` says what it would change; add `--apply` to change it (on prod, `--i-know-this-is-prod` too). `--off` closes it.
