// server/finance/overview.js — Finance's overview: the restricted position, the overview and its rows,
// imported gifts marked deposited, the month, and the funds detail.
//
// SPLIT-4: moved VERBATIM from routes/finance.js. Nothing in it changed.
//
// routes/finance.js mounts it: its router sits inside finance.js's r0 at the place
// its routes held in the one file, so Express tries them in the same order.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/finance.js") (scripts/lib/readSource.js).
const express = require("express");
const ATTACH = require("../../shared/numbers/attach");   // TRUST-3 item 7: a figure's source is built in one place
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex
const NUM = require("../../shared/numbers");   // NUMBERS-3 — one home for every giving number
const { TODAY } = require("./financeToday");   // CLOCK-1: "today" in a window is the org's day

const routers = {
  r0: express.Router(),
};

function mount(ctx) {
const {
  actor, checkWriteAccess, grantBalanceFrom, grantMoneyRows, money, orgOwns, orgToday, orgTz, query,
  requireAuth, restrictedMod, toDollars, uuid, wrap,
} = ctx;
let app = routers.r0;
// FIX-1 E — the payout reconciliation and the money-in sentences (pure, ESM).
let payoutReconcileMod = null;
const payoutReconcile = () => payoutReconcileMod || (payoutReconcileMod = import("../../shared/payoutReconcile.js"));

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
const BANKED_UNDEPOSITED = require("./notYetDeposited").SQL("g");   // ATLAS-14: one home, Atlas's deposit match reads it too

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
    const NOT_GIFT = `SELECT t.id, t.date, t.amount, 'not a gift' AS type, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d", "COALESCE(d.name, t.vendor_donor)")} AS who, f.name AS fund
                        FROM fin_transactions t LEFT JOIN donors d ON d.id=t.donor_id AND d.org_id=t.org_id LEFT JOIN fin_funds f ON f.id=t.fund_id
                       WHERE t.org_id=? AND t.source='not_a_gift' AND ${NUM.money.LEDGER_LIVE("t")}
                         AND t.date IS NOT NULL AND t.date <> '' AND t.date >= ? AND t.date <= ?`;
    // NUMBERS-3 (D-4): a soft or matching credit row is recognition, not money in.
    const GIFTS = `SELECT g.id, g.date, g.amount, g.type, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS who, f.name AS fund FROM gifts g
         JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
         LEFT JOIN fin_funds f ON f.id=g.fund_id
        WHERE g.org_id=? AND ${NUM.money.LIVE("d")} AND ${NUM.money.MONEY("g")}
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
      ? `g.id, g.date, g.amount, g.payment_method, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS who`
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
      WHERE g.org_id=? AND ${NUM.money.LIVE("d")} AND g.date IS NOT NULL AND g.date <> ''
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
      WHERE g.org_id=? AND ${NUM.money.LIVE("d")} AND ${NUM.money.MONEY("g")}   -- NUMBERS-5: credit rows are not giving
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
  // SCOPE-1 item 4 (wave 193: "Overview's 'Deposits not yet matched $2,515,755.62' is reconciled to the Waiting bucket in
  // one sentence, or one of them is wrong"). Neither is wrong: they are two checks. Deposits not yet matched is the
  // bank's side (checks, cash and transfers from the last 90 days on no deposit, plus payouts not lined up); Waiting
  // to post is the books' side (every gift not posted yet, in any year). The sentence names the part in both, the
  // part posted to the books with no deposit, and the payouts, every cent.
  const waitingVsUnmatched = await NUM.ledgerStatus.waitingVsUnmatched(query, orgId, {
    fyFrom: NUM.fiscalYear.fiscalYearToDate(await orgTz(orgId)).from, bankedSql: BANKED_UNDEPOSITED, unmatchedCents: cents.unmatched });
  // FIX-83 item 1: the Unrestricted balance beside Posted, the difference said in one line that opens its rows.
  const unrestrictedBridge = await NUM.fundBridge.unrestrictedBridge(query, orgId, { unrestrictedCents: cents.unrestricted,
    postedCents: (await NUM.ledgerStatus.ledgerSplit(query, orgId, NUM.fiscalYear.fiscalYearToDate(await orgTz(orgId)).from)).posted.cents });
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
      definition: f.definition, rows: f.key, bridge: f.key === "unrestricted" ? unrestrictedBridge : null,
    })),
    byMonth,
    waitingVsUnmatched,   // SCOPE-1 item 4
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
      `SELECT g.id, g.date, g.amount, g.type, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS who
         FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
        WHERE g.org_id=? AND ${NUM.money.LIVE("d")} AND COALESCE(g.fund_id,'')='' AND ${NUM.money.MONEY("g")}
          AND g.date >= (${TODAY("g.org_id")} - 365)::text
        ORDER BY g.date DESC NULLS LAST, g.created_at DESC NULLS LAST, g.id DESC LIMIT 2000`, [orgId]);
    const total = rows.reduce((a, r) => a + Math.round(Number(r.amount) * 100), 0);
    return res.json({ rows: rows.map(r => ({ ...r, amount: Number(r.amount) })), count: rows.length,
      totalCents: total, total: toDollars(total), foots: true,
      sentence: `${rows.length} ${rows.length === 1 ? "gift" : "gifts"}, ${money.formatCentsPlain(total)}, with no fund on them.` });
  }
  if (key === "importedUndeposited") {
    const rows = await query(
      `SELECT g.id, g.date, g.amount, g.payment_method, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS who, g.import_id, im.name AS import_name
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
require("./recordDeposit").mount({ app, wrap, requireAuth, checkWriteAccess, actor, orgToday, orgTz });   // ATLAS-14: one deposit, its gifts marked
app.post("/finance/imported-deposited", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId, who = actor(req);
  const importId = req.body && req.body.importId ? String(req.body.importId) : null;
  const batchId = newId("dmb");
  const marked = await require("../../db").withTransaction(async (client) => {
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
  const n = await require("../../db").withTransaction(async (client) => {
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
    `SELECT g.id, g.date, g.amount, g.type, g.refunded_in_full, g.amount_asked_at, g.amount_confirmed_at, d.erased_at, ${NUM.scheduled.SCHEDULED("g")} AS scheduled, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS who, f.name AS fund
       FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
       LEFT JOIN fin_funds f ON f.id=g.fund_id
      WHERE g.org_id=? AND d.deleted_at IS NULL AND substring(g.date from 1 for 7) = ?
      ORDER BY g.date DESC NULLS LAST, g.created_at DESC NULLS LAST, g.id DESC LIMIT 2000`, [orgId, m]);
  res.json(require("./monthRows").monthRows(m, rows));   // TRUTH-6: counted gifts, the rest labeled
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
     SELECT gf.fund_id, 'donor', ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")}, ${NUM.fundLines.LINES_CENTS("gf")}
       FROM gifts g JOIN ${NUM.money.GIVER("g")} d ON TRUE
       JOIN ${NUM.fundLines.GIFT_FUND_ROWS("g")} gf ON gf.gift_id = g.id   -- GIFTS-2
      WHERE g.org_id=? AND gf.fund_id IS NOT NULL AND ${NUM.money.LIVE("d")} AND ${NUM.money.MONEY("g")}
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
  // SCOPE-1 item 2 (W-127/131/192: "Received is a fiscal figure while Balance on books is every-year on the same row", and
  // the Calendar Year toggle moved nothing): every figure with a period reads the year basis the page shows, fiscal or
  // calendar, to today; Received and In/out both. Balance and Waiting are every year, and their labels say so.
  const basis = req.query.basis === "calendar" ? "calendar" : "fiscal";
  const fyStart = NUM.fiscalYear.fiscalYearToDate(await orgTz(orgId)).from;
  const fyFrom = basis === "calendar" ? `${today.slice(0, 4)}-01-01` : fyStart;
  const span = { from: fyFrom, to: today };
  const P = NUM.fundScope.periodWords(basis, fyFrom, today);
  const defaultId = await NUM.defaultFund.defaultFundId(query, orgId);
  const books = await NUM.fundCard.fundCard(query, orgId, { fyFrom, today, month: span, defaultId });
  const bridges = await NUM.fundBridge.receivedBridges(query, orgId, { books, from: fyFrom, to: today });   // FIX-83 item 1: why Posted in and Received differ

  res.json({
    basis, period: span, periodLabel: P.label, periodWords: P.words, headers: NUM.fundScope.headers(P),
    funds: funds.map(f => {
      const b = books.get(f.id);
      const balance = b.balanceCents;
      const restricted = !!f.restricted;
      const who = byFund.get(f.id) || [];
      return {
        id: f.id, name: f.name, displayName: NUM.fundScope.displayName(f), restricted, description: f.description || null, isDefault: f.id === defaultId,
        received: { cents: b.receivedCents, amount: toDollars(b.receivedCents), count: b.receivedCount, source: ATTACH.gifts({ from: fyFrom, to: today, fund: f.id }) },
        waiting: { cents: b.gifts.waiting.cents, amount: toDollars(b.gifts.waiting.cents), count: b.gifts.waiting.n, source: { key: "ledger-status", params: { status: "waiting", fund: f.id } } },
        balanceCents: balance, balance: toDollars(balance), balanceWords: NUM.fundCard.balanceWords(b), transactions: b.rows,
        inCents: b.inCents, outCents: b.outCents, feesInCents: b.feesInCents, feeWords: NUM.fundCard.feeWords(b),   // NUMBERS-10 item 1: covered fees in, or the fee line
        gapWords: NUM.fundCard.gapWords(b), gapLines: NUM.fundGap.gapLines(b, f.id),   // NUMBERS-9 item 1: the dialog's own line
        inPeriod: toDollars(b.inPeriodCents), outPeriod: toDollars(b.outPeriodCents),
        inPeriodCents: b.inPeriodCents, outPeriodCents: b.outPeriodCents, bridge: bridges.get(f.id) || null,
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
    total: NUM.fundCard.fundsTotal(books, funds.map(f => f.id)),   // ATLAS-29: every fund together
    noFund: books.noFund.n || books.noFund.cents ? { count: books.noFund.n, cents: books.noFund.cents, amount: toDollars(books.noFund.cents), source: ATTACH.gifts({ from: fyFrom, to: today, fund: "none" }),
      sentence: `${books.noFund.n} ${books.noFund.n === 1 ? "gift" : "gifts"} ${P.words} (${money.formatCentsPlain(books.noFund.cents)}) ${books.noFund.n === 1 ? "names" : "name"} no fund. Reports shows them as Unrestricted (no fund); when they post, they post to the default fund.` } : null,
    definitions: {
      received: NUM.fundScope.receivedSentence(P),
      waiting: NUM.fundBooks.SENTENCES.waiting + " Every year: the year basis does not change it.",
      balance: NUM.fundCard.SENTENCES.balance,
      gifts: NUM.fundCard.SENTENCES.gifts,
      inPeriod: `Income and money out posted to this fund ${P.words}, in your organization's time zone.`,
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
    `SELECT g.id, ${require("../../shared/numbers/giftPerson").PERSON_ID("d")} AS donor_id, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name, LEFT(g.date, 10) AS date, gf.amount, ${NUM.ledgerStatus.STATUS("g")} AS ledger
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
return { ON_NO_DEPOSIT, payoutReconcile };
}

module.exports = {
  routers, mount,
};
