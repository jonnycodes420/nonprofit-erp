// server/finance/ledger.js — the books: the bookkeeper's flavours, month close, financials, accounts,
// funds, transactions, budgets, the summary, Stripe's summary and payout lines, and
// the audit log.
//
// SPLIT-4: moved VERBATIM from routes/finance.js. Nothing in it changed.
//
// routes/finance.js mounts it: its router sits inside finance.js's r0 at the place
// its routes held in the one file, so Express tries them in the same order.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/finance.js") (scripts/lib/readSource.js).
const express = require("express");
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex
const { budgetYearName } = require("./budgetYear");
const NUM = require("../../shared/numbers");   // NUMBERS-3 — one home for every giving number

const routers = {
  r0: express.Router(),
};

function mount(ctx) {
const {
  actor, checkWriteAccess, money, ON_NO_DEPOSIT, orgOwns, orgTime, orgToday, orgTz, parseMoneyOrThrow,
  payoutReconcile, query, requireAdmin, requireAuth, run, stripe, toDollars, wrap, writeAuditLog,
} = ctx;
let app = routers.r0;
routers.r0.use(require("./payoutMatch").routers.r0);   // HONEST-11 item 4
routers.r0.use(require("./unrecordedCharges").routers.r0);   // FIX-86 item 4

// BUILD-87 gave Steward one bookkeeper's export: one row per gift, a fixed
// column list, and an assertion in cents before a single byte is written.
// That file is correct and a bookkeeper still has to re-map its columns by
// hand every month, because QuickBooks and Xero each want their own header
// row and neither wants Steward's.
//
// So this is a RESHAPE, not a second export. It reads the SAME rows through
// the SAME route and only renames and reorders the columns, which is why
// the totals cannot diverge: there is nothing here that adds anything up.
// A flavour Steward does not know is refused by name rather than falling
// back to one that looks similar.
//
// The mappings are each vendor's documented import header for a sales
// receipt / bank transaction. Marked as documented-not-walked, the same
// honesty the import presets carry: neither has been run through a real
// QuickBooks import, and the day one is, this comment changes.
const BOOKKEEPER_FLAVOURS = require("./bookkeeper").BOOKKEEPER_FLAVOURS;

app.get("/finance/bookkeeper-flavours", requireAuth, wrap(async (req, res) => {
  res.json({
    flavours: Object.entries(BOOKKEEPER_FLAVOURS).map(([key, f]) => ({
      key, label: f.label, confidence: f.confidence, note: f.note,
      columns: f.columns ? f.columns.map(c => c[0]) : null,
    })),
    sentence: "The same rows, in the column order your bookkeeping tool wants. Nothing is added up differently: "
      + "only the headings change, and Steward checks the rows add up to the cent before it writes any of them.",
    caveat: "The QuickBooks and Xero column sets are each vendor's documented import headers. Neither has been run "
      + "through a real import by us, so check the first file before you trust the tenth.",
  });
}));

// ── FIN-1 · THE MONTH-CLOSE CHECKLIST ────────────────────────────────────
// Five things, each one either done or not, each one saying what to do. Not
// a score and not a progress bar: a bookkeeper closing a month wants to know
// which of five things is still open, and a percentage tells her nothing.
app.get("/finance/month-close", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const today = orgToday(await orgTz(orgId));                          // ORG_TZ_SEAM_OK
  const ymRaw = String(req.query.month || "");
  const ym = /^\d{4}-\d{2}$/.test(ymRaw) ? ymRaw
    : new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 2, 1)).toISOString().slice(0, 7);
  const last = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
  const from = `${ym}-01`, to = `${ym}-${String(last).padStart(2, "0")}`;

  const one = async (key, label, sql, params, done, todoFn) => {
    const [r] = await query(sql, params).catch(() => [{ n: 0 }]);
    const n = Number(r ? r.n : 0);
    return { key, label, count: n, done: done(n), sentence: todoFn(n) };
  };

  const items = [
    await one("noFund", "Every gift has a fund",
      `SELECT COUNT(*)::int n FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
        WHERE g.org_id=? AND d.deleted_at IS NULL AND COALESCE(g.fund_id,'')='' AND g.date >= ? AND g.date <= ?`,
      [orgId, from, to],
      n => n === 0,
      n => n ? `${n} ${n === 1 ? "gift has" : "gifts have"} no fund. They are in your totals and in no fund's balance.`
             : "Every gift this month names a fund."),
    await one("banked", "Every check is on a deposit",
      `SELECT COUNT(*)::int n FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
        WHERE g.org_id=? AND d.deleted_at IS NULL AND g.date >= ? AND g.date <= ?
          -- NUMBERS-3: the one list of banked money and the one meaning of
          -- deposited, Finance's (shared/numbers/deposited.js), so this tick
          -- and "Not yet on a deposit" count the same gifts. A gift that does
          -- not say how it arrived is the bookkeeper's "no payment method".
          AND ${NUM.deposited.BANKED("g")} AND ${NUM.money.MONEY("g")}
          AND ${ON_NO_DEPOSIT}`,
      [orgId, from, to],
      n => n === 0,
      n => n ? `${n} ${n === 1 ? "gift is" : "gifts are"} not on a deposit slip: checks, cash, bank transfers or ACH.`
             : "Every check, cash, bank transfer and ACH gift this month is on a deposit."),
    // A RECEIPT IS A ROW IN `receipts`, not a column on the gift. Writing
    // this against `gifts.receipt_number` would have compiled and counted
    // every gift as un-receipted for ever.
    // HONEST-6 item 3: a refund row or a gift refunded in full takes no receipt, so this counts gifts by the one
    // rule (shared/numbers/giftCount.js), the board pack's and the Overview's.
    await one("receipted", "Every gift is receipted",
      `SELECT COUNT(*)::int n FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
        WHERE g.org_id=? AND d.deleted_at IS NULL AND g.date >= ? AND g.date <= ? AND ${NUM.giftCount.COUNTED("g")}
          AND NOT EXISTS (SELECT 1 FROM receipts r WHERE r.gift_id = g.id AND r.org_id = g.org_id AND r.type = 'gift' AND r.voided_at IS NULL)`,
      [orgId, from, to],
      n => n === 0,
      n => n ? `${n} ${n === 1 ? "gift has" : "gifts have"} no receipt on the record.`
             : "Every gift this month carries a receipt."),
    await one("ledger", "The ledger has the month in it",
      `SELECT COUNT(*)::int n FROM fin_transactions WHERE org_id=? AND date >= ? AND date <= ? AND ${NUM.money.LEDGER_LIVE("fin_transactions")}`,
      [orgId, from, to],
      n => n > 0,
      // HONEST-6 item 3: a ledger line is not a gift; the sentence says what it counts.
      n => n ? `${n} ${n === 1 ? "transaction is" : "transactions are"} posted to the ledger for this month: each gift and each refund is its own line, with any other income or expense.`
             : "Nothing is posted to the ledger for this month. Connect Stripe, or log the month's transactions."),
  ];

  // The fifth is the export itself, and it is the one that can REFUSE: the
  // bookkeeper file will not be written unless the rows, the fund totals and
  // the database agree to the cent (BUILD-87). Reported, not re-derived.
  // HONEST-6 item 3 (fleet: "Board pack November gift count 204 vs month close 208"): the file is rows, refunds included,
  // and says so beside the gifts it holds, which are counted by the one rule (the board pack's and the Overview's).
  // HONEST-7 item 3 (fleet: "3 negative refund rows against the Exports page's claim of 4"): the file itself (the download's
  // handler, reportHooks.run) and what its rows are (shared/numbers/exportFooting.js).
  const bk = await require("../../routes/crm").reportHooks.run(orgId, "bookkeeper", { from, to });
  const ft = bk.footing;
  items.push({ key: "export", label: "The bookkeeper's file", count: ft.rows, gifts: ft.gifts, refunds: ft.refunds, footing: ft,
    done: ft.rows > 0,
    sentence: ft.rows
      ? `${ft.sentence.replace(/^([\d,]+ rows?)/, m => `${m}, ${money.formatCentsPlain(Number(bk.totalCents))}`)} Steward checks the rows add up to the cent before it writes the file.`
      : "No gifts were received this month, so there is nothing to send." });

  const open = items.filter(i => !i.done).length;
  res.json({
    month: ym, from, to,
    monthLabel: new Date(from + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }),
    items, openCount: open,
    sentence: open
      ? `${open} of ${items.length} ${open === 1 ? "thing is" : "things are"} still open for this month.`
      : `All ${items.length} are done. This month is ready to close.`,
  });
}));

