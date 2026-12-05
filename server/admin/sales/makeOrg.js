// server/admin/sales/makeOrg.js · ORDER-4 item 1. "MAKE THEIR STEWARD ORG", FROM THE DEAL.
//
// Send to sign is signed for a Steward org (ORDER-1), and until now a deal whose organization had never
// used Steward could not have one: public signup is closed (ONBOARD-4) and the close link sells only band
// prices. This makes the org from the deal, in one press, and stops there:
//
//   - the org takes the deal's primary organization's name, and is linked to that organization;
//   - no user is made and nothing is sent. Her account is made when she signs and her card goes in
//     (server/onboard/orderSignin.js);
//   - the org is in onboarding, by ONBOARD-1's rules: donor mail off, staff mail off, receipts off, and no
//     journey is switched on (provisionNewOrgWorkflows is NOT called; setup makes its journeys off);
//   - super-admin only (the /ops door), actor stamped on its own row (sales_made_orgs), and the one audit
//     write names it;
//   - Undo, while nothing has been signed: the open orders for the org stop, the link goes, and the org is
//     archived (hidden, never deleted: an archived org can be brought back from /ops).
//
// One organization, one made org: sales_made_orgs' partial unique index claims the organization before
// the org row is written, so two presses (two tabs, a double click) make one org between them.
"use strict";
const crypto = require("crypto");
const { newId } = require("../../shared/newId");

// THE PLANTED DEFECTS (ORDER4_PLANT on the server, TEST_MODE=1, tests only):
//   twice      the claim is skipped: a second press makes a second org for the same deal   → order1 §8
//   keeporder  Undo leaves the org's open order live, so she can sign for an org that is gone → order1 §8
const PLANT = process.env.TEST_MODE === "1" ? process.env.ORDER4_PLANT || "" : "";

async function primaryOrg(query, dealId) {
  const [o] = await query(`SELECT o.id, o.name, o.steward_org_id FROM sales_links l JOIN sales_orgs o ON o.id = l.b_id AND o.deleted_at IS NULL
                            WHERE l.a_type = 'deal' AND l.a_id = ? AND l.b_type = 'org' ORDER BY l.is_primary DESC, l.created_at LIMIT 1`, [dealId]);
  return o || null;
}
async function liveRow(query, salesOrgId) {
  const [r] = await query(`SELECT * FROM sales_made_orgs WHERE sales_org_id = ? AND undone_at IS NULL ORDER BY created_at DESC LIMIT 1`, [salesOrgId]);
  return r || null;
}
// Has anything been signed for (or anyone joined) the org? Then Undo is refused: it has a customer in it.
async function signedFacts(query, orgId) {
  const [r] = await query(`SELECT
      (SELECT COUNT(*)::int FROM order_signatures WHERE org_id = ?) AS orders,
      (SELECT COUNT(*)::int FROM start_signatures WHERE org_id = ?) AS starts,
      (SELECT COUNT(*)::int FROM users WHERE org_id = ? AND deactivated_at IS NULL AND COALESCE(is_super_admin, false) = false) AS people`, [orgId, orgId, orgId]);
  return r || { orders: 0, starts: 0, people: 0 };
}

// What the deal's Steward account section offers: { can } to make one, or { made, undo } once made here.
async function stateFor(query, dealId) {
  const o = await primaryOrg(query, dealId);
  if (!o) return { can: false, says: "Link an organization to this deal first: the Steward org takes its name." };
  if (!o.steward_org_id) return { can: true, orgName: o.name,
    says: `Makes a Steward org named "${o.name}" and links it. No account is made and nothing is sent: she gets her account when she signs the order and adds her card.` };
  const row = await liveRow(query, o.id);
  if (!row || row.steward_org_id !== o.steward_org_id) return { can: false };
  const f = await signedFacts(query, row.steward_org_id);
  const signed = f.orders + f.starts + f.people > 0;
  return { can: false, made: { at: row.created_at, by: row.created_by_name, orgId: row.steward_org_id },
    undo: !signed, says: signed ? "Made from this deal. It has a signature now, so it can't be undone here." : `Made from this deal by ${row.created_by_name}. Undo removes it while nothing has been signed.` };
}

