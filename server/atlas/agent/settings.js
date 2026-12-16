// server/atlas/agent/settings.js · AGENT-6. WHICH MODEL THE AGENT ASKS, AND WHAT IT SAYS WHEN THE DAY'S BUDGET IS SPENT.
// Who has it and what it may spend is the organization's: server/org/atlasAgent.js.
"use strict";
const MODEL = () => process.env.ATLAS_AGENT_MODEL || "claude-sonnet-5-5";
const BUDGET_LINE = "I've used today's budget for looking things up, so I'm answering the simpler way for now.";

module.exports = { MODEL, BUDGET_LINE };