// ── Financials ─────────────────────────────────────────────────────────────
app.get("/financials", requireAuth, wrap(async (req, res) => {
  const months = await query(
    `SELECT * FROM financials WHERE org_id = ?
     ORDER BY year,
       CASE month WHEN 'Jan' THEN 1 WHEN 'Feb' THEN 2 WHEN 'Mar' THEN 3
                  WHEN 'Apr' THEN 4 WHEN 'May' THEN 5 WHEN 'Jun' THEN 6
                  WHEN 'Jul' THEN 7 WHEN 'Aug' THEN 8 WHEN 'Sep' THEN 9
                  WHEN 'Oct' THEN 10 WHEN 'Nov' THEN 11 ELSE 12 END`,
    [req.user.orgId]
  );
  const funds = await query("SELECT * FROM funds WHERE org_id = ?", [req.user.orgId]);

  const ytdRevenue  = months.reduce((s, m) => s + m.individual + m.grants + m.events + m.other_revenue, 0);
  const ytdExpenses = months.reduce((s, m) => s + m.programs + m.admin + m.fundraising, 0);
  const programsTotal = months.reduce((s, m) => s + m.programs, 0);

  res.json({
    months,
    funds,
    summary: {
      ytdRevenue,
      ytdExpenses,
      netIncome: ytdRevenue - ytdExpenses,
      programRatio: ytdExpenses > 0 ? Math.round(programsTotal / ytdExpenses * 100) : 0,
    },
  });
}));

app.post("/financials/month", requireAuth, requireAdmin, wrap(async (req, res) => {
  const { month, year, individual, grants, events, otherRevenue, programs, admin, fundraising } = req.body;
  if (!month || !year) return res.status(400).json({ error: "Month and year required" });

  const id = newId("fin");
  await run(
    `INSERT INTO financials (id,org_id,month,year,individual,grants,events,other_revenue,programs,admin,fundraising)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT (org_id, month, year) DO UPDATE SET
       individual=EXCLUDED.individual, grants=EXCLUDED.grants, events=EXCLUDED.events,
       other_revenue=EXCLUDED.other_revenue, programs=EXCLUDED.programs,
       admin=EXCLUDED.admin, fundraising=EXCLUDED.fundraising`,
    [id, req.user.orgId, month, year,
     individual || 0, grants || 0, events || 0, otherRevenue || 0,
     programs || 0, admin || 0, fundraising || 0]
  );
  res.status(201).json({ success: true });
}));

// (route deleted, BUILD-75 B.4 — zero references anywhere: client, tests, scripts, docs. See audit/BUILD-75-FINDINGS.md B.1 orphan verdicts.)

// ── Finance: Accounts ─────────────────────────────────────────────────────
app.get("/finance/accounts", requireAuth, wrap(async (req, res) => {
  const rows = await query(
    "SELECT * FROM accounts WHERE org_id = ? ORDER BY code ASC",
    [req.user.orgId]
  );
  res.json(rows);
}));

app.post("/finance/accounts", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const { code, name, type, subtype } = req.body;
  if (!code || !name || !type) return res.status(400).json({ error: "code, name, and type required" });
  const id = newId("acc");
  await run(
    "INSERT INTO accounts (id,org_id,code,name,type,subtype) VALUES (?,?,?,?,?,?)",
    [id, req.user.orgId, code, name, type, subtype || ""]
  );
  const rows = await query("SELECT * FROM accounts WHERE id = ?", [id]);
  writeAuditLog(req.user.orgId, req.user.userId, req.user.email, "created", "account", id, {
    description: `Created account ${code} ${name} (${type})`,
    new: { code, name, type, subtype: subtype || "" }
  }).catch(() => {});
  res.status(201).json(rows[0]);
}));

app.put("/finance/accounts/:id", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const { name, subtype, active } = req.body;
  if (!name) return res.status(400).json({ error: "name required" });
  const [oldAcct] = await query("SELECT * FROM accounts WHERE id = ? AND org_id = ?", [req.params.id, req.user.orgId]);
  const affected = await run(
    "UPDATE accounts SET name=?,subtype=?,active=? WHERE id=? AND org_id=?",
    [name, subtype || "", active !== false, req.params.id, req.user.orgId]
  );
  if (!affected.changes) return res.status(404).json({ error: "Account not found" });
  const rows = await query("SELECT * FROM accounts WHERE id = ?", [req.params.id]);
  writeAuditLog(req.user.orgId, req.user.userId, req.user.email, "updated", "account", req.params.id, {
    description: `Updated account ${oldAcct?.code || ""} ${oldAcct?.name || name}`,
    old: oldAcct ? { name: oldAcct.name, subtype: oldAcct.subtype, active: oldAcct.active } : {},
    new: { name, subtype: subtype || "", active: active !== false }
  }).catch(() => {});
  res.json(rows[0]);
}));

// ── Finance: Funds ─────────────────────────────────────────────────────────
app.get("/finance/funds", requireAuth, wrap(async (req, res) => {
  const rows = await query(
    "SELECT * FROM fin_funds WHERE org_id = ? ORDER BY restricted ASC, name ASC",
    [req.user.orgId]
  );
  // BUILD-88a A.1 (found by the walk) — WHICH FUND IS THE DEFAULT IS THE
  // SERVER'S TO SAY. The conversation form was picking "the first unrestricted
  // fund" out of this list, which is sorted by NAME — so it offered "Gala
  // Reserve" while the write used `ensureOrgLedger`'s oldest unrestricted fund,
  // "General Operating". The screen was stating something it could not back,
  // which is the whole class this build exists to close. The flag comes from
  // the same function the write uses, so the two cannot part company.
  // LEDGER-3: read only (a GET never heals a ledger); the same rule the write
  // stamps (shared/numbers/defaultFund.js), so the two still cannot part company.
  let defaultFundId = null;
  try { defaultFundId = await NUM.defaultFund.defaultFundId(query, req.user.orgId); }
  catch (e) { console.error("[funds] default fund probe:", e.message); }
  res.json(rows.map(r => ({ ...r, isOrgDefault: !!defaultFundId && r.id === defaultFundId })));
}));

