// shared/giftPicks.js · FIX-289, part 2. THE GIFT A LINK OPENS THE FORM AT.
//
// A "finish your gift" link carries what the donor had picked: `amount` (dollars, before any card fee), `frequency`
// (once, monthly or annual) and `fund`. Never who they are. `picksQuery` writes it (server/give/finishLink.js) and `readPicks`
// reads it, for all three giving forms, so the two can't differ. It only fills choices in: the donor presses Give,
// and the server prices the gift as it always does.
import AMOUNT from "./numbers/typedAmount.js";   // MONEY-1: the one amount reader, the part a giving page already downloads

const OFTEN = { once: "once", "one-time": "once", monthly: "monthly", annual: "annual" };
const MAX_CENTS = 1000000000;   // ten million dollars, the most an unfinished gift is saved at

// The amount goes only with how often: $40 once is not $40 a month.
export function picksQuery({ cents, frequency, fundId } = {}) {
  const often = OFTEN[frequency], parts = [];
  if (often && Number.isInteger(cents) && cents >= 100 && cents < MAX_CENTS) parts.push("amount=" + (cents % 100 ? (cents / 100).toFixed(2) : cents / 100));
  if (often) parts.push("frequency=" + often);
  if (fundId) parts.push("fund=" + encodeURIComponent(fundId));
  return parts.length ? "?" + parts.join("&") : "";
}

// What a link asks for, or null. A reconnect link has its own reader (Donate.jsx), and a ticket, a membership or a one-tap
// link is priced by the server alone.
export function readPicks(params) {
  if (["reconnect", "event", "membership", "memberships", "express"].some(k => params.has(k))) return null;
  const often = OFTEN[params.get("frequency")] || null, amount = String(params.get("amount") || "");
  const cents = often && /^\d{1,8}(\.\d{2})?$/.test(amount) ? AMOUNT.readTyped(amount).cents : 0;
  const fundId = params.get("fund") || null;
  return often || fundId ? { frequency: often, cents: cents >= 100 && cents < MAX_CENTS ? cents : null, fundId } : null;
}

// What of it this form offers. Anything it doesn't stays the form's own choice, and so does the amount when its "how often"
// isn't offered. `amountsCents`: the form's buttons for that "how often"; an amount that isn't one goes in the box.
export function picksFor(picks, { frequencies = [], amountsCents = [], allowOther = true, fundIds = [] } = {}) {
  if (!picks) return {};
  const out = {};
  if (picks.fundId && fundIds.includes(picks.fundId)) out.fundId = picks.fundId;
  if (!picks.frequency || !frequencies.includes(picks.frequency)) return out;
  out.frequency = picks.frequency;
  if (picks.cents && amountsCents.includes(picks.cents)) out.cents = picks.cents;
  else if (picks.cents && allowOther) out.typed = picks.cents % 100 ? (picks.cents / 100).toFixed(2) : String(picks.cents / 100);
  return out;
}
