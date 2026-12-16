// server/atlas/agent/settings.js · AGENT-6 items 1 and 6. WHO HAS THE AGENT, AND WHAT IT MAY SPEND IN A DAY.
"use strict";
const { DEMO_ORG_IDS, inferKind } = require("../../orgs/orgKind");
const { isStaging } = require("../../shared/stagingEnv");

// Unset means: on everywhere on staging (the walk organization is there, and no customer is), and on prod for the demos and
// Steward's own orgs; off for every other organization, until Steward opens it there (scripts/ops/agent6-atlas-agent.js;
// docs/needs-jonathan/AGENT-6.md says what that waits on). Set either way means it was opened, so an admin may change it.
async function agentSetting(query, orgId) {
  const [org] = await query("SELECT id, name, org_kind, atlas_agent, stripe_subscription_id, subscription_status FROM orgs WHERE id=?", [orgId]);
  if (!org) return { on: false, set: false, mayTurnOn: false };
  let byDefault = DEMO_ORG_IDS.includes(org.id) || isStaging();
  if (!byDefault) {
    const users = await query("SELECT email FROM users WHERE org_id=? AND deactivated_at IS NULL", [orgId]);
    // a person's own word for what an org is wins; otherwise "every login is Steward's"
    const k = inferKind(org, { users });
    byDefault = k.kind === "demo" || (k.kind === "internal_test" && (k.source === "set" || /every login/.test(k.reason)));
  }
  const set = org.atlas_agent === true || org.atlas_agent === false;
  return { on: set ? org.atlas_agent : byDefault, set, mayTurnOn: byDefault || set };
}

// A day's budget in input-token equivalents. $1 buys 500,000 of them at $2 a million (Claude Sonnet 5.5).
const DAILY_TOKENS = () => { const n = parseInt(process.env.ATLAS_AGENT_DAILY_TOKENS, 10); return n >= 0 ? n : 500000; };
// What one answer's usage weighs: output costs five times input, a cache write 1.25, a cache read a twentieth.
const weigh = u => Math.round((u.input || 0) + 5 * (u.output || 0) + 1.25 * (u.cacheWrite || 0) + 0.05 * (u.cacheRead || 0));

async function tokensLeft(query, orgId) {
  const [r] = await query("SELECT agent_tokens FROM ai_usage WHERE org_id=? AND day=(NOW() AT TIME ZONE 'UTC')::date", [orgId]);
  return DAILY_TOKENS() - Number((r && r.agent_tokens) || 0);
}
async function spend(query, orgId, usage) {
  await query(`INSERT INTO ai_usage (org_id, day, calls, agent_tokens) VALUES (?, (NOW() AT TIME ZONE 'UTC')::date, 0, ?)
               ON CONFLICT (org_id, day) DO UPDATE SET agent_tokens = ai_usage.agent_tokens + EXCLUDED.agent_tokens RETURNING agent_tokens`, [orgId, weigh(usage)]);
}

const MODEL = () => process.env.ATLAS_AGENT_MODEL || "claude-sonnet-5-5";
const BUDGET_LINE = "I've used today's budget for looking things up, so I'm answering the simpler way for now.";

module.exports = { agentSetting, tokensLeft, spend, weigh, DAILY_TOKENS, MODEL, BUDGET_LINE };