app.post("/finance/funds", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const { name, description, restricted } = req.body;
  if (!name) return res.status(400).json({ error: "name required" });
  const id = newId("ff");
  const publicName = String(req.body.public_name || "").trim().slice(0, 120) || null;
  await run(
    "INSERT INTO fin_funds (id,org_id,name,description,restricted,public_name) VALUES (?,?,?,?,?,?)",
    [id, req.user.orgId, name, description || "", restricted ? true : false, publicName]
  );
  const rows = await query("SELECT * FROM fin_funds WHERE id = ?", [id]);
  writeAuditLog(req.user.orgId, req.user.userId, req.user.email, "created", "fund", id, {
    description: `Created fund "${name}"${restricted ? " (restricted)" : ""}`,
    new: { name, description: description || "", restricted: !!restricted }
  }).catch(() => {});
  res.status(201).json(rows[0]);
}));

app.put("/finance/funds/:id", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const { name, description, restricted } = req.body;
  if (!name) return res.status(400).json({ error: "name required" });
  const [oldFund] = await query("SELECT * FROM fin_funds WHERE id = ? AND org_id = ?", [req.params.id, req.user.orgId]);
  // BUILD-88b B.1 — THE ALIASES A MEMO LINE USES. "Xenia", "Xenia UMC", "for
  // Xenia trip" are all the Xenia Mission Trip fund, and only this org knows
  // that. Typed once here rather than guessed once per deposit.
  let aliases = oldFund ? oldFund.aliases : null;
  if (req.body.aliases !== undefined) {
    const raw = Array.isArray(req.body.aliases) ? req.body.aliases
      : String(req.body.aliases || "").split(/[,\n]/);
    aliases = [...new Set(raw.map(a => String(a).trim()).filter(a => a.length >= 2).map(a => a.slice(0, 80)))].slice(0, 25);
  }
  // POLISH-2: the name donors read. Absent from the body = unchanged.
  const publicName = req.body.public_name !== undefined
    ? (String(req.body.public_name || "").trim().slice(0, 120) || null)
    : (oldFund ? oldFund.public_name || null : null);
  const affected = await run(
    "UPDATE fin_funds SET name=?,description=?,restricted=?,aliases=?::jsonb,public_name=? WHERE id=? AND org_id=?",
    [name, description || "", restricted ? true : false,
     aliases && aliases.length ? JSON.stringify(aliases) : null, publicName, req.params.id, req.user.orgId]
  );
  if (!affected.changes) return res.status(404).json({ error: "Fund not found" });
  const rows = await query("SELECT * FROM fin_funds WHERE id = ?", [req.params.id]);
  writeAuditLog(req.user.orgId, req.user.userId, req.user.email, "updated", "fund", req.params.id, {
    description: `Updated fund "${name}"`,
    old: oldFund ? { name: oldFund.name, description: oldFund.description, restricted: oldFund.restricted } : {},
    new: { name, description: description || "", restricted: !!restricted }
  }).catch(() => {});
  res.json(rows[0]);
}));

// ── Finance: Transactions ──────────────────────────────────────────────────
app.get("/finance/transactions", requireAuth, wrap(async (req, res) => {
  const { year, fund, account, donor_id } = req.query;
  // FLOWS-11 (W-1114-Finance-05X): a split gift is one line per fund, the cut Fund Balances reads.
  res.json(await require("./ledgerLines").transactionLines(query, req.user.orgId, { year, fund, account, donor: donor_id }));
}));

app.post("/finance/transactions", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const { date, description, vendorDonor, amount, type, accountId, notes, donorId } = req.body;
  const fundId = await require("../core/keptFund").keptFund(query, req.user.orgId, req.body.fundId);   // FIX-170
  if (!date || !description || !amount || !type) {
    return res.status(400).json({ error: "date, description, amount, and type required" });
  }
  { const neg = require("../money/negativeGift").ledgerAmountRefusal(parseFloat(amount), type); if (neg) return res.status(400).json(neg); }   // INPUT-1
  // §1 tenant isolation: a foreign account/fund/donor id must not be accepted
  // (would echo another org's label back in the response JOIN and pin a
  // cross-org reference into this org's ledger).
  if (!(await orgOwns("accounts", accountId, req.user.orgId))) return res.status(404).json({ error: "Account not found" });
  if (!(await orgOwns("fin_funds", fundId, req.user.orgId))) return res.status(404).json({ error: "Fund not found" });
  if (!(await orgOwns("donors", donorId, req.user.orgId))) return res.status(404).json({ error: "Donor not found" });
  const id = newId("ft");
  await run(
    "INSERT INTO fin_transactions (id,org_id,date,description,vendor_donor,amount,type,account_id,fund_id,notes,donor_id,source,created_by,created_by_name) VALUES (?,?,?,?,?,?,?,?,?,?,?,'manual',?,?)",
    [id, req.user.orgId, date, description, vendorDonor || "", parseFloat(amount), type, accountId || null, fundId || null, notes || "", donorId || null, actor(req).id, actor(req).name]
  );
  const rows = await query(`
    SELECT ft.*, a.code as account_code, a.name as account_name, a.type as account_type,
           f.name as fund_name, f.restricted as fund_restricted
    FROM fin_transactions ft
    LEFT JOIN accounts a ON a.id = ft.account_id
    LEFT JOIN fin_funds f ON f.id = ft.fund_id
    WHERE ft.id = ?`, [id]);
  writeAuditLog(req.user.orgId, req.user.userId, req.user.email, "created", "transaction", id, {
    description: `Added ${type === "income" ? "+" : "-"}$${parseFloat(amount).toFixed(2)} · ${description} (${rows[0]?.account_name || "No account"}, ${rows[0]?.fund_name || "Unrestricted (no fund)"})`,
    new: { amount: parseFloat(amount), type, description, account: rows[0]?.account_name, fund: rows[0]?.fund_name, date, vendorDonor }
  }).catch(() => {});
  res.status(201).json(rows[0]);
}));

// TRASH-1 item 3: through the one remove (removal.js, kind "transaction"). The
// row moves to the trash and Undo brings it back to the cent; a gift's own
// ledger line is refused (it follows its gift). The audit row is the one
// audit write's (middleware/auditTrail.js), improved by removal.js.
app.delete("/finance/transactions/:id", requireAuth, requireAdmin, wrap(async (req, res) =>
  require("../../routes/removal").removeThrough(req, res, "transaction", req.params.id, { success: true })));


