// server/give/proposalAsk.js · FIX-159. DOES THE PROPOSAL BEHIND THIS LINK ASK FOR MORE? Read for one that waited in Going out
// (server/shared/heldGiftAsk.js, loaded by server/boot/signalReaders.js). The rule: server/shared/askRule.js proposalAsks.
"use strict";
const { proposalAsks } = require("../shared/askRule");
const { storedCentsOr0 } = require("../money/cents");

require("../shared/heldGiftAsk").onProposal(async (query, orgId, token) => {
  const [p] = await query(`SELECT p.status AS proposal, p.expires_at < NOW() AS late, p.kind, p.proposed_amount, p.proposed_interval, s.amount, s.interval, s.status FROM recurring_proposals p
      LEFT JOIN recurring_subscriptions s ON s.id = p.subscription_id AND s.org_id = p.org_id
     WHERE p.token_hash = ? AND p.org_id = ?`, [require("crypto").createHash("sha256").update(token).digest("hex"), orgId]);
  if (!p) return { asks: true, live: false };
  return { live: p.proposal === "pending" && p.late !== true,
    asks: proposalAsks({ kind: p.kind, cents: storedCentsOr0(p.proposed_amount), interval: p.proposed_interval,
      plan: p.status ? { cents: storedCentsOr0(p.amount), interval: p.interval, status: p.status } : null }) };
});
