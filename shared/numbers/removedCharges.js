// shared/numbers/removedCharges.js · FIX-87 item 5. WHAT A PLAN CHARGED WHOSE GIFTS WERE REMOVED SINCE.
//
// planId → { count, cents, day }: the gifts on a recurring plan that somebody deleted and nobody has put back. It is in
// no total: a removed gift never is. The plan says it beside its own total. Read from the line the delete itself wrote
// (server/donors/giftDeleteUndo.js: write_effects 'gift_delete', the gift as it stood); Undo puts the gift back and it goes.
"use strict";
const { readAmount } = require("./amount");

const PLAN = "COALESCE(w.after->'gift'->>'recurring_subscription_id', w.after->'gift'->>'offline_plan_id')";
async function removedByPlan(query, orgId, planIds) {
  const out = new Map();
  if (!planIds.length) return out;
  const rows = await query(
    `SELECT DISTINCT ON (w.parent_id) w.parent_id, ${PLAN} AS plan_id, w.after->'gift'->>'amount' AS charged, LEFT(w.after->'gift'->>'date', 10) AS day
       FROM write_effects w
      WHERE w.org_id = ? AND w.parent_kind = 'gift_delete' AND w.kind = 'write' AND w.undone_at IS NULL AND ${PLAN} = ANY(?::text[])
        AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.id = w.parent_id AND g.org_id = w.org_id)
      ORDER BY w.parent_id, w.created_at DESC`, [orgId, planIds]);
  for (const r of rows) {
    const cents = centsRead(r.charged);
    if (!(cents > 0)) continue;   // a refund's own row was never a charge
    const s = out.get(r.plan_id) || { count: 0, cents: 0, day: null };
    s.count += 1; s.cents += cents; if (!s.day || r.day > s.day) s.day = r.day;
    out.set(r.plan_id, s);
  }
  return out;
}
const centsRead = v => { const a = readAmount(v); return a && a.cents != null ? a.cents : 0; };

module.exports = { removedByPlan };