// ── Finance: Budgets ───────────────────────────────────────────────────────
// ── BUILD-88a A.3 — THE BUDGET WINDOW, IN ONE PLACE ───────────────────────
// A budget year is the ORG's year. `basis` says which kind — the same
// fiscal/calendar switch the rest of Finance already carries — and the bounds
// come from the one seam rather than from `${year}-01-01` string arithmetic,
// which was a calendar year wearing a fiscal year's label on a screen that has
// a fiscal toggle at the top of it.
function budgetYearBounds(year, basis, org) {
  if (basis === "fiscal") {
    // The org's fiscal year LABELLED `year`: BUILD-12's July 1 boundary, so FY
    // 2027 runs 2026-07-01 to 2027-06-30 — the year it ENDS in, which is what
    // a board calls it.
    const fy = orgTime.orgPeriodBounds(org || {}, "fiscal_year", 0);
    const curLabel = Number(String(fy.end).slice(0, 4));
    const shift = year - curLabel;
    const b = orgTime.orgPeriodBounds(org || {}, "fiscal_year", shift);
    return { start: b.start, end: b.end };
  }
  return { start: `${year}-01-01`, end: `${year}-12-31` };
}

// FIX-60 — WHICH YEAR A BUDGET IS. A budget row stores its `basis`; an old
// row with none was set on the calendar page and reads as 'calendar' until
// somebody sets it again (no row is rewritten at deploy). An org whose fiscal
// year starts in January has one kind of year, so 'fiscal' is 'calendar' there.
const BUDGET_BASIS_SQL = "COALESCE(b.basis, 'calendar')";
function budgetBasis(asked, org) {
  if (asked !== "fiscal") return "calendar";
  return orgTime.orgFiscalStartMonth(org || {}) === 1 ? "calendar" : "fiscal";
}

app.get("/finance/budgets", requireAuth, wrap(async (req, res) => {
  const _bTz = await orgTz(req.user.orgId);                       // ORG_TZ_SEAM_OK
  const basis = budgetBasis(req.query.basis, _bTz);
  const year = parseInt(req.query.year) || (basis === "fiscal"
    ? Number(String(orgTime.orgPeriodBounds(_bTz, "fiscal_year", 0).end).slice(0, 4))
    : Number(orgToday(_bTz).slice(0, 4)));
  const bounds = budgetYearBounds(year, basis, _bTz);
  const accounts = await query(
    "SELECT * FROM accounts WHERE org_id = ? AND active = TRUE AND type IN ('revenue','expense') ORDER BY code ASC",
    [req.user.orgId]
  );
  const budgets = await query(
    `SELECT b.*, f.name AS fund_name FROM budgets b
       LEFT JOIN fin_funds f ON f.id = b.fund_id AND f.org_id = b.org_id
      WHERE b.org_id = ? AND b.year = ? AND ${BUDGET_BASIS_SQL} = ?
      ORDER BY b.account_id, f.name NULLS FIRST`,
    [req.user.orgId, year, basis]
  );
  // A.3 — actuals are grouped BY FUND too, so a per-fund budget is compared
  // against the money that actually landed in that fund rather than against
  // the account's whole column.
  // HONEST-7 item 4 (fleet: Expense "Actual YTD is $0 ... while the ledger holds a real $12.50 lamp oil expense"): the ledger
  // read by TYPE; a line on no account of its kind is its own row, never dropped or added to the other column.
  const actuals = await query(
    `SELECT fin_transactions.account_id, fin_transactions.fund_id, fin_transactions.type AS line_type, acc.type AS account_type, SUM(fin_transactions.amount) as total
     FROM fin_transactions LEFT JOIN accounts acc ON acc.id = fin_transactions.account_id AND acc.org_id = fin_transactions.org_id
     WHERE fin_transactions.org_id = ? AND fin_transactions.date >= ? AND fin_transactions.date <= ? AND ${NUM.money.LEDGER_LIVE("fin_transactions")}
     GROUP BY 1, 2, 3, 4`,
    [req.user.orgId, bounds.start, bounds.end]
  );
  const actualByAccount = {}, actualByAccountFund = {}, unplaced = { revenue: 0, expense: 0 };
  for (const a of actuals) {
    const section = a.line_type === "expense" ? "expense" : "revenue";
    const t = parseFloat(a.total) || 0;
    if (a.account_type !== section) { unplaced[section] += t; continue; }
    actualByAccount[a.account_id] = (actualByAccount[a.account_id] || 0) + t;
    const k = `${a.account_id}|${a.fund_id || ""}`;
    actualByAccountFund[k] = (actualByAccountFund[k] || 0) + t;
  }
  // One row per BUDGET, plus one row per account that has none — so an account
  // with two fund budgets shows two lines rather than one that hides a choice.
  const byAccount = {};
  for (const b of budgets) (byAccount[b.account_id] = byAccount[b.account_id] || []).push(b);
  const out = [];
  for (const a of accounts) {
    const rows = byAccount[a.id] || [];
    if (!rows.length) {
      out.push({ id: null, accountId: a.id, accountCode: a.code, accountName: a.name, accountType: a.type,
                 subtype: a.subtype, fundId: null, fundName: null, year, basis,
                 periodStart: bounds.start, periodEnd: bounds.end,
                 budget: 0, actual: actualByAccount[a.id] || 0, variance: -(actualByAccount[a.id] || 0) });
      continue;
    }
    for (const b of rows) {
      const amt = parseFloat(b.amount) || 0;
      const act = b.fund_id ? (actualByAccountFund[`${a.id}|${b.fund_id}`] || 0) : (actualByAccount[a.id] || 0);
      out.push({ id: b.id, accountId: a.id, accountCode: a.code, accountName: a.name, accountType: a.type,
                 subtype: a.subtype, fundId: b.fund_id || null, fundName: b.fund_name || null, year, basis,
                 periodStart: bounds.start, periodEnd: bounds.end,
                 budget: amt, actual: act, variance: amt - act });
    }
  }
  // HONEST-7 item 4: the ledger's lines on no account of their kind, one row per section, never budgeted.
  for (const section of ["revenue", "expense"]) {
    const act = Math.round(unplaced[section] * 100) / 100;
    if (!act) continue;
    const [kind, acct] = section === "expense" ? ["Expenses", "expense"] : ["Income", "revenue"];
    out.push({ id: null, accountId: null, unplaced: true, accountCode: "", accountType: section, subtype: null, fundId: null, fundName: null, year, basis, accountName: `${kind} with no ${acct} account`,
      sentence: `${kind === "Expenses" ? "Money out" : "Money in"} logged with no account, or on an account that isn't a${acct === "expense" ? "n" : ""} ${acct} account. Give each line a${acct === "expense" ? "n" : ""} ${acct} account to budget it.`,
      periodStart: bounds.start, periodEnd: bounds.end, budget: 0, actual: act, variance: -act });
  }
  // FIX-60: `?shape=page` answers with what the page says around the rows:
  // which year this is, and the lines set on the OTHER kind of year that
  // overlap it (an old calendar budget on a fiscal page), so the page can say
  // where they are instead of letting them look lost. Bare, the array.
  if (req.query.shape !== "page") return res.json(out);
  const other = basis === "fiscal" ? "calendar" : "fiscal";
  const otherYears = basis === "fiscal" ? [year - 1, year] : [year, year + 1];
  const otherRows = await query(
    `SELECT b.year, COUNT(*)::int AS n FROM budgets b WHERE b.org_id = ? AND ${BUDGET_BASIS_SQL} = ? AND b.year IN (?, ?) GROUP BY b.year ORDER BY b.year`,
    [req.user.orgId, other, otherYears[0], otherYears[1]]);
  const fiscalYearOrg = orgTime.orgFiscalStartMonth(_bTz) !== 1;
  res.json({
    rows: out, basis, year, yearName: await budgetYearName(year, basis, _bTz),
    periodStart: bounds.start, periodEnd: bounds.end, fiscalYearOrg, fiscalStartMonth: orgTime.orgFiscalStartMonth(_bTz),
    otherBasis: fiscalYearOrg ? { basis: other, lines: otherRows.reduce((n, r) => n + r.n, 0),
      years: await Promise.all(otherRows.map(r => budgetYearName(r.year, other, _bTz))) } : null,
  });
}));

