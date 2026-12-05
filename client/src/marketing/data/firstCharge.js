// HONEST-7 item 1 · WHAT AN ORDER DOES, IN THE AGREEMENT'S WORDS.
//
// Fleet (4 to 5 Dec): "Public /pricing says the first charge is thirty days after signing ... The walk org's
// signed order ... charges $3,990 on Dec 15, 2026 for a Dec 5, 2026 signing." The Customer Agreement (AGREE-2,
// legal/customer-agreement.md §3) says "Unless your order names a different date, it is thirty days after
// signing", and that with an order the setup fee is added to the first charge and nothing is charged the day
// she signs. /pricing's steps, its FAQ and the FAQ page read these lines, so the site says what the Agreement
// says. tests/agree1-contract.test.js §4 reads them back against the Agreement's text. No prices here
// (Jonathan's rule: /pricing names none).
export const FIRST_CHARGE_RULE = "Unless your order names a different date, it is thirty days after signing.";

export const FIRST_CHARGE_STEP = `Your plan's first charge is on the date your order shows. ${FIRST_CHARGE_RULE} No contract, and Steward takes nothing from your gifts.`;

export const FIRST_CHARGE_ANSWER = `On the first-charge date shown on your order. ${FIRST_CHARGE_RULE} With an order, the one-time setup fee is added to that first charge, and nothing is charged the day you sign; on a checkout page without an order, the setup fee is charged that day. Cancel before the first charge, in two clicks, and you pay nothing.`;

export const FIRST_CHARGE_PROMISE = "The first charge on your order's date: thirty days after signing unless the order names another";
