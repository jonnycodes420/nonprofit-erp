// routes/finance.js — Steward Finance: the ledger, funds, payouts and the bookkeeper's export.
//
// SPLIT-4: its route families are moving, VERBATIM and one at a time, into
// server/finance/ (each module's header says which). This file mounts them in
// the order the routes held here (the SPLIT-4 wiring below), and mountAll()
// mounts each after the ones it reads. A new route goes in its family's
// module, never here (scripts/ci/arch-check.js "split-shells" caps this file).
//
// FIX-1 split: these routes and the helpers only they use were moved here
// VERBATIM from server.js. Nothing in them changed.
//
// How it is wired, so it behaves exactly as it did inside server.js:
//   * Each router below is mounted in server.js with app.use(...) at the place
//     its first route used to be declared, so it keeps its place in the stack
//     (before or after the same middleware, before or after the same routes).
//   * server.js calls mount() once, at the end of boot, when every binding the
//     code below reads exists. `app` inside mount() is the current router, so
//     the unchanged `app.get(...)` lines register on it.
//   * `__dirname` is server.js's own, so every path built from it resolves as
//     before; a relative require()/import() reads "../x" because it resolves
//     against this file, one folder down (readSource reads it back as "./x").
// Tests read this file through readSource("server.js") (scripts/lib/readSource.js).
const ATTACH = require("../shared/numbers/attach");   // TRUST-3 item 7: a figure's source is built in one place
const express = require("express");
const { newId } = require("../server/shared/newId");   // IDS-1: every new row id is prefix + 20 hex
const NUM = require("../shared/numbers");   // NUMBERS-3 — one home for every giving number
const { TODAY } = require("../server/finance/financeToday");   // CLOCK-1: "today" in a window is the org's day

const routers = {
  r0: express.Router(),
  f1: express.Router(),
};
// SPLIT-4 wiring
routers.r0.use(routers.f1);
routers.r0.use(require("../server/finance/meetings").routers.r0);
routers.r0.use(require("../server/finance/emailMarketing").routers.r0);
routers.r0.use(require("../server/finance/bookkeeping").routers.r0);
routers.r0.use(require("../server/finance/ledger").routers.r0);
// SPLIT-4 wiring end

// CONNECT-2: the one token seam, published so the giving-source runner
// (server.js syncSource) renews an OAuth Square token the same way.
let sharedAccessTokenFor = null;

function mount(ctx) {
const {
  AGENT_MODEL,
  actor, checkWriteAccess, crypto, grantBalanceFrom, grantMoneyRows, money, orgOwns,
  orgTime, orgToday, orgTz, orgUnrestrictedFundId, parseMoneyOrThrow, query, requireAdmin,
  requireAuth, restrictedMod, run, stripe, toDollars, uuid, wrap, writeAuditLog,
  // INT-3 — the audience resolver the campaign sender uses, and the one
  // unsubscribe write. Both passed in rather than reimplemented.
  resolveSegmentSpec, filterBySegment, recordUnsubscribe,
  // INT-BUILD-1 — the mailbox and calendar syncs, and the token seam.
  syncMailbox, syncCalendar, pushStewardDates, mailboxAccessToken, closeThreadStepForContact,
  // QBO-IN — the one gift path and the two recomputes a read and its refunds use.
  recordGift, recalcDonorSummary, recalcPledgePayment,
} = ctx;
const { bookkeepingMod, mailboxAddress, oauthEnv, oauthMod, qboSyncMod, revokeIntuit, sealTokens, signState, stateMatches } = ctx;   // SPLIT-4: what the moved families hand back
let app = routers.f1;
// FIX-1 E — the payout reconciliation and the money-in sentences (pure, ESM).
let payoutReconcileMod = null;
const payoutReconcile = () => payoutReconcileMod || (payoutReconcileMod = import("../shared/payoutReconcile.js"));

// GET /finance/restricted — the org's restricted position, by grant.
app.get("/finance/restricted", requireAuth, wrap(async (req, res) => {
  const R = await restrictedMod();
  const orgId = req.user.orgId;
  const org = await orgTz(orgId);
  const today = orgToday(org);                                          // ORG_TZ_SEAM_OK
  // Only AWARDED or CLOSED grants hold money. A submitted grant's restriction
  // is a proposal, not a balance.
  const rows = await grantMoneyRows(orgId, "AND g.status IN ('awarded','reporting','closed')");
  const balances = rows.map(r => grantBalanceFrom(R, r, today));
  const restricted = balances.filter(b => b.restricted);
  const totals = R.restrictedTotals(balances);
  res.json({
    today,
    grants: restricted.sort((a, b) => b.remainingCents - a.remainingCents),
    unrestricted: balances.filter(b => !b.restricted).map(b => ({
      grantId: b.grantId, funderName: b.funderName, program: b.program,
      awarded: b.awarded, awardedCents: b.awardedCents, sentence: b.sentence,
    })),
    totals: { ...totals, awarded: toDollars(totals.awardedCents), received: toDollars(totals.receivedCents),
              spent: toDollars(totals.spentCents), outstanding: toDollars(totals.outstandingCents),
              remaining: toDollars(totals.remainingCents) },
    sentence: R.totalsSentence(totals, money.formatCentsPlain),
    definitions: Object.fromEntries(R.RESTRICTED_METRICS.map(m => [m.key, m.definition])),
    spendSourceNote: R.SPEND_SOURCE_NOTE,
  });
}));

// ═══════════════════════════════════════════════════════════════════════════
//  FIN-1 · THE OVERVIEW A TREASURER TRUSTS ON SIGHT
// ═══════════════════════════════════════════════════════════════════════════
//
// Four figures, and every one of them OPENS its rows and foots to the cent.
// That is the whole bar: a number a bookkeeper cannot get behind is a number
// she will not sign, and Finance had four figures that were period totals of
// a ledger most of the org's giving never reaches.
//
// THE FOUR, AND WHY THESE FOUR. They are the four questions somebody opens
// Finance to ask, in the order they ask them:
//   money in this month     did the money arrive
//   restricted balance      how much of it is not ours to spend
//   unrestricted balance    how much of it is
//   deposits not matched    is anything unaccounted for
//
// EVERY FIGURE IS IN CENTS END TO END and only becomes a decimal for
// reading. The rows behind a figure are the SAME query as the figure, run
// again with the rows returned, so the number on the screen and the rows
// behind it cannot drift — the pattern the journey stats and the hours
// report already use.
const FIN_FIGURES = [
  { key: "moneyInThisMonth", label: "Money in this month",
    definition: "Every gift dated in the current month, in your organization's time zone, whatever it came in through. It is the gifts themselves, not the ledger: imported history and online giving are both here." },
  { key: "restricted", label: "Restricted balance",
    definition: "What is in funds marked restricted: money that arrived for a named purpose and is not the organization's to spend on anything else. A gift dated after today is not in it until its day." },
  { key: "unrestricted", label: "Unrestricted balance",
    definition: "What is in funds not marked restricted. This is the money the board can actually direct. A gift dated after today is not in it until its day, as in Money in and Posted." },
  { key: "unmatched", label: "Deposits not yet matched",
    definition: "Gifts recorded as a check, cash or a bank transfer that are not yet on a deposit, plus payouts Steward could not line up with its own gifts. Nothing is wrong with them; nobody has reconciled them yet." },
];

// WHAT PUTS A GIFT ON A DEPOSIT, and what is banked money: NUMBERS-3 gives
// both one home (shared/numbers/deposited.js), read here, by month close, the
// bookkeeper's file, the deposits file and QuickBooks alike.
const ON_NO_DEPOSIT = NUM.deposited.NOT_DEPOSITED("g");
// The gifts that came in as money somebody banked, in the last ninety days,
// and are on no deposit: the "Not yet on a deposit" set.
const BANKED_UNDEPOSITED = require("../server/finance/notYetDeposited").SQL("g");   // ATLAS-14: one home, Atlas's deposit match reads it too

// The month, as the ORG's civil month. A gift recorded at 9pm Eastern on the
// 31st belongs to that month, not to the next one in UTC.
function monthRange(today) {
  const y = today.slice(0, 4), m = today.slice(5, 7);
  const last = new Date(Date.UTC(+y, +m, 0)).getUTCDate();
  return { from: `${y}-${m}-01`, to: `${y}-${m}-${String(last).padStart(2, "0")}` };
}

// One place each figure's SQL lives, so the figure and its rows are one
// query. `rows` true returns the rows; false returns the total in cents.
async function finFigure(orgId, key, { from, to }, rows = false) {
  if (key === "moneyInThisMonth") {
    // INSIGHTS-1: money in is the gifts AND the rows she marked Not a gift in
    // Review (a purchase, tickets, a reimbursement): revenue, not giving.
    const NOT_GIFT = `SELECT t.id, t.date, t.amount, 'not a gift' AS type, COALESCE(d.name, t.vendor_donor) AS who, f.name AS fund
                        FROM fin_transactions t LEFT JOIN donors d ON d.id=t.donor_id AND d.org_id=t.org_id LEFT JOIN fin_funds f ON f.id=t.fund_id
                       WHERE t.org_id=? AND t.source='not_a_gift' AND ${NUM.money.LEDGER_LIVE("t")}
                         AND t.date IS NOT NULL AND t.date <> '' AND t.date >= ? AND t.date <= ?`;
    // NUMBERS-3 (D-4): a soft or matching credit row is recognition, not money in.
    const GIFTS = `SELECT g.id, g.date, g.amount, g.type, d.name AS who, f.name AS fund FROM gifts g
         JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
         LEFT JOIN fin_funds f ON f.id=g.fund_id
        WHERE g.org_id=? AND d.deleted_at IS NULL AND ${NUM.money.MONEY("g")}
          AND g.date IS NOT NULL AND g.date <> '' AND g.date >= ? AND g.date <= ?`;
    const r = rows
      ? await query(`SELECT * FROM (${GIFTS} UNION ALL ${NOT_GIFT}) x ORDER BY x.date DESC NULLS LAST, x.id LIMIT 2000`, [orgId, from, to, orgId, from, to])
      : await query(`SELECT COALESCE(SUM(ROUND(x.amount*100)),0)::bigint AS cents FROM (${GIFTS} UNION ALL ${NOT_GIFT}) x`, [orgId, from, to, orgId, from, to]);
    return rows ? r : Number(r[0].cents);
  }
  if (key === "restricted" || key === "unrestricted") {
    const want = key === "restricted";
    const sel = rows
      ? `f.id, f.name, f.restricted,
         COALESCE(SUM(CASE WHEN ft.type='income' THEN ROUND(ft.amount*100)
                           WHEN ft.type='expense' THEN -ROUND(ft.amount*100) ELSE 0 END),0)::bigint AS cents`
      : `COALESCE(SUM(CASE WHEN ft.type='income' THEN ROUND(ft.amount*100)
                           WHEN ft.type='expense' THEN -ROUND(ft.amount*100) ELSE 0 END),0)::bigint AS cents`;
    const r = await query(
      `SELECT ${sel} FROM fin_funds f
         LEFT JOIN ${NUM.fundLines.LEDGER_FUND_ROWS()} ft ON ft.fund_id=f.id AND ft.org_id=f.org_id
        WHERE f.org_id=? AND COALESCE(f.restricted,false) = ?
        ${rows ? "GROUP BY f.id, f.name, f.restricted ORDER BY 4 DESC" : ""}`, [orgId, orgId, orgId, want]);
    return rows ? r : Number(r[0].cents);
  }
  if (key === "unmatched") {
    // A gift that came in as money somebody physically banked, and is not on
    // a deposit yet. A DEPOSIT IS AN `imports` ROW with shape='deposit'
    // (BUILD-88b), and its gifts carry its import_id — there is no
    // `gifts.deposit_id`, and writing one would have been a second place a
    // deposit lives. The window is the last ninety days: an eighteen month
    // old cheque is history, not an open item, and a figure that counts it
    // is a figure nobody can ever drive to zero.
    const sel = rows
      ? `g.id, g.date, g.amount, g.payment_method, d.name AS who`
      : `COALESCE(SUM(ROUND(g.amount*100)),0)::bigint AS cents`;
    const r = await query(
      `SELECT ${sel} FROM gifts g
         JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
        WHERE g.org_id=? AND d.deleted_at IS NULL
          AND ${BANKED_UNDEPOSITED}
        ${rows ? "ORDER BY g.date DESC NULLS LAST, g.created_at DESC NULLS LAST, g.id DESC LIMIT 2000" : ""}`, [orgId]).catch(() => rows ? [] : [{ cents: 0 }]);
    return rows ? r : Number((r[0] || {}).cents || 0);
  }
  return rows ? [] : 0;
}

app.get("/finance/overview", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const today = orgToday(await orgTz(orgId));                          // ORG_TZ_SEAM_OK
  const month = monthRange(today);

  const cents = {};
  for (const f of FIN_FIGURES) cents[f.key] = await finFigure(orgId, f.key, month);

  // MONEY IN BY MONTH, as bars that open their gifts. Twelve months back
  // from this one, in the org's civil months, and a month with nothing in it
  // is a zero rather than a gap — a chart that silently skips empty months
  // makes a quiet year look like a busy one.
  const rawMonths = await query(
    `SELECT substring(g.date from 1 for 7) AS month,
            COALESCE(SUM(ROUND(g.amount*100)),0)::bigint AS cents,
            -- TRUTH-6 (W-1107-Donors-21X): gifts by the one rule (giftCount.js), never every row; a split gift is one row.
            COUNT(*) FILTER (WHERE ${NUM.giftCount.COUNTED("g")})::int AS n
       FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
      WHERE g.org_id=? AND d.deleted_at IS NULL AND g.date IS NOT NULL AND g.date <> ''
        AND g.date >= ? AND g.date <= ? AND ${NUM.money.MONEY("g")}
      GROUP BY 1
      UNION ALL
     -- INSIGHTS-1: the rows marked Not a gift are money in too
     SELECT substring(t.date from 1 for 7) AS month, COALESCE(SUM(ROUND(t.amount*100)),0)::bigint AS cents, 0 AS n   -- money in, never a gift
       FROM fin_transactions t LEFT JOIN donors d ON d.id=t.donor_id AND d.org_id=t.org_id
      WHERE t.org_id=? AND t.source='not_a_gift' AND ${NUM.money.LEDGER_LIVE("t")}
        AND t.date IS NOT NULL AND t.date <> '' AND t.date >= ? AND t.date <= ?
      GROUP BY 1`,
    [orgId, `${Number(today.slice(0, 4)) - 1}-${today.slice(5, 7)}-01`, month.to, orgId, `${Number(today.slice(0, 4)) - 1}-${today.slice(5, 7)}-01`, month.to]);
  const byMonth = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - i, 1));
    const key = d.toISOString().slice(0, 7);
    const hits = rawMonths.filter(r => r.month === key);
    const c = hits.reduce((n, r) => n + Number(r.cents), 0);
    byMonth.push({ month: key, cents: c, gifts: hits.reduce((n, r) => n + r.n, 0), amount: toDollars(c) });
  }

  // ── NEEDS YOU ─────────────────────────────────────────────────────────
  // Three things, and each one is a thing somebody can DO today. Not a
  // health score and not a warning: a list with a count, a sentence and the
  // rows behind it.
  const needsYou = [];
  // POLISH-1 Part 6: the same gifts, plus the year's giving they are a share
  // of and how many of them came in from a file, so a large share says WHY in
  // one line ("$500,811.46 with no fund" was 94% of a year, unexplained).
  const [noFund] = await query(
    `SELECT COUNT(*) FILTER (WHERE COALESCE(g.fund_id,'')='')::int n,
            ${NUM.money.MONEY_CENTS("g", "COALESCE(g.fund_id,'')=''")} cents,
            COUNT(*) FILTER (WHERE COALESCE(g.fund_id,'')='' AND g.import_id IS NOT NULL)::int imported,
            ${NUM.money.MONEY_CENTS("g")} all_cents
       FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
      WHERE g.org_id=? AND d.deleted_at IS NULL AND ${NUM.money.MONEY("g")}   -- NUMBERS-5: credit rows are not giving
        AND g.date >= (${TODAY("g.org_id")} - 365)::text`, [orgId]);
  if (noFund.n) {
    const share = Number(noFund.all_cents) > 0 ? Number(noFund.cents) / Number(noFund.all_cents) : 0;
    const why = share < 0.25 ? null
      : noFund.imported * 2 > noFund.n
        ? `That is ${Math.round(share * 100)}% of the year's giving. Most of these came in from an imported file without a fund.`
        : `That is ${Math.round(share * 100)}% of the year's giving. Most of these were recorded without a fund.`;
    needsYou.push({ key: "noFund", label: "Gifts with no fund", count: noFund.n,
      amount: toDollars(Number(noFund.cents)),
      sentence: `${noFund.n} ${noFund.n === 1 ? "gift" : "gifts"} in the last year, ${money.formatCentsPlain(Number(noFund.cents))}, are not assigned to a fund. They are counted in your totals and they are not counted in any fund's balance.`,
      why, share: Math.round(share * 1000) / 1000, action: why ? "setFund" : null,
      rows: "noFund" });
  }

  const [unmatchedN] = await query(
    `SELECT COUNT(*)::int n FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
      WHERE g.org_id=? AND d.deleted_at IS NULL
        AND ${BANKED_UNDEPOSITED}`, [orgId]).catch(() => [{ n: 0 }]);
  if (unmatchedN.n) needsYou.push({ key: "unmatched", label: "Not yet on a deposit", count: unmatchedN.n,
    amount: toDollars(cents.unmatched),
    sentence: `${unmatchedN.n} ${unmatchedN.n === 1 ? "gift" : "gifts"} came in as a check, cash or a transfer in the last ninety days and ${unmatchedN.n === 1 ? "is" : "are"} not on a deposit yet.`,
    rows: "unmatched" });
  // FIX-59 · IMPORTED HISTORY WAITING FOR A DEPOSIT. Gifts from a file are
  // usually money that was banked long ago; she says so with one click, per
  // run or all of them, and can undo it. Nothing is marked without her.
  const importedRuns = await importedUndeposited(orgId);
  const importedN = importedRuns.reduce((n, r) => n + r.count, 0);
  if (importedN) needsYou.push({ key: "importedUndeposited", label: "Imported gifts waiting for a deposit", count: importedN,
    amount: toDollars(importedRuns.reduce((n, r) => n + r.cents, 0)),
    sentence: `${importedN} imported ${importedN === 1 ? "gift is" : "gifts are"} waiting for a deposit. If ${importedN === 1 ? "it was" : "they were"} banked before ${importedN === 1 ? "it was" : "they were"} imported, mark ${importedN === 1 ? "it" : "them"} deposited.`,
    action: "alreadyDeposited", actionLabel: `${importedN === 1 ? "It was" : "They were"} already deposited`,
    runs: importedRuns.map(r => ({ importId: r.importId, name: r.name, count: r.count, amount: toDollars(r.cents) })),
    rows: "importedUndeposited" });

  // Restricted money with a grant deadline coming. Only AWARDED grants hold
  // money, and only a REPORT or SPEND deadline inside sixty days is a thing
  // to do rather than a date in a calendar.
  // `grants.funder` is a TEXT name and `grants.program` is the grant's title.
  // There is no funder_id: the funders table came later and never became the
  // grant's parent. Written against the real columns, and NOT wrapped in a
  // catch that would turn a wrong column name into a silently empty list —
  // which is exactly how the first version of this shipped looking fine.
  const deadlines = await query(
    `SELECT g.id, g.funder, g.program, g.amount, g.received, g.report_due
       FROM grants g
      WHERE g.org_id=? AND g.status IN ('awarded','reporting')
        AND g.report_due IS NOT NULL AND g.report_due <> ''
        AND g.report_due::date >= ${TODAY("g.org_id")} AND g.report_due::date <= (${TODAY("g.org_id")} + 60)
      ORDER BY g.report_due LIMIT 25`, [orgId]);
  if (deadlines.length) needsYou.push({ key: "grantDeadline", label: "Restricted money with a deadline", count: deadlines.length,
    amount: null,
    sentence: `${deadlines.length} awarded ${deadlines.length === 1 ? "grant has a report" : "grants have reports"} due within sixty days. Restricted money with a report coming is money somebody has to account for.`,
    rows: "grantDeadline" });

  res.json({
    today, month,
    monthLabel: new Date(month.from + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }),
    figures: FIN_FIGURES.map(f => ({
      key: f.key, label: f.label, cents: cents[f.key], amount: toDollars(cents[f.key]),
      definition: f.definition, rows: f.key,
    })),
    byMonth,
    needsYou,
    sentence: needsYou.length
      ? `${needsYou.length} ${needsYou.length === 1 ? "thing needs" : "things need"} you. Every figure here opens the rows behind it.`
      : "Nothing is waiting. Every figure here opens the rows behind it.",
  });
}));