app.post("/finance/budgets", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const { accountId, year, amount } = req.body;
  if (!accountId || !year) return res.status(400).json({ error: "accountId and year required" });
  // §1 tenant isolation: reject a foreign account id (would leak another org's
  // account code/name into this org's audit log).
  if (!(await orgOwns("accounts", accountId, req.user.orgId))) return res.status(404).json({ error: "Account not found" });
  // BUILD-88a A.3 — AND A FUND. Same tenant guard, same reason.
  const fundId = await require("../core/keptFund").keptFund(query, req.user.orgId, req.body.fundId || null);   // FIX-170
  if (fundId && !(await orgOwns("fin_funds", fundId, req.user.orgId))) return res.status(404).json({ error: "Fund not found" });
  let cents;
  try { cents = parseMoneyOrThrow(amount == null || amount === "" ? 0 : amount, "amount"); }
  catch (e) { return res.status(400).json({ error: e.message, code: e.code }); }
  if (cents < 0) return res.status(400).json({ error: "A budget cannot be negative." });
  const amt = toDollars(cents);
  // FIX-60: the budget is for the kind of year the page was showing.
  const _bTz = await orgTz(req.user.orgId);                       // ORG_TZ_SEAM_OK
  const basis = budgetBasis(req.body.basis, _bTz);
  const yearName = await budgetYearName(parseInt(year), basis, _bTz);
  const id = newId("bgt");
  const [row] = await query(
    `INSERT INTO budgets (id,org_id,account_id,year,amount,fund_id,basis)
     VALUES (?,?,?,?,?,?,?)
     ON CONFLICT (org_id, account_id, year, COALESCE(fund_id, ''), COALESCE(basis, 'calendar'))
     DO UPDATE SET amount=EXCLUDED.amount, basis=EXCLUDED.basis
     RETURNING id`,
    [id, req.user.orgId, accountId, parseInt(year), amt, fundId, basis]
  );
  const [acctRow] = await query("SELECT code, name FROM accounts WHERE id = ?", [accountId]);
  const [fundRow] = fundId ? await query("SELECT name FROM fin_funds WHERE id = ?", [fundId]) : [];
  writeAuditLog(req.user.orgId, req.user.userId, req.user.email, "updated", "budget", `${accountId}_${year}_${fundId || ""}`, {
    description: `Set ${yearName} budget for ${acctRow?.code || ""} ${acctRow?.name || accountId}${fundRow ? ` (${fundRow.name})` : ""} to $${amt.toLocaleString()}`,
    new: { account: acctRow?.name || accountId, fund: fundRow?.name || null, year: parseInt(year), basis, amount: amt }
  }).catch(() => {});
  res.json({ success: true, id: row?.id || id, accountId, fundId, year: parseInt(year), basis, amount: amt });
}));

// A.3 — a budget can be REMOVED, which is what makes "editable" true for the
// fund and the year: the upsert is keyed on both, so moving a budget to another
// fund or another year is a write and then a delete of the row it left behind.
app.delete("/finance/budgets/:id", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const [b] = await query("SELECT * FROM budgets WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!b) return res.status(404).json({ error: "Budget not found" });
  await run("DELETE FROM budgets WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  writeAuditLog(req.user.orgId, req.user.userId, req.user.email, "deleted", "budget", req.params.id, {
    description: `Removed the ${await budgetYearName(b.year, b.basis || "calendar", await orgTz(req.user.orgId))} budget line`, old: { year: b.year, basis: b.basis || "calendar", amount: parseFloat(b.amount) || 0, fundId: b.fund_id || null },
  }).catch(() => {});
  res.json({ deleted: 1 });
}));

// ── Finance: period bounds ─────────────────────────────────────────────────
// Single source of the app's fiscal-year rule (July 1 boundary — identical to
// /dashboard/my-stats and Reports; `now.getMonth() < 6`). offset 0 = current
// period, -1 = the immediately-preceding period of the same basis. Returns
// ISO date bounds + labels the client renders verbatim, so the FY definition
// lives in exactly one place.
const FIN_MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

