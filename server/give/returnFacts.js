// server/give/returnFacts.js · FIX-86 item 2. What Stripe hands back with the donor: the amount in cents and how often, so
// the thank-you says both in its first frame, before it has asked anybody. Nothing about the person is in it.
// shared/giftStartWords.js firstFacts reads it.
"use strict";
const returnFacts = (cents, frequency) => Number.isInteger(cents) && cents > 0
  ? `&amt=${cents}&per=${frequency === "monthly" || frequency === "annual" ? frequency : "once"}` : "";
module.exports = { returnFacts };