// The rows behind one of those numbers, and they FOOT: the total of the rows
// returned is sent back beside them, so a screen can say out loud that they
// add up rather than asking anybody to trust that they do.
app.get("/finance/overview/rows", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const today = orgToday(await orgTz(orgId));                          // ORG_TZ_SEAM_OK
  const month = monthRange(today);
  const key = String(req.query.rows || "");

  if (FIN_FIGURES.some(f => f.key === key)) {
    const rows = await finFigure(orgId, key, month, true);
    const total = rows.reduce((a, r) => a + Number(r.cents != null ? r.cents : Math.round(Number(r.amount) * 100)), 0);
    const figure = await finFigure(orgId, key, month);
    return res.json({
      rows: rows.map(r => ({ ...r, amount: r.amount != null ? Number(r.amount) : toDollars(Number(r.cents)) })),
      count: rows.length, totalCents: total, total: toDollars(total),
      foots: total === figure,
      sentence: total === figure
        ? `${rows.length} ${rows.length === 1 ? "row" : "rows"}, ${money.formatCentsPlain(total)}. They add up to the figure, to the cent.`
        : `${rows.length} ${rows.length === 1 ? "row" : "rows"} shown, ${money.formatCentsPlain(total)}, against a figure of ${money.formatCentsPlain(figure)}. More rows exist than this list shows.`,
      definition: (FIN_FIGURES.find(f => f.key === key) || {}).definition,
    });
  }

  if (key === "noFund") {
    const rows = await query(
      `SELECT g.id, g.date, g.amount, g.type, d.name AS who
         FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
        WHERE g.org_id=? AND d.deleted_at IS NULL AND COALESCE(g.fund_id,'')='' AND ${NUM.money.MONEY("g")}
          AND g.date >= (${TODAY("g.org_id")} - 365)::text
        ORDER BY g.date DESC NULLS LAST, g.created_at DESC NULLS LAST, g.id DESC LIMIT 2000`, [orgId]);
    const total = rows.reduce((a, r) => a + Math.round(Number(r.amount) * 100), 0);
    return res.json({ rows: rows.map(r => ({ ...r, amount: Number(r.amount) })), count: rows.length,
      totalCents: total, total: toDollars(total), foots: true,
      sentence: `${rows.length} ${rows.length === 1 ? "gift" : "gifts"}, ${money.formatCentsPlain(total)}, with no fund on them.` });
  }
  if (key === "importedUndeposited") {
    const rows = await query(
      `SELECT g.id, g.date, g.amount, g.payment_method, d.name AS who, g.import_id, im.name AS import_name
         FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
         LEFT JOIN imports im ON im.id=g.import_id AND im.org_id=g.org_id
        WHERE g.org_id=? AND d.deleted_at IS NULL AND g.import_id IS NOT NULL AND ${BANKED_UNDEPOSITED}
        ORDER BY g.date DESC NULLS LAST, g.created_at DESC NULLS LAST, g.id DESC LIMIT 2000`, [orgId]);
    const total = rows.reduce((a, r) => a + Math.round(Number(r.amount) * 100), 0);
    return res.json({ rows: rows.map(r => ({ ...r, amount: Number(r.amount) })), count: rows.length,
      totalCents: total, total: toDollars(total), foots: true,
      sentence: `${rows.length} imported ${rows.length === 1 ? "gift" : "gifts"}, ${money.formatCentsPlain(total)}, on no deposit.` });
  }
  if (key === "grantDeadline") {
    const rows = await query(
      `SELECT g.id, g.funder, g.program, g.amount, g.received, g.report_due
         FROM grants g
        WHERE g.org_id=? AND g.status IN ('awarded','reporting') AND g.report_due IS NOT NULL AND g.report_due <> ''
          AND g.report_due::date >= ${TODAY("g.org_id")} AND g.report_due::date <= (${TODAY("g.org_id")} + 60)
        ORDER BY g.report_due LIMIT 100`, [orgId]);
    return res.json({ rows, count: rows.length, foots: true,
      sentence: `${rows.length} awarded ${rows.length === 1 ? "grant" : "grants"} with a report due inside sixty days.` });
  }
  return res.status(400).json({ error: "unknown_rows", message: "That is not a figure this screen can open." });
}));