// ── Finance: Summary ───────────────────────────────────────────────────────
// Everything the Finance Overview needs, computed server-side so the client
// never juggles cross-calendar-year transaction loads for the fiscal basis and
// every number shares one period definition:
//   cashOnHand   — ALL-TIME ledger net (Σ income − Σ expense). Reconciles with
//                  the ledger by construction; labeled "All-time" on the card.
//   ytd*/net     — CURRENT period (basis-aware).
//   prior*       — the immediately-preceding period, same basis (headline delta).
//   monthly      — current-period months in basis order (Jul-first under fiscal).
//   fundBalances — ALL-TIME per-fund net (a fund balance is cumulative, not per-year).
//   activeFundCount — funds with ≥1 transaction in the CURRENT period.
app.get("/finance/summary", requireAuth, wrap(async (req, res) => {
  const { orgId } = req.user;
  const { yearMode = "calendar" } = req.query;
  const _fpTz = await orgTz(orgId);   // ORG_TZ_SEAM_OK
  const cur = NUM.fiscalYear.period(_fpTz, yearMode, 0);
  const prior = NUM.fiscalYear.period(_fpTz, yearMode, -1);
  // FIX-60 — THE COMPARISON IS THE SAME DAYS. The Revenue card set this year
  // so far against ALL of last year ("↓ $X vs last FY" every October). It now
  // compares with the same stretch a year back (orgTime.samePointLastYear,
  // the window the Board and the giving summary use) and names the days.
  const sp = orgTime.samePointLastYear(cur.start, cur.end, orgToday(_fpTz)) || { from: prior.start, to: prior.end, through: cur.end };

  const spans = [[cur.start, cur.end], [prior.start, prior.end], [sp.from, sp.to]];
  const UP = NUM.unpostedGifts;   // FIX-66 item 1 (below): read alongside the ledger's, not after it
  const upDaysP = UP.unpostedByDay(query, orgId, spans.reduce((m, x) => (x[0] < m ? x[0] : m), spans[0][0]), spans.reduce((m, x) => (x[1] > m ? x[1] : m), spans[0][1]));
  const waitingP = NUM.countsInTotals.waitingToConfirm(query, orgId);
  const moneyInP = NUM.moneyInMonths.moneyInMonths(query, orgId, orgToday(_fpTz));   // FIX-88: Overview's chart, to say why a month differs
  moneyInP.catch(() => {}); upDaysP.catch(() => {}); waitingP.catch(() => {});   // awaited below; never an unhandled rejection if the batch throws first
  const [samePointRows, ytdRows, priorRows, allRows, monthRows, fundRows, activeFundRows, giftHistRows, ledgerGiftRows] = await Promise.all([
    query(`SELECT COALESCE(SUM(amount),0) AS total FROM fin_transactions
           WHERE org_id = ? AND type = 'income' AND date >= ? AND date <= ? AND ${NUM.money.LEDGER_LIVE("fin_transactions")}`, [orgId, sp.from, sp.to]),
    query(`SELECT type, SUM(amount) as total FROM fin_transactions
           WHERE org_id = ? AND date >= ? AND date <= ? AND ${NUM.money.LEDGER_LIVE("fin_transactions")} GROUP BY type`, [orgId, cur.start, cur.end]),
    query(`SELECT type, SUM(amount) as total FROM fin_transactions
           WHERE org_id = ? AND date >= ? AND date <= ? AND ${NUM.money.LEDGER_LIVE("fin_transactions")} GROUP BY type`, [orgId, prior.start, prior.end]),
    query(`SELECT type, SUM(amount) as total FROM fin_transactions WHERE org_id = ? AND ${NUM.money.LEDGER_LIVE("fin_transactions")} GROUP BY type`, [orgId]),
    query(`SELECT date, type, amount FROM fin_transactions
           WHERE org_id = ? AND date >= ? AND date <= ? AND ${NUM.money.LEDGER_LIVE("fin_transactions")}`, [orgId, cur.start, cur.end]),
    // NUMBERS-10 item 1: a fund's balance is the fund card's own figure (fundCard.fundLedger), never a second sum.
    Promise.all([query(`SELECT f.id, f.name, f.restricted FROM fin_funds f WHERE f.org_id = ? ORDER BY f.restricted ASC, f.name ASC`, [orgId]),
                 NUM.fundCard.fundLedger(query, orgId)])
      .then(([fs, led]) => fs.map(f => ({ ...f, balanceCents: (led.get(f.id) || { balanceCents: 0 }).balanceCents }))),
    query(`SELECT COUNT(DISTINCT fund_id) AS cnt FROM fin_transactions
           WHERE org_id = ? AND date >= ? AND date <= ? AND fund_id IS NOT NULL AND ${NUM.money.LEDGER_LIVE("fin_transactions")}`, [orgId, cur.start, cur.end]),
    // B1 — the org's whole giving history (all gifts) vs what actually reached the
    // ledger as gift income. Imported HISTORICAL giving deliberately never stamps
    // fin_transactions (it's records being loaded, not money moving through
    // Steward — see "Imported gifts vs the ledger" in CLAUDE.md). The gap is real
    // and must be EXPLAINED, never left to read as "$0 raised" next to a Reports
    // page showing years of giving.
    // BUILD-33: same deleted_at IS NULL predicate as Reports — this figure's
    // whole job is "your giving history lives in Reports", so it must equal
    // what Reports actually shows (trashed donors' gifts excluded).
    // NUMBERS-5: and Reports leaves credit rows out (money.js), so this does too.
    NUM.allGifts.allGifts(query, orgId).then(a => [{ total: a.cents / 100, n: a.n, undated: a.undated, all: a }]),   // POLISH-14 item 3: Reports' All time, the one rule
    query(`SELECT COALESCE(SUM(amount),0) AS total FROM fin_transactions WHERE org_id = ? AND type='income' AND source IN ('gift','import','online','event') AND ${NUM.money.LEDGER_LIVE("fin_transactions")}`, [orgId]),
  ]);

  // FIX-66 item 1: every counted gift is in its month's income, posted or not (shared/numbers/unpostedGifts.js), so the
  // Monthly Breakdown and Overview's Money in read the same gifts to the cent. Cash on hand and fund balances stay the books'.
  const upDays = await upDaysP;
  const [upCur, upPrior, upSame] = spans.map(([f, t]) => UP.byMonth(upDays, f, t));
  const upDollars = m => UP.totalOf(m) / 100;
  const ytd   = Object.fromEntries(ytdRows.map(r => [r.type, parseFloat(r.total)]));
  const prev  = Object.fromEntries(priorRows.map(r => [r.type, parseFloat(r.total)]));
  const all   = Object.fromEntries(allRows.map(r => [r.type, parseFloat(r.total)]));

  const ytdRevenue    = (ytd.income  || 0) + upDollars(upCur);
  const ytdExpenses   = ytd.expense || 0;
  const priorRevenue  = (prev.income  || 0) + upDollars(upPrior);
  const priorExpenses = prev.expense || 0;
  const cashOnHand    = (all.income || 0) - (all.expense || 0);

  // Bucket current-period txns into the basis-ordered month list.
  const monthly = cur.months.map(({ y, m }) => ({
    key: `${y}-${String(m + 1).padStart(2, "0")}`, label: FIN_MONTHS[m], income: 0, expense: 0,
    unposted: (upCur.get(`${y}-${String(m + 1).padStart(2, "0")}`) || 0) / 100,
  }));
  for (const mm of monthly) mm.income += mm.unposted;
  const monIdx = Object.fromEntries(monthly.map((mm, i) => [mm.key, i]));
  for (const r of monthRows) {
    const i = monIdx[(r.date || "").slice(0, 7)];
    if (i === undefined) continue;
    if (r.type === "income") monthly[i].income += parseFloat(r.amount);
    else if (r.type === "expense") monthly[i].expense += parseFloat(r.amount);
  }

  for (const mm of monthly) { mm.income = Math.round(mm.income * 100) / 100; mm.expense = Math.round(mm.expense * 100) / 100; }
  // FIX-88 item 4: a month whose income here is not what Overview's chart shows says why, to the cent (fundBridge.js).
  const moneyIn = new Map((await moneyInP).map(m => [m.month, m.cents])), endOf = NUM.moneyInMonths.monthEnd;
  const whyMonth = await NUM.fundBridge.monthlyBridges(query, orgId, monthly.filter(mm => moneyIn.has(mm.key))
    .map(mm => ({ month: mm.key, from: `${mm.key}-01`, to: endOf(mm.key), incomeCents: Math.round(mm.income * 100), moneyInCents: moneyIn.get(mm.key) })));
  for (const mm of monthly) mm.bridge = whyMonth.get(mm.key) || null;

  // Giving history vs ledger. `unledgeredGiving` = giving that lives in Reports
  // but NOT in the ledger (imported historical gifts). `hasUnledgeredGiving` tells
  // the Finance UI to render the "your giving history lives in Reports" explainer
  // + cross-link instead of implying $0 was ever raised. $1 epsilon so cent-level
  // rounding never trips it.
  const giftHistoryTotal = parseFloat(giftHistRows[0]?.total || 0);
  const giftHistoryCount = parseInt(giftHistRows[0]?.n || 0);
  const ledgerGiftTotal  = parseFloat(ledgerGiftRows[0]?.total || 0);
  const unledgeredGiving = Math.max(0, giftHistoryTotal - ledgerGiftTotal);
  // TRUTH-3 (W-1107-Finance-39X): not one alarm, three figures that foot to
  // every gift: Posted, Waiting to post and History only (shared/numbers/ledgerStatus.js).
  const LS = NUM.ledgerStatus;
  const fyFrom = NUM.fiscalYear.fiscalYearToDate(await orgTz(orgId)).from;
  const split = await LS.ledgerSplit(query, orgId, fyFrom);
  const ledgerStatus = Object.fromEntries(["posted", "waiting", "history", "all"].map(k => [k, { count: split[k].n, cents: split[k].cents, amount: split[k].cents / 100, sentence: LS.SENTENCES[k] || NUM.allGifts.SENTENCE }]));
  // POLISH-14 item 3: where a gift with no date is (always Waiting to post: history needs a date).
  const undated = giftHistRows[0] && giftHistRows[0].undated;
  if (undated && undated.n + undated.cents) ledgerStatus.waiting.sentence += " " + NUM.allGifts.undatedWords(undated, "finance");
  ledgerStatus.all.sentence = `${NUM.allGifts.SENTENCE} ${NUM.allGifts.undatedWords(undated, "finance")}`;
  ledgerStatus.waiting.age = await LS.waitingAge(query, orgId, fyFrom, orgToday(await orgTz(orgId)));   // SCOPE-1 item 4   // ORG_TZ_SEAM_OK
  ledgerStatus.foot = { ...split.foot, total: giftHistoryTotal, erased: NUM.allGifts.erasedLine(giftHistRows[0] && giftHistRows[0].all, "finance") };   // NUMBERS-11 item 3: what the three hold, what is beside them, every gift on file; FIX-63 item 6: the total, and the erased people's part

  // FIX-83 item 1: Posted (every fund, every year) beside what the default fund received this fiscal year, said in one line.
  const today83 = orgToday(await orgTz(orgId));   // ORG_TZ_SEAM_OK
  const defId = await NUM.defaultFund.defaultFundId(query, orgId), defFund = fundRows.find(f => f.id === defId);
  if (defFund) ledgerStatus.posted.bridge = await NUM.fundBridge.postedBridge(query, orgId, { postedCents: split.posted.cents, defaultId: defId, defaultName: defFund.name, from: fyFrom, to: today83,
    receivedCents: (((await NUM.fundBooks.fundBooks(query, orgId, { from: fyFrom, to: today83, fyFrom, defaultId: defId })).get(defId)) || { receivedCents: 0 }).receivedCents });
  const FB = NUM.financeBasis;   // TRUTH-6 (W-1107-Finance-39X): each basis named, one line to Fundraising's figure
  const basis = { ...FB.BASIS, ...(await FB.financeBasis(query, orgId, { from: cur.start, to: cur.end, today: orgToday(_fpTz), revenueCents: Math.round(ytdRevenue * 100) })) };   // ORG_TZ_SEAM_OK
  res.json({
    basis,
    cashOnHand,
    ytdRevenue, ytdExpenses, netSurplus: ytdRevenue - ytdExpenses,
    priorRevenue, priorExpenses, priorNet: priorRevenue - priorExpenses,
    // FIX-60: income over the same days last year, and those days.
    samePointRevenue: (parseFloat(samePointRows[0]?.total) || 0) + upDollars(upSame),
    unpostedSentence: UP.SENTENCE,
    samePoint: { from: sp.from, to: sp.to, through: sp.through },
    yearMode,
    periodLabel: cur.periodLabel,
    monthlyLabel: cur.chartLabel,
    monthly,
    activeFundCount: parseInt(activeFundRows[0]?.cnt || 0),
    fundBalances: fundRows.map(f => ({
      id: f.id, name: f.name, restricted: f.restricted, balance: toDollars(f.balanceCents), balanceCents: f.balanceCents,
    })),
    giftHistoryTotal, giftHistoryCount, ledgerGiftTotal, giftHistoryNote: NUM.allGifts.undatedWords(undated, "finance"),
    unledgeredGiving, hasUnledgeredGiving: unledgeredGiving > 1,
    ledgerStatus, fiscalYearFrom: fyFrom,
    // SWEEP-5: nothing has ever posted. Overview then says so in one card
    // instead of drawing the ledger's figures as a row of zeros.
    ledgerEmpty: allRows.length === 0,
    // FIX-66 item 1: the gifts outside every total until someone confirms them, on their own named line.
    waitingToConfirm: await waitingP,
  });
}));

