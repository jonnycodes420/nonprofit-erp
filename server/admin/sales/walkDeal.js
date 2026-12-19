// server/admin/sales/walkDeal.js · ORDER-3 item 6. THE STAGING WALK'S DEAL, IN STEWARD'S OWN SALES CRM.
//
// The staging walk's order leg (server/onboard/walkOrder.js) needs what Jonathan's Send to sign needs: a
// deal linked to the walk org, a made-up contact who signs, and a yearly quote. The sales_ tables are
// read and written only from this folder (tests/tenant-isolation.test.js, SALES-1), so the walk's rows are
// made and retired here. Called only on staging, by the walk.
"use strict";
const { newId } = require("../../shared/newId");
const Q = require("./quotes");

// The organization a run's fresh order is for (it has no Steward org yet), one of 120 made-up names.
const PLACES = ["Larkhollow", "Millbrook Vale", "Fennimarrow", "Ashwhistle", "Quarry Hill", "Saltmarsh", "Winterbourne", "Coppermead", "Juniper Flats", "Thistle Creek", "Oakmere", "Pennywhistle"];
const KINDS = ["Food Pantry", "Reading Room", "Youth Orchestra", "Animal Haven", "Community Garden", "Neighbors Fund", "Arts Center", "Shelter", "Science Club", "Riding School"];
function madeUpOrg(tag) {
  const n = [...String(tag || "")].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);
  return `${PLACES[n % PLACES.length]} ${KINDS[Math.floor(n / PLACES.length) % KINDS.length]}`;
}

// A deal for `orgId` (ORDER-4: or null, an organization with no Steward org yet) with a contact and a yearly quote starting `startOn`. Returns
// { ok, dealId, quoteCents, planName } or { error, message }.
// HONEST-8 item 2: `bandId` is the walk org's own band (its record count), so the order is priced at the band it names.
// Fleet: "the withdrawn order SW-2026-0032 is $3,990 a year ... $3,990 is 10 x $399, the NEXT band": every run quoted the
// 501 to 2,500 plan, whatever the walk org held.
async function make(ctx, { orgId, orgName, tag, startOn, signer, who, bandId = null }) {
  const { query, run } = ctx;
  const [stage] = await query(`SELECT s.id, s.pipeline_id FROM sales_stages s JOIN sales_pipelines p ON p.id = s.pipeline_id
                                WHERE COALESCE(s.kind, 'open') = 'open' ORDER BY p.position, s.position LIMIT 1`, []);
  if (!stage) return { error: "no_pipeline", message: "Staging has no sales pipeline to make the walk's deal in. Open /ops → Sales once to make the default one." };
  const plans = (await Q.plansOf(query)).plans || [];
  const plan = (bandId && plans.find(p => p.tier === bandId)) || plans.find(p => p.tier === "r2500") || plans[0];
  if (!plan) return { error: "no_plan", message: "Sales settings have no plan to quote." };
  // FIX-68 item 8: names a person might write. The run's tag is in the signer's address, and every row is found by its id.
  const buyer = orgId ? orgName : madeUpOrg(tag);
  const ids = { sor: newId("sor"), sco: newId("sco"), sde: newId("sde") };
  await run(`INSERT INTO sales_orgs (id, name, steward_org_id, created_by, created_by_name) VALUES (?, ?, ?, ?, ?)`, [ids.sor, buyer, orgId, who.id, who.name]);
  await run(`INSERT INTO sales_contacts (id, first_name, last_name, title, emails, created_by, created_by_name) VALUES (?, ?, ?, ?, ?::jsonb, ?, ?)`,
    [ids.sco, signer.first, signer.last, signer.title, JSON.stringify([`signer.${tag}@walk.staging.invalid`]), who.id, who.name]);
  await run(`INSERT INTO sales_deals (id, name, pipeline_id, stage_id, created_by, created_by_name) VALUES (?, ?, ?, ?, ?, ?)`,
    [ids.sde, `${buyer}, yearly plan`, stage.pipeline_id, stage.id, who.id, who.name]);
  await run(`INSERT INTO sales_links (id, a_type, a_id, b_type, b_id, is_primary, created_by, created_by_name) VALUES (?, 'deal', ?, 'org', ?, true, ?, ?), (?, 'deal', ?, 'contact', ?, true, ?, ?)`,
    [newId("sli"), ids.sde, ids.sor, who.id, who.name, newId("sli"), ids.sde, ids.sco, who.id, who.name]);
  const saved = await Q.save(ctx, ids.sde, { plan: plan.key, billing: "yearly", start_on: startOn, term: "month_to_month" }, who);
  if (!saved.ok) return { ...saved, dealId: ids.sde, step: "quote" };
  const [q] = await query(`SELECT price_cents, plan_name FROM sales_quotes WHERE id = ?`, [saved.id]);
  return { ok: true, dealId: ids.sde, quoteCents: q.price_cents, planName: q.plan_name };
}

// The walk's deal, its organization and its contact, soft-deleted after the run.
async function retire(run, dealId) {
  await run(`UPDATE sales_orgs SET deleted_at = NOW() WHERE id IN (SELECT b_id FROM sales_links WHERE a_type = 'deal' AND a_id = ? AND b_type = 'org') AND deleted_at IS NULL`, [dealId]).catch(() => {});
  await run(`UPDATE sales_contacts SET deleted_at = NOW() WHERE id IN (SELECT b_id FROM sales_links WHERE a_type = 'deal' AND a_id = ? AND b_type = 'contact') AND deleted_at IS NULL`, [dealId]).catch(() => {});
  await run(`UPDATE sales_deals SET deleted_at = NOW() WHERE id = ? AND deleted_at IS NULL`, [dealId]).catch(() => {});
}

// ORDER-4: the made org's claim, released after the walk's run (the org itself is archived by walkNewOrg.js).
async function retireMadeOrg(run, dealId) {
  await run(`UPDATE sales_made_orgs SET undone_at = NOW(), undone_by = 'system:onboard/walk-order', undone_by_name = 'Staging walk (order leg)'
              WHERE deal_id = ? AND undone_at IS NULL`, [dealId]).catch(() => {});
}

module.exports = { make, retire, retireMadeOrg };
