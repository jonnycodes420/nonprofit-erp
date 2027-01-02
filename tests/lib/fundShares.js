// tests/lib/fundShares.js · FIX-227. WHICH FUNDS A GIFT'S MONEY IS ON, WORKED OUT BY HAND.
//
// For the checks that hold a screen to the tables: nothing here is read from shared/numbers/fundLines.js, which is what they check.
// A split gift's money is shared as its lines were typed. A refund of it is shared the same way: what each fund has given back of
// everything refunded so far, less what it had given back before this one. A gift on one fund has no shares (null).
"use strict";
const cents = v => Math.round(Number(v || 0) * 100);

// `total` cents over the lines, largest first; the last one takes what is left.
function shareOut(total, lines) {
  const all = lines.reduce((n, l) => n + cents(l.amount), 0), out = {};
  let left = total;
  lines.forEach((l, i) => { const c = i === lines.length - 1 ? left : Math.round((total * cents(l.amount)) / all); out[l.fund_id] = c; left -= c; });
  return out;
}

// Every split gift of an organization and every refund of one: (gift id, cents of its row) → { fund id: cents }, or null.
async function fundShares(q, orgId) {
  const lines = new Map(), refunds = new Map(), of = new Map();
  for (const l of await q("SELECT gift_id, fund_id, amount FROM gift_fund_lines WHERE org_id = $1", [orgId])) (lines.get(l.gift_id) || lines.set(l.gift_id, []).get(l.gift_id)).push(l);
  for (const ls of lines.values()) ls.sort((a, b) => cents(b.amount) - cents(a.amount) || (a.fund_id < b.fund_id ? -1 : 1));
  for (const r of await q("SELECT id, refund_of, amount FROM gifts WHERE org_id = $1 AND refund_of IS NOT NULL ORDER BY created_at, id", [orgId])) {
    of.set(r.id, r.refund_of); (refunds.get(r.refund_of) || refunds.set(r.refund_of, []).get(r.refund_of)).push(r);
  }
  return (giftId, rowCents) => {
    const gift = of.get(giftId) || giftId, ls = lines.get(gift);
    if (!ls) return null;
    if (gift === giftId) return shareOut(rowCents, ls);
    const earlier = refunds.get(gift).slice(0, refunds.get(gift).findIndex(r => r.id === giftId)), before = -earlier.reduce((n, r) => n + cents(r.amount), 0);
    const a = shareOut(before, ls), b = shareOut(before + Math.abs(rowCents), ls), sign = rowCents < 0 ? -1 : 1;
    return Object.fromEntries(Object.keys(b).map(f => [f, sign * (b[f] - a[f])]));
  };
}

module.exports = { fundShares, shareOut };