// ── Make ──────────────────────────────────────────────────────────────────
async function make(ctx, dealId, who) {
  const { query, run } = ctx;
  const [deal] = await query(`SELECT id FROM sales_deals WHERE id = ? AND deleted_at IS NULL`, [dealId]);
  if (!deal) return { error: "not_found", message: "There is no such deal." };
  const o = await primaryOrg(query, dealId);
  if (!o) return { error: "invalid", message: "Link an organization to this deal first: the Steward org takes its name." };
  const name = String(o.name || "").trim();
  if (!name) return { error: "invalid", message: "The deal's organization has no name. Name it first." };
  if (o.steward_org_id && PLANT !== "twice") return { error: "invalid", message: `${name} is already linked to a Steward org (${o.steward_org_id}). Unlink it first to make another.` };
  const orgId = newId("org");
  // The claim: one live made org per organization. A second press finds the first one's row and stops.
  if (PLANT !== "twice") {
    const claimed = await query(`INSERT INTO sales_made_orgs (id, steward_org_id, sales_org_id, deal_id, created_by, created_by_name)
                                 VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id`, [newId("smo"), orgId, o.id, dealId, who.id, who.name]);
    if (!claimed.length) {
      const first = await liveRow(query, o.id);
      return { error: "invalid", message: `${name} already has a Steward org made from a deal (${first ? first.steward_org_id : "made a moment ago"}).` };
    }
  } else {
    await run(`INSERT INTO sales_made_orgs (id, steward_org_id, sales_org_id, deal_id, created_by, created_by_name, undone_at) VALUES (?, ?, ?, ?, ?, ?, NOW())`,
      [newId("smo"), orgId, o.id, dealId, who.id, who.name]);
  }
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) + "-" + crypto.randomBytes(3).toString("hex");
  // ONBOARD-1's rules: in onboarding, every mail switch off, receipts off, no plan until she signs.
  // No subscription and no trial either (the columns' defaults would say "trialing, ends in 30 days"): the order
  // she signs sets both, from Stripe, when her card goes in (startComplete.js).
  await run(`INSERT INTO orgs (id, name, onboarding_complete, org_slug, emails_enabled, staff_mail_enabled, receipts_enabled, timezone, subscription_status, trial_ends_at)
             VALUES (?, ?, 0, ?, false, false, false, 'America/New_York', NULL, NULL)`, [orgId, name, slug]);
  const ledger = require("../../boot/share").ctx.ensureOrgLedger;   // BUILD-58 W-3: every org is born with a usable ledger
  if (typeof ledger === "function") await ledger(orgId).catch(e => console.error("[make-org] ledger provisioning:", e.message));
  const linked = await run(`UPDATE sales_orgs SET steward_org_id = ?, updated_at = NOW(), updated_by = ?, updated_by_name = ? WHERE id = ? AND deleted_at IS NULL`,
    [orgId, who.id, who.name, o.id]);
  if (!linked.changes) return { error: "invalid", message: "The deal's organization went away a moment ago." };
  return { ok: true, orgId, orgName: name, salesOrgId: o.id,
    says: `Made the Steward org "${name}" and linked it. No account was made and nothing was sent. Send to sign makes her order for it.` };
}

// ── Undo ──────────────────────────────────────────────────────────────────
async function undo(ctx, dealId, who) {
  const { query, run } = ctx;
  const o = await primaryOrg(query, dealId);
  const row = o ? await liveRow(query, o.id) : null;
  if (!row) return { error: "invalid", message: "There is no Steward org made from this deal to undo." };
  const orgId = row.steward_org_id;
  const f = await signedFacts(query, orgId);
  if (f.orders + f.starts > 0) return { error: "invalid", message: "Her order is signed, so this org stays. Nothing was undone." };
  if (f.people > 0) return { error: "invalid", message: "Someone has an account in this org now, so it stays. Nothing was undone." };
  // The open orders stop first: an order link must never sign for an org that is gone.
  const stopped = PLANT === "keeporder" ? [] : await query(`UPDATE start_links SET status = 'revoked' WHERE org_id = ? AND status IN ('open', 'signed') AND signed_at IS NULL RETURNING order_number`, [orgId]);
  await run(`UPDATE sales_made_orgs SET undone_at = NOW(), undone_by = ?, undone_by_name = ? WHERE id = ? AND undone_at IS NULL`, [who.id, who.name, row.id]);
  await run(`UPDATE sales_orgs SET steward_org_id = NULL, updated_at = NOW(), updated_by = ?, updated_by_name = ? WHERE id = ? AND steward_org_id = ?`, [who.id, who.name, o.id, orgId]);
  await run(`UPDATE orgs SET archived_at = COALESCE(archived_at, NOW()) WHERE id = ?`, [orgId]);
  const numbers = stopped.map(s => s.order_number).filter(Boolean);
  return { ok: true, orgId, stoppedOrders: numbers,
    says: `Undone: ${o.name} is no longer linked, and the Steward org made for it is archived.${numbers.length ? ` Order ${numbers.join(", ")} was turned off; its link no longer opens.` : ""}` };
}

module.exports = { make, undo, stateFor, PLANT };
