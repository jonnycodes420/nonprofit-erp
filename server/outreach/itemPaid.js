// server/outreach/itemPaid.js · FIX-231. AN AUCTION ITEM WAS PAID: what still asked for the money stops (server/core/itemPaid.js).
"use strict";
const { query, run } = require("../db/query");

require("../core/itemPaid").answer("outreach", {
  // The step the unpaid check opened. `lineId`: the payment's own line on the timeline, which is what finished it.
  async closeStep(orgId, stepId, lineId, who) {
    const shut = await run(`UPDATE threads SET closed_at = NOW(), close_kind = ?, close_reason = 'auction_paid', closing_interaction_id = ? WHERE id = ? AND org_id = ? AND closed_at IS NULL`,
      [lineId ? "outcome" : "dismissed", lineId, stepId, orgId]);
    if (shut.changes) await run(`UPDATE tasks SET completed_at = COALESCE(completed_at, NOW()), completed_by_name = COALESCE(completed_by_name, ?), closed_reason = 'Closed when the item was paid for'
        WHERE org_id = ? AND thread_id = ? AND done = 1`, [who.name, orgId, stepId]);
  },
  // The unsent emails with these ids, set aside as Discard does. How many.
  setAside: async (orgId, draftIds, who) => (await require("../drafts/dismiss").archive({ query, run }, orgId, { milestone: draftIds, agent: [], thank_you: [] }, who)).milestone.length,
});
