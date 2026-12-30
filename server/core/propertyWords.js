// server/core/propertyWords.js · FIX-301. WHAT A GIFT OF PROPERTY IS CALLED IN A SENTENCE, FOR ANY DRAFT THAT NAMES A GIFT.
//
// A gift of stock or goods is described, never valued (docs/decisions/receipts-and-tax.md). The receipts hold the words
// (server/receipts/receiptParts.js) and register them here, so a thank-you draft says what the receipt says.
//
//   PROPERTY(g)    SQL: gift row `g`'s own description as json, or null when it is money
//   named(json)    "40 shares of ACME", "property (A used canoe)"; "stock" or "property" with no description; null for money
//   ofGifts(query, orgId, ids)  Map id -> { given, all, part } for the gifts that are property (or the return of one), for a printed
//                  letter: `given` is "" when nobody has described it; `all` went back (the statement's rule), or only `part`
//   PAID_IN_IT(g)  SQL: a payment on gift row `g`'s pledge is property, so the pledge's own figure would say what it counted for
//   giftOf(words)  "gift of $50", "gifts of $50 and 40 shares of ACME", or "gift" for goods nobody has described
"use strict";
const { IS_PROPERTY } = require("../money/creditTypes");
const { NET_AMOUNT: NET } = require("../../shared/numbers/refunds");

let words = null;
const register = f => { words = f; };   // { named, given }
const known = () => { if (!words) require("../boot/signalReaders"); return words; };
const PROPERTY = (g = "g") => `CASE WHEN ${IS_PROPERTY(g)} THEN json_build_object('type', ${g}.type, 'notes', ${g}.notes, 'property_description', ${g}.property_description, 'stock_shares', ${g}.stock_shares, 'stock_ticker', ${g}.stock_ticker) END`;
const PAID_IN_IT = (g = "g") => `EXISTS (SELECT 1 FROM gifts pg WHERE pg.org_id = ${g}.org_id AND pg.pledge_id = ${g}.pledge_id AND ${IS_PROPERTY("pg")})`;
const giftOf = words => (words.length > 1 ? `gifts of ${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : words[0] === "property" ? "gift" : `gift of ${words[0]}`);
const named = row => (row ? known().named(row) : null);
async function ofGifts(query, orgId, ids) {
  const rows = !ids.length ? [] : await query(
    `SELECT g.id, ${PROPERTY("g")} AS property, ${NET("g")} <= 0 AS gone, ${NET("g")} < g.amount AS some
       FROM gifts g LEFT JOIN gifts p ON p.org_id = g.org_id AND p.id = g.refund_of
      WHERE g.org_id = ? AND g.id = ANY(?::text[]) AND (${IS_PROPERTY("g")} OR ${IS_PROPERTY("p")})`, [orgId, ids]);
  return new Map(rows.map(r => [r.id, { given: r.property ? known().given(r.property) : "", all: r.gone, part: r.some && !r.gone }]));
}

module.exports = { register, PROPERTY, PAID_IN_IT, giftOf, named, ofGifts };
