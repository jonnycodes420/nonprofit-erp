// server/atlas/startedFromTemplate.js · FIX-279. Which of the helper's drafts began as a template (server/core/startedFromTemplate.js).
"use strict";
require("../core/startedFromTemplate").register(async ({ query }, orgId, ids) => new Set((await query(
  "SELECT id FROM agent_drafts WHERE org_id = ? AND id = ANY(?::text[]) AND template_id IS NOT NULL", [orgId, ids])).map(r => r.id)));
