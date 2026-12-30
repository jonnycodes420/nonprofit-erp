// server/give/startOf.js · FIX-289. WHICH UNFINISHED GIFT A MESSAGE FROM STRIPE IS ABOUT.
//
// A donor who comes back to the same open page and presses Give again gets a second payment page, and her one record
// (gift_starts) holds only the newest page's number. Stripe's message about the first page then matched nothing, and a
// second record was written for the same gift. So every payment page carries its record's own id (`gift_start_id`,
// server/give/checkout.js). A monthly gift staff proposed has no record until Stripe speaks; its `proposal_id` does the
// same job, kept on the record as its start_token.
//
// Answers { start } (the record), with `older` when this isn't the payment page the record holds now; { over } when nothing
// may be written (the record or the person was erased, or a proposed gift was finished on another page); or {} for a page
// that carries neither mark, or was opened before this shipped: the callers do what they always did.
"use strict";
const { query } = require("../db/query");
const { peopleById } = require("../core/peopleById");

const proposalToken = md => (md && md.proposal_id ? `proposal:${md.proposal_id}` : null);   // never a token the public form can send (START_TOKEN_RE)

// The record a page's `gift_start_id` names counts only while it is about the person the page is for: on one open page a second
// person can type her own address, and the record is hers from then on. His page then goes the old way, to a record of his own.
const SAME_GIVER = "LOWER(TRIM(email)) = LOWER(TRIM(?))";
const sameGiver = (start, md) => String(start.email || "").trim().toLowerCase() === String(md.donor_email || "").trim().toLowerCase();
// One at a time for each gift, not each payment: two pages of one gift can be declined, or one paid and one declined, at once.
const giftLock = (orgId, md, otherwise) => `declined:${orgId}:${(md && (md.gift_start_id || md.proposal_id)) || otherwise}`;

async function startOf(orgId, { sessionId = null, paymentIntentId = null, md = {} } = {}) {
  const one = async (col, v) => (v ? (await query(`SELECT * FROM gift_starts WHERE org_id=? AND ${col}=? LIMIT 1`, [orgId, v]))[0] : null);
  const known = await one("checkout_session_id", sessionId) || await one("payment_intent_id", paymentIntentId);
  if (known) return { start: known };
  const carried = md.gift_start_id ? await one("id", md.gift_start_id) : await one("start_token", proposalToken(md));
  if (carried && md.gift_start_id && !sameGiver(carried, md)) return {};
  if (carried) return { start: carried, older: true };
  if (md.gift_start_id) return { over: "erased" };
  if (!md.proposal_id) return {};
  const [p] = await query("SELECT status, donor_id FROM recurring_proposals WHERE id=? AND org_id=?", [md.proposal_id, orgId]);
  const [person] = p ? await peopleById(query, orgId, "d.erased_at", [p.donor_id]) : [];
  return !person || person.erased_at ? { over: "erased" } : p.status === "completed" ? { over: "finished" } : {};
}

module.exports = { startOf, proposalToken, giftLock, SAME_GIVER };
