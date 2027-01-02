// server/majorGifts/planBegan.js · FIX-273. WHAT STARTED A JOURNEY FOR SOMEBODY: its trigger, the event behind it (none when a
// person started it), and when. server/core/missedStep.js asks it for an email that is about to go.
"use strict";
require("../core/missedStep").register({
  planBegan: async (q, orgId, planId) => (await q("SELECT trigger_key, trigger_event, created_at FROM cultivation_plans WHERE id = ? AND org_id = ?", [planId, orgId]))[0] || null,
});
