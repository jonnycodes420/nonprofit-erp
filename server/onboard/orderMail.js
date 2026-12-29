// server/onboard/orderMail.js · ORDER-1. THE TWO EMAILS AN ORDER MAY SEND, AND NO OTHER.
//
//   signedCopy   ORDER-5: once the signature and the card both exist (signedCopy.js), to the
//                signer and the billing contact: her signed order as a PDF. Transactional, the close link's own mail (Steward's address,
//                through the Resend proxy that enforces mailBlock.js).
//   requestSign  "Review and sign your order", to the signer named on an order, only when
//                Jonathan presses Send on /ops. Nothing sends it on its own.
// Neither goes to a donor or a prospect: the recipient is the customer's own signer.
"use strict";
const PAY = require("../../shared/billing/payByCheck");

const FROM = () => process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev";
const esc = s => String(s == null ? "" : s).replace(/[<>&"]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]));
const wrapHtml = lines => `<div style="font-family:'Jost',Helvetica,Arial,sans-serif;font-size:15px;color:#0F1A12;line-height:1.7">${require("../shared/stewardLogo").mailLogoLine()}${lines.join("")}</div>`;

// PAYCHECK-1: how the order is paid. Card, bank account and the check, one list in one style.
const waysHtml = `<p>How you can pay:</p><ul style="margin:0 0 16px;padding-left:20px">${PAY.WAYS.map(w => `<li>${esc(w.label)}</li>`).join("")}</ul>`;

async function send(resend, payload, tag) {
  if (!resend || !process.env.RESEND_API_KEY) return { sent: false, reason: "No mail provider is configured, so nothing was sent." };
  try {
    const { error } = await resend.emails.send({ from: FROM(), ...payload, _stewardKind: tag });
    if (error) return { sent: false, reason: `The mail provider did not accept it: ${error.message}` };
    return { sent: true };
  } catch (e) {
    return { sent: false, reason: `The mail provider did not accept it: ${String(e && e.message || e).slice(0, 200)}` };
  }
}

// ORDER-5 item 5 · the mockup's email: price, $0 today, the first charge, the reminder promise, the PDF, Continue setup.
async function signedCopy(resend, { to, snapshot, pdf, orgId, firstName, setupUrl, payBy }) {
  const f = snapshot.figures || {};
  const first = f.firstChargeOn || "";
  const price = snapshot.plan ? snapshot.plan.price : (snapshot.lines && snapshot.lines[0] ? snapshot.lines[0].amount : "");
  const row = (k, v) => `<tr><td style="padding:6px 0;color:#5a5f5a">${esc(k)}</td><td style="padding:6px 0;text-align:right;font-weight:bold">${esc(v)}</td></tr>`;
  return send(resend, {
    to, subject: `Your signed Steward order, ${snapshot.orderNumber}`,
    html: wrapHtml([
      `<p>Hi ${esc(firstName || "there")},</p>`,
      `<p>Thanks for signing. Here's your copy of ${esc(snapshot.orgName)}'s Steward order.</p>`,
      `<table style="width:100%;max-width:420px;border-collapse:collapse;font-family:'Jost',Helvetica,Arial,sans-serif;font-size:14px">${row("Price", price)}${row("Charged today", "$0.00")}${row(payBy === "check" ? "First invoice" : "First charge", first)}${payBy === "check" ? row("How you're paying", PAY.PAYING_BY_CHECK) : ""}</table>`,
      `<p>You'll get a reminder seven days before ${esc(first)}, with a one-click cancel link if you change your mind.</p>`,
      `<p>Attached: ${esc(snapshot.orderNumber)}-signed.pdf, the order, the signatures and the Customer Agreement it refers to.</p>`,
      setupUrl ? `<p><a href="${esc(setupUrl)}" style="display:inline-block;background:#0D5C3A;color:#FFFFFF;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold">Continue setup</a></p>` : "",
      payBy === "check" ? `<p>${esc(PAY.CHECK_LINE)}</p>` : waysHtml,
      `<p style="font-size:12px;color:#5a5f5a">Steward Software LLC · Wilmore, Kentucky</p>`,
    ]),
    attachments: [{ filename: `${snapshot.orderNumber}-signed.pdf`, content: pdf.toString("base64"), content_type: "application/pdf" }],
    _stewardOrgId: orgId,
  }, "order_signed_copy");
}

async function requestSign(resend, { to, name, orgName, orderNumber, url, orgId, preparedBy }) {
  return send(resend, {
    to, subject: `Review and sign your Steward order ${orderNumber}`,
    html: wrapHtml([
      `<p>Hi ${esc(String(name || "").split(" ")[0] || "there")},</p>`,
      `<p>Steward has put ${esc(orgName)}'s Steward order in writing: the plan, the price, the setup and the date of the first charge. Read it, sign it, and keep a copy.</p>`,
      `<p><a href="${esc(url)}" style="color:#0D5C3A;font-weight:bold">Review and sign your order</a></p>`,
      waysHtml,
      `<p>Nothing is charged when you sign. The link works for 14 days.</p>`,
    ]),
    _stewardOrgId: orgId,
  }, "order_request_sign");
}

module.exports = { signedCopy, requestSign };
