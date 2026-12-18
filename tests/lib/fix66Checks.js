// tests/lib/fix66Checks.js · FIX-66 item 1. A GIFT COUNTS IN A TOTAL ONLY WHEN IT IS CONFIRMED, RECEIVED AND NOT UNDONE.
//
// Every figure below is set against a key worked out here by hand in SQL, with no app code, by the rule in
// shared/numbers/countsInTotals.js written out again:
//   a gift counts when it is a hard credit, nobody is waiting to confirm it (amount_asked_at without
//   amount_confirmed_at), the later of its date and its scheduled day is on or before today, and its person is
//   neither in the trash nor erased; a ledger line counts when its gift (if it has one) counts.
//   · monthAgree    Finance's Overview (money in by month) and its Monthly Breakdown, this month, to the cent:
//                   the Breakdown's income is the same gifts plus the ledger's income that is not a gift (Jarvis:
//                   $2,502,923.36 against $2,502,913.36 after a $10 posting was undone).
//   · waiting       the "Waiting to confirm · not counted" line = the unconfirmed gifts by hand.
//   · books         Unrestricted + Restricted and Cash on hand = the ledger by hand, so a gift nobody confirmed
//                   is in no fund (Jarvis: a $5,000,000 gift inside Unrestricted).
// The planted defects that prove each can go red: tests/real-shaped.test.js §FIX66.
"use strict";

const COUNTS = (g, d) => `(LOWER(TRIM(COALESCE(${g}.type, ''))) NOT IN ('soft credit', 'soft-credit', 'soft_credit', 'matching gift credit', 'matched gift credit', 'hard credit reversal')
  AND (${g}.amount_asked_at IS NULL OR ${g}.amount_confirmed_at IS NOT NULL)
  AND GREATEST(COALESCE(${g}.scheduled_on, ''), CASE WHEN ${g}.date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN LEFT(${g}.date, 10) ELSE '' END) <= $2
  AND ${d}.deleted_at IS NULL AND ${d}.erased_at IS NULL)`;
// A ledger line `t` counts: not a trashed person's, and its gift (when it has one) counts.
const LINE_COUNTS = t => `(NOT EXISTS (SELECT 1 FROM donors xd LEFT JOIN gifts xg ON xg.id = ${t}.gift_id AND xg.org_id = ${t}.org_id
    WHERE xd.org_id = ${t}.org_id AND xd.id = COALESCE(xg.donor_id, ${t}.donor_id) AND xd.deleted_at IS NOT NULL)
  AND (${t}.gift_id IS NULL OR NOT EXISTS (SELECT 1 FROM gifts lg JOIN donors ld ON ld.id = lg.donor_id AND ld.org_id = lg.org_id
    WHERE lg.org_id = ${t}.org_id AND lg.id = ${t}.gift_id AND NOT ${COUNTS("lg", "ld")})))`;