// FIX-59 · the imported gifts on no deposit, by run. The same set as "Not
// yet on a deposit", narrowed to gifts a file brought in.
async function importedUndeposited(orgId, importId = null) {
  const rows = await query(
    `SELECT g.import_id, MAX(im.name) AS name, COUNT(*)::int AS n, COALESCE(SUM(ROUND(g.amount*100)),0)::bigint AS cents
       FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
       LEFT JOIN imports im ON im.id=g.import_id AND im.org_id=g.org_id
      WHERE g.org_id=? AND d.deleted_at IS NULL AND g.import_id IS NOT NULL AND (?::text IS NULL OR g.import_id = ?)
        AND ${BANKED_UNDEPOSITED}
      GROUP BY g.import_id ORDER BY 3 DESC, 1`, [orgId, importId, importId]).catch(() => []);
  return rows.map(r => ({ importId: r.import_id, name: r.name || "an import", count: r.n, cents: Number(r.cents) }));
}
// Her click: the gifts of one run (or every run) are marked deposited on the
// day they were given. `deposit_ref` is left empty on purpose: QuickBooks'
// deposit mode groups gifts by it (qboSync.js), and a shared marker there
// would post one made-up deposit holding all of them.
require("../server/finance/recordDeposit").mount({ app, wrap, requireAuth, checkWriteAccess, actor, orgToday, orgTz });   // ATLAS-14: one deposit, its gifts marked
app.post("/finance/imported-deposited", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId, who = actor(req);
  const importId = req.body && req.body.importId ? String(req.body.importId) : null;
  const batchId = newId("dmb");
  const marked = await require("../db").withTransaction(async (client) => {
    const gifts = await client.query(
      `SELECT g.id, g.import_id, g.date, g.deposited_on, g.deposit_ref FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
        WHERE g.org_id=$1 AND d.deleted_at IS NULL AND g.import_id IS NOT NULL AND ($2::text IS NULL OR g.import_id = $2)
          AND ${BANKED_UNDEPOSITED} FOR UPDATE OF g`, [orgId, importId]);
    for (const g of gifts.rows) {
      await client.query(`INSERT INTO deposit_marks (id, org_id, batch_id, gift_id, import_id, before_deposited_on, before_deposit_ref, created_by, created_by_name)
                          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        ["dmk_" + uuid().replace(/-/g, "").slice(0, 14), orgId, batchId, g.id, g.import_id, g.deposited_on, g.deposit_ref, who.id, who.name]);
      await client.query(`UPDATE gifts SET deposited_on = COALESCE(NULLIF(substring(date from 1 for 10), ''), to_char(${TODAY("gifts.org_id")}, 'YYYY-MM-DD')) WHERE id=$1 AND org_id=$2`, [g.id, orgId]);
    }
    return gifts.rows.length;
  });
  if (!marked) return res.status(404).json({ error: "nothing_to_mark", message: "No imported gift is waiting for a deposit." });
  res.status(201).json({ marked, batchId,
    sentence: `${marked} imported ${marked === 1 ? "gift is" : "gifts are"} marked as deposited on the day ${marked === 1 ? "it was" : "they were"} given. Undo puts ${marked === 1 ? "it" : "them"} back under Not yet on a deposit.` });
}));
app.post("/finance/imported-deposited/undo", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId, batchId = String((req.body && req.body.batchId) || "");
  const n = await require("../db").withTransaction(async (client) => {
    const marks = await client.query(`SELECT * FROM deposit_marks WHERE org_id=$1 AND batch_id=$2 AND undone_at IS NULL FOR UPDATE`, [orgId, batchId]);
    for (const m of marks.rows) {
      await client.query(`UPDATE gifts SET deposited_on=$1, deposit_ref=$2 WHERE id=$3 AND org_id=$4`, [m.before_deposited_on, m.before_deposit_ref, m.gift_id, orgId]);
      await client.query(`UPDATE deposit_marks SET undone_at=NOW() WHERE id=$1 AND org_id=$2`, [m.id, orgId]);
    }
    return marks.rows.length;
  });
  if (!n) return res.status(404).json({ error: "nothing_to_undo", message: "Nothing to undo." });
  res.json({ undone: n, sentence: `Undone. ${n} ${n === 1 ? "gift is" : "gifts are"} back under Not yet on a deposit.` });
}));

// The gifts behind ONE month's bar.
app.get("/finance/overview/month", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const m = String(req.query.month || "");
  if (!/^\d{4}-\d{2}$/.test(m)) return res.status(400).json({ error: "bad_month" });
  const rows = await query(
    `SELECT g.id, g.date, g.amount, g.type, g.refunded_in_full, ${NUM.scheduled.SCHEDULED("g")} AS scheduled, d.name AS who, f.name AS fund
       FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
       LEFT JOIN fin_funds f ON f.id=g.fund_id
      WHERE g.org_id=? AND d.deleted_at IS NULL AND substring(g.date from 1 for 7) = ?
      ORDER BY g.date DESC NULLS LAST, g.created_at DESC NULLS LAST, g.id DESC LIMIT 2000`, [orgId, m]);
  res.json(require("../server/finance/monthRows").monthRows(m, rows));   // TRUTH-6: counted gifts, the rest labeled
}));

// ── FIN-1 · FUNDS, ONE CARD EACH ──────────────────────────────────────────
// Balance, in and out this period, and the restriction. A restricted fund
// says WHERE THE RESTRICTION CAME FROM — which grant, or which donor — and
// that is the thing a treasurer cannot get out of a chart of accounts.
app.get("/finance/funds-detail", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const today = orgToday(await orgTz(orgId));                          // ORG_TZ_SEAM_OK
  const month = monthRange(today);
  // NUMBERS-8 item 1: the card's every figure comes from fundCard.js, the function the dialog reads.
  const funds = await query(
    `SELECT f.id, f.name, f.restricted, f.description FROM fin_funds f WHERE f.org_id=?
      ORDER BY COALESCE(f.restricted,false) DESC, f.name`, [orgId]);

  // WHO RESTRICTED IT. A grant whose money went to this fund, or a donor
  // whose gift did. Read per fund rather than guessed from the name.
  // THREE WAYS A RESTRICTION ARRIVES, and all three are read rather than
  // guessed from the fund's name: a grant whose money was posted to the
  // fund, a gift that named the fund, and a ledger line that named neither
  // but carries the person or body it came from. The third matters because
  // most restricted money in a small shop arrives as a transaction somebody
  // typed, not as a gift with a fund on it.
  const sources = await query(
    `SELECT ft.fund_id, 'grant' AS kind, COALESCE(NULLIF(gr.funder,''), gr.program) AS who,
            COALESCE(SUM(ROUND(ft.amount*100)),0)::bigint AS cents
       FROM fin_transactions ft JOIN grants gr ON gr.id = ft.grant_id AND gr.org_id = ft.org_id
      WHERE ft.org_id=? AND ft.fund_id IS NOT NULL AND ft.type='income' AND ${NUM.money.LEDGER_LIVE("ft")}
      GROUP BY 1,2,3
      UNION ALL
     SELECT gf.fund_id, 'donor', d.name, ${NUM.fundLines.LINES_CENTS("gf")}
       FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
       JOIN ${NUM.fundLines.GIFT_FUND_ROWS("g")} gf ON gf.gift_id = g.id   -- GIFTS-2
      WHERE g.org_id=? AND gf.fund_id IS NOT NULL AND d.deleted_at IS NULL AND ${NUM.money.MONEY("g")}
      GROUP BY 1,2,3
      UNION ALL
     SELECT ft.fund_id, 'ledger', ft.vendor_donor, COALESCE(SUM(ROUND(ft.amount*100)),0)::bigint
       FROM ${NUM.fundLines.LEDGER_FUND_ROWS()} ft
      WHERE ft.org_id=? AND ft.fund_id IS NOT NULL AND ft.type='income'
        AND ft.grant_id IS NULL AND ft.gift_id IS NULL AND COALESCE(ft.vendor_donor,'') <> ''   -- GIFTS-2: a gift is the donor line above, never named twice
      GROUP BY 1,2,3
      ORDER BY 4 DESC`, [orgId, orgId, orgId, orgId, orgId]);
  const byFund = new Map();
  for (const s of sources) {
    if (!byFund.has(s.fund_id)) byFund.set(s.fund_id, []);
    const list = byFund.get(s.fund_id);
    if (list.length < 4) list.push({ kind: s.kind, who: s.who, amount: toDollars(Number(s.cents)) });
  }
  // LEDGER-3 item 4: each fund says what it received (gifts) beside its balance
  // (books), and the gifts waiting to post are a figure that opens them.
  const fyFrom = NUM.fiscalYear.fiscalYearToDate(await orgTz(orgId)).from;
  const defaultId = await NUM.defaultFund.defaultFundId(query, orgId);
  const books = await NUM.fundCard.fundCard(query, orgId, { fyFrom, today, month, defaultId });

  res.json({
    period: month,
    periodLabel: new Date(month.from + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }),
    funds: funds.map(f => {
      const b = books.get(f.id);
      const balance = b.balanceCents;
      const restricted = !!f.restricted;
      const who = byFund.get(f.id) || [];
      return {
        id: f.id, name: f.name, restricted, description: f.description || null, isDefault: f.id === defaultId,
        received: { cents: b.receivedCents, amount: toDollars(b.receivedCents), count: b.receivedCount, source: ATTACH.gifts({ from: fyFrom, to: today, fund: f.id }) },
        waiting: { cents: b.gifts.waiting.cents, amount: toDollars(b.gifts.waiting.cents), count: b.gifts.waiting.n, source: { key: "ledger-status", params: { status: "waiting", fund: f.id } } },
        balanceCents: balance, balance: toDollars(balance), balanceWords: NUM.fundCard.balanceWords(b), transactions: b.rows,
        inCents: b.inCents, feesInCents: b.feesInCents, feeWords: NUM.fundCard.feeWords(b),   // NUMBERS-10 item 1: covered fees in, or the fee line
        gapWords: NUM.fundCard.gapWords(b), gapLines: NUM.fundGap.gapLines(b, f.id),   // NUMBERS-9 item 1: the dialog's own line
        inPeriod: toDollars(b.inPeriodCents), outPeriod: toDollars(b.outPeriodCents),
        inPeriodCents: b.inPeriodCents, outPeriodCents: b.outPeriodCents,
        restrictedBy: restricted ? who : [],
        sentence: restricted
          ? (who.length
              ? `Restricted. ${money.formatCentsPlain(balance)} is held for a named purpose, and it came from ${who.slice(0, 2).map(w => w.who).join(" and ")}${who.length > 2 ? " and others" : ""}.`
              : `Restricted. ${money.formatCentsPlain(balance)} is held for a named purpose. Nothing on file says which grant or donor restricted it.`)
          : `Unrestricted. ${money.formatCentsPlain(balance)} the board can direct.`,
        rows: "fund:" + f.id,
      };
    }),
    fiscalYearFrom: fyFrom, defaultFundId: defaultId,
    noFund: books.noFund.n || books.noFund.cents ? { count: books.noFund.n, cents: books.noFund.cents, amount: toDollars(books.noFund.cents), source: ATTACH.gifts({ from: fyFrom, to: today, fund: "none" }),
      sentence: `${books.noFund.n} ${books.noFund.n === 1 ? "gift" : "gifts"} this fiscal year (${money.formatCentsPlain(books.noFund.cents)}) ${books.noFund.n === 1 ? "names" : "name"} no fund. Reports shows them as Unrestricted (no fund); when they post, they post to the default fund.` } : null,
    definitions: {
      received: NUM.fundBooks.SENTENCES.received,
      waiting: NUM.fundBooks.SENTENCES.waiting,
      balance: NUM.fundCard.SENTENCES.balance,
      gifts: NUM.fundCard.SENTENCES.gifts,
      inPeriod: "Income posted to this fund inside the current month, in your organization's time zone.",
      restrictedBy: "The grants and donors whose money went into this fund, largest first. Read from the transactions and the gifts, never from the fund's name.",
    },
    sentence: funds.length
      ? `${funds.length} ${funds.length === 1 ? "fund" : "funds"}. Every number opens the rows behind it.`
      : "No funds yet. A fund is a pot of money with a purpose; every gift can name one.",
  });
}));

app.get("/finance/funds-detail/rows", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const fundId = String(req.query.fund || "");
  if (!(await orgOwns("fin_funds", fundId, orgId))) return res.status(404).json({ error: "Not found" });
  // NUMBERS-8 item 1 (W-1122-Finance-F7): every figure here is fundCard.js's, the card's own
  // function, so the card and its dialog cannot differ. The lists show the latest rows; when a
  // list is cut, its sentence says how many of how many, and the figures are the whole fund.
  const today = orgToday(await orgTz(orgId));                          // ORG_TZ_SEAM_OK
  const fyFrom = NUM.fiscalYear.fiscalYearToDate(await orgTz(orgId)).from;
  const defaultId = await NUM.defaultFund.defaultFundId(query, orgId);
  const f = (await NUM.fundCard.fundCard(query, orgId, { fyFrom, today, month: monthRange(today), defaultId, fundId })).get(fundId);
  const SHOW = 500;
  const rows = await query(
    `SELECT ft.id, ft.date, ft.type, ft.amount, ft.description, ft.vendor_donor
       FROM ${NUM.fundLines.LEDGER_FUND_ROWS()} ft WHERE ft.org_id=? AND ft.fund_id=? AND ft.type IN ('income','expense')
      ORDER BY ft.date DESC NULLS LAST, ft.id LIMIT ${SHOW}`, [orgId, orgId, orgId, fundId]);
  const gifts = await query(
    `SELECT g.id, g.donor_id, d.name AS donor_name, LEFT(g.date, 10) AS date, gf.amount, ${NUM.ledgerStatus.STATUS("g")} AS ledger
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
       JOIN ${NUM.fundLines.GIFT_FUND_ROWS("g")} gf ON gf.gift_id = g.id
      WHERE g.org_id = ? AND COALESCE(gf.fund_id, ?::text) = ? AND ${NUM.money.LIVE("d")} AND ${NUM.money.MONEY("g")}
      ORDER BY g.date DESC NULLS LAST, g.id LIMIT ${SHOW}`, [fyFrom, orgId, defaultId, fundId]).catch(e => { console.error("[funds-detail] gifts:", e.message); return []; });
  const WORD = { posted: "posted", waiting: "waiting to post", history: "history only" };
  const cut = (shown, all, what) => (shown < all ? ` The latest ${shown.toLocaleString("en-US")} of ${all.toLocaleString("en-US")} ${what} are listed.` : "");
  res.json({ rows: rows.map(r => ({ ...r, amount: Number(r.amount) })), count: f.rows, shown: rows.length,
    netCents: f.balanceCents, net: toDollars(f.balanceCents), balanceCents: f.balanceCents,
    gifts: gifts.map(g => ({ ...g, amount: Number(g.amount), ledgerWord: WORD[g.ledger] })), giftCount: f.gifts.total.n, giftCents: f.gifts.total.cents,
    waitingCents: f.gifts.waiting.cents, waitingCount: f.gifts.waiting.n,
    // NUMBERS-9 item 1: gifts on the books beside transactions in, and the rows that make any difference.
    postedCents: f.gifts.posted.cents, inCents: f.inCents, feesInCents: f.feesInCents, feeWords: NUM.fundCard.feeWords(f), gapWords: NUM.fundCard.gapWords(f), gapLines: NUM.fundGap.gapLines(f, fundId),
    sentence: `Balance ${NUM.fundCard.balanceWords(f)}${cut(rows.length, f.rows, "transactions")} ${NUM.fundCard.giftWords(f)}${cut(gifts.length, f.gifts.total.n, "gifts")}` });
}));
const emailMarketingMod = () => import("../shared/emailMarketing.js");
const mailboxMod = () => import("../shared/mailboxLog.js");
// INT-BUILD-1 — the calendar's decision, the note reader, and the one place
// every figure is computed (so the profile's year and the Reports grid cannot
// disagree with the drawer behind them).
const calendarMod = () => import("../shared/calendarLog.js");
const meetingNoteMod = () => import("../shared/meetingNote.js");
const figureSources = require("../server/figures");

// WHAT IS CONFIGURED, WITHOUT PRINTING ANY OF IT. The Connections screen asks
// this so a Connect button can say "waiting on Intuit's review" instead of
// opening a page nobody can complete. It answers with booleans and variable
// NAMES, never a value, never a prefix of one.
require("../server/connections/publicList").mount(app, { wrap });   // HONEST-2 item 2: the site's list, in Settings' three groups
app.get("/oauth/status", requireAuth, wrap(async (req, res) => {
  const O = await oauthMod();
  const out = {};
  for (const key of O.PROVIDER_KEYS) {
    const { values, names } = oauthEnv(key, O.ENV_VARS);
    const missing = Object.entries(names)
      .filter(([k]) => k === "clientId" || k === "clientSecret" || k === "redirectUri")
      .filter(([k]) => !values[k]).map(([, name]) => name);
    // FIX-22: a provider held back (Xero, until its scopes are right) is not
    // ready whatever is configured, and says only that.
    if (O.PROVIDERS[key].held) {
      out[key] = { label: O.PROVIDERS[key].label, kind: O.PROVIDERS[key].kind, ready: false, held: true, missing: [],
        scopes: O.PROVIDERS[key].scopes, note: null, sentence: O.PROVIDERS[key].held };
      continue;
    }
    out[key] = {
      label: O.PROVIDERS[key].label, kind: O.PROVIDERS[key].kind,
      ready: missing.length === 0, missing,
      scopes: O.PROVIDERS[key].scopes,
      // INT-PROD-1: Intuit approved the app, so its "Sandbox until Intuit's
      // review is finished" note is only true while INTUIT_API_BASE points at
      // the sandbox.
      note: key === "intuit" && qboSyncMod().environment() === "production" ? null : (O.PROVIDERS[key].sandboxNote || null),
      // FIX-10 D — `missing` still carries the variable NAMES, because the
      // admin check and the ops report are what that list is for. The
      // SENTENCE is what a customer reads on Connections, and it names
      // nothing she cannot act on.
      sentence: missing.length
        ? O.providerUnavailableSentence(O.PROVIDERS[key].label)
        // INT-3 — A PROVIDER WITH NO SCOPES NEEDS ITS OWN SENTENCE. Mailchimp
        // grants a whole account and offers nothing narrower, so "Steward will
        // ask Mailchimp for 0 scopes and nothing else" told an organisation the
        // opposite of the truth about what it was about to approve.
        : O.PROVIDERS[key].scopeSentence
          ? `Ready. ${O.PROVIDERS[key].scopeSentence}`
          : `Ready. Steward will ask ${O.PROVIDERS[key].label} for ${O.PROVIDERS[key].scopes.length} ${O.PROVIDERS[key].scopes.length === 1 ? "permission" : "permissions"} and nothing else.`,
    };
  }
  // PayPal is not an OAuth provider here, and the card says why rather than
  // offering a button that opens a page nobody can complete.
  out.paypal = { label: "PayPal", kind: "source", ready: false, missing: [],
    // FIX-10 D — the action leads, and `why` is what the card's disclosure
    // reveals. One sentence used to carry both and led with the reason.
    waiting: true, sentence: O.PAYPAL_ACTION, why: O.PAYPAL_WHY,
    // INT-OAUTH item 5 — whether the webhook id is set, WITHOUT printing it.
    webhookConfigured: !!process.env.PAYPAL_WEBHOOK_ID };
  res.json({ providers: out,
    definition: "Which connections Steward can open a consent screen for right now. Steward never shows a secret; this says only whether one is set." });
}));

// START. Mints the state, keeps the PKCE verifier, and hands back the URL for
// the browser to visit. A GET that WRITES one short-lived row is the exception
// the rule allows for: nothing about the organisation changes, and the row is
// the anti-forgery token itself.
// ── INT-4 · WHO MAY START AND FINISH A HANDSHAKE ───────────────────────────
// An org connection (Xero, Square, Mailchimp) is the organisation's, so it
// takes an owner or admin. A MAILBOX is not: it is one person's own inbox, her
// own consent and her own switch to turn off, and requiring an admin to connect
// it would be both wrong and useless, because the admin cannot pass Google's
// consent screen as her anyway. So the wall moves rather than disappearing: for
// a mailbox provider the caller must be a signed-in user, and every row written
// is keyed to that user id.
function requireAdminUnlessMailbox(req, res, next) {
  let kind = null;
  try { kind = PROVIDER_KIND[String(req.params.provider || "")] || null; } catch { kind = null; }
  if (kind === "mailbox") return next();
  return requireAdmin(req, res, next);
}
// Filled at mount from the registry, so a new provider is one entry there.
const PROVIDER_KIND = {};
import("../shared/oauth.js").then(O => {
  for (const k of O.PROVIDER_KEYS) PROVIDER_KIND[k] = O.PROVIDERS[k].kind;
}).catch(() => {});

app.post("/oauth/:provider/start", requireAuth, requireAdminUnlessMailbox, checkWriteAccess, wrap(async (req, res) => {
  const O = await oauthMod();
  const key = String(req.params.provider || "");
  if (!O.isProvider(key)) return res.status(404).json({ error: "unknown_provider" });
  if (O.PROVIDERS[key].held) return res.status(503).json({ error: "not_available", sentence: O.PROVIDERS[key].held });
  // PARITY-2 Part 5: QuickBooks opens only where the founder turned it on.
  // Intuit approved the app on 7 Oct 2026 (INT-PROD-1); the switch stays per
  // organization until QuickBooks is offered to everyone.
  if (key === "intuit") {
    const [o] = await query("SELECT qbo_sync_enabled FROM orgs WHERE id=?", [req.user.orgId]);
    if (!o || o.qbo_sync_enabled !== true)
      return res.status(403).json({ error: "qbo_not_enabled",
        sentence: "QuickBooks sync is not turned on for this organization yet. The bookkeeper file on this page works without it." });
  }
  const { values, names } = oauthEnv(key, O.ENV_VARS);
  if (!values.clientId || !values.clientSecret || !values.redirectUri) {
    return res.status(503).json({ error: "not_configured",
      missing: Object.entries(names).filter(([k]) => ["clientId", "clientSecret", "redirectUri"].includes(k))
        .filter(([k]) => !values[k]).map(([, n]) => n),
      sentence: O.providerUnavailableSentence(O.PROVIDERS[key].label) });
  }
  // INT-BUILD-1 Part 0 — a demo org shows the buttons and connects nothing.
  // HONEST-2 item 1: nothing at all, so a demo card's "connecting is off in the demo" is true of every provider.
  {
    const ML = await mailboxMod();
    const [org] = await query("SELECT id, org_kind FROM orgs WHERE id=?", [req.user.orgId]);
    if (ML.isDemoMailboxOrg(org))
      return res.status(409).json({ error: "demo_org", sentence: O.PROVIDERS[key].kind === "mailbox" ? ML.DEMO_CONNECT_SENTENCE
        : `In the demo, connecting is turned off. In your own account this connects ${O.PROVIDERS[key].label}.` });
  }
  const nonce = crypto.randomBytes(16).toString("base64url");
  const raw = O.encodeState({ orgId: req.user.orgId, userId: req.user.userId, nonce });
  const state = `${raw}.${signState(raw)}`;
  const verifier = O.PROVIDERS[key].pkce ? crypto.randomBytes(48).toString("base64url") : null;
  const challenge = verifier ? crypto.createHash("sha256").update(verifier).digest("base64url") : null;
  await run(
    `INSERT INTO oauth_states (state,org_id,user_id,provider,code_verifier,redirect_uri,expires_at)
     VALUES (?,?,?,?,?,?, NOW() + INTERVAL '15 minutes')`,
    [state, req.user.orgId, req.user.userId, key, verifier, values.redirectUri]);
  res.json({ url: O.authorizeUrl(key, { clientId: values.clientId, redirectUri: values.redirectUri,
    state, codeChallenge: challenge }), provider: key,
    sentence: `You will be asked to approve ${O.PROVIDERS[key].scopes.length} ${O.PROVIDERS[key].scopes.length === 1 ? "permission" : "permissions"} and nothing else.` });
}));

// THE LANDING, AND WHY IT IS NOT WHERE THE TOKEN IS STORED.
//
// A provider's redirect is a top-level browser navigation. It carries no
// Authorization header, so it cannot be an authenticated route, and it is a
// GET, so by the standing rule it may not write. Both problems have the same
// answer: the provider lands the person on the APP, the app shows them what is
// happening, and the app finishes the job with an authenticated POST carrying
// the code. That also makes the signed-in-admin wall below mean something,
// because by then there is a signed-in admin to check against.
//
// This route exists only for a redirect URI registered against the API host by
// mistake or by a provider that insists on it. It reads nothing and writes
// nothing; it forwards the query to the app and stops.
app.get("/oauth/:provider/callback", wrap(async (req, res) => {
  const O = await oauthMod();
  const key = String(req.params.provider || "");
  if (!O.isProvider(key)) return res.status(404).json({ error: "unknown_provider" });
  res.redirect(302, require("../server/shared/publicUrl").oauthLandingUrl(key, req.query));
}));

// COMPLETE. The app sends the code and the state back here, signed in.
// Nothing is stored until the state verifies AGAINST THE SIGNED-IN ADMIN: a
// forged, copied or stale callback writes no token.
app.post("/oauth/:provider/complete", requireAuth, requireAdminUnlessMailbox, checkWriteAccess, wrap(async (req, res) => {
  const O = await oauthMod();
  const key = String(req.params.provider || "");
  if (!O.isProvider(key)) return res.status(404).json({ error: "unknown_provider" });

  const state = String(req.body?.state || "");
  const [raw, sig] = state.split(".");
  const refuse = (reason, sentence) => res.status(400).json({ error: reason, sentence });
  if (!raw || !sig || !stateMatches(raw, sig))
    return refuse("bad_state", "That sign-in did not come from Steward. Nothing was connected.");
  const claim = O.decodeState(raw);
  if (!claim) return refuse("bad_state", "That sign-in did not come from Steward. Nothing was connected.");
  // THE WALL: the state names an org and an admin, and the person standing
  // here must be that admin of that org.
  if (claim.orgId !== req.user.orgId || claim.userId !== req.user.userId)
    return refuse("state_mismatch", "That sign-in was started by somebody else, or for a different organization. Nothing was connected.");

  // Single use, and only if we issued it. The UPDATE is the claim: a second
  // callback with the same state changes no rows and is refused.
  const claimed = await query(
    `UPDATE oauth_states SET used_at=NOW() WHERE state=? AND org_id=? AND provider=?
       AND used_at IS NULL AND expires_at > NOW() RETURNING code_verifier, redirect_uri`,
    [state, req.user.orgId, key]);
  if (!claimed.length)
    return refuse("state_spent", "That sign-in has already been used or has expired. Start again and it will take a moment.");

  const code = String(req.body?.code || "");
  if (!code) return refuse("no_code", "The provider did not send a code back. Nothing was connected.");

  const { values } = oauthEnv(key, O.ENV_VARS);
  const reqSpec = O.tokenRequest(key, { code, redirectUri: claimed[0].redirect_uri || values.redirectUri,
    clientId: values.clientId, clientSecret: values.clientSecret, codeVerifier: claimed[0].code_verifier });
  let tokens = null;
  try {
    const r = await fetch(reqSpec.url, { method: "POST",
      headers: { ...reqSpec.headers,
        ...(reqSpec.basic ? { Authorization: "Basic " + Buffer.from(reqSpec.basic).toString("base64") } : {}) },
      body: reqSpec.body });
    const body = await r.json().catch(() => ({}));
    // FIX-10 D — the STATUS CODE goes to the console; the customer reads the
    // provider's own words or a plain phrase. "Square refused to finish the
    // connection: the provider answered 502" put an HTTP code on her screen.
    if (!r.ok) {
      console.error(`[oauth] ${key} token endpoint answered ${r.status}`);
      throw new Error(body?.error_description || body?.error || "the provider did not accept the request");
    }
    tokens = O.readTokens(body);
    if (!tokens) throw new Error("the provider sent no access token");
  } catch (e) {
    // The message may quote the provider; it never quotes a secret, because
    // the only secrets in this request are in headers we built and did not log.
    console.error(`[oauth] ${key} token exchange failed:`, e.message);
    return res.status(502).json({ error: "exchange_failed",
      sentence: `${O.PROVIDERS[key].label} refused to finish the connection: ${e.message}. Nothing was connected.` });
  }

  const sealed = await sealTokens(req.user.orgId, tokens);
  const expiresAt = tokens.expiresInSeconds
    ? new Date(Date.now() + tokens.expiresInSeconds * 1000).toISOString() : null;
  const who = actor(req);
  const account = key === "intuit" ? String(req.body?.realmId || "") || null : (tokens.merchantId || null);

  const vendorKey = O.vendorKeyOf(key);
  // ── INT-3 — THE EMAIL TOOL'S OWN ROW ────────────────────────────────────
  // A third kind, and its own table, because a mailing list is not a giving
  // source and must not become one more thing the money figures exclude.
  //
  // MAILCHIMP'S DATA CENTRE IS LEARNED HERE, ONCE. Every later call goes to
  // `https://<prefix>.api.mailchimp.com`, and the prefix is a property of the
  // ACCOUNT, not of Steward. Asking for it after the exchange is the only way
  // to know it; hardcoding one works for the first customer and fails for the
  // second.
  // ── INT-4 · A MAILBOX ROW IS KEYED TO THE PERSON ─────────────────────────
  // The signed state already proved this is the same signed-in user who
  // started the flow; that user id is what the row is written against, so one
  // person's consent can never land on another person's record even inside one
  // organisation. The address comes from the provider, never from the browser.
  if (O.PROVIDERS[key].kind === "mailbox") {
    const who_ = actor(req);
    const address = await mailboxAddress(key, tokens.accessToken);
    if (!address) {
      return res.status(502).json({ error: "address_unknown",
        sentence: `${O.PROVIDERS[key].label} approved the connection but would not say which mailbox it is, so Steward cannot tell whose it is. Try connecting again.` });
    }
    // INT-BUILD-1 — did this consent include the calendar? Read from what the
    // provider says it granted, never assumed from what was asked: a person
    // can untick the calendar on Google's screen and still connect mail.
    const CL = await import("../shared/calendarLog.js");
    const calendarOk = CL.calendarGranted(key, tokens.scope);
    await run(
      `INSERT INTO mailbox_connections
         (id,org_id,user_id,provider,address,status,credentials_sealed,token_expires_at,calendar_granted,created_by,created_by_name)
       VALUES (?,?,?,?,?, 'active', ?,?,?,?,?)
       ON CONFLICT (user_id, provider) WHERE status <> 'disconnected'
       DO UPDATE SET address=EXCLUDED.address, credentials_sealed=EXCLUDED.credentials_sealed,
                     token_expires_at=EXCLUDED.token_expires_at, calendar_granted=EXCLUDED.calendar_granted,
                     status='active', last_error=NULL, last_error_at=NULL, updated_at=NOW()`,
      [newId("mbx"), req.user.orgId, req.user.userId, key, address, sealed, expiresAt,
       calendarOk, who_.id, who_.name]);
    await writeAuditLog(req.user.orgId, who_.id, who_.name, "mailbox_connected", "mailbox", key, {}).catch(() => {});
    const ML = await mailboxMod();
    // FIX-34: each API this connection needs is asked one cheap question now,
    // so a switched-off API is named on the card instead of a silent nothing.
    const [made] = await query(`SELECT * FROM mailbox_connections WHERE user_id=? AND org_id=? AND provider=? AND status='active'`,
      [req.user.userId, req.user.orgId, key]);
    const apis = made ? await runApiCheck(made).catch(() => null) : null;
    const apiRefused = (apis || []).filter(a => a.ok === false).map(a => a.sentence);
    // SCALE-2 · THE FIRST READ IS A BACKGROUND JOB (routes/jobs.js
    // mailboxFirstRead), so the answer never waits on a big mailbox. The card
    // shows how far it has got until it finishes.
    let reading = false;
    if (made) {
      await run(`UPDATE mailbox_connections SET read_progress=0 WHERE id=?`, [made.id]);
      reading = !!(await require("../server/jobs/jobQueue").enqueue({ name: "mailboxFirstRead", orgId: req.user.orgId,
        key: "mailboxFirstRead:" + made.id, payload: { connectionId: made.id }, priority: 2 }).catch(e => {
          console.error("[mailbox] first read not queued:", e.message); return null; }));
      if (!reading) await run(`UPDATE mailbox_connections SET read_progress=NULL WHERE id=? AND NOT EXISTS
        (SELECT 1 FROM job_queue WHERE key=? AND status IN ('waiting','running'))`, [made.id, "mailboxFirstRead:" + made.id]);
    }
    return res.json({ ok: true, provider: key, account: address, needsTenantChoice: false, tenants: null,
      calendarGranted: calendarOk, firstSync: false, reading, apis,
      sentence: `${address} is connected, and Steward holds the permission encrypted. ${ML.FIELDS_SENTENCE}`
        + (apiRefused.length ? " " + apiRefused.join(" ") : "")
        + (calendarOk ? "" : " The calendar was not included, so meetings will not appear until you add it.") });
  }
  if (O.PROVIDERS[key].kind === "email") {
    let prefix = null, accountName = null;
    if (O.PROVIDERS[key].metadataUrl) {
      const meta = await mailchimpMetadata(O.PROVIDERS[key].metadataUrl, tokens.accessToken);
      if (!meta) {
        return res.status(502).json({ error: "metadata_failed",
          sentence: `${O.PROVIDERS[key].label} approved the connection but would not say which data center the account is in, so Steward cannot call it yet. Try connecting again.` });
      }
      prefix = meta.dc; accountName = meta.accountName;
    }
    // The webhook secret lives IN the URL because that is the only
    // verification Mailchimp offers. It is per org, per connection, and it is
    // never returned to the browser: the screen is told the webhook is set, not
    // what it is.
    const webhookSecret = crypto.randomBytes(24).toString("base64url");
    await run(
      `INSERT INTO email_marketing_connections
         (id,org_id,provider,status,credentials_sealed,server_prefix,account_name,
          webhook_secret,token_expires_at,created_by,created_by_name)
       VALUES (?,?,?, 'active', ?,?,?,?,?,?,?)
       ON CONFLICT (org_id, provider) WHERE status <> 'disconnected'
       DO UPDATE SET status='active', credentials_sealed=EXCLUDED.credentials_sealed,
                     server_prefix=EXCLUDED.server_prefix, account_name=EXCLUDED.account_name,
                     token_expires_at=EXCLUDED.token_expires_at,
                     last_error=NULL, last_error_at=NULL, updated_at=NOW()`,
      [newId("emc"), req.user.orgId, vendorKey, sealed, prefix, accountName,
       webhookSecret, expiresAt, who.id, who.name]);
    await writeAuditLog(req.user.orgId, who.id, who.name, "oauth_connected", "connection", key, {}).catch(() => {});
    const EM = await emailMarketingMod();
    return res.json({ ok: true, provider: key, account: accountName, needsTenantChoice: false, tenants: null,
      needsMapping: true,
      sentence: `${O.PROVIDERS[key].label} is connected and Steward holds the token encrypted. Nothing is sent to it until you choose which ${EM.audienceNoun(vendorKey)} to keep in step.` });
  }
  if (O.PROVIDERS[key].kind === "bookkeeping") {
    // FIX-20: a reconnect that lands on a DIFFERENT company keeps the mapping
    // but marks which company it was chosen in (when it does not say), so
    // qboSync.readMapping refuses to post this company's gifts to the other
    // company's account numbers.
    await run(`UPDATE bookkeeping_connections
                  SET mapping = jsonb_set(mapping, '{qbo,realmId}', to_jsonb(realm_id::text))
                WHERE org_id=? AND vendor=? AND status <> 'disconnected' AND realm_id IS NOT NULL
                  AND realm_id IS DISTINCT FROM ? AND mapping->'qbo' IS NOT NULL AND mapping->'qbo'->'realmId' IS NULL`,
      [req.user.orgId, vendorKey, account]);
    // FIX-34 Q: AUTO-SYNC STARTS OFF ON EVERY NEW CONNECTION. A connect is
    // not consent to send; turning auto-sync on is a separate, later choice,
    // and it cannot be made until every fund is mapped.
    if (vendorKey === "quickbooks") await run("UPDATE orgs SET qbo_auto_sync=false WHERE id=?", [req.user.orgId]);
    await run(
      `INSERT INTO bookkeeping_connections (id,org_id,vendor,status,realm_id,credentials_sealed,token_expires_at,
                                            mapping,connected_by,connected_by_name,created_by,created_by_name)
       VALUES (?,?,?, 'active', ?, ?, ?, '{}'::jsonb, ?,?,?,?)
       ON CONFLICT (org_id, vendor) WHERE status <> 'disconnected'
       DO UPDATE SET status='active', realm_id=EXCLUDED.realm_id, credentials_sealed=EXCLUDED.credentials_sealed,
                     token_expires_at=EXCLUDED.token_expires_at, last_error=NULL, updated_at=NOW()`,
      [newId("bkc"), req.user.orgId, vendorKey, account, sealed, expiresAt,
       who.id, who.name, who.id, who.name]);
  } else {
    await run(
      `INSERT INTO giving_sources (id,org_id,provider,display_name,status,credentials_sealed,token_expires_at,
                                   provider_account_id,created_by,created_by_name)
       VALUES (?,?,?,?, 'active', ?, ?, ?, ?, ?)
       ON CONFLICT (org_id, provider) WHERE status <> 'disconnected'
       DO UPDATE SET status='active', credentials_sealed=EXCLUDED.credentials_sealed,
                     token_expires_at=EXCLUDED.token_expires_at,
                     provider_account_id=EXCLUDED.provider_account_id, last_error=NULL, updated_at=NOW()`,
      [newId("gsrc"), req.user.orgId, vendorKey, O.PROVIDERS[key].label, sealed, expiresAt,
       account, who.id, who.name]);
  }
  await writeAuditLog(req.user.orgId, who.id, who.name, "oauth_connected", "connection", key, {}).catch(() => {});

  // ── XERO'S SECOND QUESTION ────────────────────────────────────────────
  // A Xero login can hold several organisations, and consent does not say
  // which one. One is chosen for you; more than one is a question, never a
  // guess. Posting a deposit to the wrong Xero organisation is not a setting
  // somebody notices later, it is somebody else's books.
  let tenants = null;
  if (key === "xero") {
    tenants = await xeroTenants(tokens.accessToken);
    if (tenants && tenants.length === 1) {
      await run(`UPDATE bookkeeping_connections SET realm_id=?, updated_at=NOW() WHERE org_id=? AND vendor='xero' AND status <> 'disconnected'`,
        [tenants[0].id, req.user.orgId]);
    }
  }
  const needsTenantChoice = key === "xero" && (!tenants || tenants.length !== 1);
  res.json({ ok: true, provider: key, account, needsTenantChoice, tenants,
    sentence: needsTenantChoice
      ? `${O.PROVIDERS[key].label} is connected. It holds ${tenants ? tenants.length : "several"} organizations, so choose which one Steward should post to before anything is sent.`
      : `${O.PROVIDERS[key].label} is connected. Steward asked for ${O.PROVIDERS[key].scopes.length} ${O.PROVIDERS[key].scopes.length === 1 ? "permission" : "permissions"} and holds the tokens encrypted.` });
}));

// The OAuth provider a stored vendor key came from: the reverse of
// `vendorKeyOf`, so the send path can ask for a token by the name it has.
function oauthKeyFor(vendor) {
  return String(vendor) === "quickbooks" ? "intuit" : String(vendor);
}


// ── INT-4 · WHOSE MAILBOX IS THIS ──────────────────────────────────────────

// ── INT-3 — WHICH DATA CENTRE THIS MAILCHIMP ACCOUNT LIVES IN ──────────────
// Returns null if Mailchimp could not be asked, which is a refusal rather than
// a guess: a wrong prefix is not a setting somebody fixes later, it is every
// subsequent call going to a host that knows nothing about this account.
async function mailchimpMetadata(url, accessToken) {
  try {
    const r = await fetch(url, {
      // Mailchimp's metadata endpoint wants this exact scheme word, not Bearer.
      headers: { Authorization: "OAuth " + accessToken, Accept: "application/json" } });
    if (!r.ok) { console.error(`[oauth] mailchimp metadata answered ${r.status}`); return null; }
    const body = await r.json();
    const dc = body && (body.dc || null);
    if (!dc) return null;
    return { dc: String(dc), accountName: body.accountname || body.login?.login_name || null };
  } catch (e) { console.error("[oauth] mailchimp metadata failed:", e.message); return null; }
}

// Which Xero organisations this consent covers. Returns null if Xero could not
// be asked, which is a reason to ASK the person rather than to pick for them.
async function xeroTenants(accessToken) {
  try {
    const r = await fetch("https://api.xero.com/connections",
      { headers: { Authorization: "Bearer " + accessToken, Accept: "application/json" } });
    if (!r.ok) return null;
    const body = await r.json();
    if (!Array.isArray(body)) return null;
    return body.map(t => ({ id: t.tenantId, name: t.tenantName || t.tenantId, type: t.tenantType || null }));
  } catch { return null; }
}

// THE ANSWER TO THAT QUESTION. The id is checked against Xero's own live list
// rather than taken from the browser: a tenant id typed into a request is not
// evidence that this consent covers it.
app.post("/oauth/xero/tenant", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [c] = await query(`SELECT * FROM bookkeeping_connections WHERE org_id=? AND vendor='xero' AND status <> 'disconnected'`, [orgId]);
  if (!c) return res.status(404).json({ error: "not_connected" });
  const token = await accessTokenFor(orgId, c, "xero");
  if (!token.ok) return res.status(token.status).json(token.body);
  const tenants = await xeroTenants(token.accessToken);
  if (!tenants) return res.status(502).json({ error: "xero_unreachable",
    sentence: "Xero did not answer when Steward asked which organizations this connection covers. Nothing was changed." });
  const wanted = String(req.body?.tenantId || "");
  const match = tenants.find(t => t.id === wanted);
  if (!match) return res.status(400).json({ error: "unknown_tenant", tenants,
    sentence: "That is not one of the organizations this Xero connection covers, so Steward did not choose it." });
  await run(`UPDATE bookkeeping_connections SET realm_id=?, updated_at=NOW() WHERE id=? AND org_id=?`, [match.id, c.id, orgId]);
  await writeAuditLog(orgId, actor(req).id, actor(req).name, "oauth_tenant_chosen", "connection", "xero",
    { tenantId: match.id, tenantName: match.name }).catch(() => {});
  res.json({ ok: true, tenantId: match.id, tenantName: match.name,
    sentence: `Steward will post to ${match.name}, and to no other Xero organization.` });
}));

