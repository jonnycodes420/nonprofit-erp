// shared/giftMethods.js · GIFTS-3. HOW THE MONEY CAME IN, ONE LIST.
//
// Every place a payment method is chosen (the gift form, Record a gift, a
// logged conversation, a deposit line) offers this list, and every place one is
// shown (the gift row, a receipt, the deposit sheet, an export) reads it through
// methodLabel, so "ACH", "ach / bank transfer" and "EFT" are one method with one
// name, and a method nobody gave reads "Not set".
//
// A blank method is stored as nothing (NULL). Older rows say "Needs you", the
// word recordGift used for a blank before GIFTS-3; they read "Not set" too.

export const ACH = "Bank transfer (ACH)";
export const NOT_SET = "Not set";
export const GIFT_METHODS = ["Check", "Cash", "Card", ACH, "Wire", "Stock", "DAF", "Online", "Other"];

export const DAF_WORDS = /^(daf|donor-advised fund|daf grant)$/i;   // FIX-108: read in SQL by shared/numbers/finishedGifts.js

const SAME_AS = [
  [/^(ach|eft|e-?check|bank( transfer| draft)?|direct (debit|deposit)|ach ?\/ ?bank transfer|bank transfer \(ach\)|wire\/ach)$/i, ACH],
  [/^(cheque|check)$/i, "Check"],
  [/^(cash)$/i, "Cash"],
  [/^(card|credit card|credit_card|debit card|credit\/debit card)$/i, "Card"],
  [/^(wire|wire transfer)$/i, "Wire"],
  [/^(stock|securities)$/i, "Stock"],
  [DAF_WORDS, "DAF"],
  [/^(online)$/i, "Online"],
  [/^(other)$/i, "Other"],
];
const BLANK = /^(|needs you|unknown|not set|none|n\/a)$/i;

// The stored value, or null when nobody said.
export function methodValue(v) {
  const t = String(v == null ? "" : v).trim();
  if (BLANK.test(t)) return null;
  for (const [re, name] of SAME_AS) if (re.test(t)) return name;
  return t.slice(0, 60);
}

// What a person reads: the method's one name, or "Not set".
export function methodLabel(v) {
  return methodValue(v) || NOT_SET;
}

// The choices for a select: the list, plus a stored value the list does not
// have (an imported "Venmo"), so editing a gift never silently changes it.
export function methodChoices(current) {
  const v = methodValue(current);
  return v && !GIFT_METHODS.includes(v) ? [v, ...GIFT_METHODS] : GIFT_METHODS;
}

// FIX-130 · A CHECK IS NEVER CALLED CASH: THE METHOD DECIDES THE TYPE. A gift's Type column holds either what was given
// (stock, in-kind, a matching gift) or, for money, the way it was paid. Every door's default type is "cash", so a check
// read Type "Cash" beside Method "Check". One rule, read by every door that saves or edits a gift
// (server/money/giftTypeStored.js), by the gift form, and by the repair of older gifts:
//   a type that is itself a way of paying gives way to the method, when the method names one;
//   any other type (stock, in-kind, matching, pledge payment, refund, auction, one-time, a word Steward doesn't know) is kept.
// Stock and Other name no way of paying money, so they leave the type alone.
const TYPE_OF_METHOD = { Check: "check", Cash: "cash", Card: "card", [ACH]: "ach", Wire: "wire", DAF: "daf", Online: "online" };

// "Credit card" → "card"; null when the word is not a way of paying.
export function typeOfMethod(v) {
  const m = methodValue(v);
  return (m && Object.hasOwn(TYPE_OF_METHOD, m) && TYPE_OF_METHOD[m]) || null;
}

// The type of a gift given as `type` and paid by `method`; a gift with no type is "cash".
export function giftTypeFor(type, method) {
  const t = type == null || String(type).trim() === "" ? "cash" : type;
  return (typeOfMethod(t) && typeOfMethod(method)) || t;
}