// ── Finance: Stripe summary (connected-account money in) ────────────────────
// Live balance + recent payouts for the org's OWN connected Stripe account —
// never Steward's platform billing (that's /billing/*). Org-scoped strictly by
// the caller's orgs.stripe_account_id, never from client input. Cached 5 min
// per org so a Home-adjacent load can't hammer Stripe. Degrades to
// {connected:false} on no account / no Stripe key / any Stripe error — the
// Finance Overview shows a warm connect prompt in that case, never an error.
const STRIPE_SUMMARY_TTL = 5 * 60 * 1000;
const stripeSummaryCache = new Map(); // orgId -> { at, data }
app.get("/finance/stripe-summary", requireAuth, wrap(async (req, res) => {
  const { orgId } = req.user;
  const cached = stripeSummaryCache.get(orgId);
  if (cached && Date.now() - cached.at < STRIPE_SUMMARY_TTL) return res.json(cached.data);

  const [org] = await query("SELECT stripe_account_id FROM orgs WHERE id=?", [orgId]);
  const acct = org?.stripe_account_id;
  if (!acct || !stripe) {
    const data = { connected: false };
    stripeSummaryCache.set(orgId, { at: Date.now(), data });
    return res.json(data);
  }
  try {
    // stripeAccount must ride the OPTIONS argument (second position), never
    // params — stripe-node v22 sends a params-object key as a request field
    // and Stripe rejects it ("Received unknown parameter: stripeAccount"),
    // which silently broke the Money-in strip in prod (found 2026-08-12).
    const [balance, payouts] = await Promise.all([
      stripe.balance.retrieve({}, { stripeAccount: acct }),
      stripe.payouts.list({ limit: 5 }, { stripeAccount: acct }),
    ]);
    const sumCents = arr => (arr || []).reduce((s, b) => s + (b.amount || 0), 0);
    // FIX-1 E — a $0 balance beside a large cash-on-hand figure reads as a
    // discrepancy. It is not one, and the payload says why, in the one
    // sentence shared/payoutReconcile.js holds for the screen as well.
    const PR = await payoutReconcile();
    const data = {
      connected: true,
      balance: {
        available: sumCents(balance.available) / 100,
        pending: sumCents(balance.pending) / 100,
      },
      balanceSentence: PR.stripeBalanceSentence({ availableCents: sumCents(balance.available), pendingCents: sumCents(balance.pending) }),
      payouts: (payouts.data || []).map(p => ({
        id: p.id,
        amount: (p.amount || 0) / 100,
        status: p.status,
        arrival_date: p.arrival_date ? new Date(p.arrival_date * 1000).toISOString() : null,
      })),
    };
    stripeSummaryCache.set(orgId, { at: Date.now(), data });
    res.json(data);
  } catch (e) {
    console.error("[finance] stripe-summary failed:", e.message);
    // Don't 500 the Finance tab over a Stripe hiccup — treat as not-connected.
    const data = { connected: false, error: "stripe_unavailable" };
    stripeSummaryCache.set(orgId, { at: Date.now(), data });
    res.json(data);
  }
}));

