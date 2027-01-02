// server/pledges/signals.js · SIGNALS-1. MONEY'S ROWS AS SIGNALS: a promise made, a card declined.
"use strict";
const { register, window } = require("../core/signalSources");
const orgTime = require("../../shared/numbers/orgTime");
const DAY = (col, org) => `${orgTime.orgDateOfSql(col, orgTime.orgTzSql(org))}::text`;
const toCents = v => (v == null ? null : Math.round(Number(v) * 100));
const civil = v => (/^\d{4}-\d{2}-\d{2}/.test(String(v || "")) ? String(v).slice(0, 10) : null);

register("pledge.made", async ({ q, orgId, ...w }) => {
  const day = DAY("p.created_at", "p.org_id"), end = window(w, { person: "p.donor_id", row: "p.id", day });
  const rows = await q(`SELECT p.id, p.donor_id, p.amount, p.due_date, p.created_at, ${day} AS date, p.import_id, p.created_by, p.created_by_name
      FROM pledges p WHERE p.org_id = ? AND p.is_shell IS NOT TRUE ${end.sql}`, [orgId, ...end.args]);
  return rows.map(p => ({ personId: p.donor_id, sourceId: p.id, date: p.date, at: p.created_at, facts: { what: "made", cents: toCents(p.amount), date: p.date, dueDate: civil(p.due_date) },
    by: String(p.created_by || "").startsWith("system:") ? null : p.created_by_name, importId: p.import_id, ref: { kind: "pledge", id: p.id, donorId: p.donor_id } }));
}, { has: ["money.pledges"] });

// A card declined: each failed charge of a monthly plan Stripe told us of, and an online gift that was not taken.
register("recurring.failed", async ({ q, orgId, ...w }) => {
  const planDay = DAY("v.created_at", "v.org_id"), onceDay = DAY("s.declined_at", "s.org_id");
  const a = window(w, { person: "v.donor_id", row: "v.id", day: planDay }), b = window(w, { person: "s.donor_id", row: "s.id", day: onceDay });
  const [plans, tries] = await Promise.all([
    q(`SELECT v.id, v.donor_id, v.subscription_id, (SELECT r.id FROM recurring_subscriptions r WHERE r.org_id = v.org_id AND r.stripe_subscription_id = v.subscription_id ORDER BY r.created_at DESC LIMIT 1) AS plan, v.detail->>'amount' AS amount, v.created_at, ${planDay} AS date
         FROM payment_recovery_events v WHERE v.org_id = ? AND v.type = 'payment_failed' AND v.donor_id IS NOT NULL ${a.sql}`, [orgId, ...a.args]),
    q(`SELECT s.id, s.donor_id, s.amount, s.frequency, s.declined_at, s.declined_plan_id, (s.dismissed_at IS NULL AND s.started_at >= NOW() - INTERVAL '60 days') AS listed, ${onceDay} AS date
         FROM gift_starts s WHERE s.org_id = ? AND s.declined_at IS NOT NULL AND s.donor_id IS NOT NULL ${b.sql}`, [orgId, ...b.args])]);
  // The plan whose card failed, on their page; a gift that never became a plan, on Fundraising's "Started, not finished"
  // while that list holds it (60 days, and not set aside). Past that there is no row to open, so no link is drawn.
  const open = (plan, donorId, start) => (plan ? { kind: "plan", id: plan, donorId } : start ? { kind: "declined", id: start } : null);
  return [
    ...plans.map(v => ({ personId: v.donor_id, sourceId: v.id, date: v.date, at: v.created_at, facts: { cents: toCents(v.amount), date: v.date, monthly: true, planId: v.subscription_id || null }, ref: open(v.plan, v.donor_id) })),
    ...tries.map(s => ({ personId: s.donor_id, sourceId: s.id, date: s.date, at: s.declined_at, facts: { cents: toCents(s.amount), date: s.date, monthly: !!s.declined_plan_id, planId: s.declined_plan_id || null }, ref: open(s.declined_plan_id, s.donor_id, s.listed ? s.id : null) })),
  ];
}, { has: ["money.failedCharges", "money.unfinished"] });

// FIX-64 item 5: a pledge an imported gift kept points at that gift (fulfilled_gift_id). It lets go when the gift goes.
require("../core/giftsGone").register({
  kind: "pledges",
  pointing: async (q, orgId, ids) => (await q("SELECT id FROM pledges WHERE org_id=? AND fulfilled_gift_id = ANY(?::text[])", [orgId, ids])).map(p => p.id),
  letGo: (x, orgId, ids) => x("UPDATE pledges SET fulfilled_gift_id=NULL, updated_at=NOW() WHERE org_id=$1 AND fulfilled_gift_id = ANY($2::text[])", [orgId, ids]),
  hold: (q, orgId, gifts, ids) => q("SELECT id FROM pledges WHERE org_id=? AND (id = ANY(?::text[]) OR fulfilled_gift_id = ANY(?::text[])) ORDER BY id FOR NO KEY UPDATE", [orgId, ids, gifts]),   // FIX-212
  afterGone: (x, orgId, ids) => require("./afterUndo").recalcPledges(x, orgId, ids),   // FIX-71
});
require("../core/matchesPaid").register(require("./matchPaid").payExpected);   // FIX-112
require("../core/pledgeAsks").register(require("./pledgeOnFile"));   // FIX-246
require("../core/pledgePaid").register(require("./payInstallment"));   // FIX-163

// FIX-96: what a donor's page asks first: has this person any row here at all (server/core/personHas.js). The organization and
// the person, nothing narrower, so a row is never missed.
const HAS = require("../core/personHas");
HAS.register("money.pledges", "pledges", ["donor_id"]);
HAS.register("money.plans", "recurring_subscriptions", ["donor_id"]);
HAS.register("money.sourcePlans", "giving_recurring", ["donor_id"]);
HAS.register("money.fundraisers", "peer_fundraisers", ["person_id"]);
HAS.register("money.failedCharges", "payment_recovery_events", ["donor_id"]);
HAS.register("money.unfinished", "gift_starts", ["donor_id"]);
require("./putAway");   // FIX-203: what piled up while the organization was archived