// ── A LIVE ACCESS TOKEN, REFRESHED BEFORE IT EXPIRES ──────────────────────
// Every path that talks to a provider asks for the token here rather than
// reading the sealed blob itself. It refreshes with five minutes to spare,
// because a token that expires halfway through a send turns one deposit into a
// retry, and INT-2's whole safety model is about not retrying into a second
// deposit. A 401 from the provider is the other trigger, once: the caller
// passes `force` and gets a fresh token or a typed refusal.
//
// Nothing here is logged. The refusal a caller may show says the connection
// needs signing in again; it never says what was in the blob.
async function accessTokenFor(orgId, row, providerKey, { force = false } = {}) {
  const O = await oauthMod();
  const refuse = (status, error, sentence) => ({ ok: false, status, body: { error, sentence } });
  if (!row?.credentials_sealed)
    return refuse(409, "not_connected", `${O.PROVIDERS[providerKey].label} is not connected, so Steward has nothing to send with.`);
  let bag;
  try {
    const { openBag } = await import("../shared/secretBox.js");
    bag = openBag(row.credentials_sealed, { aad: orgId });
  } catch {
    // A blob that will not open for THIS org is either a missing key or a row
    // that does not belong here. Either way it is a refusal, never a retry.
    return refuse(503, "credentials_unreadable",
      `Steward could not open the stored ${O.PROVIDERS[providerKey].label} credentials. Disconnect and connect again, and nothing already imported is affected.`);
  }
  const stale = force || O.needsRefresh(row.token_expires_at ? new Date(row.token_expires_at).toISOString() : null,
                                        new Date().toISOString());
  if (!stale) return { ok: true, accessToken: bag.accessToken };
  if (!bag.refreshToken)
    return refuse(409, "reauth_needed", `${O.PROVIDERS[providerKey].label} needs signing in again: this connection has no refresh token.`);

  const { values } = oauthEnv(providerKey, O.ENV_VARS);
  const spec = O.tokenRequest(providerKey, { refreshToken: bag.refreshToken,
    clientId: values.clientId, clientSecret: values.clientSecret });
  let fresh;
  try {
    const r = await fetch(spec.url, { method: "POST",
      headers: { ...spec.headers,
        ...(spec.basic ? { Authorization: "Basic " + Buffer.from(spec.basic).toString("base64") } : {}) },
      body: spec.body });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) {
      console.error(`[oauth] ${providerKey} refresh endpoint answered ${r.status}`);
      throw new Error(body?.error_description || body?.error || "the provider did not accept the request");
    }
    fresh = O.readTokens(body);
    if (!fresh) throw new Error("the provider sent no access token");
  } catch (e) {
    console.error(`[oauth] ${providerKey} refresh failed:`, e.message);
    return refuse(409, "reauth_needed",
      `${O.PROVIDERS[providerKey].label} would not renew Steward's access: ${e.message}. Connect it again when you have a moment.`);
  }
  // A refresh usually ROTATES the refresh token, and losing the new one locks
  // the connection out at the next renewal, so the whole bag is re-sealed.
  const sealed = await sealTokens(orgId, { accessToken: fresh.accessToken,
    refreshToken: fresh.refreshToken || bag.refreshToken, scope: fresh.scope || bag.scope || null });
  const expiresAt = fresh.expiresInSeconds ? new Date(Date.now() + fresh.expiresInSeconds * 1000).toISOString() : null;
  // INT-3 — THREE KINDS, THREE TABLES. A refresh that writes the rotated token
  // to the wrong table changes no rows and fails silently: the next renewal
  // then presents a refresh token the provider has already retired, and the
  // connection locks itself out. The kind picks the table, once.
  const kind = O.PROVIDERS[providerKey].kind;
  // INT-4 — a mailbox row is keyed by USER, so its update is too. A rotated
  // Google refresh token written against the org would change no rows and the
  // connection would lock itself out at the next renewal.
  if (kind === "mailbox") {
    await run(
      `UPDATE mailbox_connections SET credentials_sealed=?, token_expires_at=?, updated_at=NOW()
        WHERE org_id=? AND provider=? AND status <> 'disconnected' AND user_id=?`,
      [sealed, expiresAt, orgId, providerKey, row.user_id]);
    return { ok: true, accessToken: fresh.accessToken, refreshed: true };
  }
  const sql = kind === "bookkeeping"
    ? `UPDATE bookkeeping_connections SET credentials_sealed=?, token_expires_at=?, updated_at=NOW() WHERE org_id=? AND vendor=? AND status <> 'disconnected'`
    : kind === "email"
    ? `UPDATE email_marketing_connections SET credentials_sealed=?, token_expires_at=?, updated_at=NOW() WHERE org_id=? AND provider=? AND status <> 'disconnected'`
    : `UPDATE giving_sources SET credentials_sealed=?, token_expires_at=?, updated_at=NOW() WHERE org_id=? AND provider=? AND status <> 'disconnected'`;
  await run(sql, [sealed, expiresAt, orgId, O.vendorKeyOf(providerKey)]);
  return { ok: true, accessToken: fresh.accessToken, refreshed: true };
}

