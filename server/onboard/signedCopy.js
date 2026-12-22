// server/onboard/signedCopy.js · ORDER-5 item 5. ONE SIGNED-COPY EMAIL, BECAUSE SHE SIGNED.
//
// When the signature and the card both exist (orgs.paper_done_at, startComplete.stampPaperDone), the signer,
// and the billing contact when it's someone else, get one email: "Your signed Steward order, <number>", the
// price, $0 today, the first charge date, the seven-day reminder promise, the signed PDF, and Continue setup.
// It is the only mail an order sends on its own (Jonathan approved it as transactional on 5 Dec 2026). It goes
// through orderMail.send, so the Resend proxy's mail block and the local sink hold as for every send.
//
// Once per order: the copy is claimed (start_links.copy_claimed_at) before it is sent, so a redelivered Stripe
// event, a second tab or a paying org's signing and its webhook can't send it twice. A send that fails releases
// the claim (the next event tries again) and says so in the log.
"use strict";
const O = require("./order");

async function sendOnce(d, linkId) {
  const { query, run, resend, publicAppUrl } = d;
  const [link] = await query(`SELECT l.*, o.paper_done_at FROM start_links l JOIN orgs o ON o.id = l.org_id WHERE l.id = ?`, [linkId]);
  if (!link || !link.order_json) return { sent: false, reason: "not_an_order" };
  if (!link.paper_done_at) return { sent: false, reason: "no_paper_yet" };   // the signature and the card, both
  const [sig] = await query(`SELECT * FROM order_signatures WHERE start_link_id = ?`, [linkId]);
  if (!sig) return { sent: false, reason: "unsigned" };
  const claimed = await query(`UPDATE start_links SET copy_claimed_at = NOW() WHERE id = ? AND copy_claimed_at IS NULL AND copy_sent_at IS NULL RETURNING id`, [linkId]);
  if (!claimed.length) return { sent: false, reason: "already_sent" };
  const to = [String(sig.signer_email || "").toLowerCase()];
  const billing = String(sig.billing_email || "").toLowerCase();
  if (billing && billing !== to[0]) to.push(billing);
  const pdf = await require("./orderPdf").render(sig.snapshot, sig);
  const mail = await require("./orderMail").signedCopy(resend, { to, snapshot: sig.snapshot, pdf, orgId: link.org_id,
    firstName: String(sig.signer_name || "").split(" ")[0], setupUrl: `${publicAppUrl()}/setup`, payBy: link.pay_by });
  if (mail.sent) await run(`UPDATE start_links SET copy_sent_at = NOW() WHERE id = ?`, [linkId]);
  else {
    await run(`UPDATE start_links SET copy_claimed_at = NULL WHERE id = ? AND copy_sent_at IS NULL`, [linkId]);
    console.error(`[order] ${link.order_number}: the signed copy was not sent: ${mail.reason}`);
  }
  return { sent: mail.sent, to, reason: mail.reason || null };
}

module.exports = { sendOnce, stamp: O.signedStamp };
