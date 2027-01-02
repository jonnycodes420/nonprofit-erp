// server/donors/cancelHeld.js · FIX-161. WHAT CANCEL THE PLAN NEEDS, in the Trash and in the box that erases somebody.
//
// The cancel itself is Recurring's own (POST /recurring/subs/:id/cancel). This says which plans there are, whether Steward will
// email the person (planTold.whoIsTold, the rule Recurring's confirm reads), and finds a plan only their record names.
"use strict";
const { query } = require("../../db");
const TOLD = require("../core/planTold");
const { shown } = require("./trashHolds");

// `held`: Map of person's id → { plans } (trashHolds). Answers a Map of id → { plans, canTell, deceased }.
async function forCancel(orgId, held, mailDecision) {
  if (!held.size) return new Map();
  const people = await query(`SELECT id, id AS donor_id, email AS donor_email, (deleted_at IS NOT NULL) AS in_trash, (erased_at IS NOT NULL) AS erased, auto_email_never, deceased, email_unreachable, is_sample
                                FROM donors WHERE org_id = ? AND id = ANY(?::text[])`, [orgId, [...held.keys()]]);
  const told = await TOLD.whoIsTold(orgId, people, mailDecision);
  return new Map(people.map(d => [d.id, { plans: held.get(d.id).plans.map(shown), canTell: told.has(d.id), deceased: d.deceased === true }]));
}

const SAYS = {
  ended: "This plan has already ended in Stripe, so there is nothing to cancel. The card won't be charged again.",
  silent: "Stripe didn't answer, so nothing was canceled. Try again in a few minutes.",
  missing: "Stripe has no plan like this one, so nothing was canceled. Restore them to look at their record.",
  elsewhere: "This plan just came back on Recurring, on somebody who is on file. Cancel it there.",
  off: "Payments aren't connected right now, so nothing was canceled.",
};
// { plan } to ask about, { settled } when there is nothing left to cancel, or { refused, status }.
async function find(orgId, donor, { stripe, who }) {
  const [org] = await query("SELECT stripe_account_id AS a FROM orgs WHERE id = ?", [orgId]);
  if (!stripe || !org || !org.a) return { refused: SAYS.off, status: 503 };
  const r = await require("../core/planBack").findNow({ orgId, account: org.a, donor, stripe, who });
  if (r.plan) return { plan: shown(r.plan) };
  if (r.ended) return { settled: SAYS.ended };
  return { refused: SAYS[r.why], status: r.why === "silent" ? 502 : 409 };
}

module.exports = { forCancel, find };
