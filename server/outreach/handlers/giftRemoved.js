// server/outreach/handlers/giftRemoved.js · FIX-61. A gift Stripe took back (a full refund, a lost dispute) leaves the day's
// shared thank-you draft as it does on a delete, so no draft names, or thanks for, a gift that is gone, and the day's other
// gifts keep their thank-you. Before this the draft kept the id, and deleting its first gift answered 500.
"use strict";
const { queryTx, runTx } = require("../../../db");
require("../../donors/giftRemoved").on("thankYouDrafts", (client, { orgId, giftId }) =>
  require("../../thanks/thankPair").onGiftDelete({ query: (s, a) => queryTx(client, s, a), run: (s, a) => runTx(client, s, a) }, { orgId, giftId, who: null, snap: null }));
