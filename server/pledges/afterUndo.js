// server/pledges/afterUndo.js · FIX-71 item 3. AN UNDO TOOK PAYMENTS AWAY: THE PLEDGES THEY PAID, A BATCH AT A TIME.
"use strict";
const BATCH = 2000;
const parts = list => { const out = []; for (let i = 0; i < list.length; i += BATCH) out.push(list.slice(i, i + BATCH)); return out; };

// The pledges whose payments went. One nobody has paid anything toward now is simply open again (a batch to a statement);
// one that still holds a payment is worked out by the one rule (recalcPledgePayment).
async function recalcPledges({ query, run, recalcPledgePayment }, orgId, ids) {
  for (const p of parts(ids)) {
    const held = new Set((await query("SELECT DISTINCT pledge_id FROM gifts WHERE org_id = ? AND pledge_id = ANY(?::text[])", [orgId, p])).map(r => r.pledge_id));
    const none = p.filter(id => !held.has(id));
    if (none.length) await run(`UPDATE pledges SET status = CASE WHEN status = 'fulfilled' THEN 'open' ELSE status END, fulfilled_gift_id = NULL, fulfilled_at = NULL,
        surplus_amount = 0, updated_at = NOW() WHERE org_id = ? AND id = ANY(?::text[])`, [orgId, none]);
    for (const id of held) await recalcPledgePayment(id, orgId).catch(() => {});
  }
}

module.exports = { recalcPledges };
