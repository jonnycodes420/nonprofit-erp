// server/billing/receipt.js · BILL-1 item 4. THE RECEIPT FOR A STEWARD CHARGE.
//
// One email per paid Steward invoice, to the billing contact, saying what Billing and /admin say: the amount, the day,
// the card and the next charge. It is a new email to a customer, so it is OFF until Jonathan turns it on in /admin
// (Next charges). Stripe can also email receipts, and two receipts for one charge is its own mistake.
// Claimed before it is sent, so a redelivered Stripe event can't send a second one.
"use strict";
const F = require("../../shared/numbers/orderFigures");
const { formatChargeDate } = require("./closeLink");
const ORG = require("../orgs/billingOrg");
const { wholeCents } = require("./stripeDates");
const { CHECK_LINE } = require("../../shared/billing/payByCheck");
const KEY = "billing_receipts";
const esc = s => String(s == null ? "" : s).replace(/[<>&"]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]));

async function isOn(query) {
  const v = await ORG.setting(query, KEY);
  return !!(v && v.on === true);
}
async function setOn(run, on, who) {
  await ORG.saveSetting(run, KEY, { on: !!on }, who);
}

async function sendOnce({ query, run, resend, publicAppUrl }, orgId, invoiceId) {
  if (!(await isOn(query))) return { sent: false, reason: "off" };
  const [pay] = await query(`UPDATE platform_payments SET receipt_claimed_at = NOW() WHERE org_id = ? AND stripe_invoice_id = ? AND receipt_claimed_at IS NULL AND amount_paid_cents > 0 RETURNING *`, [orgId, invoiceId]);
  if (!pay) return { sent: false, reason: "already" };
  const release = async reason => {
    await run(`UPDATE platform_payments SET receipt_claimed_at = NULL WHERE id = ? AND receipt_sent_at IS NULL`, [pay.id]);
    console.error(`[billing-receipt] ${orgId}: not sent: ${reason}`);
    return { sent: false, reason };
  };
  try {
    const to = await require("../onboard/billingContact").billingRecipient(query, orgId);
    if (!to) return release("no billing contact");
    if (!process.env.RESEND_API_KEY) return release("no mail provider");
    const org = await ORG.orgById(query, orgId);
    const s = await require("./nextCharges").stewardNext(query, orgId);
    const on = formatChargeDate(pay.paid_at, s.tz), amount = F.usdCents(wholeCents(pay.amount_paid_cents));
    const line = (k, v) => `<tr><td style="padding:6px 0;color:#5a5f5a">${esc(k)}</td><td style="padding:6px 0;text-align:right;font-weight:bold">${esc(v)}</td></tr>`;
    const { error } = await resend.emails.send({ from: process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev", to, _stewardOrgId: orgId, _stewardKind: "billing_receipt",
      subject: `Receipt: ${amount} paid to Steward on ${on}`,
      html: `<div style="font-family:'Jost',Helvetica,Arial,sans-serif;font-size:15px;color:#0F1A12;line-height:1.7">${require("../shared/stewardLogo").mailLogoLine()}<p>Thank you. ${esc(org.name)}'s Steward payment went through.</p>`
        + `<table style="width:100%;max-width:420px;border-collapse:collapse;font-family:'Jost',Helvetica,Arial,sans-serif;font-size:14px">${line("Paid", amount)}${line("Date", on)}${s.payBy !== "check" && s.card.last4 ? line("Card", `ending ${s.card.last4}`) : ""}`
        + `${s.state === "renews" && s.at ? line(s.payBy === "check" ? "Next invoice" : "Next charge", `${F.usd(s.amountCents)} on ${formatChargeDate(s.at, s.tz)}`) : ""}</table>`
        + `<p>The invoice is in <a href="${esc(publicAppUrl())}/app/settings?section=billing" style="color:#0D5C3A">Settings, Billing</a>.</p><p>${CHECK_LINE}</p><p style="font-size:12px;color:#5a5f5a">Steward Software LLC · Wilmore, Kentucky</p></div>` });
    if (error) return release(error.message);
    await run(`UPDATE platform_payments SET receipt_sent_at = NOW() WHERE id = ?`, [pay.id]);
    return { sent: true, to };
  } catch (e) { return release(e.message); }
}
module.exports = { isOn, setOn, sendOnce };
