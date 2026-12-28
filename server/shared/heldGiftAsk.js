// server/shared/heldGiftAsk.js · FIX-159. AN EMAIL THAT WAITED IN GOING OUT, DECIDED BY WHO THE PERSON IS NOW.
// Decided again when somebody lets it go (routes/mailTypes.js sendHeld). The rule: ./askRule.js.
"use strict";
const { ALWAYS_ASKS, askRefusal, ownRefusal, unfinishedRefusal } = require("./askRule");

// A proposal is Money's record and this is Core's, so Money hands over the reader (server/give/proposalAsk.js).
let reader = null;
const onProposal = fn => { reader = fn; };

// A proposal saved before the rule existed was kept as a notice about their own gift (`recurring_change`), so the link in
// it is read: the token finds the proposal, and the proposal says whether it asks for more. One nobody can find is an ask.
const tokenIn = payload => /\/recurring\/proposal\?token=([A-Za-z0-9_-]+)/.exec(String((payload && (payload.html || payload.text)) || ""));
// { asks, ended }: `ended` when the link in it no longer opens a proposal (completed, canceled, replaced by a reminder, expired).
async function heldGift(query, orgId, kind, payload) {
  const t = (kind === "recurring_change" || kind === "recurring_proposal") && tokenIn(payload);
  if (t && !reader) require("../boot/signalReaders");
  const p = t ? (reader ? await reader(query, orgId, t[1]) : { asks: true, live: false }) : null;
  return { asks: ALWAYS_ASKS.has(kind) || !!(p && p.asks), ended: !!(p && !p.live) };
}
const ENDED = "The link in this email no longer works: that proposal was finished, canceled, replaced or has expired. Nothing was sent.";

const addresses = (at, to) => new Set([at.email, to].map(e => String(e || "").toLowerCase()).filter(Boolean));

// Can it still go? Decided by the PERSON, not only the address it was written to: they can have been merged into somebody,
// moved to the Trash, or given a new address since, and their marks are where they are now. Nobody found, nothing sent.
// Returns { person } or { reason, sentence }.
async function heldWho(query, orgId, donorId) {
  const [at] = donorId ? await query(`WITH RECURSIVE t(id, n) AS (SELECT ?::text, 0
      UNION ALL SELECT m.kept_id, t.n + 1 FROM t JOIN donor_merges m ON m.org_id = ? AND m.merged_id = t.id AND m.undone_at IS NULL WHERE t.n < 50)
    SELECT d.id, d.name, d.email, d.deleted_at, d.erased_at, d.deceased, d.do_not_contact, d.do_not_email, d.do_not_solicit, d.do_not_call FROM t JOIN donors d ON d.id = t.id AND d.org_id = ? ORDER BY t.n DESC LIMIT 1`, [donorId, orgId, orgId]) : [];
  if (!at || at.erased_at) return { reason: "nobody_found", sentence: "Steward can't find the person this was written to, so it didn't send it." };
  if (at.deleted_at) return { reason: "in_trash", sentence: `${at.name || "This person"} is in the Trash, so Steward didn't send this.` };
  return { person: at };
}
// FIX-169 · Is this very record a person on file: not in the Trash, not erased, not merged away? A failed read throws.
const onFile = async (query, orgId, donorId) => (await query(`SELECT 1 FROM donors WHERE id = ? AND org_id = ? AND deleted_at IS NULL AND erased_at IS NULL`, [donorId, orgId])).length > 0;
// Somebody on file at this address, for an email that never said whose it was. { person } or null.
async function onFileAt(query, orgId, email) {
  const [d] = await query(`SELECT id, name, email FROM donors WHERE org_id = ? AND LOWER(email) = LOWER(?) AND deleted_at IS NULL AND deceased IS NOT TRUE ORDER BY created_at, id LIMIT 1`, [orgId, email]);
  return d ? { person: d } : null;
}
async function heldGiftRefusal(query, orgId, { donorId, kind, to }) {
  // A gift can be started by somebody not on file: nobody to follow, so the address alone decides.
  if (!donorId && kind === "gift_unfinished") return (await unfinishedRefusal(query, orgId, to)) || { person: { id: null } };
  const who = await heldWho(query, orgId, donorId), at = who.person;
  if (!at) return who;
  const own = ownRefusal(at);
  if (own) return own;
  // Then everybody at their address now, and at the one the email goes to.
  for (const email of addresses(at, to)) {
    const no = await askRefusal(query, orgId, ALWAYS_ASKS.has(kind) ? kind : "recurring_proposal", { id: at.id, name: at.name, email });
    if (no) return no;
  }
  return { person: at };
}

// A campaign, journey or sequence email that waited: the same person, by the same rule. News still reaches somebody marked only
// do not ask for money, so that mark counts only when the email asks. `decide(email, donorId)` is the send's own no,
// { reason }, or null.
// { person } or { reason }, with a sentence when it is about the person's record rather than a mark.
async function heldMailRefusal(query, orgId, { donorId, to, asks, decide }) {
  if (!donorId) return (await decide(to, null)) || { person: { id: null } };
  const who = await heldWho(query, orgId, donorId), at = who.person;
  if (!at) return who;
  const own = ownRefusal({ ...at, do_not_solicit: asks && at.do_not_solicit });
  if (own) return { reason: own.reason };
  for (const email of addresses(at, to)) {
    const no = await decide(email, at.id);
    if (no) return no;
  }
  return who;
}

module.exports = { heldGift, heldWho, onFile, onFileAt, heldGiftRefusal, heldMailRefusal, ENDED, onProposal };
