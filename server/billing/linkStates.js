// server/billing/linkStates.js · BILL-1 item 2. /ADMIN'S LINKS TABLE, SAYING WHAT EACH LINK'S OWN PAGE SAYS.
// Reads only. An older link (a raw Stripe Checkout) past its day is asked of Stripe, so one that was signed and never
// marked doesn't read "Expired unpaid".
"use strict";
const CT = require("./closeTerms");
const F = require("../../shared/numbers/orderFigures");
const { formatChargeDate } = require("./closeLink");
const { DEFAULT_TZ } = require("../../shared/numbers/orgTime");
const ASK = 25;

async function closeStates(stripe, rows, now = Date.now()) {
  const out = new Map();
  let asked = 0;
  await Promise.all(rows.map(async r => {
    let state = CT.closeState(r, now), words = CT.STATE_WORDS[state];
    const t = CT.termsFromRow(r, now);
    if (state === "expired" && !r.expired_at && r.stripe_session_id && stripe && asked++ < ASK) {
      try { if ((await stripe.checkout.sessions.retrieve(r.stripe_session_id)).status === "complete") { state = "completed"; words = "Signed"; } }
      catch (e) { words = "Expired unpaid (Stripe couldn't be asked to confirm)"; }
    }
    const dead = state === "expired" || state === "too_late", day = dead ? CT.agreedDay(r) : t.firstChargeOn;
    out.set(r.id, { status: dead ? "expired" : state, statusWords: words, canFresh: dead,
      terms: t.fromRow ? `${F.usd(t.priceCents)} a ${t.every}` : null,
      firstCharge: state === "completed" || state === "replaced" ? null : t.fixedDay || dead ? formatChargeDate(F.noonIn(day, "UTC"), "UTC") : "30 days after signing" });
  }));
  return out;
}

async function orderLinks(query, now = Date.now()) {
  const SL = require("../onboard/startLink");
  const all = await query(`SELECT l.*, n.order_number AS next_number FROM start_links l
      LEFT JOIN start_links n ON n.id = l.replaced_by AND n.org_id = l.org_id WHERE l.order_json IS NOT NULL ORDER BY l.created_at DESC LIMIT 100`, []);
  const orgs = await require("../orgs/billingOrg").orgsById(query, all.map(l => l.org_id));
  const rows = all.filter(l => orgs.has(l.org_id)).map(l => ({ ...l, org_name: orgs.get(l.org_id).name, timezone: orgs.get(l.org_id).timezone }));
  return rows.map(l => {
    const o = l.order_json, tz = l.timezone || DEFAULT_TZ, st = SL.linkState(l, now);
    const base = l.signed_at || st !== "expired" ? l.signed_at || now : l.created_at;
    const at = l.first_charge_at || F.orderFigures(o, new Date(base).getTime(), tz).firstChargeAt;
    const check = l.pay_by === "check";   // PAYCHECK-1
    const words = { completed: check ? "Signed, paying by check" : "Signed, card saved", signed: check ? "Signed, paying by check (invoice not set up yet)" : "Signed, no card yet", open: l.sent_at ? "Waiting" : "Waiting (not sent from Steward)",
      expired: l.signed_at ? "Signed, but expired before a card was saved" : "Expired unsigned", revoked: l.next_number ? `Replaced by ${l.next_number}` : "Withdrawn" }[st];
    return { id: l.id, orgId: l.org_id, orgName: l.org_name, number: l.order_number, contactName: l.contact_name, contactEmail: l.contact_email, createdAt: l.created_at, createdByName: l.created_by_name,
      status: st, statusWords: words, follow: null, terms: F.priceWords(o.priceCents, o.interval), firstCharge: formatChargeDate(at, tz), expiresAt: l.expires_at, canFresh: st === "expired" && !o.subscribed };
  });
}
module.exports = { closeStates, orderLinks };
