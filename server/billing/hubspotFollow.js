// server/billing/hubspotFollow.js · BILL-1 item 3. HUBSPOT FOLLOWS EVERY CLOSE, ON THE STAGES IT HAS.
//
// CLOSE-1 told HubSpot only about links a deal had asked for, by sitting in a "Send close link" stage. Where HubSpot
// won't take that stage, no deal could ask, so a signed close moved nothing and said nothing. Now:
//     signed (card saved)   the deal moves to its pipeline's won stage
//     expired unpaid        the deal stays where it is, with a note
// for links and orders made in Steward too. The deal is found by its Steward org id, then its contact email, then its
// exact name, and only when exactly one OPEN deal matches. None or several: nothing is guessed, and /admin says so.
// The worker looks back a few days, so turning this on moves nothing historic; "Sync now" looks back further.
"use strict";
const api = require("./hubspotApi");
const { query, run } = require("../db/query");
const { formatChargeDate } = require("./closeLink");
const CT = require("./closeTerms");
const ORG = require("../orgs/billingOrg");
const KEY = "hubspot_close_mapping";
const LOOKBACK = 3, LOOKBACK_FRESH = 60;

function mappingOf(setup) {
  const own = setup.sendStageIds.length > 0;
  const rule = "Signed moves the deal to Closed Won. Expired unpaid leaves it where it is (Qualified), with a note.";
  return { mode: own ? "stage" : "existing", at: new Date().toISOString(), reason: own ? null : setup.stageRefused || null,
    words: own ? `A deal moved to "Send close link" gets its link here, at list price, once. ${rule}`
      : `HubSpot has no "Send close link" stage${setup.stageRefused ? " and refused to add one" : ""}, so links are made here and the deal follows on the stages you have. ${rule}` };
}
async function saveMapping(m) {
  await ORG.saveSetting(run, KEY, m, "system:hubspot-close");
}
// What /admin shows. The sync runs in the worker, so the web process reads what it saved.
async function status(q) {
  const m = await ORG.setting(q, KEY);
  const rows = await q(`SELECT DISTINCT ON (link_id) link_id, result, sentence, created_at FROM hubspot_follow ORDER BY link_id, created_at DESC`, []);
  return { mapping: m, follow: Object.fromEntries(rows.map(r => [r.link_id, { result: r.result, sentence: r.sentence }])) };
}

const lower = v => String(v || "").trim().toLowerCase();
async function findDeal(c) {
  if (c.dealId) return { deal: { id: c.dealId, properties: {} } };
  const tries = [["steward_org_id", c.orgId], ["steward_contact_email", c.email], ["dealname", c.orgName]];
  for (const [prop, value] of tries) {
    if (!value) continue;
    let r;
    try {
      r = await api.post("/crm/v3/objects/deals/search", { limit: 10, properties: ["dealname", "dealstage", "pipeline", "hs_is_closed", prop],
        filterGroups: [{ filters: [{ propertyName: prop, operator: "EQ", value: String(value) }] }] });
    } catch (e) { if (e.status === 400 && prop !== "dealname") continue; throw e; }   // the property was never made in this HubSpot
    const hits = ((r && r.results) || []).filter(d => lower((d.properties || {})[prop]) === lower(value) && String((d.properties || {}).hs_is_closed) !== "true");
    if (hits.length === 1) return { deal: hits[0] };
    if (hits.length > 1) return { many: hits.length };
  }
  return {};
}

