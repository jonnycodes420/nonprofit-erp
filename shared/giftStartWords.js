// shared/giftStartWords.js — WALKB-1 item 2. THE EMAIL STEP SAYS WHAT HAPPENS.
//
// Step 2 said "Your email is saved when you continue", and Muse's Walk B read
// that as "I am now a contact". No contact is made: continuing writes one row
// to the "gifts started, not finished" list (gift_starts, PARITY-4), keyed by
// the page's own token, and a person only joins the org's records when a gift
// goes through recordGift. A public, unauthenticated form must not be able to
// write person records, so the sentence moved to the code, not the other way.
//
// One sentence, read by both of Steward's forms (the three-step form and the
// one-page form), so the two cannot promise different things.
//
// MONEY-3 item 4 · THE PAGE PROMISES ONLY WHAT WILL HAPPEN. Fleet: "Form text:
// 'Your receipt goes here.' Confirmation pages said 'A receipt will be sent to
// your email.' Settings Tax Receipts reads 'Off'." Whether a receipt is coming is
// decided once, on the server (`org.receiptsEmailed` in the public page payload:
// receipts on in Settings AND the receipt mail gate open, coverFeePayload in
// server/boot/helpers-4.js). Every sentence on the form and the thank-you that
// mentions a receipt reads `receiptPromised(org)`, one-time and monthly alike:
// a card processor's own payment email is not a receipt from the organization.
export function receiptPromised(org) {
  return !!(org && org.receiptsEmailed === true);
}

export function emailStepSentence(orgName, { receipts = false } = {}) {
  const org = String(orgName || "").trim() || "this organization";
  return `${receipts ? "Your receipt goes here. " : ""}If you stop before paying, ${org} sees that a gift was started from this address and may write once to check. You join their records only when a gift goes through.`;
}

// The email step's refusal when the address is not an address.
export function emailNeededSentence({ receipts = false } = {}) {
  return receipts ? "Please give an email we can send your receipt to." : "Please give an email address.";
}

// The thank-you screen's fallback line under "Your gift has been received". With the org's receipts off, a one-time
// card gift still gets Stripe's own payment receipt (checkout sets receipt_email; SWEEP-6), said as Stripe's, never
// as the organization's or Steward's. A monthly checkout has no Stripe receipt, so it says nothing.
// HONEST-12 item 2: Stripe's own receipt is named only when Stripe says it will send one (server/give/stripeReceipt.js,
// read by the confirmation): a test-mode payment, or a checkout Stripe could not be asked about, says nothing.
export const STRIPE_RECEIPT_SENTENCE = "Stripe will email you a receipt for the payment.";
export function thanksFallbackSentence({ receipts = false, stripeReceipt = false } = {}) {
  const line = receipts ? "A receipt will be sent to your email. " : stripeReceipt ? STRIPE_RECEIPT_SENTENCE + " " : "";
  return `${line}Thank you for your generosity, it makes a real difference.`;
}

// FIX-74 item 6 · WHAT A DONOR SEES AFTER GIVING, SAID ONCE. The thank-you's facts, in one order, for every look and
// for a monthly gift alike (client/src/pages/GiftConfirmation.jsx draws them; nothing else does): the amount, the
// fund, the receipt number (or the gift's own reference before a receipt is issued) and, for a monthly or yearly
// gift, the next charge. `c` is the confirmation's answer (server/give/confirmation.js). A fact it does not know is
// left out, never guessed.
const LONG_DATE = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
// FIX-86 item 2 · WHAT THE THANK-YOU KNOWS BEFORE STRIPE ANSWERS. Fleet: on 3 of 4 monthly gifts the first screen said only
// "Thank you!". Stripe sends the donor back with the amount and how often (`amt` in cents, `per`; server/give/returnFacts.js),
// so the first frame says both. What isn't known yet is said to be coming, and after half a minute who can confirm it.
export function firstFacts(params) {
  const amt = String(params.get("amt") || ""), per = String(params.get("per") || "");
  return /^[1-9]\d{0,8}$/.test(amt) ? { cents: Number(amt), per: per === "monthly" || per === "annual" ? per : "once" } : null;
}
export function comingFacts({ first, orgName, late = false, receipts = false }) {
  const often = { monthly: "monthly ", annual: "yearly " }[first && first.per] || "", again = !!often;
  const amountWords = first ? (first.cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" }) : null;
  const gift = `Your ${often}gift${amountWords ? ` of ${amountWords}` : ""} to ${orgName}`;
  const what = again ? "Your reference and the date of your next charge" : "Your reference";
  return { orgName, amountWords, often: first ? (again ? (first.per === "annual" ? "Yearly" : "Monthly") : "Once") : null,
    sentence: late ? `${gift} went through.` : `${gift} is going through.`,
    note: late ? `${what} ${again ? "are" : "is"} taking longer than usual to arrive. ${receipts ? `The email with your receipt, or ${orgName},` : orgName} can confirm ${again ? "them" : "it"}.`
      : `${what} ${again ? "are" : "is"} on the way. This page fills ${again ? "them" : "it"} in when Stripe confirms.` };
}
export function giftFactRows(c) {
  if (!c) return [];
  const rows = [];
  if (c.amountWords) rows.push({ key: "amount", label: "Amount", value: c.amountWords });
  if (c.often) rows.push({ key: "often", label: "How often", value: c.often });
  if (c.fund) rows.push({ key: "fund", label: "Fund", value: c.fund });
  if (c.reference) rows.push({ key: "receipt", label: c.referenceKind === "receipt" ? "Receipt number" : "Your reference", value: c.reference });
  if (c.monthly && /^\d{4}-\d{2}-\d{2}$/.test(String(c.nextCharge || ""))) rows.push({ key: "next", label: "Next charge", value: LONG_DATE.format(new Date(c.nextCharge + "T00:00:00Z")) });
  return rows;
}
