// lib/cancelPlan.js · FIX-161. CANCEL THE PLAN, ONE CONFIRM AND ONE CANCEL: Recurring, the Trash and the box that erases somebody.
//
// `sub` is the plan as the screen shows it: { id, amount, interval, status, donorName }. For somebody in the Trash or erased, or
// being erased, `off` is true and `canTell` is the server's word on whether Steward will email them (planTold.whoIsTold);
// `named` is false for an erased person, who is never named.
import { apiFetch } from "../api";
import { askConfirm } from "../components/ConfirmDialog";
import { fmtFull } from "../components/shared";

// FIX-15 Part 3: "notified" only when the email provider took the message.
export const notified = (r, name) => (r && r.already ? "It was already saved, so nobody was emailed again." : r && r.donorNotified === false
  ? `The email to ${name} did not go, so tell them yourself.`
  : `${name} has been emailed.`);
// FIX-199: what this page showed goes with the press, so a gift somebody else just changed is left alone and she is told.
export const pressPlan = (sub, path, body = {}) => apiFetch(`/recurring/subs/${sub.id}/${path}`, { method: "POST", body: JSON.stringify({ ...body, seen: { status: sub.status, amount: sub.amount } }) });

const EVERY = { year: "a year", quarter: "a quarter", week: "a week" };
// Null when she kept it, else what happened, in a sentence. A refusal is thrown.
export async function cancelPlan(sub) {
  const named = sub.named !== false, tell = !sub.off || !!sub.canTell;
  const after = !sub.off ? "They won't be charged again, and they'll be notified."
    : `They won't be charged again. ${tell ? "Steward will email them that it is canceled." : named && !sub.deceased ? "Steward won't email them, so tell them yourself." : "Nobody is emailed."}`;
  const ok = await askConfirm({ title: named ? `Cancel ${sub.donorName}'s recurring gift?` : "Cancel this recurring gift?",
    body: `${sub.amount == null ? "No amount" : fmtFull(sub.amount)} ${EVERY[sub.interval] || "a month"}. ${after}`, yes: "Cancel the gift", no: "Keep it", danger: true });
  if (!ok) return null;
  const r = await pressPlan(sub, "cancel");
  return tell || r.donorNotified ? `Canceled. ${notified(r, sub.donorName)}` : "Canceled. Nobody was emailed.";
}

// The Trash row and the Erase box: `held` is the server's { plans, canTell, deceased } about one person. One press settles one plan.
// A plan only their record names is looked for in Stripe first (server/donors/cancelHeld.js).
export async function cancelHeld(person, held) {
  let plan = (held.plans || [])[0];
  if (!plan) {
    const r = await apiFetch(`/donors/${encodeURIComponent(person.id)}/find-plan`, { method: "POST", body: "{}" });
    if (!r.plan) return r.settled || "This plan just changed. Look again.";
    plan = r.plan;
  }
  return cancelPlan({ ...plan, donorName: person.name, off: true, canTell: held.canTell, deceased: held.deceased });
}