async function candidates(days) {
  const out = [];
  const closes = await query(`SELECT c.*, p.hubspot_deal_id AS from_deal FROM close_links c
      LEFT JOIN close_links p ON p.replaced_by = c.id AND p.hubspot_deal_id IS NOT NULL
     WHERE c.hubspot_deal_id IS NULL AND c.replaced_by IS NULL
       AND COALESCE(c.completed_at, c.expired_at, c.expires_at, c.created_at + INTERVAL '24 hours') BETWEEN NOW() - make_interval(days => ?) AND NOW()`, [days]);
  const orders = await query(`SELECT * FROM start_links
     WHERE order_json IS NOT NULL AND COALESCE(order_json->>'subscribed', 'false') <> 'true' AND replaced_by IS NULL
       AND ((status = 'completed' AND completed_at > NOW() - make_interval(days => ?)) OR (status = 'open' AND expires_at BETWEEN NOW() - make_interval(days => ?) AND NOW()))`, [days, days]);
  const orgs = await ORG.orgsById(query, [...closes.map(c => c.org_id || c.target_org_id), ...orders.map(l => l.org_id)]);
  const left = o => ["demo", "internal_test", "fixture"].includes((o && o.org_kind) || "");
  for (const c of closes) {
    const o = orgs.get(c.org_id || c.target_org_id) || null;
    if (left(o)) continue;
    c.timezone = o && o.timezone;
    const st = CT.closeState(c);
    if (st === "completed") out.push({ id: c.id, outcome: "won", at: c.completed_at || c.checkout_completed_at });
    else if (st === "expired" && !(o && o.stripe_subscription_id)) out.push({ id: c.id, outcome: "expired", at: c.expired_at || new Date(CT.endsAt(c)) });
    else continue;
    Object.assign(out[out.length - 1], { what: "close link", orgId: c.org_id || c.target_org_id, email: c.contact_email, orgName: (o && o.name) || c.org_name, dealId: c.from_deal, tz: c.timezone });
  }
  for (const l of orders) {
    const won = l.status === "completed", o = orgs.get(l.org_id);
    if (!o || left(o) || (!won && o.stripe_subscription_id)) continue;
    out.push({ id: l.id, outcome: won ? "won" : "expired", at: won ? l.completed_at : l.expires_at, what: `order ${l.order_number}`, orgId: l.org_id, email: l.contact_email, orgName: o.name, dealId: null, tz: o.timezone });
  }
  return out;
}

async function sweep({ setup, noteOnce, actor, fresh = false }) {
  const counts = { won: 0, noted: 0, unmatched: 0, failed: 0 };
  await saveMapping(mappingOf(setup));
  const list = await candidates(fresh ? LOOKBACK_FRESH : LOOKBACK);
  if (!list.length) return counts;
  const done = await query(`SELECT link_id, outcome, result FROM hubspot_follow WHERE link_id = ANY(?)`, [list.map(c => c.id)]);
  const told = new Map(done.map(d => [`${d.link_id}:${d.outcome}`, d.result]));
  for (const c of list) {
    const was = told.get(`${c.id}:${c.outcome}`);
    if (was === "won" || was === "noted" || (was === "unmatched" && !fresh)) continue;
    const day = formatChargeDate(c.at, c.tz || undefined);
    let result, sentence, dealId = null;
    try {
      const { deal, many } = await findDeal(c);
      if (!deal) {
        result = "unmatched";
        sentence = many ? `${many} open HubSpot deals match, so none was moved. Move the right one by hand.` : "No open HubSpot deal matches this organization, so none was moved. Move it by hand.";
      } else if (c.outcome === "won") {
        dealId = String(deal.id);
        await api.updateDeal(dealId, { dealstage: setup.wonStage[(deal.properties || {}).pipeline] || "closedwon" });
        await noteOnce(dealId, `follow:won:${c.id}`, `Closed won: the ${c.what} was signed and a card saved on ${day}. Steward org ${c.orgId || "(being made)"}.`);
        result = "won"; sentence = "HubSpot deal moved to Closed Won.";
      } else {
        dealId = String(deal.id);
        await noteOnce(dealId, `follow:expired:${c.id}`, `The ${c.what} Steward made expired on ${day} without a card. Nothing was charged. The deal stays in its stage; a fresh link at the same price is made in Steward's /admin.`);
        result = "noted"; sentence = "HubSpot deal left in its stage, with a note that the link expired.";
      }
    } catch (e) {
      result = "failed"; sentence = `HubSpot didn't take the update (${String(e.message).slice(0, 160)}). Steward tries again in a few minutes.`;
      console.error(`[hubspot-follow] ${c.id}:`, e.message);
    }
    counts[result]++;
    await run(`INSERT INTO hubspot_follow (link_id, outcome, deal_id, result, sentence, created_by, created_by_name) VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT (link_id, outcome) DO UPDATE SET deal_id = EXCLUDED.deal_id, result = EXCLUDED.result, sentence = EXCLUDED.sentence, created_at = NOW()`,
      [c.id, c.outcome, dealId, result, sentence, actor.id, actor.name]);
  }
  return counts;
}
module.exports = { sweep, status, mappingOf, findDeal };
