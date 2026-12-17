## AGENT-6 · Atlas as an agent (2026-12-16)

- **Before any paying customer has it: confirm what the Privacy tab may say about Anthropic's data terms** (zero data retention, or the API's default retention). It now says the rows Atlas reads go to Anthropic to answer and are not kept beyond the API's retention.
- **Then open it, one organization at a time:** `node scripts/ops/agent6-atlas-agent.js --org=<id> --on` says what it would change; add `--apply` to change it (on prod, `--i-know-this-is-prod` too). `--off` closes it.
