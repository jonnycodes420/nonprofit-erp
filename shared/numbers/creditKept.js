// shared/numbers/creditKept.js · FIX-213. WHAT A SOFT CREDIT IS WORTH NOW, ONCE.
// A soft credit follows what was kept of its gift: a share is that share of what is left, a fixed amount is never more than what
// is left, and a gift given back in full credits nobody. Worked out when it is read, on the gift's own day. The credit's row keeps
// what she typed, so Undo refund and a dispute won back need no repair, and a refund recorded before FIX-213 is right at once.
// Nothing here is money: no lifetime, receipt or statement reads it. SOFT_CREDIT_RESIZE (donorSummary.js) is for a gift whose own
// amount changes; a refund never calls it.
"use strict";
const { NET_AMOUNT } = require("./refunds");
// SQL: whole cents left of gift row `g` after every refund and lost dispute on it, never below 0.
const KEPT_CENTS = (g = "g") => `GREATEST(ROUND(${NET_AMOUNT(g)} * 100), 0)::bigint`;
// SQL: whole cents soft credit `sc` on gift `g` is worth now, never below 0 and never more than was typed.
const CREDIT_CENTS = (sc = "sc", g = "g") => `GREATEST(LEAST(ROUND(${sc}.amount * 100), ROUND(${NET_AMOUNT(g)} * COALESCE(${sc}.pct, 100))), 0)::bigint`;
const CREDIT_AMOUNT = (sc = "sc", g = "g") => `ROUND(${CREDIT_CENTS(sc, g)} / 100.0, 2)`;
module.exports = { KEPT_CENTS, CREDIT_CENTS, CREDIT_AMOUNT };