sharedAccessTokenFor = accessTokenFor;

// DISCONNECT. Revokes where the provider supports it, deletes the tokens, and
// keeps every record already imported: what came in is the organisation's own
// history and Steward has no business deleting it to tidy up after itself.
app.post("/oauth/:provider/disconnect", requireAuth, requireAdminUnlessMailbox, checkWriteAccess, wrap(async (req, res) => {
  const O = await oauthMod();
  const key = String(req.params.provider || "");
  if (!O.isProvider(key)) return res.status(404).json({ error: "unknown_provider" });
  // THREE KINDS, THREE TABLES, ONE PROMISE. Whichever it is, disconnecting
  // drops the tokens and keeps every record already brought in: the campaigns
  // on a donor's timeline and the opt-outs they produced do not vanish because
  // somebody unplugged the tool that reported them.
  const kind = O.PROVIDERS[key].kind;
  // ── INT-4 · DISCONNECTING A MAILBOX, AND THE SECOND CHOICE ──────────────
  // The default keeps what was already logged: those conversations are the
  // organisation's record of its own relationships, and they do not belong to
  // whoever happened to be holding the mailbox. But she may also say "and
  // remove everything I logged", because she is entitled to undo what her own
  // consent put there. It is HER rows only, matched by the actor that wrote
  // them, never another colleague's.
  if (kind === "mailbox") {
    const purge = req.body && req.body.removeLogged === true;
    const r = await run(
      `UPDATE mailbox_connections SET status='disconnected', credentials_sealed=NULL, token_expires_at=NULL,
              paused=false, updated_at=NOW()
        WHERE org_id=? AND provider=? AND user_id=? AND status <> 'disconnected'`,
      [req.user.orgId, key, req.user.userId]);
    if (r && r.changes === 0) return res.status(404).json({ error: "not_connected" });
    let removed = 0;
    if (purge) {
      const d = await run(
        `DELETE FROM interactions
          WHERE org_id=? AND type='email' AND created_by=?`,
        [req.user.orgId, `system:mailbox/${key}/${req.user.userId}`]);
      removed = (d && d.changes) || 0;
    }
    await writeAuditLog(req.user.orgId, actor(req).id, actor(req).name,
      purge ? "mailbox_disconnected_purged" : "mailbox_disconnected", "mailbox", key, { removed }).catch(() => {});
    return res.json({ ok: true, removed,
      sentence: purge
        ? `Disconnected, and the ${removed} conversation${removed === 1 ? "" : "s"} you logged from that mailbox ${removed === 1 ? "has" : "have"} been removed.`
        : "Disconnected. Steward will not read anything else from that mailbox, and the conversations already logged are still on the records." });
  }
  if (key === "intuit") await revokeIntuit(req.user.orgId);
  const table = kind === "bookkeeping" ? "bookkeeping_connections"
              : kind === "email" ? "email_marketing_connections" : "giving_sources";
  const col = kind === "bookkeeping" ? "vendor" : "provider";
  const r = await run(
    `UPDATE ${table} SET status='disconnected', credentials_sealed=NULL, token_expires_at=NULL, updated_at=NOW()
      WHERE org_id=? AND ${col}=? AND status <> 'disconnected'`, [req.user.orgId, O.vendorKeyOf(key)]);
  if (r && r.changes === 0) return res.status(404).json({ error: "not_connected" });
  await writeAuditLog(req.user.orgId, actor(req).id, actor(req).name, "oauth_disconnected", "connection", key, {}).catch(() => {});
  res.json({ ok: true,
    sentence: `Disconnected. Steward will not read or send anything else through ${O.PROVIDERS[key].label}, and every record it already brought in is still here.` });
}));

