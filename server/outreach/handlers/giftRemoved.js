// server/outreach/handlers/giftRemoved.js · FIX-61, FIX-309. A gift Stripe took back (a full refund, a lost dispute) takes its
// thank-you with it, as a delete does: its step, its tasks, the journeys it started and its place in the day's shared draft,
// while the day's other gifts keep theirs. Before FIX-61 the draft kept the id, and deleting its first gift answered 500;
// before FIX-309 the step stayed, and asked somebody to thank for money that had gone back. In the removal's own transaction:
// if this fails, the gift stays and Stripe is asked to tell it again.
"use strict";
require("../../donors/giftRemoved").on("thankYous", (client, gone) => require("../../donors/giftThanks").takenBack(client, gone));
