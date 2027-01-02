// shared/numbers/sameGifts.js · ATLAS-24 item 5, FIX-63 item 4. WHICH GIFTS TWO RECORDS BEING MERGED BOTH HOLD.
//
// Jarvis (13 to 14 Dec): "The merge dialog promises $5,372.40 by doubling two identical $2,686.20 Ledger gifts."
// The fleet (17 Dec): "Merging keeps every gift … and the director must delete the extra by hand."
//
// THE ONE RULE, read by the compare screen, the merge and the merges nobody opens a pair for:
//   SAME MONEY   the same payment id; or the same day, amount, fund and source, unless each carries a payment id
//                of its own (two payments of one amount on one day are two gifts).
//   ALIKE        the same day and amount only (another fund, or another source). Named, and both are kept unless
//                she says otherwise.
// Which copy stays: the one with a receipt, a refund, a pledge, a payment id or a thank-you on it. A copy with a
// receipt, a refund, a pledge or an auction item is never the one removed, nor one the person merging may not delete (SECURE-1).
"use strict";
const { GIFT } = require("./money");
const { DUE } = require("./scheduled");
const { IN_IMPORT } = require("./lifetime");
const { storedCentsOr0 } = require("../../server/money/cents");

const { THANKED } = require("./thanks");
// Every payment id gift `g` carries, as one text[].
const IDS = g => `ARRAY_REMOVE(ARRAY[${g}.external_id, ${g}.stripe_payment_id] || ARRAY(SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(${g}.also_external_ids) = 'array' THEN ${g}.also_external_ids ELSE '[]'::jsonb END)), NULL)`;
const SOURCE = g => `COALESCE(${g}.giving_source_id, CASE WHEN ${g}.stripe_payment_id IS NOT NULL THEN 'stripe' ELSE '' END)`;
const DAY = g => `LEFT(${g}.date::text, 10)`;
const ONE_ID = (a, b) => `(${a}.external_id = ${b}.external_id OR ${a}.stripe_payment_id = ${b}.stripe_payment_id OR ${IDS(a)} && ${IDS(b)})`;
const ALIKE = (a, b) => `(${DAY(a)} = ${DAY(b)} AND ${a}.amount = ${b}.amount)`;
const SAME_MONEY = (a, b) => `COALESCE(${ONE_ID(a, b)} OR (${ALIKE(a, b)} AND ${a}.fund_id IS NOT DISTINCT FROM ${b}.fund_id AND ${SOURCE(a)} = ${SOURCE(b)}
    AND NOT (cardinality(${IDS(a)}) > 0 AND cardinality(${IDS(b)}) > 0)), false)`;

const side = g => `json_build_object('id', ${g}.id, 'donorId', ${g}.donor_id, 'amount', ${g}.amount, 'date', ${DAY(g)}, 'createdBy', ${g}.created_by, 'createdByName', ${g}.created_by_name,
    'fund', (SELECT f.name FROM fin_funds f WHERE f.id = ${g}.fund_id AND f.org_id = ${g}.org_id),
    'sourceId', ${g}.giving_source_id, 'stripe', ${g}.stripe_payment_id IS NOT NULL, 'file', ${g}.import_id IS NOT NULL,
    'paymentId', cardinality(${IDS(g)}) > 0, 'pledge', ${g}.pledge_id IS NOT NULL, 'thanked', ${THANKED(g)},
    'counts', ${DUE(g)}, 'inside', ${IN_IMPORT(g)}, 'oldTotal', (SELECT COALESCE(p.imported_total, 0) FROM donors p WHERE p.id = ${g}.donor_id AND p.org_id = ${g}.org_id),
    'refund', EXISTS (SELECT 1 FROM gifts rf WHERE rf.refund_of = ${g}.id AND rf.org_id = ${g}.org_id))`;

const stays = (g, by) => g.receipt ? "has a tax receipt" : g.refund ? "has a refund against it" : g.pledge ? "pays a pledge" : g.auction ? "paid for an auction item"
  : !(by && (by.admin || (g.createdBy && g.createdBy === by.id))) ? "not yours" : null;
const whyBoth = ([p, q]) => p.stays === "not yours" || q.stays === "not yours" ? "Only the person who entered a gift, or an administrator, can remove it, so both stay."
  : p.stays === q.stays ? `Each one ${p.stays}, so both stay.` : `One ${p.stays} and the other ${q.stays}, so both stay.`;
const weight = g => (g.receipt ? 32 : 0) + (g.refund ? 16 : 0) + (g.pledge ? 8 : 0) + (g.paymentId ? 4 : 0) + (g.thanked ? 2 : 0);

