// server/figures/giftRange.js · ATLAS-25 item 2. THE `gifts` SOURCE'S RANGE OF AMOUNTS (params min and max).
//
// Whole cents, both ends included. A gift in a range is a counted gift (shared/numbers/giftCount.js COUNTED) at its own
// amount: a refund row is not a gift of any amount, and a gift refunded in full is no longer one.
"use strict";
const CENTS = /^\d{1,12}$/;
const of = p => ({ min: CENTS.test(String(p.min || "")) ? String(p.min) : null, max: CENTS.test(String(p.max || "")) ? String(p.max) : null });

function sql(p, args) {
  const r = of(p);
  if (!r.min && !r.max) return "";
  let w = ` AND ${require("../../shared/numbers/giftCount").COUNTED("g")}`;
  if (r.min) { w += " AND ROUND(g.amount * 100) >= ?::bigint"; args.push(r.min); }
  if (r.max) { w += " AND ROUND(g.amount * 100) <= ?::bigint"; args.push(r.max); }
  return w;
}

function words(p) {
  const r = of(p), usd = c => require("../money/cents").formatCentsPlain(Number(c));
  if (!r.min && !r.max) return "";
  const said = r.min && r.max ? (r.min === r.max ? `exactly ${usd(r.min)}` : `${usd(r.min)} to ${usd(r.max)}`) : r.min ? `${usd(r.min)} or more` : `${usd(r.max)} or less`;
  return `, each a gift of ${said} (a refund is not a gift, and a gift refunded in full is not counted)`;
}

module.exports = { sql, words };
