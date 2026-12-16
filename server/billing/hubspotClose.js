// server/billing/hubspotClose.js · CLOSE-1. A DEAL IN "SEND CLOSE LINK" GETS ITS LINK FROM STEWARD.
//
// The rule this module keeps: a close is made one way. A HubSpot deal asks for
// a link by sitting in the stage named "Send close link"; this mints it through
// server/billing/closeMint.js (the same function /ops calls), at the list price
// shared/pricing.js says, once per deal, and writes it back to the deal. The
// deal learns how it ended from Stripe (the billing webhook), never from a
// property somebody typed.
//
//   · The price is the plan's: steward_plan (a band) + steward_billing (monthly
//     or yearly) name a plan in closeLink.js's catalogue. The deal's `amount`
//     is not read, and nothing here can carry a discount. A discounted close is
//     an /ops close by Jonathan.
//   · Once: close_links.hubspot_deal_id is unique. A deal that already has a
//     row is not minted again, and two syncs racing on one deal are stopped by
//     the index at the INSERT.
//   · Steward sends nothing to the prospect. The person sends the link from
//     HubSpot.
//   · Every write is stamped system:hubspot-close.
"use strict";

const api = require("./hubspotApi");
const closeMint = require("./closeMint");
const { closePlan, planAmountUsd, planInterval, formatChargeDate, usd } = require("./closeLink");
const { computeTrialEnd } = require("./trialEnd");
const PRICING = require("./pricing");
const { query, run } = require("../db/query");
const CT = require("./closeTerms");   // BILL-1: when a link has stopped working, and the URL it opens
const pageUrl = row => CT.linkUrl(row, require("../shared/publicUrl").publicAppUrl());
const { storedCentsOr0 } = require("../money/cents");   // a stored cents column, read once