// FIX-236 · WHAT LIFETIME DROPS BY WHEN A COPY GOES (each gift's `takes`, in cents). Each copy is in its own person's Lifetime,
// as a row or inside their old total (lifetime.js IN_IMPORT), so the two Lifetimes hold one gift twice and the merged person's
// must hold it once, whichever copy goes. An old total holds only what fits in it: a $5,000 gift dated inside the days of a $100
// total was never in it, so nothing comes off and the other copy's $5,000 stays. Each copy inside uses up that much of the
// total, pair by pair. A scheduled gift is not money yet, so it takes nothing.
function lifetimeDrops(pairs) {
  const left = new Map();   // person -> cents of their old total not yet used up
  for (const pair of pairs) {
    for (const g of pair) {
      if (!left.has(g.donorId)) left.set(g.donorId, storedCentsOr0(g.oldTotal));
      g.held = g.counts && (!g.inside || left.get(g.donorId) >= g.cents);
      if (g.held && g.inside) left.set(g.donorId, left.get(g.donorId) - g.cents);
    }
    const twice = pair.every(g => g.held), listed = pair.filter(g => !g.inside);
    // One copy inside and one listed: the listed one's cents, whichever goes. The old system's own figure stands.
    for (const g of pair) g.takes = !twice ? 0 : listed.length === 1 ? listed[0].cents : g.cents;
  }
}

// The gifts records `a` and `b` both hold: [{ cents, date, same, removeId, mayGo, why, gifts: [onA, onB] }], each gift in one
// pair only. `removeId` is the copy that goes if it is one gift (null: neither may go, and `why` says so); `mayGo` every
// copy this person may take off; `removeCents` what Lifetime drops by (lifetimeDrops, above).
// `about` and `sourceNames` are what Money knows of them (server/donors/mergeParts.js). `by`: { id, admin } of the person merging. Between two copies that weigh the same, the one not on `keptId` goes.
// The order is the same whichever record is `a`, so "Keep the other record instead" never changes the pairs or what each takes off (FIX-236).
async function sameGifts(query, orgId, a, b, { by = null, keptId = a, about, sourceNames } = {}) {
  if (!a || !b || a === b) return [];
  const rows = await query(
    `SELECT ${side("ga")} AS x, ${side("gb")} AS y, ${SAME_MONEY("ga", "gb")} AS same
       FROM gifts ga JOIN gifts gb ON gb.org_id = ga.org_id AND gb.donor_id = ? AND ${GIFT("gb")} AND (${ALIKE("ga", "gb")} OR ${ONE_ID("ga", "gb")})
      WHERE ga.org_id = ? AND ga.donor_id = ? AND ${GIFT("ga")}
      ORDER BY 3 DESC, LEAST(${DAY("ga")}, ${DAY("gb")}), GREATEST(ga.amount, gb.amount) DESC, LEAST(ga.id, gb.id), GREATEST(ga.id, gb.id)`, [b, orgId, a]);
  if (!rows.length) return [];
  const facts = await about(query, orgId, [...new Set(rows.flatMap(r => [r.x.id, r.y.id]))]);
  const names = rows.some(r => r.x.sourceId || r.y.sourceId) ? await sourceNames(query, orgId) : {};
  const used = new Set(), out = [], found = [];
  for (const r of rows) {
    if (used.has(r.x.id) || used.has(r.y.id)) continue;
    used.add(r.x.id).add(r.y.id);
    const pair = [r.x, r.y].map(x => ({ ...x, ...facts[x.id], source: names[x.sourceId] || null })).map(g => ({ ...g, cents: storedCentsOr0(g.amount), stays: stays(g, by) }));
    found.push({ pair, same: r.same === true });
  }
  lifetimeDrops(found.map(f => f.pair));
  for (const { pair, same } of found) {
    const free = pair.filter(g => !g.stays).sort((p, q) => weight(p) - weight(q) || Number(p.donorId === keptId) - Number(q.donorId === keptId));
    const goes = free[0] || null;
    out.push({ cents: pair[0].cents, date: pair[0].date, same, removeId: goes ? goes.id : null,
      removeCents: goes ? goes.takes : 0, mayGo: free.map(g => g.id), why: goes ? null : whyBoth(pair),
      gifts: pair.map(g => ({ id: g.id, donorId: g.donorId, cents: g.cents, counts: g.counts, takes: g.takes, date: g.date, fund: g.fund || null, from: cameFrom(g) })) });
  }
  return out;
}
const cameFrom = g => g.source ? `from ${g.source}` : g.stripe ? "from your giving pages" : g.file ? "from a file you imported"
  : g.createdByName && !/^system:/.test(String(g.createdBy || "")) ? `entered by ${g.createdByName}` : "entered by hand";

// Of many pairs [[a, b]], the ones that hold the same money: a Set of "a|b". One statement.
async function pairsWithSameMoney(query, orgId, pairs) {
  if (!pairs.length) return new Set();
  const rows = await query(
    `SELECT DISTINCT p.a, p.b FROM unnest(?::text[], ?::text[]) AS p(a, b)
       JOIN gifts ga ON ga.org_id = ? AND ga.donor_id = p.a AND ${GIFT("ga")}
       JOIN gifts gb ON gb.org_id = ga.org_id AND gb.donor_id = p.b AND ${GIFT("gb")} AND ${SAME_MONEY("ga", "gb")}`,
    [pairs.map(p => p[0]), pairs.map(p => p[1]), orgId]);
  return new Set(rows.map(r => `${r.a}|${r.b}`));
}

// What Lifetime would be if each shared gift is one gift entered twice: the sum less the copy that goes.
const ifOneCents = (sumCents, shared) => sumCents - shared.reduce((n, g) => n + (g.same ? g.removeCents : 0), 0);

module.exports = { sameGifts, pairsWithSameMoney, ifOneCents, SAME_MONEY };
