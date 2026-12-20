// tests/lib/scope1Checks.js · SCOPE-1. A MONEY NUMBER SAYS WHAT IT COUNTS, AND THE SAME SCOPE READS THE SAME EVERYWHERE.
//
// Inside assertSurfacesAgree (check name "scope1"):
//   · txns     Finance → Transactions, All years: its gift lines less their refunds (shared/numbers/txnScope.js, the
//              screen's own rule and its Gifts filter) = Finance's Posted = a key worked out here by hand in SQL (the
//              income lines that carry a gift); its compare line foots, and Posted + Waiting + History = lifetime.
//   · waiting  Finance → Funds: every fund's Waiting to post, added, = the Waiting bucket (when the org has a default
//              fund, where a gift with no fund waits); the bucket's age figures sit inside it (over 90 within over 30
//              within the bucket) and the over-30 count = a key by hand.
//   · owners   Home's ownership count (/home/owners "yours") = the Donors list's Mine tab = the people Home's five
//              call yours, each of whom is on Mine.
// PLANTED DEFECT (proves it can fail): SCOPE1_PLANT=nongift in the test's own env makes txnScope count a line with no
// gift as a gift; with any other income on the ledger the Transactions = Posted check goes red.
"use strict";
const TS = require("../../shared/numbers/txnScope");

async function scope1Checks({ orgId, get, q, agree, skip }) {
  if (skip && skip.has("scope1")) return;
  const sum = await get("/finance/summary").catch(() => null);
  const ls = sum && sum.ledgerStatus;

  if (ls && ls.posted) {
    const rows = await get("/finance/transactions?year=all").catch(() => null);
    if (Array.isArray(rows)) {
      const cmp = TS.compare(rows, ls, "all");
      // THE KEY, by hand: the ledger's income lines that carry a gift, of a gift that counts (FIX-66), net of refunds.
      const [k] = await q(`
        SELECT COALESCE(SUM(ROUND(ft.amount * 100)), 0)::bigint AS c
          FROM fin_transactions ft JOIN gifts g ON g.id = ft.gift_id AND g.org_id = ft.org_id
          JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
         WHERE ft.org_id = $1 AND ft.type = 'income' AND d.deleted_at IS NULL AND d.erased_at IS NULL
           AND (g.amount_asked_at IS NULL OR g.amount_confirmed_at IS NOT NULL)`, [orgId]);
      agree("scope1 Transactions (All years, Gifts) less refunds = Finance's Posted",
        [["Transactions' gift lines less refunds", cmp.lines.netCents], ["Finance's Posted", Number(ls.posted.cents)], ["the ledger's gift lines, by hand", Number(k.c)]]);
      agree("scope1 Transactions: the compare line foots", [["expected", "foots"], ["its compare line", cmp.foots ? "foots" : `off by ${cmp.gapCents} cents`]]);
      agree("scope1 Posted + Waiting + History = lifetime",
        [["the buckets added", Number(ls.posted.cents) + Number(ls.waiting.cents) + Number(ls.history.cents)], ["Finance's every gift on file", Number(ls.all.cents)]]);
    }
  }

  if (ls && ls.waiting) {
    const fd = await get("/finance/funds-detail").catch(() => null);
    if (fd && Array.isArray(fd.funds) && fd.defaultFundId) {
      agree("scope1 Funds: every fund's Waiting to post, added = the Waiting bucket",
        [["the funds' Waiting added", fd.funds.reduce((n, f) => n + Number((f.waiting || {}).cents || 0), 0)], ["Finance's Waiting to post", Number(ls.waiting.cents)]]);
    }
    const age = ls.waiting.age;
    if (age) {
      agree("scope1 Waiting: over 90 days sits inside over 30, inside the bucket",
        [["expected", "nested"], ["the age figures", age.over90.cents <= age.over30.cents && age.over90.n <= age.over30.n && age.over30.n <= ls.waiting.count ? "nested" : `90:${age.over90.n} 30:${age.over30.n} all:${ls.waiting.count}`]]);
      const [w] = await q(`
        SELECT COUNT(*)::int AS n FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
         WHERE g.org_id = $1 AND d.deleted_at IS NULL AND d.erased_at IS NULL AND g.amount > 0 AND g.refunded_in_full IS NOT TRUE
           AND (g.amount_asked_at IS NULL OR g.amount_confirmed_at IS NOT NULL)
           AND NOT EXISTS (SELECT 1 FROM fin_transactions ft WHERE ft.org_id = g.org_id AND ft.gift_id = g.id)
           AND NOT (g.import_id IS NOT NULL AND LEFT(g.date, 10) < $2)
           AND LOWER(TRIM(COALESCE(g.type, ''))) NOT IN ('soft credit','soft-credit','soft_credit','matching gift credit','matched gift credit','hard credit reversal')
           AND COALESCE(g.date, '') <> '' AND LEFT(g.date, 10) < $3`, [orgId, (fd && fd.fiscalYearFrom) || "0000-00-00", age.over30.olderThan]).catch(() => [null]);
      if (w && fd && fd.fiscalYearFrom) agree("scope1 Waiting: more than 30 days, counted", [["the gifts, by hand", w.n], ["Finance", age.over30.n]]);
    }
  }

  {
    const [owners, pins, five] = await Promise.all([get("/home/owners").catch(() => null), get("/donors/list-pins").catch(() => null), get("/home/five").catch(() => null)]);
    const mineTab = pins && pins.counts ? pins.counts.mine : null;
    if (owners && mineTab != null) agree("scope1 Home's yours = the Donors Mine tab", [["Home, Your givers", owners.mine], ["Donors, Mine", Number(mineTab)]]);
    if (five && Array.isArray(five.open) && five.open.length && owners && owners.userId) {
      const mine = new Set((await q(`SELECT id FROM donors WHERE org_id = $1 AND assigned_to = $2 AND deleted_at IS NULL`, [orgId, owners.userId])).map(r => r.id));
      const said = five.open.filter(r => r.yours).length;
      agree("scope1 Home's five: the ones called yours are on Mine",
        [["the five's yours", said], ["of those, assigned to her", five.open.filter(r => r.yours && [r.donorId, ...(r.ids || [])].some(id => mine.has(id))).length], ["the heading's count", five.yours]]);
    }
  }
}

module.exports = { scope1Checks };
