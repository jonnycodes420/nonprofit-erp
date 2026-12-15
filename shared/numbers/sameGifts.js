// shared/numbers/sameGifts.js · ATLAS-24 item 5. THE MERGE DIALOG NEVER PROMISES A DOUBLED TOTAL.
//
// Jarvis (13 to 14 Dec): "The merge dialog promises $5,372.40 by doubling two identical $2,686.20 Ledger gifts" with no
// identical-gift warning. Compare and merge said "Lifetime giving after the merge: $5,372.40": the two records'
// lifetimes added, though each holds one $2,686.20 gift on the same day, which is most often one gift entered twice.
// A merge moves every gift and adds nothing up by itself; the dialog now names each gift the two records share (the
// same amount on the same day) and says what Lifetime would be if it is one gift, before she merges.
"use strict";
const { GIFT } = require("./money");
const { storedCentsOr0 } = require("../../server/money/cents");

// [{ cents, date, a, b }]: an amount on a day both records hold, and how many times each holds it.
async function sameGifts(query, orgId, a, b) {
  if (!a || !b || a === b) return [];
  const rows = await query(
    `SELECT g.donor_id, g.amount, LEFT(g.date::text, 10) AS day, COUNT(*)::int AS n
       FROM gifts g WHERE g.org_id = ? AND g.donor_id = ANY(?::text[]) AND ${GIFT("g")}
      GROUP BY 1, 2, 3`, [orgId, [a, b]]);
  const of = id => new Map(rows.filter(r => r.donor_id === id).map(r => { const cents = storedCentsOr0(r.amount); return [`${cents}|${r.day}`, { ...r, cents }]; }));
  const A = of(a), B = of(b), out = [];
  for (const [k, r] of A) { const s = B.get(k); if (s) out.push({ cents: r.cents, date: r.day, a: r.n, b: s.n }); }
  return out.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : y.cents - x.cents));
}

// What Lifetime would be if each shared gift is one gift entered twice: the sum less one copy of each.
const ifOneCents = (sumCents, shared) => sumCents - shared.reduce((n, g) => n + g.cents * Math.min(g.a, g.b), 0);

module.exports = { sameGifts, ifOneCents };