const ACTOR = Object.freeze({ id: "system:hubspot-close", name: "system:hubspot-close" });
const SEND_STAGE_LABEL = "Send close link";
const BILLING = ["monthly", "yearly"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// The deal properties this build reads and writes, created when missing.
const PROPERTIES = () => [
  { name: "steward_plan", label: "Steward plan", type: "enumeration", fieldType: "select",
    options: PRICING.TIERS.map((t, i) => ({ label: t.band, value: t.id, displayOrder: i })) },
  { name: "steward_billing", label: "Steward billing", type: "enumeration", fieldType: "select",
    options: [{ label: "Monthly", value: "monthly", displayOrder: 0 }, { label: "Yearly", value: "yearly", displayOrder: 1 }] },
  { name: "steward_contact_email", label: "Steward contact email", type: "string", fieldType: "text" },
  { name: "steward_org_name", label: "Steward organization name", type: "string", fieldType: "text" },
  { name: "steward_close_link", label: "Steward close link", type: "string", fieldType: "text" },
  { name: "steward_org_id", label: "Steward org id", type: "string", fieldType: "text" },
  { name: "steward_amount_paid", label: "Steward amount paid at signing", type: "number", fieldType: "number" },
];
const DEAL_READ = ["dealname", "dealstage", "pipeline", "hubspot_owner_id",
  "steward_plan", "steward_billing", "steward_contact_email", "steward_org_name", "steward_close_link", "steward_org_id"];

const norm = s => String(s == null ? "" : s).trim();
const sameLabel = (a, b) => norm(a).toLowerCase() === norm(b).toLowerCase();

// ── setup: the stage and the properties ─────────────────────────────────────
// Read once per process. A stage or property made in HubSpot after boot is
// found on the next process, or by "Sync now" on /ops (it re-reads).
let setupPromise = null;
async function ensureSetup({ fresh = false } = {}) {
  if (fresh) setupPromise = null;
  if (!setupPromise) setupPromise = readSetup().catch(e => { setupPromise = null; throw e; });
  return setupPromise;
}
async function readSetup() {
  const notes = [];
  let stageRefused = null;   // BILL-1: HubSpot's reason, kept so /admin can say it
  for (const p of PROPERTIES()) {
    try { await api.get(`/crm/v3/properties/deals/${p.name}`); }
    catch (e) {
      if (e.status !== 404) throw e;
      try { await api.post("/crm/v3/properties/deals", { ...p, groupName: "dealinformation" }); notes.push(`made the deal property ${p.name}`); }
      catch (e2) { notes.push(`could not make the deal property ${p.name}: ${e2.message}`); }
    }
  }
  let pipelines = ((await api.get("/crm/v3/pipelines/deals")) || {}).results || [];
  let send = pipelines.flatMap(p => (p.stages || []).filter(s => sameLabel(s.label, SEND_STAGE_LABEL)).map(s => ({ pipelineId: p.id, stageId: s.id })));
  if (!send.length && pipelines.length) {
    // The stage is part of this build. Made in the default pipeline, just
    // before its won stage; a portal whose plan refuses it says so on /ops.
    const p = pipelines.find(x => x.id === "default") || pipelines[0];
    const won = (p.stages || []).find(isWonStage);
    try {
      await api.post(`/crm/v3/pipelines/deals/${p.id}/stages`, {
        label: SEND_STAGE_LABEL, displayOrder: won ? Math.max(0, Number(won.displayOrder) - 1) : 99,
        metadata: { probability: "0.9", isClosed: "false" },
      });
      notes.push(`added the stage "${SEND_STAGE_LABEL}" to the pipeline "${p.label}"`);
      pipelines = ((await api.get("/crm/v3/pipelines/deals")) || {}).results || [];
      send = pipelines.flatMap(x => (x.stages || []).filter(s => sameLabel(s.label, SEND_STAGE_LABEL)).map(s => ({ pipelineId: x.id, stageId: s.id })));
    } catch (e) { stageRefused = e.message; notes.push(`could not add the stage "${SEND_STAGE_LABEL}": ${e.message}`); }
  }
  const wonStage = Object.fromEntries(pipelines.map(p => [p.id, ((p.stages || []).find(isWonStage) || {}).id || null]));
  for (const n of notes) console.log(`[hubspot-close] ${n}`);
  return { sendStageIds: send.map(s => s.stageId), wonStage, notes, stageRefused, pipelines: pipelines.length };
}
function isWonStage(s) {
  const m = s.metadata || {};
  return String(m.isClosed) === "true" && Number(m.probability) === 1;
}

// ── a note, once ────────────────────────────────────────────────────────────
// The claim is written first; the note posted second; a failed post gives the
// claim back so the next sync tries again.
async function noteOnce(dealId, mark, body) {
  const claimed = await query(
    `INSERT INTO hubspot_deal_notes (deal_id, mark, body, created_by, created_by_name)
     VALUES (?,?,?,?,?) ON CONFLICT (deal_id, mark) DO NOTHING RETURNING deal_id`,
    [String(dealId), mark, body, ACTOR.id, ACTOR.name]);
  if (!claimed.length) return false;
  try { await api.noteOnDeal(dealId, body); return true; }
  catch (e) { await run(`DELETE FROM hubspot_deal_notes WHERE deal_id=? AND mark=?`, [String(dealId), mark]); throw e; }
}

const ownerNames = new Map();
async function ownerName(ownerId) {
  if (!ownerId) return null;
  if (ownerNames.has(ownerId)) return ownerNames.get(ownerId);
  let name = null;
  try {
    const o = await api.get(`/crm/v3/owners/${encodeURIComponent(ownerId)}`);
    name = norm(`${(o && o.firstName) || ""} ${(o && o.lastName) || ""}`) || (o && o.email) || null;
  } catch { name = null; }   // the owners scope is optional; /ops then shows no owner
  ownerNames.set(ownerId, name);
  return name;
}

// What a deal asks for, or what it is missing. Pure.
function readDeal(props = {}) {
  const missing = [];
  const band = norm(props.steward_plan).toLowerCase();
  const billing = norm(props.steward_billing).toLowerCase();
  const orgId = norm(props.steward_org_id);
  const email = norm(props.steward_contact_email).toLowerCase();
  const orgName = norm(props.steward_org_name);
  if (!band) missing.push("steward_plan is empty");
  else if (!PRICING.TIERS.some(t => t.id === band)) missing.push(`steward_plan is "${band}", which is not a plan (${PRICING.TIERS.map(t => t.id).join(", ")})`);
  if (!billing) missing.push("steward_billing is empty");
  else if (!BILLING.includes(billing)) missing.push(`steward_billing is "${billing}", which is not monthly or yearly`);
  if (!orgId) {
    if (!email) missing.push("steward_contact_email is empty");
    else if (!EMAIL_RE.test(email)) missing.push(`steward_contact_email "${email}" is not an email address`);
    if (!orgName) missing.push("steward_org_name is empty");
  }
  if (missing.length) return { ok: false, missing };
  const plan = closePlan(`${band}_${billing}`);
  if (!plan) return { ok: false, missing: [`there is no plan ${band}_${billing}`] };
  return { ok: true, plan, body: orgId ? { orgId, plan: plan.id } : { orgName, contactEmail: email, plan: plan.id } };
}

function mintedNote(plan, at = new Date()) {
  const cadence = planInterval(plan) === "year" ? "a year" : "a month";
  const setup = plan.setupUsd ? `, plus the ${usd(plan.setupUsd)} setup fee when she signs` : "";
  return `Steward made a close link on ${formatChargeDate(at)} for ${plan.name}: ${usd(planAmountUsd(plan))} ${cadence}${setup}. `
    + `The first charge is thirty days after she signs (${formatChargeDate(computeTrialEnd(at.getTime()))} if she signs today). `
    + `The price is Steward's list price; this deal's Amount is not read. Steward sends nothing: send the link in "Steward close link" from this deal.`;
}

async function handleDeal(deal, setup) {
  const p = deal.properties || {};
  const dealId = String(deal.id);
  const [existing] = await query(`SELECT id, plan, checkout_url, page_token, created_at FROM close_links WHERE hubspot_deal_id=?`, [dealId]);
  if (existing) {
    // Already minted. Finish what a failed HubSpot write left undone; never mint again.
    if (norm(p.steward_close_link) !== pageUrl(existing)) await api.updateDeal(dealId, { steward_close_link: pageUrl(existing) });
    const plan = closePlan(existing.plan);
    if (plan) await noteOnce(dealId, `minted:${existing.id}`, mintedNote(plan, new Date(existing.created_at)));
    return "kept";
  }
  const asked = readDeal(p);
  if (!asked.ok) {
    await noteOnce(dealId, `missing:${asked.missing.join("|")}`,
      `Steward did not make a close link for this deal: ${asked.missing.join("; ")}. Fill these in and leave the deal in "${SEND_STAGE_LABEL}".`);
    return "missing";
  }
  let out;
  try {
    out = await closeMint.mintCloseLink({ body: asked.body, actor: ACTOR, hubspot: {
      dealId, dealName: norm(p.dealname) || null, ownerName: await ownerName(norm(p.hubspot_owner_id)), pipelineId: norm(p.pipeline) || null,
    } });
  } catch (e) {
    if (e && e.code === "23505") return "raced";   // another sync minted this deal's link first
    throw e;
  }
  if (out.status !== 201) {
    const j = out.json || {};
    if (out.status >= 500) { console.error(`[hubspot-close] deal ${dealId}: ${j.error || out.status}`); return "error"; }
    await noteOnce(dealId, `refused:${j.error || out.status}`, `Steward did not make a close link for this deal: ${j.message || j.error}`);
    return "refused";
  }
  await api.updateDeal(dealId, { steward_close_link: out.json.url });
  await noteOnce(dealId, `minted:${out.json.id}`, mintedNote(asked.plan));
  console.log(`[hubspot-close] deal ${dealId} → close link ${out.json.id} on ${asked.plan.id}`);
  return "minted";
}

// ── the outcome, from Stripe ────────────────────────────────────────────────
// Called by the billing webhook (checkout.session.completed / .expired) and
// again by every sync for anything not yet told. The claim on
// hubspot_told_at is what makes a redelivered webhook change nothing.
async function tellOne(linkId, setup) {
  const [row] = await query(
    `UPDATE close_links SET hubspot_told_at=NOW(),
            hubspot_outcome=CASE WHEN checkout_completed_at IS NOT NULL THEN 'won' ELSE 'expired' END
      WHERE id=? AND hubspot_deal_id IS NOT NULL AND hubspot_told_at IS NULL
        AND (checkout_completed_at IS NOT NULL OR expired_at IS NOT NULL)
      RETURNING *`, [linkId]);
  if (!row) return null;
  try {
    const plan = closePlan(row.plan);
    if (row.hubspot_outcome === "won") {
      const orgId = row.org_id || row.target_org_id;
      if (!orgId) {
        await run(`UPDATE close_links SET hubspot_outcome='paid_no_org' WHERE id=?`, [row.id]);
        await noteOnce(row.hubspot_deal_id, "paid_no_org", `Stripe says the Checkout for this deal's close link completed on ${formatChargeDate(row.checkout_completed_at)}, `
          + `but Steward made no organization (the contact email already has an account). The deal stays where it is until it is resolved on /ops.`);
        return "paid_no_org";
      }
      const paid = storedCentsOr0(row.checkout_paid_usd) / 100;
      const s = setup || await ensureSetup();
      const won = s.wonStage[row.hubspot_pipeline_id] || "closedwon";
      await api.updateDeal(row.hubspot_deal_id, { dealstage: won, steward_org_id: orgId, steward_amount_paid: String(paid) });
      await noteOnce(row.hubspot_deal_id, "won", `Closed won: Stripe says the Checkout completed on ${formatChargeDate(row.checkout_completed_at)}. `
        + `Paid at signing: ${usd(paid)}${plan ? ` (${plan.name}, ${usd(planAmountUsd(plan))} ${planInterval(plan) === "year" ? "a year" : "a month"} from the end of the thirty days)` : ""}. Steward org ${orgId}.`);
      return "won";
    }
    await noteOnce(row.hubspot_deal_id, "expired", `The close link Steward made on ${formatChargeDate(row.created_at)} expired unpaid on ${formatChargeDate(row.expired_at)}. `
      + `The deal stays where it is. A new link is made on /ops (a deal gets one link from HubSpot).`);
    return "expired";
  } catch (e) {
    await run(`UPDATE close_links SET hubspot_told_at=NULL, hubspot_outcome=NULL WHERE id=?`, [row.id]);
    throw e;
  }
}

async function onCheckoutCompleted(session) {
  const id = session && session.metadata && session.metadata.closeLinkId;
  if (!id) return null;
  const [row] = await query(
    `UPDATE close_links SET checkout_completed_at=COALESCE(checkout_completed_at, NOW()),
            checkout_paid_usd=COALESCE(checkout_paid_usd, ?)
      WHERE id=? AND hubspot_deal_id IS NOT NULL RETURNING id`,
    [session.amount_total != null ? session.amount_total / 100 : 0, id]);   // Stripe gives cents; the column holds dollars
  if (!row || !api.configured()) return null;
  // Not awaited: the webhook answers Stripe now, and HubSpot hears in the
  // background. A failed tell is retried by the next sync.
  tellOne(id).catch(e => console.error(`[hubspot-close] telling HubSpot ${id} won:`, e.message));
  return "marked";
}

async function onCheckoutExpired(session) {
  const id = session && session.metadata && session.metadata.closeLinkId;
  if (!id) return null;
  const [row] = await query(
    `UPDATE close_links SET expired_at=COALESCE(expired_at, NOW())
      WHERE id=? AND status='open' AND checkout_completed_at IS NULL
        -- BILL-1: a link with its own page outlives any one Checkout; it expires on its own day.
        AND (page_token IS NULL OR expires_at <= NOW()) RETURNING hubspot_deal_id`, [id]);
  if (!row || !row.hubspot_deal_id || !api.configured()) return null;
  // Not awaited: the webhook answers Stripe now, and HubSpot hears in the
  // background. A failed tell is retried by the next sync.
  tellOne(id).catch(e => console.error(`[hubspot-close] telling HubSpot ${id} expired:`, e.message));
  return "marked";
}

// A link whose expiry event never arrived: ask Stripe about any open HubSpot
// link older than a day.
async function checkStaleSessions() {
  const stripe = closeMint.stripe();
  if (!stripe) return;
  const rows = await query(
    `SELECT id, stripe_session_id FROM close_links
      WHERE hubspot_deal_id IS NOT NULL AND status='open' AND checkout_completed_at IS NULL AND expired_at IS NULL
        AND replaced_by IS NULL
        AND stripe_session_id IS NOT NULL AND COALESCE(expires_at, created_at + INTERVAL '25 hours') < NOW() LIMIT 25`, []);
  for (const r of rows) {
    try {
      const s = await stripe.checkout.sessions.retrieve(r.stripe_session_id);
      if (s && s.status === "expired") await onCheckoutExpired({ ...s, metadata: { ...(s.metadata || {}), closeLinkId: r.id } });
    } catch (e) { console.error(`[hubspot-close] reading session for ${r.id}:`, e.message); }
  }
}

// ── the sync ────────────────────────────────────────────────────────────────
let lastRun = null;
async function sync({ fresh = false } = {}) {
  if (!api.configured()) return (lastRun = { at: new Date().toISOString(), configured: false });
  if (!closeMint.configured()) return (lastRun = { at: new Date().toISOString(), configured: true, error: "the close path is not ready yet" });
  const counts = { minted: 0, kept: 0, missing: 0, refused: 0, raced: 0, error: 0, told: 0 };
  const setup = await ensureSetup({ fresh });
  if (setup.sendStageIds.length) {
    const deals = await api.dealsInStages(setup.sendStageIds, DEAL_READ);
    for (const deal of deals) {
      // The stage, checked again on every deal HubSpot hands back.
      if (!setup.sendStageIds.includes(norm(deal.properties && deal.properties.dealstage))) continue;
      try { counts[await handleDeal(deal, setup)]++; }
      catch (e) { counts.error++; console.error(`[hubspot-close] deal ${deal.id}:`, e.message); }
    }
  }
  await checkStaleSessions();
  const waiting = await query(
    `SELECT id FROM close_links WHERE hubspot_deal_id IS NOT NULL AND hubspot_told_at IS NULL
        AND (checkout_completed_at IS NOT NULL OR expired_at IS NOT NULL) LIMIT 50`, []);
  for (const w of waiting) {
    try { if (await tellOne(w.id, setup)) counts.told++; }
    catch (e) { counts.error++; console.error(`[hubspot-close] telling ${w.id}:`, e.message); }
  }
  // BILL-1 item 3: the closes made in Steward itself (orders, and links no deal asked for) reach their deals too.
  const followed = await require("./hubspotFollow").sweep({ setup, noteOnce, actor: ACTOR, fresh });
  return (lastRun = { at: new Date().toISOString(), configured: true, followed, stageFound: setup.sendStageIds.length > 0, setupNotes: setup.notes, ...counts });
}
const status = () => ({ configured: api.configured(), stageLabel: SEND_STAGE_LABEL, lastRun });

module.exports = { sync, status, onCheckoutCompleted, onCheckoutExpired, readDeal, ACTOR, SEND_STAGE_LABEL, _resetForTests: () => { setupPromise = null; ownerNames.clear(); } };