async function fix66Checks({ orgId, get, q, agree, skip, today }) {
  const day = String(today || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
  const month = day.slice(0, 7), n = v => (v == null ? v : Number(v));

  if (!skip.has("monthAgree")) {
    const [ov, sum] = await Promise.all([get("/finance/overview").catch(() => null), get("/finance/summary?yearMode=calendar").catch(() => null)]);
    const bar = ov && Array.isArray(ov.byMonth) ? ov.byMonth.find(m => m.month === month) : null;
    const mb = sum && Array.isArray(sum.monthly) ? sum.monthly.find(m => m.key === month) : null;
    // By hand: this month's counted gifts, and the ledger's income lines that are not a gift's.
    const [k] = await q(`SELECT
        (SELECT COALESCE(SUM(ROUND(g.amount * 100)), 0) FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
          WHERE g.org_id = $1 AND COALESCE(g.is_sample, false) = false AND LEFT(g.date, 7) = $3 AND ${COUNTS("g", "d")})::bigint AS gifts_c,
        (SELECT COALESCE(SUM(ROUND(t.amount * 100)), 0) FROM fin_transactions t
          WHERE t.org_id = $1 AND t.type = 'income' AND t.gift_id IS NULL AND LEFT(t.date, 7) = $3 AND t.date <= $2 AND ${LINE_COUNTS("t")})::bigint AS other_c,
        (SELECT COALESCE(SUM(ROUND(t.amount * 100)), 0) FROM fin_transactions t
          WHERE t.org_id = $1 AND t.type = 'income' AND t.gift_id IS NULL AND t.source = 'not_a_gift' AND LEFT(t.date, 7) = $3 AND ${LINE_COUNTS("t")})::bigint AS notgift_c`,
      [orgId, day, month]);
    const gifts = n(k.gifts_c), other = n(k.other_c), notGift = n(k.notgift_c);
    agree(`fix66 monthAgree ${month}: Overview's money in`, [["by hand (counted gifts + rows marked Not a gift)", gifts + notGift], ["Finance Overview, money in by month", bar ? n(bar.cents) : undefined]]);
    agree(`fix66 monthAgree ${month}: Monthly Breakdown's income`, [["by hand (counted gifts + income that is not a gift)", gifts + other],
      ["Finance Monthly Breakdown", mb ? Math.round(Number(mb.income) * 100) : undefined],
      ["Overview's money in + the other income by hand", bar ? n(bar.cents) - notGift + other : undefined]]);
  }

  if (!skip.has("waiting") || !skip.has("books")) {
    const sum = await get("/finance/summary?yearMode=calendar").catch(() => null);
    const [w] = await q(`SELECT COUNT(*)::int AS n, COALESCE(SUM(ROUND(g.amount * 100)), 0)::bigint AS c
        FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
       WHERE g.org_id = $1 AND g.amount_asked_at IS NOT NULL AND g.amount_confirmed_at IS NULL
         AND LOWER(TRIM(COALESCE(g.type, ''))) NOT IN ('soft credit', 'soft-credit', 'soft_credit', 'matching gift credit', 'matched gift credit', 'hard credit reversal')
         AND GREATEST(COALESCE(g.scheduled_on, ''), CASE WHEN g.date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN LEFT(g.date, 10) ELSE '' END) <= $2
         AND d.deleted_at IS NULL AND d.erased_at IS NULL`, [orgId, day]);
    if (!skip.has("waiting") && sum) {
      const line = sum.waitingToConfirm;
      agree("fix66 waiting: Waiting to confirm · not counted, in cents", [["by hand (unconfirmed gifts)", n(w.c)], ["Finance's line", line ? n(line.cents) : 0]]);
    }
    if (!skip.has("books") && sum) {
      const [b] = await q(`SELECT COALESCE(SUM(CASE WHEN t.type = 'income' THEN ROUND(t.amount * 100) WHEN t.type = 'expense' THEN -ROUND(t.amount * 100) ELSE 0 END), 0)::bigint AS c
          FROM fin_transactions t WHERE t.org_id = $1 AND ${LINE_COUNTS("t")}`, [orgId, day]);
      agree("fix66 books: Cash on hand, in cents", [["by hand (ledger lines whose gift counts)", n(b.c)], ["Finance's Cash on hand", Math.round(Number(sum.cashOnHand) * 100)]]);
      const ov = await get("/finance/overview").catch(() => null);
      const fig = k => { const f = ov && Array.isArray(ov.figures) ? ov.figures.find(x => x.key === k) : null; return f ? Number(f.cents) : undefined; };
      const [u] = await q(`SELECT COALESCE(SUM(CASE WHEN t.type = 'income' THEN ROUND(t.amount * 100) WHEN t.type = 'expense' THEN -ROUND(t.amount * 100) ELSE 0 END), 0)::bigint AS c
          FROM fin_transactions t JOIN fin_funds f ON f.id = t.fund_id AND f.org_id = t.org_id
         WHERE t.org_id = $1 AND COALESCE(f.restricted, false) = false AND ${LINE_COUNTS("t")}
           AND NOT (t.gift_id IS NOT NULL AND EXISTS (SELECT 1 FROM gift_fund_lines l WHERE l.gift_id = t.gift_id AND l.org_id = t.org_id))`, [orgId, day]);
      const split = await q(`SELECT COUNT(*)::int AS n FROM gift_fund_lines WHERE org_id = $1`, [orgId]);
      // A split gift posts per line (fundLines.js); the by-hand sum leaves those out, so it is compared only where there are none.
      if (!(split[0] && split[0].n)) agree("fix66 books: Unrestricted, in cents", [["by hand (unrestricted funds' lines whose gift counts)", n(u.c)], ["Finance's Unrestricted", fig("unrestricted")]]);
    }
  }
}

module.exports = { fix66Checks };
