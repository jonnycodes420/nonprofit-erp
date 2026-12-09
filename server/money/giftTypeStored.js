// server/money/giftTypeStored.js · MONEY-3 item 3. A CARD GIFT IS NOT TYPED CASH.
//
// Fleet (8 to 9 Dec, W76): "Type 'Cash' but Method 'Card'". recordGift stored `type: "cash"` (every door's default, and
// what the Stripe webhook and the register pass) beside `payment_method: "Card"`, so Gift History, the gift detail and
// the export said a card gift was cash. A gift's type is what was given; for money paid by card that is "card"
// (giftWords.js reads it as "Card"). Only the default word gives way: a type someone chose (check, stock, in-kind, a
// pledge payment) is kept, and a gift with no card method keeps "cash".
"use strict";

const CARD_METHOD = /^(card|credit card|debit card|credit_card)$/i;

// The type recordGift stores for a gift given as `type` and paid by `paymentMethod`.
function storedGiftType(type, paymentMethod) {
  const t = type == null || String(type).trim() === "" ? "cash" : type;
  if (String(t).trim().toLowerCase() === "cash" && CARD_METHOD.test(String(paymentMethod || "").trim())) return "card";
  return t;
}

module.exports = { storedGiftType, CARD_METHOD };
