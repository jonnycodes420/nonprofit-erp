// server/atlas/agent/settings.js · AGENT-6. WHICH MODEL THE AGENT ASKS.
// Who has it and what it may spend is the organization's: server/org/atlasAgent.js and server/org/aiBudget.js.
"use strict";
const MODEL = () => process.env.ATLAS_AGENT_MODEL || "claude-sonnet-5-5";

module.exports = { MODEL };