// ═══ INT-4 · HER OWN INBOX ═════════════════════════════════════════════════
//
// Every route here is scoped to `req.user.userId` and not to the org. An admin
// cannot read, pause, purge or disconnect a colleague's mailbox from any of
// them: the connection is hers, and the only thing the organisation gets is the
// conversations she chose to log.
//
// WHAT IS NEVER HERE: a send. There is no route below that writes a message,
// and the scopes in shared/oauth.js could not authorise one if there were.

// FIX-34 · ASK EACH API ONE CHEAP QUESTION (apiCheck.js) and keep the answer
// on the connection, so the card names the one that is off.
async function runApiCheck(conn) {
  const APIC = require("../server/org/apiCheck");
  const token = await mailboxAccessToken(conn, conn.org_id, conn.provider);
  if (!token) return null;
  const apis = await APIC.checkApis(conn.provider, token, { calendarGranted: conn.calendar_granted === true });
  await run(`UPDATE mailbox_connections SET api_check=?, api_checked_at=NOW() WHERE id=?`, [JSON.stringify(apis), conn.id]);
  conn.api_check = apis;
  return apis;
}
const apiRefusals = conn => {
  const a = typeof conn.api_check === "string" ? JSON.parse(conn.api_check || "null") : conn.api_check;
  return Array.isArray(a) ? a.filter(x => x && x.ok === false) : [];
};

