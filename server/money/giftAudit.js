// server/money/giftAudit.js · MONEY-2 item 2. EVERY GIFT IS IN THE AUDIT LOG, BY WHICHEVER DOOR IT CAME.
//
// Fleet (7 to 8 Dec): "The W1 $25 giving-page gift has no audit row." The audit log is written by one middleware
// (middleware/auditTrail.js) per request, filed under the request's org. A Stripe webhook has no signed-in person
// and no org on the request, so the middleware logged nothing ("no org on a successful POST ... not logged"), and a
// worker (recurring charges, a giving source's read, QuickBooks, POS, the recent-gifts import) has no request at
// all. recordGift (the one gift path) calls this once, after the gift is written:
//   · inside a request the middleware files (a person, an API key, the donor portal, or a route that named its
//     org), nothing is written here: that request's one row already says it, so no gift is logged twice;
//   · otherwise this writes the row through the same writer (insertAuditRow), actor `system:<path>` ("system:
//     stripe-webhook", "system:recurring"), so no route writes its own.
// And (MONEY-2 item 8, fleet: "giving-page gifts leave no Finance Recent postings row") a gift such a door posts to
// the books gets its own one-gift posting (ledger_post_batches), so Finance's Recent postings shows it with the
// same one undo state as any other (server/finance/postingState.js).
"use strict";
const M = require("../../middleware/auditTrail");
const { newId } = require("../shared/newId");
const { formatCentsPlain: usd } = require("./money");

const DOOR_NAMES = {
  stripe_webhook: "Stripe (online)", giving_page: "Giving page (Stripe)", recurring: "Recurring gift (Stripe)", pos: "Point of sale",
  qbo: "QuickBooks", qbo_read: "QuickBooks", giving_source: "Giving source", giving_source_read: "Giving source", recent_gifts: "Recent gifts import",
  csv_import: "Recent gifts import", event_checkin: "Event check-in", refund: "Refund",
};

// The doors a live payment comes in by, one gift at a time, whose posting shows on Finance as its own. A read of
// many (a giving source's history, QuickBooks) is not: a thousand one-gift postings would bury the list.
const LIVE_POST_DOORS = new Set(["giving_page", "stripe_webhook", "recurring", "pos", "event_checkin"]);

// Will the request this runs inside write its own audit row? (the middleware's orgOf, less a response body)
function requestFiles() {
  const store = M.auditContext.getStore();
  const req = store && store.req;
  if (!req) return false;
  return !!(req.auditForOrgId || (req.user && req.user.orgId) || (req.apiKey && req.apiKey.orgId) || (req.portal && req.portal.org && req.portal.org.id) || req.auditOrgId);
}

// The system actor of a gift written outside a filed request.
function systemActor({ door, actorId, actorName }) {
  const path = String(door || "gift").replace(/[^a-z0-9_-]+/gi, "_").toLowerCase();
  if (actorId && String(actorId).startsWith("system:")) return { id: String(actorId), name: actorName || DOOR_NAMES[path] || "Steward" };
  return { id: `system:${path}`, name: actorName || DOOR_NAMES[path] || "Steward" };
}

// After recordGift wrote gift `giftId`. `q` is recordGift's query. Never throws: a gift is never lost to its log line.
async function afterGift(q, { orgId, giftId, donorId, amount, date, door, actorId, actorName, posted }) {
  if (requestFiles()) return { filed: "request" };
  const who = systemActor({ door, actorId, actorName });
  const cents = Math.round((Number(amount) || 0) * 100);
  const refund = cents < 0;
  try {
    const store = M.auditContext.getStore(), req = store && store.req;
    await M.insertAuditRow({
      orgId, actorId: who.id, actorName: who.name, actorKind: "system",
      action: refund ? "refunded" : "created", entityType: "gift", entityId: giftId,
      entityLabel: refund ? `${usd(-cents)} refund` : `${usd(cents)} gift`,
      changes: { amount: Number(amount), date: date || null, door: door || null, donor_id: donorId || null },
      before: null, after: null,
      summary: refund ? `Recorded a ${usd(-cents)} refund (${who.name}).` : `Recorded a ${usd(cents)} gift (${who.name}).`,
      recordCount: 1, method: req ? req.method : null, path: req ? (req.originalUrl || req.path || null) : null, status: null, ip: null,
    });
  } catch (e) { console.error("[gift] audit row:", e.message); }
  if (posted && LIVE_POST_DOORS.has(String(door || ""))) {
    try {
      const batchId = newId("lpb");
      const tagged = await q("UPDATE fin_transactions SET post_batch_id = ? WHERE org_id = ? AND gift_id = ? AND post_batch_id IS NULL RETURNING id", [batchId, orgId, giftId]);
      if (tagged.length) {
        await q(`INSERT INTO ledger_post_batches (id, org_id, groups, gift_count, cents, created_by, created_by_name)
                 VALUES (?,?,?::jsonb,?,?,?,?) RETURNING id`,
          [batchId, orgId, JSON.stringify([{ key: `live:${door || "gift"}`, label: who.name, rows: 1, cents }]), refund ? 0 : 1, cents, who.id, who.name]);
      }
    } catch (e) { console.error("[gift] posting row:", e.message); }
  }
  return { filed: "here", actor: who.id };
}

module.exports = { afterGift, systemActor, requestFiles, DOOR_NAMES, LIVE_POST_DOORS };
