// server/give/proposalAsk.js · FIX-159. DOES THE PROPOSAL BEHIND THIS LINK ASK FOR MORE? Read for one that waited in Going out
// (server/shared/heldGiftAsk.js, loaded by server/boot/signalReaders.js). The rule: server/shared/askRule.js proposalAsks.
"use strict";
const { proposalAsks, refusalFor } = require("../shared/askRule");
const { storedCentsOr0 } = require("../money/cents");
const AMOUNT = require("../../shared/numbers/amount");

require("../shared/heldGiftAsk").onProposal(async (query, orgId, token) => {
  const [p] = await query(`SELECT p.status AS proposal, p.expires_at < NOW() AS late, p.kind, p.proposed_amount, p.proposed_interval, s.amount, s.interval, s.status FROM recurring_proposals p
      LEFT JOIN recurring_subscriptions s ON s.id = p.subscription_id AND s.org_id = p.org_id
     WHERE p.token_hash = ? AND p.org_id = ?`, [require("crypto").createHash("sha256").update(token).digest("hex"), orgId]);
  if (!p) return { asks: true, live: false };
  return { live: p.proposal === "pending" && p.late !== true,
    asks: proposalAsks({ kind: p.kind, cents: storedCentsOr0(p.proposed_amount), interval: p.proposed_interval,
      plan: p.status ? { cents: storedCentsOr0(p.amount), interval: p.interval, status: p.status } : null }) };
});

// FIX-290: WHAT SEND WOULD SAY ABOUT THIS PERSON, ASKED AS SOON AS THEY ARE PICKED. The refusal's own rule, the same one Send
// asks again. Nothing is saved, logged or sent. undefined: no such person (or plan) here. null: nothing stands in the way.
async function whenPicked(query, orgId, { donorId, kind, subId, amount, interval }) {
  const no = await refusalFor(query, orgId, "recurring_proposal", String(donorId || ""));
  if (no === undefined) return undefined;
  let plan = null;
  if (kind !== "create") {
    const [s] = await query(`SELECT amount, interval, status FROM recurring_subscriptions WHERE id = ? AND org_id = ? AND donor_id = ?`, [String(subId || ""), orgId, String(donorId)]);
    if (!s) return undefined;
    plan = { cents: storedCentsOr0(s.amount), interval: s.interval, status: s.status };
  }
  const cents = kind === "amount" ? AMOUNT.centsOf(String(amount || "")) : null;
  if (kind === "amount" && !(cents > 0) || kind === "frequency" && !["month", "year"].includes(interval)) return null;   // nothing proposed yet
  if (!no || !proposalAsks({ kind, cents, interval, plan })) return null;
  const why = no.reason !== "do_not_ask" ? "" : kind === "create" ? "A new recurring gift is an ask, so " : "This change takes more in a year, which is an ask, so ";
  return { reason: no.reason, lead: no.lead, rest: `${why}Steward won't send this.${no.call}` };
}
module.exports = { whenPicked };