// FIX-33 · ONE CONNECTION'S HEALTH, from its own run rows. Every number here
// is one person's own mailbox; nothing about a colleague's is ever read.
const STALE_MS = 2 * 3600e3;
const clock = (ts, tz) => new Date(ts).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz || "America/New_York" });
async function mailboxHealth(conn) {
  const label = conn.provider === "google" ? "Gmail" : "Outlook";
  const tz = (await orgTz(conn.org_id)).timezone || "America/New_York";
  const one = async (sql, args) => (await query(sql, args))[0] || {};
  const mailOk = (await one(`SELECT MAX(finished_at) AS t FROM mailbox_sync_runs WHERE user_id=? AND provider=? AND kind='mail' AND ok`, [conn.user_id, conn.provider])).t || null;
  const calOk = (await one(`SELECT MAX(finished_at) AS t FROM mailbox_sync_runs WHERE user_id=? AND provider=? AND kind='calendar' AND ok`, [conn.user_id, conn.provider])).t || null;
  const lastFail = await one(`SELECT error, finished_at FROM mailbox_sync_runs WHERE user_id=? AND provider=? AND ok=false
                                 ORDER BY started_at DESC LIMIT 1`, [conn.user_id, conn.provider]);
  const actorId = `system:mailbox/${conn.provider}/${conn.user_id}`;
  const today = orgToday(await orgTz(conn.org_id));   // ORG_TZ_SEAM_OK
  const counts = await one(
    `SELECT COUNT(*) FILTER (WHERE LEFT(i.date,10) = ?)::int AS today,
            COUNT(*) FILTER (WHERE i.created_at >= NOW() - INTERVAL '7 days')::int AS week
       FROM interactions i WHERE i.org_id=? AND i.type='email' AND i.created_by=?`, [today, conn.org_id, actorId]);
  const meetings = await one(`SELECT COUNT(*)::int AS n FROM calendar_events WHERE org_id=? AND owner_user_id=? AND provider=?`,
    [conn.org_id, conn.user_id, conn.provider]);
  const pushed = await one(`SELECT COUNT(*)::int AS n FROM calendar_pushes WHERE org_id=? AND user_id=? AND provider=?`,
    [conn.org_id, conn.user_id, conn.provider]);
  const refused = conn.status === "error";
  // The newest failure counts only if nothing has succeeded since.
  const failNewer = lastFail.finished_at && (!mailOk || new Date(lastFail.finished_at) > new Date(mailOk));
  const apisOff = apiRefusals(conn);
  const lastError = refused ? (conn.last_error || `${label} refused Steward's permission. Reconnect to keep it working.`)
    : apisOff.length ? apisOff.map(a => a.sentence).join(" ")
    : failNewer ? lastFail.error : (conn.calendar_granted && conn.calendar_error) || null;
  const since = new Date(conn.created_at || Date.now()).getTime();
  const stale = !conn.paused && (refused || (mailOk ? Date.now() - new Date(mailOk).getTime() > STALE_MS : Date.now() - since > STALE_MS));
  // PUSH-1 · INSTANT UPDATES, per connection: on (with when the last notice
  // came), or paused and why, with the cadence the tick is using. Absent when
  // the server has no instant updates set up, because then nothing changed.
  const MP = require("../server/mail/mailboxPush");
  const pushRows = await query(`SELECT * FROM mailbox_push WHERE connection_id=?`, [conn.id]).catch(() => []);
  const pMail = MP.pushState(conn, pushRows, "mail"), pCal = MP.pushState(conn, pushRows, "calendar");
  const parts = [pMail, pCal].filter(p => p.configured);
  const pAll = !parts.length ? null : {
    configured: true, on: parts.every(p => p.on),
    paused: (parts.find(p => p.paused) || {}).paused || null,
    lastNoticeAt: parts.map(p => p.lastNoticeAt).filter(Boolean).sort().pop() || null,
  };
  const instant = pAll ? { on: pAll.on, sentence: MP.instantSentence(pAll, conn.provider), lastNoticeAt: pAll.lastNoticeAt,
    pollEveryMinutes: pAll.on ? MP.SAFETY_POLL_MS / 60e3 : MP.FALLBACK_POLL_MS / 60e3 } : null;
  // SCALE-2 · the first read's progress, only while its job is still waiting
  // or running (a read whose process died never leaves a line stuck at 40%).
  const reading = conn.read_progress != null && await require("../server/jobs/jobQueue").keyBusy("mailboxFirstRead:" + conn.id).catch(() => false)
    ? { pct: Math.max(0, Math.min(99, Number(conn.read_progress) || 0)) } : null;
  const banner = !stale ? null : mailOk
    ? `Steward hasn't read your ${label} since ${clock(mailOk, tz)}. Reconnect`
    : `Steward hasn't been able to read your ${label} yet. Reconnect`;
  return {
    lastMailReadAt: mailOk, lastCalendarReadAt: conn.calendar_granted ? calOk : null,
    loggedToday: counts.today || 0, loggedWeek: counts.week || 0,
    meetingsFound: meetings.n || 0, eventsPushed: pushed.n || 0,
    lastError, lastErrorAt: refused ? conn.last_error_at : apisOff.length ? conn.api_checked_at : failNewer ? lastFail.finished_at : null,
    apis: apisOff.map(a => ({ api: a.api, label: a.label, reason: a.reason, sentence: a.sentence })),
    stale, banner, instant, reading,
    definition: "From Steward's own record of every read. Messages logged counts emails with people on file that this connection added to their records; meetings found counts calendar events with someone on file. Instant updates means Google or Microsoft tells Steward the moment something changes; Steward still reads on its own every 30 minutes, or every 5 when they are paused.",
  };
}