// ── FIX-1 E: which gifts made up this payout ───────────────────────────────
// GET /finance/payout-lines?payout=po_…  — every charge, refund and fee Stripe
// says made up one payout, each charge and refund linked to the Steward gift
// (and donor) its payment intent belongs to, reconciled in INTEGER CENTS by
// shared/payoutReconcile.js. A payout that does not add up says by how much.
//
// A READ path: never write-gated (a lapsed org can always see where its money
// went). Org-scoped by the caller's OWN orgs.stripe_account_id, never an
// account from the request: another org's payout id asked of this org's
// account is simply not there, and Stripe's 404 is ours too. The id rides the
// query string (not the path) so the route has no row-id param to cross.
// Cached per org+payout for 5 minutes, like stripe-summary: a paid payout's
// lines do not change.
const PAYOUT_LINES_TTL = 5 * 60 * 1000;
// A payout for the orgs this product serves has dozens of lines. The cap is a
// guard against a runaway loop, and a payout that hits it SAYS so rather than
// claiming a truncated list adds up.
const MAX_PAYOUT_LINES = 2000;
const payoutLinesCache = new Map(); // orgId:payoutId -> { at, data }
require("./payoutMatch").useCache(payoutLinesCache);   // HONEST-11 item 4: a line recorded as a gift drops its payout from the cache
require("./payoutMatch").mount(ctx);   // POST /finance/payout-lines/record
require("./unrecordedCharges").mount(ctx);   // FIX-86 item 4: a charge that is no gift, said in Finance
app.get("/finance/payout-lines", requireAuth, wrap(async (req, res) => {
  const { orgId } = req.user;
  const payoutId = String(req.query.payout || "");
  if (!/^po_[A-Za-z0-9_]{3,64}$/.test(payoutId)) return res.status(404).json({ error: "Payout not found" });

  const key = orgId + ":" + payoutId;
  const cached = payoutLinesCache.get(key);
  if (cached && Date.now() - cached.at < PAYOUT_LINES_TTL) return res.json(cached.data);

  const [org] = await query("SELECT stripe_account_id FROM orgs WHERE id=?", [orgId]);
  const acct = org?.stripe_account_id;
  if (!acct || !stripe) return res.status(404).json({ error: "Payout not found" });
  const unavailable = () => res.status(503).json({ error: "stripe_unavailable",
    sentence: "Stripe did not answer, so Steward cannot open this payout right now." });

  let payout;
  try {
    // stripeAccount rides the OPTIONS argument, never params (stripe-node v22).
    payout = await stripe.payouts.retrieve(payoutId, {}, { stripeAccount: acct });
  } catch (e) {
    if (e && (e.statusCode === 404 || e.code === "resource_missing")) return res.status(404).json({ error: "Payout not found" });
    console.error("[finance] payout retrieve failed:", e && e.message);
    return unavailable();
  }

  const txns = [];
  let truncated = false;
  try {
    let starting_after;
    for (;;) {
      const page = await stripe.balanceTransactions.list(
        { payout: payoutId, limit: 100, expand: ["data.source"], ...(starting_after ? { starting_after } : {}) },
        { stripeAccount: acct, timeout: 30000 });
      const data = page.data || [];
      txns.push(...data);
      if (!page.has_more || !data.length) break;
      if (txns.length >= MAX_PAYOUT_LINES) { truncated = true; break; }
      starting_after = data[data.length - 1].id;
    }
  } catch (e) {
    if (e && (e.statusCode === 404 || e.code === "resource_missing")) return res.status(404).json({ error: "Payout not found" });
    console.error("[finance] payout balance transactions failed:", e && e.message);
    return unavailable();
  }

  const PR = await payoutReconcile();
  const pis = [...new Set(txns.map(PR.paymentIntentOf).filter(Boolean))];
  const giftsByPi = {};
  if (pis.length) {
    // Org-scoped by the gift's own org_id: a payment intent id that happens to
    // sit on another org's gift links to nothing here.
    const rows = await query(
      `SELECT g.id, g.stripe_payment_id, g.amount, ${require("../../shared/numbers/giftPerson").PERSON_ID("d")} AS donor_id, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name
         FROM gifts g LEFT JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
        WHERE g.org_id = ? AND g.stripe_payment_id = ANY(?::text[])`, [orgId, pis]);
    for (const r of rows) giftsByPi[r.stripe_payment_id] = {
      giftId: r.id, donorId: r.donor_id, donorName: r.donor_name,
      amountCents: money.toCents(r.amount) ?? 0,
    };
  }

  const rec = PR.reconcilePayout(payout, txns, giftsByPi);
  const data = {
    ...rec,
    status: payout.status,
    arrivalDate: payout.arrival_date ? new Date(payout.arrival_date * 1000).toISOString() : null,
    truncated,
    ...(truncated ? { reconciled: false, sentence: `This payout has more than ${MAX_PAYOUT_LINES} lines, so Steward shows the first ${txns.length} and will not claim the rest add up.` } : {}),
  };
  payoutLinesCache.set(key, { at: Date.now(), data });
  res.json(data);
}));

// ── Finance: Audit Log ─────────────────────────────────────────────────────
app.get("/finance/audit-log", requireAuth, wrap(async (req, res) => {
  const { action, entityType, limit = 200 } = req.query;
  let sql = "SELECT * FROM fin_audit_log WHERE org_id = ?";
  const params = [req.user.orgId];
  if (action) { sql += " AND action = ?"; params.push(action); }
  if (entityType) { sql += " AND entity_type = ?"; params.push(entityType); }
  sql += " ORDER BY created_at DESC LIMIT ?";
  params.push(Math.min(Math.max(parseInt(limit, 10) || 200, 1), 1000));   // REDTEAM-1: a non-number was a 500
  // FIX-12 Part 4: names are looked up as the log is read, never stored.
  const rows = await require("../../middleware/auditTrail").resolveAuditNames(await query(sql, params), req.user.orgId);
  res.json(rows.map(r => ({
    ...r,
    changes: typeof r.changes === "string" ? JSON.parse(r.changes || "{}") : (r.changes || {}),
  })));
}));
}

module.exports = {
  routers, mount,
};
