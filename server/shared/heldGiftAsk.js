// server/shared/heldGiftAsk.js · FIX-159. A RECONNECT NOTE OR A PROPOSED GIFT THAT WAITED IN GOING OUT.
// Decided again when somebody lets it go (routes/mailTypes.js sendHeld). The rule: ./askRule.js.
"use strict";
const { ALWAYS_ASKS, askRefusal, ownRefusal } = require("./askRule");

// A proposal is Money's record and this is Core's, so Money hands over the reader (server/give/proposalAsk.js).
let reader = null;
const onProposal = fn => { reader = fn; };

// A proposal saved before the rule existed was kept as a notice about their own gift (`recurring_change`), so the link in
// it is read: the token finds the proposal, and the proposal says whether it asks for more. One nobody can find is an ask.
const tokenIn = payload => /\/recurring\/proposal\?token=([A-Za-z0-9_-]+)/.exec(String((payload && (payload.html || payload.text)) || ""));
async function heldGiftAsk(query, orgId, kind, payload) {
  if (ALWAYS_ASKS.has(kind)) return true;
  const t = kind === "recurring_change" && tokenIn(payload);
  if (!t) return false;
  if (!reader) require("../boot/signalReaders");
  return reader ? reader(query, orgId, t[1]) : true;
}

// Can it still go? Decided by the PERSON, not only the address it was written to: they can have been merged into somebody,
// moved to the Trash, or given a new address since, and their marks are where they are now. Nobody found, nothing sent.
// Returns { person } or { reason, sentence }.
async function heldGiftRefusal(query, orgId, { donorId, kind, to }) {
  const [at] = donorId ? await query(`WITH RECURSIVE t(id, n) AS (SELECT ?::text, 0
      UNION ALL SELECT m.kept_id, t.n + 1 FROM t JOIN donor_merges m ON m.org_id = ? AND m.merged_id = t.id AND m.undone_at IS NULL WHERE t.n < 50)
    SELECT d.id, d.name, d.email, d.deleted_at, d.erased_at, d.deceased, d.do_not_contact, d.do_not_email, d.do_not_solicit, d.do_not_call FROM t JOIN donors d ON d.id = t.id AND d.org_id = ? ORDER BY t.n DESC LIMIT 1`, [donorId, orgId, orgId]) : [];
  if (!at || at.erased_at) return { reason: "nobody_found", sentence: "Steward can't find the person this was written to, so it didn't send it." };
  if (at.deleted_at) return { reason: "in_trash", sentence: `${at.name || "This person"} is in the Trash, so Steward didn't send this.` };
  const own = ownRefusal(at);
  if (own) return own;
  // Then everybody at their address now, and at the one the email goes to.
  for (const email of new Set([at.email, to].map(e => String(e || "").toLowerCase()).filter(Boolean))) {
    const no = await askRefusal(query, orgId, ALWAYS_ASKS.has(kind) ? kind : "recurring_proposal", { id: at.id, name: at.name, email });
    if (no) return no;
  }
  return { person: at };
}

module.exports = { heldGiftAsk, heldGiftRefusal, onProposal };
