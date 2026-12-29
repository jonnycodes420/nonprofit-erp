// server/receipts/statementEmail.js · YEAREND-1. WHAT THE EMAIL WITH A YEAR-END STATEMENT SAYS.
//
// It read "Thank you for your generous gift to X your official year-end giving statement is attached." and named no
// legal name, EIN or address. A donor (or their accountant) should be able to use it without opening the PDF, so it says
// the year, what was given, what is deductible when that differs, and the organization as it is on the statement.
// The preview shows exactly this (routes/email.js receiptEmailParts builds both). Every word comes from the snapshot.
"use strict";
const ELSEWHERE = require("../../shared/numbers/deductibleElsewhere");

const fmt = n => "$" + (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function subject(s, orgName) {
  return `${s.replacesSent ? "Corrected: your" : "Your"} ${s.taxYear}${s.household ? " household" : ""} giving statement from ${orgName}`;
}

// The paragraphs between the greeting and the footer. `esc` escapes HTML.
function body(s, orgName, esc) {
  const property = (s.lineItems || []).some(l => l.kind === "property"), money = (s.lineItems || []).some(l => l.kind !== "property");
  const gifts = (s.lineItems || []).filter(l => l.kind ? l.kind === "gift" : l.amount > 0).length;
  const p = [];
  p.push(`<p>Thank you for your giving to <strong>${esc(orgName)}</strong> in ${esc(s.taxYear)}. Your year-end giving statement is attached as a PDF.</p>`);
  const differ = Math.round(s.totalAmount * 100) !== Math.round(s.totalDeductible * 100);
  const gave = `<p>In ${esc(s.taxYear)} ${s.household ? "your household" : "you"} gave <strong>${fmt(s.totalAmount)}</strong> in ${gifts} ${gifts === 1 ? "gift" : "gifts"}.`;
  const other = ELSEWHERE.onPaper(s);
  if (money && other) {   // FIX-180: some of it is not ours to call deductible, and the difference is not goods or services
    // (a refund of last year's IRA gift lowers what was given and nothing else, so "of it" would not add up)
    const part = !differ ? " All of it is tax-deductible." : s.totalDeductible > 0 && s.totalDeductible < s.totalAmount ? ` <strong>${fmt(s.totalDeductible)}</strong> of it is tax-deductible.` : "";
    p.push(`${gave}${part}${other.goods ? ` ${esc(other.goods)}` : ""}</p>`);
    if (other.why) p.push(`<p>${esc(other.why)}</p>`);
  } else if (money) p.push(`${gave} ${differ
    ? `<strong>${fmt(s.totalDeductible)}</strong> of it is tax-deductible: the rest is the value of goods or services you received, shown beside each gift.` : "All of it is tax-deductible."}</p>`);
  // YEAREND-1b: property is described on the statement, and neither the paper nor the email puts a value on it.
  if (property) p.push(`<p>${s.household ? "Your household" : "You"} ${money ? "also " : ""}gave property in ${esc(s.taxYear)}. The statement describes it. ${esc(s.noValueSentence)}</p>`);
  if (s.replacesSent && s.replaces) p.push(`<p><strong>${esc(s.replaces)}</strong></p>`);
  p.push(`<p style="font-size:13px;line-height:1.6">${esc(s.orgLegalName)}<br>${esc(s.orgAddress || "").replace(/\r?\n/g, "<br>")}<br>EIN: ${esc(s.orgEin || "")}</p>`);
  p.push(`<p style="color:#6b7280;font-size:13px">Statement #${esc(s.receiptNumber)}. Please keep it with your tax records.</p>`);
  return p.join("\n      ");
}

module.exports = { subject, body };