// WHAT IS CONNECTED, FOR ME. Never another person's row.
app.get("/mailbox", requireAuth, wrap(async (req, res) => {
  const O = await oauthMod();
  const ML = await mailboxMod();
  const mine = await query(
    `SELECT * FROM mailbox_connections WHERE user_id=? AND org_id=? AND status <> 'disconnected'`,
    [req.user.userId, req.user.orgId]);
  const never = await query(
    `SELECT id, pattern, kind FROM mailbox_never_log WHERE user_id=? ORDER BY pattern`, [req.user.userId]);
  const [org] = await query("SELECT id, org_kind FROM orgs WHERE id=?", [req.user.orgId]);
  const demo = ML.isDemoMailboxOrg(org);
  // A demo's "connected" Gmail is built here, never stored: no row, no token,
  // and the sync tick has nothing to find.
  const exampleSync = new Date(); exampleSync.setHours(7, 0, 0, 0);
  const example = demo ? { provider: "google", address: req.user.email || "you@example.org", paused: false,
    last_synced_at: exampleSync.toISOString(), last_logged_count: null, example: true } : null;
  const byProvider = Object.fromEntries(mine.map(r => [r.provider, r]));
  if (example && !byProvider.google) byProvider.google = example;
  // FIX-33 · THE HEALTH PANEL. "Connected" is never shown without when it
  // last read, from the run rows themselves (mailbox_sync_runs).
  const health = {};
  for (const r of mine) if (!demo) health[r.provider] = await mailboxHealth(r);
  const providers = O.PROVIDER_KEYS.filter(k => O.PROVIDERS[k].kind === "mailbox").map(k => {
    const p = O.PROVIDERS[k];
    const row0 = byProvider[k] || null;
    // On a demo org every connection is the example (Harborlight's seed
    // writes one with no token), so it gets no Pause and no Disconnect.
    const row = row0 && demo ? { ...row0, example: true } : row0;
    const { values, names } = oauthEnv(k, O.ENV_VARS);
    const missing = ["clientId", "clientSecret", "redirectUri"].filter(f => !values[f]).map(f => names[f]);
    return {
      key: k, label: p.label, scopes: p.scopes, configured: missing.length === 0, missing,
      connected: !!row, address: row?.address || null, paused: row?.paused === true,
      lastSyncedAt: row?.last_synced_at || null, lastLoggedCount: row?.last_logged_count ?? null,
      lastError: row?.last_error || null,
      health: health[k] || null,
      reviewNote: p.reviewNote || null, example: row?.example === true,
      // INT-BUILD-1 — mail can be connected without the calendar (every INT-4
      // connection, or somebody who unticked it). That is a prompt, not an error.
      calendarGranted: !!row && (row.example === true || row.calendar_granted === true),
      calendarSyncedAt: row?.calendar_synced_at || (row?.example ? row.last_synced_at : null),
      // Shown beside the Gmail button until GOOGLE_APP_VERIFIED is set.
      unverifiedNote: k === "google" && process.env.GOOGLE_APP_VERIFIED !== "true" ? ML.GOOGLE_UNVERIFIED_SENTENCE : null,
      sentence: row?.example
        ? `An example connection. ${ML.DEMO_CONNECT_SENTENCE}`
        : missing.length && !demo
        ? O.providerUnavailableSentence(p.label)
        : row
          ? (row.paused ? `Paused. Nothing new is being read from ${row.address}.`
                        : `Connected to ${row.address}. Only messages to or from someone on file are kept.`)
          : `Connect your own ${p.label} and your conversations with people on file will log themselves.`,
    };
  });
  for (const p of providers) p.badge = require("../server/connections/checks").mailboxBadge(p, { demo, row: byProvider[p.key] });   // HONEST-3 item 1
  // YOUR TEAM: who has connected, which provider, and when it last read.
  // Names only. A colleague's address, list and switches stay hers.
  const teamRows = await query(
    `SELECT u.id, u.name, u.email, m.provider, m.status, m.paused, m.last_synced_at
       FROM users u LEFT JOIN mailbox_connections m
         ON m.user_id = u.id AND m.org_id = u.org_id AND m.status <> 'disconnected'
      WHERE u.org_id = ? ORDER BY u.name, m.provider`, [req.user.orgId]);
  const teamBy = new Map();
  for (const r of teamRows) {
    const t = teamBy.get(r.id) || { id: r.id, name: r.name || r.email, you: r.id === req.user.userId, connections: [] };
    if (r.provider) t.connections.push({ provider: r.provider, label: O.PROVIDERS[r.provider]?.label || r.provider,
      paused: r.paused === true, broken: r.status === "error", lastSyncedAt: r.last_synced_at || null, example: demo });
    teamBy.set(r.id, t);
  }
  if (example) {
    const me = teamBy.get(req.user.userId);
    if (me && !me.connections.length)
      me.connections.push({ provider: "google", label: "Gmail", paused: false, broken: false,
        lastSyncedAt: example.last_synced_at, example: true });
  }
  res.json({
    providers, neverLog: never, demo, demoSentence: demo ? ML.DEMO_CONNECT_SENTENCE : null,
    banner: Object.values(health).map(h => h && h.banner).find(Boolean) || null,
    connected: providers.some(p => p.connected),
    team: [...teamBy.values()],
    teamDefinition: "Everyone on your team, and whether their own inbox is connected. Each person connects their own; nobody can connect a colleague's.",
    fieldsLogged: ML.FIELDS_LOGGED, fieldsSentence: ML.FIELDS_SENTENCE,
    calendarSentence: (await import("../shared/calendarLog.js")).CALENDAR_FIELDS_SENTENCE,
    touchSentence: ML.TOUCH_SENTENCE,
    definition: "Your own mailbox. Steward logs only the messages to or from a person already in Steward, and keeps nothing at all about any other message.",
  });
}));

// PAUSE. Hers, and a switch rather than a disconnect: the tokens stay so she
// can turn it back on without another consent screen.
app.post("/mailbox/:provider/pause", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const O = await oauthMod();
  const key = String(req.params.provider || "");
  if (!O.isProvider(key) || O.PROVIDERS[key].kind !== "mailbox")
    return res.status(404).json({ error: "unknown_provider" });
  const paused = req.body?.paused !== false;
  const r = await run(
    `UPDATE mailbox_connections SET paused=?, updated_at=NOW()
      WHERE user_id=? AND org_id=? AND provider=? AND status <> 'disconnected'`,
    [paused, req.user.userId, req.user.orgId, key]);
  if (r && r.changes === 0) return res.status(404).json({ error: "not_connected" });
  res.json({ ok: true, paused,
    sentence: paused
      ? "Paused. Steward will read nothing new from your mailbox until you turn it back on, and what is already logged stays."
      : "On again. Steward will pick up from where it stopped." });
}));

// THE NEVER-LOG LIST. Hers alone: no admin route reads or writes this table.
app.post("/mailbox/never-log", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const ML = await mailboxMod();
  const v = ML.validateNeverLog(req.body?.pattern);
  if (!v.ok) return res.status(400).json({ error: v.error });
  await run(
    `INSERT INTO mailbox_never_log (id,user_id,org_id,pattern,kind) VALUES (?,?,?,?,?)
     ON CONFLICT (user_id, pattern) DO NOTHING`,
    [newId("nvr"), req.user.userId, req.user.orgId, v.value, v.kind]);
  res.status(201).json({ ok: true, pattern: v.value, kind: v.kind,
    sentence: v.kind === "domain"
      ? `Nothing from anyone at ${v.value} will be logged, and nothing already logged from them is kept.`
      : `Nothing to or from ${v.value} will be logged.` });
}));

app.delete("/mailbox/never-log/:id", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const r = await run(`DELETE FROM mailbox_never_log WHERE id=? AND user_id=?`,
    [req.params.id, req.user.userId]);
  if (!r.changes) return res.status(404).json({ error: "Not found" });
  res.json({ ok: true, sentence: "Removed from your never-log list. Steward does not go back for anything it skipped." });
}));

// "DO NOT LOG THIS ONE" — removes the interaction AND remembers, so the next
// sync does not put it straight back. Remembering is the whole point: without
// the exclusion row, deleting a logged email lasts until the next pass.
app.post("/mailbox/forget", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const interactionId = String(req.body?.interactionId || "");
  if (!interactionId) return res.status(400).json({ error: "interactionId is required" });
  const [row] = await query(
    `SELECT id, org_id, metadata FROM interactions WHERE id=? AND org_id=?`,
    [interactionId, req.user.orgId]);
  if (!row) return res.status(404).json({ error: "Not found" });
  const meta = typeof row.metadata === "string" ? JSON.parse(row.metadata || "{}") : (row.metadata || {});
  const provider = String(meta.provider || "google");
  const messageId = String(meta.message_id || meta.gmail_message_id || "");
  if (messageId) {
    await run(
      `INSERT INTO mailbox_exclusions (id,org_id,user_id,provider,message_id) VALUES (?,?,?,?,?)
       ON CONFLICT (org_id, provider, message_id) DO NOTHING`,
      [newId("mex"), req.user.orgId, req.user.userId, provider, messageId]);
  }
  await run(`DELETE FROM interactions WHERE id=? AND org_id=?`, [interactionId, req.user.orgId]);
  res.json({ ok: true,
    sentence: "Removed, and Steward will not log that message again." });
}));

// ═══ INT-BUILD-1 · MEETINGS ═════════════════════════════════════════════════
//
// The calendar is read by syncCalendar (server.js) under shared/calendarLog.js.
// What follows is what the screens read and the three things a person can do
// with a meeting: log how it went, move it, and book one. Every write here is
// a POST from a page she is looking at, and every one is audited by the trail
// mounted above every router; none of them sends anything to a donor.

// SYNC NOW, hers. `what` is mail, calendar or both.
app.post("/mailbox/:provider/sync", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const O = await oauthMod();
  const key = String(req.params.provider || "");
  if (!O.isProvider(key) || O.PROVIDERS[key].kind !== "mailbox") return res.status(404).json({ error: "unknown_provider" });
  const what = ["mail", "calendar"].includes(req.body?.what) ? req.body.what : "both";
  // FIX-33: "Read now" on the card. Same runs as the tick, recorded as hers.
  const mail = what !== "calendar" ? await syncMailbox(req.user.userId, req.user.orgId, key, { trigger: "read_now" }).catch(() => ({ logged: 0 })) : null;
  const calendar = what !== "mail" ? await syncCalendar(req.user.userId, req.user.orgId, key, { trigger: "read_now" }).catch(() => ({ kept: 0 })) : null;
  // FIX-34: Check again: each API is asked one cheap question after the reads
  // (so a refused token is still the read's own failure), and a switched-off
  // API is named. A 404 (ok: null) is "not checked", never a refusal.
  const [c0] = await query(`SELECT * FROM mailbox_connections WHERE user_id=? AND org_id=? AND provider=? AND status='active'`,
    [req.user.userId, req.user.orgId, key]);
  const apis = c0 && c0.credentials_sealed && !c0.paused ? await runApiCheck(c0).catch(() => null) : null;
  const apiOff = (apis || []).filter(a => a.ok === false).map(a => a.sentence);
  const running = (mail && mail.reason === "running") || (calendar && calendar.reason === "running");
  const error = apiOff.length ? apiOff.join(" ") : (mail && mail.error) || (calendar && calendar.error) || null;
  const [conn] = await query(`SELECT * FROM mailbox_connections WHERE user_id=? AND org_id=? AND provider=? AND status <> 'disconnected'`,
    [req.user.userId, req.user.orgId, key]);
  res.json({ ok: !error, error, mail: mail ? { logged: mail.logged || 0 } : null, calendar: calendar ? { kept: calendar.kept || 0 } : null,
    health: conn ? await mailboxHealth(conn) : null, apis, running: !!running,
    sentence: error || (running ? "Steward is reading it right now. The numbers update when that read finishes." : "") || `Read just now. ${mail ? `${mail.logged || 0} new ${mail.logged === 1 ? "message" : "messages"} logged` : ""}${mail && calendar ? ", " : ""}${calendar ? `${calendar.kept || 0} ${calendar.kept === 1 ? "meeting" : "meetings"} on your calendar with people on file` : ""}.` });
}));
return { ON_NO_DEPOSIT, accessTokenFor, apiRefusals, calendarMod, emailMarketingMod, figureSources, mailboxMod, meetingNoteMod, oauthKeyFor, payoutReconcile };
}

// SPLIT-4 mount order
// SPLIT-4: the families moved to server/finance/ mount in this order, each after
// the ones it reads; what each mount() hands back, the next one finds on ctx.
const BEFORE = [
  "../server/finance/connectionSeams",
];
const AFTER = [
  "../server/finance/meetings",
  "../server/finance/emailMarketing",
  "../server/finance/bookkeeping",
  "../server/finance/ledger",
];
function mountAll(ctx) {
  const shared = Object.assign({}, ctx);
  for (const m of BEFORE) Object.assign(shared, require(m).mount(shared));
  Object.assign(shared, mount(shared));
  for (const m of AFTER) Object.assign(shared, require(m).mount(shared));
}
// SPLIT-4 mount order end

module.exports = {
  routers, mount: mountAll,
  // The daily pull, published to routes/jobs.js. It rides the existing tick;
  // INT-3 adds no second scheduler.
  meetingBrief: (...args) => require("../server/finance/meetings").meetingBrief(...args),
  composeTodayMeetings: (...args) => require("../server/finance/meetings").composeTodayMeetings(...args),
  processEmailMarketing: (...args) => require("../server/finance/emailMarketing").processEmailMarketing(...args),
  accessTokenFor: (...args) => {
    if (!sharedAccessTokenFor) throw new Error("accessTokenFor called before routes/finance mount()");
    return sharedAccessTokenFor(...args);
  },
  processQboAutoSync: (...args) => require("../server/finance/bookkeeping").processQboAutoSync(...args),
  processQboAutoRead: (...args) => require("../server/finance/bookkeeping").processQboAutoRead(...args),
  processXeroAutoSync: (...args) => require("../server/finance/bookkeeping").processXeroAutoSync(...args),
};
