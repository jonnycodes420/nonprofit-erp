// server/give/changeNote.js · FIX-199. THE NOTE A DONOR GETS AFTER CHANGING THEIR OWN MONTHLY GIFT, AT BOTH DOORS.
//
// One for each change, sent by the change itself once Stripe agreed and Steward saved it: from the donor portal and from Your
// page. Never from a job, an import or Atlas. The one time a job sends it is when Stripe answered late (planChanges.js
// settleDue), and then it is that press's own note. Its kind is `portal_change`, so it follows the organization's "Monthly gift
// changed" switch, which starts off, and a person set to Never (INV-12). A held one is on Going out's Held list.
//
//   send(…) -> "sent" | "off" (nothing comes, by a switch, a setting or an address) | "failed"
"use strict";
const { reasonOf } = require("../core/whyNotSent");

let T = {};
const mount = tools => { T = tools; };
// About the person or the address: nothing goes, whatever the switches say.
const NEVER = new Set(["no_email", "blocked_address", "sample_donor", "deceased", "bounced", "complained"]);
const HELD = new Set(["automatic_off", "org_emails_disabled", "not_onboarded", "demo_org", "blocked_address", "no_provider"]);
const SMALL = "font-size:13px;color:#555;";

// `button` is [words, address]: the page the donor used, a plain address with no sign-in code in it.
async function send({ orgId, donorId, email, brand, subject, lines, small = [], button = null }) {
  if (!email || !process.env.RESEND_API_KEY) return "off";
  try {
    const may = await T.donorMailDecision("recurring_change", email, orgId, { donorId });
    if (!may.send && NEVER.has(may.reason)) return "off";
    const esc = T.escHtmlWf;
    const press = !button ? "" : `<p style="text-align:center;margin:28px 0;"><a href="${esc(button[1])}" style="background:${esc(brand.band)};color:${esc(brand.bandFg)};text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:700;display:inline-block;">${esc(button[0])}</a></p>`;
    const html = await T.brandEmailHeaderHtml(orgId)
      + `<div style="font-family:Georgia,'Times New Roman',serif;max-width:520px;margin:0 auto;padding:24px;color:#0f1a12;">`
      + lines.map(l => `<p>${esc(l)}</p>`).join("") + press + small.map(l => `<p style="${SMALL}">${l}</p>`).join("") + "</div>";
    const ident = await T.orgSendingIdentity(orgId);   // BUILD-88c C.1: the organization's own identity
    const { error } = await T.resend.emails.send({ from: ident.from, ...(ident.replyTo ? { replyTo: ident.replyTo } : {}), to: email, subject, html,
      _stewardOrgId: orgId, _stewardKind: "portal_change", _stewardDonorId: donorId });
    if (!error) return "sent";
    console.error("[change-note] not sent:", error.message);
    return HELD.has(reasonOf(error)) ? "off" : "failed";
  } catch (e) { console.error("[change-note] failed:", e.message); return "failed"; }
}

module.exports = { mount, send };
