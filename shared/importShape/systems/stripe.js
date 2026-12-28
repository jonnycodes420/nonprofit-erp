// shared/importShape/systems/stripe.js · Stripe's payments export. FIX-112.
//
// The gift keeps the charge's ID the way the live connection writes it ("stripe:ch_…", shared/givingSources.js
// externalKey), so a file first and a connection later, or the other way round, is one gift. "Amount Refunded" is what
// went back (shared/giftExtras.js moneyBack): a gift with a refund on it, as the connection records it.
import { FEES } from "./words.js";

// facts about the payment, not about the person who made it
const PAYMENT = ["seller message", "tax", "converted currency", "mode", "statement descriptor", "captured", "card id", "card last4", "paymentintent id", "invoice id", "checkout session id", "transfer", "transfer group", "destination", "application fee", "application id"];
const ABOUT = { role: "ignore", reason: "about the payment itself, which Stripe keeps" };
const OTHER = { role: "ignore", reason: "the amount in another currency; Amount is the gift" };
export const SHAPES = [
  {
    key: "stripe_payments", system: "Stripe", part: "payments", adaptive: true,
    signals: ["amount refunded", "paymentintent id", "seller message", "converted amount refunded", "statement descriptor", "card brand", "customer email"],
    signature: ["amount refunded", "seller message", "paymentintent id"],
    giftKey: id => (/^(ch|py|pi)_/.test(id) ? `stripe:${id}` : id),
    paymentId: "paymentintent id",   // how Steward's own giving pages keep the payment (server/imports/knownGifts.js)
    fees: [["fee"]],
    columns: {
      ...Object.fromEntries(PAYMENT.map(h => [h, ABOUT])),
      "id": "giftId", "created (utc)": "date", "created date (utc)": "date", "created": "date", "amount": "amount", "amount refunded": "refundAmount", "refunded date (utc)": "refundDate",
      "status": "status", "customer email": "email", "card name": "name", "fee": { role: "ignore", reason: FEES }, "converted amount": OTHER, "converted amount refunded": OTHER,
    },
  },
];
