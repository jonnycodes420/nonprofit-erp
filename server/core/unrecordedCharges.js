// server/core/unrecordedCharges.js · FIX-86 item 4. THE STRIPE CHARGES THAT ARE NO GIFT YET, kept for the organization
// whose Stripe account each is on.
//
// The hourly check (server/boot/helpers-6.js reconcileStripeVsGifts) writes them here; Finance shows and answers them
// (server/finance/unrecordedCharges.js). Every read names the org. An answered one keeps no payer's name or email.
"use strict";
const { newId } = require("../shared/newId");
const { orgDayOf } = require("../../shared/numbers/orgTime");

const SYS = { id: "system:stripe-reconcile", name: "Steward (hourly Stripe check)" };
const payerOf = ch => { const b = ch.billing_details || {}, m = ch.metadata || {};
  return { name: String(m.donor_name || b.name || "").trim().slice(0, 200) || null, email: String(m.donor_email || ch.receipt_email || b.email || "").trim().slice(0, 200) || null }; };

// ── THE HOURLY CHECK'S SIDE ─────────────────────────────────────────────────
async function found({ query, run }, orgId, ch, cents) {
  const [o] = await query("SELECT timezone FROM orgs WHERE id = ?", [orgId]);
  const p = payerOf(ch);
  await run(`INSERT INTO stripe_unrecorded (id, org_id, payment_intent, charge_id, cents, charged_on, payer_name, payer_email, created_by, created_by_name)
             VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT (org_id, payment_intent) DO UPDATE SET cents = EXCLUDED.cents WHERE stripe_unrecorded.status = 'open' AND stripe_unrecorded.cents <> EXCLUDED.cents`,
    [newId("sun"), orgId, ch.payment_intent, ch.id, cents, orgDayOf(new Date(ch.created * 1000).toISOString(), o || {}), p.name, p.email, SYS.id, SYS.name]);
}
// Somebody said this one isn't a gift: it is accounted for.
const notAGift = async (query, orgId, pi) => (await query("SELECT 1 AS y FROM stripe_unrecorded WHERE org_id = ? AND payment_intent = ? AND status = 'not_a_gift'", [orgId, pi])).length > 0;
// FIX-323: its gift was here and somebody removed it, and that isn't undone. The same question the hourly check asks.
const removedByHand = async (query, orgId, pi) => (await query(`SELECT 1 AS y FROM write_effects WHERE org_id = ? AND parent_kind = 'gift_delete' AND kind = 'write'
    AND undone_at IS NULL AND after->'gift'->>'stripe_payment_id' = ? LIMIT 1`, [orgId, pi])).length > 0;
// The check itself found the answer: the gift is here (or was, and a person removed it), or the money went back.
const settled = (run, orgId, pi, status) => run("UPDATE stripe_unrecorded SET status = ?, answered_at = NOW(), answered_by = ?, answered_by_name = ?, payer_name = NULL, payer_email = NULL WHERE org_id = ? AND payment_intent = ? AND status = 'open'",
  [status, SYS.id, SYS.name, orgId, pi]);
const givenBack = (run, orgId, pi) => settled(run, orgId, pi, "refunded");

// Open, and still no gift: one the webhook brought in since, or that waits on "Same gift?", is not said twice.
const OPEN = `s.status = 'open' AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = s.org_id AND g.stripe_payment_id = s.payment_intent)
  AND NOT EXISTS (SELECT 1 FROM gift_duplicate_questions q WHERE q.org_id = s.org_id AND q.external_key = 'stripe:' || s.payment_intent AND q.status = 'open')`;
const COLS = "s.id, s.org_id, s.status, s.payment_intent, s.charge_id, s.cents::float8 AS cents, s.charged_on, s.payer_name, s.payer_email";
const HERE = require("../../shared/numbers/money").LIVE("x");   // not deleted, not erased
const PAYER = "SELECT x.* FROM donors x WHERE x.org_id = s.org_id AND s.payer_email IS NOT NULL AND LOWER(x.email) = LOWER(s.payer_email)";

// Finance's list: each with the person its email already is here, if any.
const open = (query, orgId) => query(
  `SELECT ${COLS}, d.id AS donor_id, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name
     FROM stripe_unrecorded s LEFT JOIN LATERAL (${PAYER} AND ${HERE} ORDER BY x.created_at LIMIT 1) d ON true
    WHERE s.org_id = ? AND ${OPEN} ORDER BY s.charged_on DESC, s.id LIMIT 200`, [orgId]);
// How many, for how much and from when, inside another read of orgs `o` (the Stripe card), and across every organization
// (the health check's own count, which names nobody).
const OPEN_FACTS = o => `(SELECT json_build_object('n', COUNT(*)::int, 'cents', COALESCE(SUM(s.cents), 0)::float8, 'first', MIN(s.charged_on), 'last', MAX(s.charged_on)) FROM stripe_unrecorded s WHERE s.org_id = ${o}.id AND ${OPEN})`;
const openEverywhere = async query => Number(((await query(`SELECT COUNT(*)::int AS n FROM stripe_unrecorded s WHERE ${OPEN}`))[0] || {}).n) || 0;
// One of this org's, whatever its state, with the org's own Stripe account.
const one = async (query, orgId, id) => (await query(`SELECT ${COLS}, o.stripe_account_id FROM stripe_unrecorded s JOIN orgs o ON o.id = s.org_id WHERE s.id = ? AND s.org_id = ?`, [String(id), orgId]))[0] || null;
// The person a charge is from: the one she picked, or the one its email is.
const personById = async (query, orgId, id) => (await query(`SELECT x.id, x.name FROM donors x WHERE x.id = ? AND x.org_id = ? AND ${HERE}`, [String(id), orgId]))[0] || null;
const payerOnFile = async (query, orgId, id) => (await query(`SELECT d.id, d.name FROM stripe_unrecorded s JOIN LATERAL (${PAYER} AND ${HERE} ORDER BY x.created_at LIMIT 1) d ON true WHERE s.id = ? AND s.org_id = ?`, [id, orgId]))[0] || null;
const answered = (run, row, status, who, giftId = null) => run(`UPDATE stripe_unrecorded SET status = ?, gift_id = ?, answered_at = NOW(), answered_by = ?, answered_by_name = ?, payer_name = NULL, payer_email = NULL
    WHERE id = ? AND org_id = ? AND status = 'open'`, [status, giftId, who.id, who.name, row.id, row.org_id]);

module.exports = { found, notAGift, removedByHand, givenBack, settled, open, OPEN_FACTS, openEverywhere, one, personById, payerOnFile, answered };
