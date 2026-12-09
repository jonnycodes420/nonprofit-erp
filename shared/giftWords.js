// shared/giftWords.js — FEEL-1 item 4. Words, not code.
//
// A gift's type, a sequence's trigger and a fund are stored as keys and ids.
// What a person reads is a label: "Pledge payment", never "Pledge_payment"
// (CSS capitalize on the raw key); "First gift", never "first_gift"; and a gift
// with no fund is "Unrestricted (no fund)" on every surface, where it used to
// be "No fund", "No fund named", "(no fund)" or "General" depending on the
// screen (RecurringGiving called it "General", which read as the General
// Operating fund).

const GIFT_TYPES = {
  cash: "Cash", check: "Check", cheque: "Cheque", credit_card: "Credit card", card: "Card",
  stock: "Stock", securities: "Securities", in_kind: "In-kind", matching: "Matching gift",
  pledge_payment: "Pledge payment", pledge: "Pledge", recurring: "Recurring gift", online: "Online",
  wire: "Wire transfer", ach: "Bank transfer (ACH)", daf: "Donor-advised fund", grant: "Grant",
  ira: "IRA distribution", qcd: "IRA distribution", payroll: "Payroll giving", other: "Other",
  auction: "Auction purchase",   // ASKS-1: paid at an auction; the gift is what was paid over the value
};

// "pledge_payment" → "Pledge payment"; an unknown key reads as words, first letter up.
export function giftTypeLabel(type) {
  const k = String(type == null || type === "" ? "cash" : type).trim();
  const known = GIFT_TYPES[k.toLowerCase()];
  if (known) return known;
  const words = k.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Cash";
}

// HONEST-10 item 6 (fleet: Gift History's "Type" column mixed payment type and frequency: "Cash", "One-time" and
// "Pledge payment" side by side). A gift's type key held either what was given (cash, check, stock) or how often (a
// form wrote "one-time", a pledge "pledge payment"), never both. Two columns, two words:
//   giftKindLabel — what was given; a type key that only says how often names no kind ("Not recorded");
//   giftFrequencyLabel — how often: from a monthly plan (card or offline), a pledge payment, or one-time.
const FREQUENCY_KEYS = new Set(["one-time", "one_time", "onetime", "once", "recurring", "monthly", "pledge payment", "pledge_payment", "pledge"]);
export const KIND_NOT_RECORDED = "Not recorded";
export function giftKindLabel(type) {
  const k = String(type == null ? "" : type).trim().toLowerCase();
  if (k && FREQUENCY_KEYS.has(k)) return KIND_NOT_RECORDED;
  return giftTypeLabel(type);
}
export function giftFrequencyLabel(g = {}) {
  const k = String(g.type == null ? "" : g.type).trim().toLowerCase();
  if (g.recurring_subscription_id || g.offline_plan_id || k === "recurring" || k === "monthly") return "Recurring";
  if (g.pledge_id || k === "pledge payment" || k === "pledge_payment" || k === "pledge") return "Pledge payment";
  return "One-time";
}

// A sequence's trigger key, as she would say it (the builder's list has its
// own longer labels; this is for every key, including ones it no longer offers).
const TRIGGERS = {
  first_gift: "First gift", new_donor: "First gift", first_recurring: "First recurring gift",
  added_volunteer: "Added as a volunteer", manual: "Started by hand",
  lapsed: "Lapsed", lapsed_90: "Lapsed", lapsed_180: "Lapsed", lapsed_365: "Lapsed",
  lapsing: "Lapsing", major_gift: "Major gift", upgrade: "Gave more", anniversary: "Giving anniversary",
  // SENDS-1 (W-1107-Fundraising-21): Steward's own sequences read as what starts them, not "Milestone".
  milestone: "A giving milestone or anniversary", at_risk: "At risk of lapsing",
};
export function triggerLabel(key) {
  const k = String(key || "").trim();
  if (!k) return "No trigger";
  if (TRIGGERS[k.toLowerCase()]) return TRIGGERS[k.toLowerCase()];
  const words = k.replace(/[_-]+/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const NO_FUND_LABEL = "Unrestricted (no fund)";
// TRUTH-4: a $0 row, listed in history, never counted (shared/numbers/giftCount.js).
// TRUTH-5 (W-1107-Donors-21X): and it is never a last gift, so the header beside it names another.
export const ZERO_GIFT_LABEL = "$0, not counted, not a last gift";
// The fund's one name: its own, or the no-fund label. Never a second spelling.
export function fundLabel(name) {
  const s = name == null ? "" : String(name).trim();
  return s || NO_FUND_LABEL;
}

// FLOWS-15 item 4 (W-1116-Finance-28): one fund, one name. The gift form said "Scholarship Fund
// (restricted)", Reports and Finance "Scholarship Fund", and the profile "Scholarship". Every surface
// names a fund with fundDisplayName (a fund row, or its name), and the restriction is never part of
// the name: where it shows, it is the one badge, FUND_RESTRICTED_BADGE (client FundName.jsx).
export const FUND_RESTRICTED_BADGE = "Restricted";
export function fundDisplayName(fund) {
  if (fund && typeof fund === "object") return fundLabel(fund.name != null ? fund.name : fund.fundName != null ? fund.fundName : fund.fund_name);
  return fundLabel(fund);
}

// A receipt is for money given: a $0 (or refund) row has nothing to receipt.
export function receiptOffered(gift) {
  const a = Number(gift && gift.amount);
  return Number.isFinite(a) && a > 0;
}

// User copy never carries a build's own note about where a thing came from.
const INTERNAL_NOTES = [/\s*\(Was the Workflows recipe of the same kind\.?\)/gi];
export function withoutInternalNotes(text) {
  if (text == null) return text;
  let s = String(text);
  for (const re of INTERNAL_NOTES) s = s.replace(re, "");
  return s.trim();
}

export { eventStoryParts, eventStoryText } from "./eventWords.js";   // the event sentence lives in eventWords.js
