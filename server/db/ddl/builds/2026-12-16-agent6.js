// server/db/ddl/builds/2026-12-16-agent6.js · AGENT-6. ATLAS LOOKS THINGS UP.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry). No row is written here.
//
//   orgs.atlas_agent            TRUE or FALSE when somebody set it; NULL means the default worked out in code
//                               (server/atlas/agent/settings.js): on for the demos, the staging walk org and Steward's
//                               own orgs, off for everyone else.
//   ai_usage.agent_tokens       what the org's Atlas agent used that UTC day, in input-token equivalents, held against
//                               ATLAS_AGENT_DAILY_TOKENS.
//   atlas_actions.agent_usage   { model, calls, tools, input, output, cacheRead, cacheWrite, retried, templated } for
//                               the answer a line gave. Numbers and tool names only, never her words or a row.
async function run(pool) {
  await pool.query(`ALTER TABLE orgs ADD COLUMN IF NOT EXISTS atlas_agent BOOLEAN`);
  await pool.query(`ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS agent_tokens BIGINT NOT NULL DEFAULT 0`);
  await pool.query(`ALTER TABLE atlas_actions ADD COLUMN IF NOT EXISTS agent_usage JSONB`);
}
module.exports = { run };
