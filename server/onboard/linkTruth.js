// server/onboard/linkTruth.js · BILL-1 item 2. WHEN AN ORDER'S LINK CAN'T BE USED, AND WHAT IT SAYS.
// The page and the sign step both ask here, so she never signs an order whose card step can only fail. A link that
// expired after she signed says her signature is kept; one that expired before says nothing was signed.
"use strict";
const F = require("../../shared/numbers/orderFigures");
const { civilOf } = require("../../shared/numbers/orgTime");
const { formatChargeDate } = require("../billing/closeLink");
const { LEAD_MS } = require("../billing/closeTerms");

function refusal(link, state, tz, now = Date.now()) {
  const kept = link && link.signed_at ? "Your signature is saved, no card was saved and nothing was charged." : "Nothing was signed and nothing was charged.";
  if (state === "revoked") return { error: "revoked", message: `This start link was replaced by a newer one. ${kept} Use the latest link Steward sent.` };
  if (state === "expired") return { error: "expired", message: `This start link has expired. Links last 14 days. ${kept} Ask your Steward contact for a fresh one at the same price.` };
  if (state !== "open" && state !== "signed") return null;
  const o = link.order_json || {};
  if (o.subscribed || (!link.order_json && !(link.price_cents > 0))) return null;
  const day = link.order_json ? o.startOn : civilOf(link.first_charge_on);
  const at = link.first_charge_at ? new Date(link.first_charge_at) : day ? F.noonIn(day, tz) : null;
  if (!at || at.getTime() >= now + LEAD_MS) return null;
  return { error: "too_late", message: `This link can't be used any more: its first charge date, ${formatChargeDate(at, tz)}, is here or has passed. ${kept} Ask your Steward contact for a fresh one.` };
}
// The instant Stripe bills from: noon on the agreed day in the org's zone, as it was signed.
// THE PLANTED DEFECT (BILL1_PLANT=utcday, TEST_MODE=1): midnight UTC, which is the evening before in the US → bill1 §1.
function trialEnd(at) {
  const t = new Date(at);
  if (process.env.TEST_MODE === "1" && process.env.BILL1_PLANT === "utcday") t.setUTCHours(0, 0, 0, 0);
  return Math.floor(t.getTime() / 1000);
}
module.exports = { refusal, trialEnd };
