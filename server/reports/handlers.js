// server/reports/handlers.js — the report handlers: one per report key, the params they read and the CSV they write.
//
// SPLIT-1: moved VERBATIM from routes/crm.js. Nothing in it changed.
//
// routes/crm.js mounts it before the route modules, and what its mount()
// returns is on ctx for every module mounted after it.
// mount() runs once at the end of boot with server.js's ctx and what the helper
// modules hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") (scripts/lib/readSource.js).
// FIX-11 Part 3 — the bookkeeper's two files. Pure: grouping, the fee line,
// the net and the assertion that the deposits foot (depositsFile.js), and the
// column sets each tool wants (bookkeeper.js), declared once so the screen,
// this router and routes/finance.js cannot disagree about any of them.
// GIFTS-3: a method in its one name (shared/giftMethods.js), loaded once; until it loads, the stored words.
let GIFT_METHOD_NAME = v => v;
import("../../shared/giftMethods.js").then(m => { GIFT_METHOD_NAME = m.methodValue; }).catch(() => {});
const { COUNTS_ROW, PERSON_COUNTS } = require("../../shared/numbers/countsInTotals");   // FIX-66: a gift counts when confirmed, received and its person counts
const DEP = require("../finance/depositsFile");
const BK = require("../finance/bookkeeper");
const NUMBERS = require("../../shared/numbers");   // NUMBERS-3 — one home for every giving number
const BANK = require("./bankDays");   // FIX-314
const { splitGiftRows, giftCountOf } = require("./splitGiftRows");   // MOPUP-2: a split gift is a row per fund line

function mount(ctx) {
const {
  ALL_PIPELINE_STAGES, BOOKKEEPER_COLUMNS, LAPSED_MEMBER_SQL, RB_READY, STAGE_WEIGHT, asJson, bkCents,
  bkDollars, bookkeeperRefusalMessage, bookkeeperRefusals, computeDriftForDonors, computeRetentionRate,
  figureSources, grantBalanceFrom, grantMoneyRows, grantMsMod, inOrgDays, milestoneRow, orgForYears,
  orgLeadDays, orgTime, orgToday, orgTz, query, rbCents, reportCurrentYear, reportYearBounds, restrictedMod,
  runBuilderDef, toDollars,
} = ctx;
let RB = null;
RB_READY.then(m => { RB = m; });

// Shared WHERE fragment for gift-level queries: org-scoped, soft-deleted
// donors excluded (matching the app-wide `deleted_at IS NULL` convention),
// optional fund/campaign filters. is_sample rows are deliberately included —
// they're org data, and real orgs won't have any.
// SWEEP-5 · ONE NAME FOR A FISCAL YEAR ON A REPORT. Retention, the annual
// report and the 3-year comparison said "FY2027" while the chips above them,
// Finance and Grants said "FY 2026–27". The label comes from
// shared/fiscalPeriod.js, the one place that names a fiscal year.
let FP = null;
const FP_READY = import("../../shared/fiscalPeriod.js").then(m => { FP = m; return m; });

// ── BUILD-86 C.3 — FOUR DASHBOARDS, FOUR QUESTIONS ─────────────────────────
// One route. Each dashboard is a question; every number it returns carries the
// DEFINITION from shared/dashboards.js, so the sentence a board member reads on
// hover and the sentence printed in the PDF footnote are the same string,
// never two copies that drift.
//
// SPEED. Every dashboard is ONE parallel batch of independent reads (the
// BUILD-54 §1 pattern), never a query per metric and never a query per row.
// The per-donor loops that made a Home load take fifteen minutes at 25k donors
// (BUILD-05) are the thing this shape exists to avoid.
async function dashboardsMod() { return import("../../shared/dashboards.js"); }

// FIX-3 E — THE SAME POINT LAST YEAR, ONCE. The Board's "Same point last year"
// and the giving summary's comparison are one figure: the gifts source over
// the window orgTime.samePointLastYear draws. Both screens call this; neither
// draws its own window. Filters (a fund, a campaign) narrow it the way they
// narrow the summary.
function samePointLastYearSource(from, to, today, filters = {}) {
  const w = orgTime.samePointLastYear(from, to, today);
  if (!w) return null;
  const params = { from: w.from, to: w.to };
  if (filters.fund) params.fund = filters.fund;
  if (filters.campaign) params.campaign = filters.campaign;
  return { key: "gifts", params };
}

function parseReportParams(q, org = null) {   // ORG_TZ_SEAM_OK
  const bad = msg => { const e = new Error(msg); e.status = 400; return e; };
  const p = {};

  p.yearMode = q.yearMode || "fiscal";
  if (!["fiscal", "calendar"].includes(p.yearMode)) throw bad("yearMode must be 'fiscal' or 'calendar'");
  // FIX-3 E — the org's own fiscal start month and today, so a report's year
  // is the Board's year and "the same point last year" is the Board's point.
  p.org = org || {};
  p.fiscalStartMonth = orgTime.orgFiscalStartMonth(p.org);
  p.today = orgToday(p.org);

  const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + "T00:00:00Z"));

  if (q.year !== undefined) {
    p.year = parseInt(q.year, 10);
    if (!Number.isInteger(p.year) || p.year < 1970 || p.year > 2100) throw bad("year must be an integer between 1970 and 2100");
    const b = reportYearBounds(p.year, p.yearMode, p.fiscalStartMonth);
    p.from = b.from; p.to = b.to;
    p.period = p.yearMode;
  } else if (q.from || q.to) {
    if (!q.from || !isDate(q.from)) throw bad("from must be YYYY-MM-DD");
    if (!q.to || !isDate(q.to)) throw bad("to must be YYYY-MM-DD");
    p.from = q.from; p.to = q.to;
    p.year = reportCurrentYear(p.yearMode, org); // for reports that need a year anyway
    p.period = "custom";
  } else {
    p.year = reportCurrentYear(p.yearMode, org);
    const b = reportYearBounds(p.year, p.yearMode, p.fiscalStartMonth);
    p.from = b.from; p.to = b.to;
    p.period = p.yearMode;
  }
  if (p.from > p.to) throw bad("from must be on or before to");
  if (Date.parse(p.to) - Date.parse(p.from) > 10 * 366 * 86400000) throw bad("Date range too large: 10 years max");

  if (q.fundId) p.fundId = String(q.fundId);
  if (q.campaignId) p.campaignId = String(q.campaignId);

  p.groupBy = q.groupBy || "funds";
  if (!["funds", "campaigns", "giving_pages"].includes(p.groupBy)) throw bad("groupBy must be funds, campaigns, or giving_pages");

  p.scope = q.scope === "lifetime" ? "lifetime" : "period";
  p.limit = Math.min(Math.max(parseInt(q.limit, 10) || 25, 1), 100);
  p.view = q.view === "household" ? "household" : "individual"; // top-donors grouping (BUILD-14)
  // BUILD-98 Part 1 — reports are HARD credit unless somebody asks. `credit=soft`
  // adds a separate soft-credit column beside the hard total; it never changes
  // the ranking or the total a report states.
  p.credit = q.credit === "soft" ? "soft" : "hard";
  p.format = q.format === "csv" ? "csv" : "json";
  return p;
}
function reportYearLabel(y, p) {
  if (p.yearMode !== "fiscal") return String(y);
  return FP ? FP.fyLabelFromEnd(y, p.fiscalStartMonth || 7) : `FY${y}`;
}
// FIX-314: `p.bankDays` (reports/bankDays.js) picks the gifts by the day the bank shows, for the deposits file alone.
function reportGiftWhere(p, orgId, params, fund = "gf.fund_id") {
  // TRUTH-1: a report's rows are money, so a soft or matching credit row is
  // never in them (the same rule as the gifts source their figures open).
  let sql = ` g.org_id = ? AND ${PERSON_COUNTS("d")} AND ${p.bankDays ? `${BANK.FILE_DAY("g")} BETWEEN ? AND ?` : "g.date >= ? AND g.date <= ?"} AND ${COUNTS_ROW("g")}`;
  params.push(orgId, ...(p.bankDays ? p.bankDays.days : []), p.from, p.to);
  // FIX-211: with a fund picked, the rows are the gift's parts by fund (REPORT_FROM), so a split gift is its part in that fund.
  if (p.fundId === "none") sql += ` AND NOT EXISTS (SELECT 1 FROM fin_funds nf WHERE nf.id = ${fund} AND nf.org_id = g.org_id)`;
  else if (p.fundId) { sql += ` AND ${fund} = ?`; params.push(p.fundId); }
  if (p.campaignId) { sql += " AND g.campaign_id = ?"; params.push(p.campaignId); }
  return sql;
}
// SCALE-1: the donor join carries the tenant rule, so the planner probes this
// org's donors instead of hashing every org's (212 ms -> 58 ms at 150k gifts).
const REPORT_GIFT_FROM = "FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id WHERE";
const FUND_ROWS = p => (p.fundId ? NUMBERS.fundLines.GIFT_FUND_JOIN("g") : "");
const REPORT_FROM = p => `FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id ${FUND_ROWS(p)} WHERE`;
const REPORT_AMOUNT = p => (p.fundId ? "gf.amount" : "g.amount");

// ── REPORTS-4 · A REPORT'S FIGURES, EACH THROUGH ITS SOURCE ──────────────
// Every number a report puts on screen is computed here, by the source that
// opens its rows, and the report shows THAT value: so the number and the rows
// behind it are one computation and cannot disagree. Returns, per key, the
// value, the source and the one sentence that defines it.
async function reportFigures(orgId, specs) {
  const keys = Object.keys(specs).filter(k => specs[k]);
  const deps = { computeRetentionRate, computeDriftForDonors, totals: new Map() };   // LOAD-2: one pass per set of rows (engine.js plainFigure)
  const got = await Promise.all(keys.map(k => Promise.all([
    figureSources.figureValue(orgId, specs[k], deps), figureSources.figureSentence(specs[k])])));
  return Object.fromEntries(keys.map((k, i) => [k, { value: got[i][0].value, cents: got[i][0].cents, blank: got[i][0].blank,
    source: specs[k], definition: got[i][1] }]));
}

async function reportGivingSummary(orgId, p) {
  // SCALE-1: the period totals and the new-donor split this function used to
  // read first were never returned (the figures below come from reportFigures);
  // they were 2 of its 8 serial reads and are gone. The rest are independent
  // and run as one parallel batch.
  const mParams = [];
  const mWhere = reportGiftWhere(p, orgId, mParams);
  const pMonthly = query(
    // TRUTH-4: a month's gifts are counted gifts (giftCount.js), so the months foot to the header.
    `SELECT LEFT(g.date, 7) AS month, COUNT(*) FILTER (WHERE ${NUMBERS.giftCount.COUNTED("g")})::int AS gifts,
            COUNT(*) FILTER (WHERE g.amount = 0)::int AS zero,
            COALESCE(SUM(${REPORT_AMOUNT(p)}),0) AS total, ${NUMBERS.money.GIVERS("g", "d")}::int AS donors
     ${REPORT_FROM(p)} ${mWhere} GROUP BY 1 ORDER BY 1`, mParams);

  // FIX-3 E — THE COMPARISON: the same point last year, the Board's figure,
  // through the one function the Board reads (samePointLastYearSource). A
  // period still running is cut at today and compared with the same stretch
  // a year back; a finished one with the same dates a year earlier.
  const cmpSource = samePointLastYearSource(p.from, p.to, p.today || orgToday(p.org || {}), { fund: p.fundId, campaign: p.campaignId });
  const pComparison = (async () => {
  let comparison = null;
  if (cmpSource) {
    const D = await dashboardsMod();
    const f = await figureSources.figureValue(orgId, cmpSource);
    comparison = {
      basis: "same-point", label: "Same point last year",
      from: cmpSource.params.from, to: cmpSource.params.to,
      value: f.value, cents: f.cents, source: cmpSource,
      // A fiscal year compares with the Board's sentence, word for word.
      definition: p.period === "fiscal"
        ? D.dashboardByKey("board").metrics.find(m => m.key === "revenueLastYear").definition
        : "Gifts received in the same stretch a year earlier, so the comparison is like for like.",
    };
  }

  // REPORTS-5: when Steward has no gifts for the comparison's stretch, an old
  // system's report that covers exactly that stretch stands in, labelled; and
  // the period itself says what the old system said for it, beside Steward's.
  // A fund or a campaign narrows Steward's gifts and can't narrow an old report, so there neither is said.
  if (comparison && !(comparison.value > 0) && !p.fundId && !p.campaignId) {
    const h = await figureSources.historicalGiving(orgId, comparison.from, comparison.to, { baseline: true });
    // Only an old report that fills those days, and only when they are as many as the report's own (a leap day apart):
    // the comparison for two years is the one year before them, and two are never set against one.
    const last = p.to > p.today ? p.today : p.to;
    const asLong = Math.abs(orgTime.daysBetween(comparison.from, comparison.to) - orgTime.daysBetween(p.from, last)) <= 1;
    if (h && h.fills && asLong) comparison = { ...comparison, value: h.value, cents: h.cents, source: h.source, imported: true, label: `${comparison.label}, from your old system`, definition: h.note };
  }
  return comparison;
  })();
  const pImported = p.fundId || p.campaignId ? null : figureSources.historicalGiving(orgId, p.from, p.to);

  // The whole period of equal length before this one. NOT the comparison the
  // screen states: kept for the low-volume default (Reports opens on last year
  // while this one is nearly empty), and named for what it is.
  const spanDays = Math.round((Date.parse(p.to) - Date.parse(p.from)) / 86400000) + 1;
  const dayShift = (iso, days) => new Date(Date.parse(iso + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10);
  const prior = { ...p, from: dayShift(p.from, -spanDays), to: dayShift(p.from, -1) };
  const pParams = [];
  const pWhere = reportGiftWhere(prior, orgId, pParams);
  const pPrior = query(
    `SELECT COUNT(*) FILTER (WHERE ${NUMBERS.giftCount.COUNTED("g")})::int AS gift_count, COALESCE(SUM(${REPORT_AMOUNT(p)}),0) AS total
     ${REPORT_FROM(p)} ${pWhere}`, pParams);

  // REPORTS-4: every figure on the summary, through the source that opens it.
  const F = { fund: p.fundId || undefined, campaign: p.campaignId || undefined };
  const G = extra => ({ key: "gifts", params: { from: p.from, to: p.to, ...F, ...extra } });
  const pFigures = reportFigures(orgId, {
    total: G({}), giftCount: G({ measure: "count" }),
    uniqueDonors: { key: "givers", params: { from: p.from, to: p.to, ...F } },
    newDonors: { key: "givers", params: { from: p.from, to: p.to, ...F, first: "new" } },
    returningDonors: { key: "givers", params: { from: p.from, to: p.to, ...F, first: "returning" } },
    avgGift: G({ measure: "mean" }), medianGift: G({ measure: "median", order: "amount" }),
    onlineTotal: G({ online: true }), onlineCount: G({ online: true, measure: "count" }),
    offlineTotal: G({ online: false }), offlineCount: G({ online: false, measure: "count" }),
  });
  // HOME-3: the events dated in the period, each with what it raised the way
  // she says it (received + pledged), beside the gifts received above.
  const pEvents = require("../numbers/screenTotals").eventsRaised(orgId, { from: p.from, to: p.to, withMoney: true });
  const [monthly, comparison, importedThisPeriod, [priorTotals], figures, events] =
    await Promise.all([pMonthly, pComparison, pImported, pPrior, pFigures, pEvents]);
  const fv = k => figures[k].value;
  return {
    figures,
    importedThisPeriod,
    events,
    from: p.from, to: p.to,
    total: fv("total"),
    giftCount: fv("giftCount"),
    uniqueDonors: fv("uniqueDonors"),
    avgGift: fv("avgGift"),
    medianGift: fv("medianGift"),
    newDonors: fv("newDonors"),
    returningDonors: fv("returningDonors"),
    onlineTotal: fv("onlineTotal"),
    onlineCount: fv("onlineCount"),
    offlineTotal: fv("offlineTotal"),
    offlineCount: fv("offlineCount"),
    year: p.year, yearMode: p.yearMode, fiscalStartMonth: p.fiscalStartMonth,
    // NUMBERS-4: this fiscal year, named as Reports names it (the year it ends
    // in), on the org's calendar, so the browser never works it out.
    fiscalYear: reportCurrentYear("fiscal", p.org),
    calendarYear: reportCurrentYear("calendar", p.org),   // LEDGER-2: the chips name no year the browser worked out
    // The total opens too: the same gifts, through the same source.
    totalSource: { key: "gifts", params: { from: p.from, to: p.to, ...(p.fundId ? { fund: p.fundId } : {}), ...(p.campaignId ? { campaign: p.campaignId } : {}) } },
    comparison,
    prior: { basis: "full-period", label: "The whole period before this one", from: prior.from, to: prior.to, total: Number(priorTotals.total), giftCount: priorTotals.gift_count },
    // TRUTH-6: gifts dated after today (scheduled), in a row of their own, in no figure above.
    scheduled: await require("../../shared/numbers/scheduled").scheduledLine(query, orgId).catch(() => null),
    // TRUTH-4: the $0 rows in the period, said apart from the counted gifts.
    alsoOnFile: (n => (n ? { zero: n, sentence: NUMBERS.giftCount.alsoOnFile(n) } : null))(monthly.reduce((n, m) => n + (Number(m.zero) || 0), 0)),
    // Each month's gifts open through the same source, clipped to the period.
    monthly: monthly.map(m => {
      const mFrom = m.month + "-01" < p.from ? p.from : m.month + "-01";
      const end = orgTime.addDays(orgTime.addDays(m.month + "-01", 32).slice(0, 7) + "-01", -1);
      const mTo = end > p.to ? p.to : end;
      return { month: m.month, gifts: m.gifts, total: Number(m.total), donors: m.donors,
        source: { key: "gifts", params: { from: mFrom, to: mTo, ...(p.fundId ? { fund: p.fundId } : {}), ...(p.campaignId ? { campaign: p.campaignId } : {}) } } };
    }),
  };
}

async function reportByGroup(orgId, p) {
  // One query family, parameterized by groupBy. Campaigns honor the legacy
  // dual attribution (gifts.campaign_id OR the older gifts.campaign name
  // column); dangling ids (deleted fund/page) fall into the "No X" bucket —
  // the tolerated-dangling-reference pattern.
  const JOINS = {
    // TRUTH-4 (W-1108-Finance-38): a split gift is its lines, each in its own
    // fund (fundLines.GIFT_FUND_ROWS), so a fund's row is the sum of its splits
    // and foots to the gifts it opens.
    // SPEED-6: the same rows joined, not LATERAL (fundLines.FUND_LINE_JOIN), so the period's gifts are read once.
    funds: { join: `${NUMBERS.fundLines.FUND_LINE_JOIN("g")} LEFT JOIN fin_funds x ON x.id = ${NUMBERS.fundLines.FUND_OF("g")} AND x.org_id = g.org_id`, name: `COALESCE(${NUMBERS.fundScope.DISPLAY_NAME_SQL("x")}, 'Unrestricted (no fund)')`, amount: NUMBERS.fundLines.AMOUNT_OF("g") },   // SCOPE-1 item 3: one name per fund
    campaigns: { join: "LEFT JOIN campaigns x ON x.id = g.campaign_id AND x.org_id = g.org_id", name: "COALESCE(x.name, NULLIF(g.campaign, ''), 'No campaign')" },
    giving_pages: { join: "LEFT JOIN giving_pages x ON x.id = " + require("../../shared/numbers/refunds").PLACE_OF("g", "giving_page_id") + " AND x.org_id = g.org_id", name: "COALESCE(x.title, 'No giving page')" },
  };
  const cfg = JOINS[p.groupBy];
  const params = [];
  const byFunds = p.groupBy === "funds";
  const where = reportGiftWhere(p, orgId, params, byFunds ? NUMBERS.fundLines.FUND_OF("g") : undefined);
  // SPEED-5: the rows and the two figures read the same gifts and neither needs the other, so they run side by side.
  const pRows = query(
    `SELECT ${cfg.name} AS name, MIN(x.id) AS key_id, COUNT(DISTINCT x.id)::int AS key_ids, COALESCE(SUM(${cfg.amount || REPORT_AMOUNT(p)}),0) AS total,
            COUNT(*) FILTER (WHERE ${NUMBERS.giftCount.COUNTED("g")})::int AS gift_count, ${NUMBERS.money.GIVERS("g", "d")}::int AS unique_donors
     FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id ${byFunds ? "" : FUND_ROWS(p)} ${cfg.join}   -- FIX-96: this organization's people, not everybody's
     WHERE ${where} GROUP BY 1 ORDER BY total DESC`, params);
  // REPORTS-4: a row opens its gifts when one id names it: a fund or a page
  // (or none of them), or a campaign by its id. A campaign known only by an
  // old name on the gift has no id to open by, and says so by not opening.
  const PARAM = { funds: "fund", campaigns: "campaign", giving_pages: "gpage" }[p.groupBy];
  const base = { from: p.from, to: p.to, ...(p.fundId ? { fund: p.fundId } : {}), ...(p.campaignId ? { campaign: p.campaignId } : {}) };
  const rowSource = r => {
    if (r.key_ids === 1) return { key: "gifts", params: { ...base, [PARAM]: r.key_id } };
    if (r.key_ids === 0 && PARAM !== "campaign") return { key: "gifts", params: { ...base, [PARAM]: "none" } };
    return null;
  };
  // FLOWS-9 (W-1113-Fundraising-01): a split gift is a line in each of its funds, so the
  // rows' counts may add to more than the gifts; the total counts each gift once.
  const [rows, figures] = await Promise.all([pRows, reportFigures(orgId, { grandTotal: { key: "gifts", params: base },
    grandCount: { key: "gifts", params: { ...base, measure: "count" } } })]);
  const grand = rows.reduce((s, r) => s + Number(r.total), 0);
  return {
    figures,
    from: p.from, to: p.to, groupBy: p.groupBy, grandTotal: figures.grandTotal.value,
    rows: rows.map(r => ({
      source: rowSource(r),
      name: r.name, total: Number(r.total), giftCount: r.gift_count,
      uniqueDonors: r.unique_donors,
      pct: grand > 0 ? Math.round(Number(r.total) / grand * 1000) / 10 : 0,
    })),
  };
}

// LYBUNT = gift in the prior year, none in the selected year.
// SYBUNT = a gift before the prior year, none in the prior year or the selected one (FIX-67 item 1).
// Both predicates live here in SQL and nowhere else.
// GROUPS-2: the predicate on its own, for a person alias, so a Groups starter
// ("Gave last year, not yet this year") is this list and never a second guess.
// TRUTH-2: the one rule is shared/numbers/bunt.js; the report, its header,
// the group page and the Groups starter all read it.
function buntPredicate(kind, cur, prior, a = "d") {
  return NUMBERS.bunt.buntSql(kind, cur, prior, a);
}

async function reportBuntList(orgId, p, kind) {
  const cur = reportYearBounds(p.year, p.yearMode, p.fiscalStartMonth);
  const prior = reportYearBounds(p.year - 1, p.yearMode, p.fiscalStartMonth);
  const bp0 = buntPredicate(kind, cur, prior, "d");
  // REPORTS-4: the count and the prior-year giving at stake, through the
  // `bunt` source (the same predicates, moved there). MOPUP-3: asked beside
  // the rows, not after them.
  const bp = { kind, from: cur.from, to: cur.to, prevFrom: prior.from, prevTo: prior.to };
  const pFigures = reportFigures(orgId, { people: { key: "bunt", params: bp }, atStake: { key: "bunt", params: { ...bp, measure: "sum" } } });
  // MOPUP-3: LYBUNT set-wise (shared/numbers/bunt.js lybuntSet), one pass
  // over the two years' gifts; the same people and amounts as the form below.
  const B = NUMBERS.bunt;
  const fast = kind === "lybunt" && B.samePrior(cur, prior) ? B.lybuntSet(orgId, cur, prior) : null;
  // LOAD-2: SYBUNT set-wise too (bunt.js sybuntSet), and Lifetime added up once for the list (lifetime.js LIFETIME_SET).
  const syb = kind === "sybunt" ? B.sybuntSet(orgId, cur, prior) : null;
  const rows = syb ? await query(
    `SELECT d.id, d.name, d.email, d.assigned_to_name,
            ROUND(${NUMBERS.lifetime.LIFETIME_JOINED("d")}, 2) AS total_giving,
            COALESCE(ga.ly_sum, 0) AS prior_year_total, ga.ly_from AS last_year_from, ga.ly_to AS last_year_to
       FROM donors d JOIN ${syb.sql} ga ON ga.donor_id = d.id LEFT JOIN ${NUMBERS.lifetime.LIFETIME_SET} lt ON lt.donor_id = d.id
      WHERE d.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND ${B.LIVE_PERSON("d")}
      ORDER BY 5 DESC, d.id`, [...syb.args, orgId, orgId]) : fast ? await query(
    `SELECT d.id, d.name, d.email, d.assigned_to_name,
            ROUND(${NUMBERS.lifetime.LIFETIME_JOINED("d")}, 2) AS total_giving,   -- NUMBERS-9 item 4: the profile's Lifetime, live
            COALESCE(ga.prior_sum, 0) AS prior_year_total, ?::text AS last_year_from, ?::text AS last_year_to
       FROM donors d JOIN ${fast.sql} ga ON ga.donor_id = d.id LEFT JOIN ${NUMBERS.lifetime.LIFETIME_SET} lt ON lt.donor_id = d.id
      WHERE d.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND ${B.LIVE_PERSON("d")}
      ORDER BY 5 DESC, d.id`,
    [prior.from, prior.to, ...fast.args, orgId, orgId]) : await query(
    `SELECT d.id, d.name, d.email, d.assigned_to_name,
            ROUND(${NUMBERS.lifetime.LIFETIME("d")}, 2) AS total_giving,   -- NUMBERS-9 item 4: the profile's Lifetime, live
            ${NUMBERS.givingBetween.LAST_YEAR_SUM("d")} AS prior_year_total, ly.f AS last_year_from, ly.t AS last_year_to
     FROM donors d ${NUMBERS.givingBetween.LAST_YEAR_JOIN("d")}
     WHERE d.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL
       AND ${bp0.sql}
     ORDER BY 5 DESC, d.id`,
    // LEDGER-1: each person's amount is what they gave in the last year they
    // gave (givingBetween.LAST_YEAR_SUM): last year for LYBUNT, and for SYBUNT
    // their own last year, never the prior year they did not give in.
    [...NUMBERS.givingBetween.lastYearArgs(cur.from), orgId, ...bp0.args]);
  // FIX-64 item 5: the last gift is read live by the profile's own rule (lastGift.js), never from the stored summary.
  const [figures, last] = await Promise.all([pFigures, NUMBERS.lastGift.lastGifts(query, orgId, rows.map(r => r.id))]);
  const people = rows.map(r => ({
      id: r.id, name: r.name, email: r.email, assignedTo: r.assigned_to_name, lifetimeGiving: Number(r.total_giving),
      lastGiftDate: (last.get(r.id) || {}).date || null, lastGiftAmount: ((last.get(r.id) || {}).cents || 0) / 100, priorYearTotal: Number(r.prior_year_total),
      lastYear: r.last_year_from ? { from: r.last_year_from, to: r.last_year_to } : null,
  }));
  return {
    figures,
    year: p.year, yearMode: p.yearMode, fiscalStartMonth: p.fiscalStartMonth, currentPeriod: cur, priorPeriod: prior,
    rows: people,
    // INTEGRITY-1: one line per household or gives-through link (server/reports/buntUnits.js)
    units: await require("./buntUnits").buntUnits(query, orgId, people),
  };
}

async function reportRetention(orgId, p) {
  // Last 3 COMPLETED years (per year mode). Retention for year Y = donors
  // who gave in Y-1 and gave again in Y; dollar retention = Y dollars from
  // those retained donors / total Y-1 dollars; first-year retention = the
  // same, restricted to donors whose first-ever gift was in Y-1.
  const lastCompleted = reportCurrentYear(p.yearMode, p.org) - 1;
  const years = [lastCompleted - 2, lastCompleted - 1, lastCompleted];
  // INSIGHTS-2: the three years at once, and their figures in one read (server/reports/retentionFigures.js).
  const bounds = years.map(y => ({ y, cur: reportYearBounds(y, p.yearMode, p.fiscalStartMonth), prior: reportYearBounds(y - 1, p.yearMode, p.fiscalStartMonth) }));
  const figs = require("./retentionFigures").retentionFigures(orgId, bounds.map(({ cur, prior }) => ({ from1: prior.from, to1: prior.to, from0: cur.from, to0: cur.to })));
  // SPEED-3: every column of a row is one of these figures (retentionFigures,
  // one pass over the gifts for all three years). The row used to run its own
  // statement per year as well (three more passes, and a first-gift pass each),
  // only for the two columns the figures now carry; under load it was the
  // report's p95 (2 s). The percentages are figure()'s, from their parts.
  const all = await figs;
  const rows = bounds.map(({ y }, j) => {
    const f = all[j];
    const row = { year: y, label: reportYearLabel(y, p) };
    for (const k of Object.keys(f)) row[k] = f[k].value;
    row.figures = f;
    return row;
  });
  // FIX-324: with no year that has an earlier one, how many finished years do hold gifts: one (the newest) or none.
  let finishedYears = null;
  if (rows.every(r => !r.priorDonors)) {
    const { cur } = bounds[bounds.length - 1];
    const f = await require("../figures").figureValue(orgId, { key: "retention-window-prior", params: { from1: cur.from, to1: cur.to } });
    finishedYears = Number(f.value) > 0 ? 1 : 0;
  }
  return { yearMode: p.yearMode, rows, finishedYears };
}

async function reportTopDonors(orgId, p) {
  if (p.scope === "lifetime") {
    // TRUTH-3 (W-1107-Fundraising-11): Top donors read the stored rollup and
    // the Directory another figure. Lifetime is now read by the one rule, live
    // (shared/numbers/lifetime.js LIFETIME: an import's stated total plus every
    // gift after it), and the gift count by the statement that keeps the
    // Directory's column (donorSummary.js SUMMARY_OF: the import's count plus
    // counted gifts after it). Sorted numerically on that amount.
    // TRUTH-4: the header (figureSources top-lifetime) reads the same statement.
    const rows = await query(`${require("../../shared/numbers/topDonors").topLifetimeSql()} LIMIT ?`, [orgId, p.limit]);
    let soft = new Map();
    if (p.credit === "soft" && rows.length) {
      const sr = await query(
        `SELECT sc.donor_id, COALESCE(SUM(${require("../../shared/numbers/creditKept").CREDIT_AMOUNT()}),0) AS soft FROM gift_soft_credits sc
           JOIN gifts g ON g.id = sc.gift_id AND g.org_id = sc.org_id
          WHERE sc.org_id=? AND sc.donor_id = ANY(?) AND ${require("../../shared/numbers/giftCheck").CONFIRMED("g")} GROUP BY sc.donor_id`, [orgId, rows.map(r => r.id)]);
      soft = new Map(sr.map(r => [r.donor_id, Number(r.soft)]));
    }
    // SWEEP-5 · REPORTS SAYS THE ALL-TIME TOTAL. Reports had no all-time
    // giving anywhere, so nobody could hold it against Atlas's "You raised
    // $X ever". It is the gifts source over the same window Atlas asks for
    // ("all time": 1900-01-01 to today, shared/askCatalog.js), so the two are
    // one computation and cannot drift.
    const today = orgToday(await orgTz(orgId));   // ORG_TZ_SEAM_OK
    const figures = await reportFigures(orgId, { topTotal: { key: "top-lifetime", params: { top: p.limit } },
      allTime: { key: "gifts-all", params: {} } });
    // POLISH-14 item 3: the same all-time rule as Finance, and where its undated gifts are.
    const AG = require("../../shared/numbers/allGifts");
    const allTimeNote = AG.undatedWords((await AG.allGifts(query, orgId)).undated, "reports");
    return { figures, allTimeNote, scope: "lifetime", credit: p.credit,
      periodWords: "Lifetime: every gift each person has ever given, with any total an import stated. The same figure as the Directory and the profile.", rows: rows.map((r, i) => ({ rank: i + 1, id: r.id, name: r.name, total: Number(r.total), giftCount: Number(r.gift_count), lastGiftDate: r.last_gift_date,
      ...(p.credit === "soft" ? { softCredit: soft.get(r.id) || 0 } : {}) })) };
  }
  return require("./topDonors").periodTopDonors(orgId, p, { query, reportFigures, formatCivil: orgTime.formatCivil });   // FIX-211
}

// ── BUILD-17 reporting-cadence reports ─────────────────────────────────────
// 3-year donor giving comparison [Core]: per-donor giving this year vs last
// vs prior (YoYoY), plus the org-level 3-year trend. Reuses reportYearBounds /
// yearMode — one FY definition with the rest of Reports/Finance.
// FIX-60 — EQUAL SPANS. The three years were three whole years, so in
// October the newest column was four months against twelve and the page said
// "a change of -69% year over year". When the selected year is still running,
// every year is cut to the same stretch (orgTime.equalYearSpans, the same
// point last year twice over) and `span` says which days, e.g. "Jul 1 to Oct
// 30, each year". A finished year keeps all three whole, and says that too.
async function yearSpans(p, bounds) {
  const DD = await import("../../shared/displayDate.js");
  const today = p.today || orgToday(p.org || {});
  const { years, cut } = orgTime.equalYearSpans(bounds, today);
  // "Jan 1 to Oct 30, each year", and where a Feb 29 moved a column's last
  // day (the window counts days), the sentence says so rather than pretend.
  const md = s => DD.displayMonthDay(s);
  const off = years.slice(1).filter(y => md(y.to) !== md(years[0].to));
  const sentence = DD.eachYearSpan(years[0].from, years[0].to)
    + (off.length ? ` (${off.map(y => `to ${md(y.to)} in ${DD.civilYear(y.to)}`).join(", ")}, the same number of days across a February 29)` : "");
  return { years, cut, through: cut ? today : null, sentence };
}

async function reportThreeYear(orgId, p) {
  const sp = await yearSpans(p, [0, 1, 2].map(k => reportYearBounds(p.year - k, p.yearMode, p.fiscalStartMonth)));
  const [y0, y1, y2] = sp.years;   // most recent (selected) year first, each cut to the same span
  await FP_READY;
  const label = y => reportYearLabel(y, p);
  // NUMBERS-5: each year's money (credit rows out). SCALE-4: each person's
  // gifts are summed first (the money rule once per gift, in the WHERE), then
  // the people joined; the rows reach the last sort in id order, as the old
  // grouped read gave them, so people with equal totals keep their order.
  // Byte-identical on the ten-orgs fixture; ~190 -> ~100 ms at 25,000 people.
  const YEAR_SUM = NUMBERS.givingBetween.SPAN_SUM_OF_MONEY("g");
  const rows = await query(
    `SELECT t.* FROM (
       SELECT ${require("../../shared/numbers/giftPerson").PERSON_ID("d")} AS id, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS name, ${require("../../shared/numbers/giftPerson").PERSON_FIELD("d", "d.email")} AS email, ${require("../../shared/numbers/giftPerson").PERSON_FIELD("d", "d.assigned_to_name")} AS assigned_to_name, s.y0, s.y1, s.y2
         FROM (SELECT g.donor_id, ${YEAR_SUM} AS y0, ${YEAR_SUM} AS y1, ${YEAR_SUM} AS y2
                 FROM (SELECT g.donor_id, g.amount, g.date COLLATE "C" AS date FROM gifts g WHERE g.org_id = ? AND ${NUMBERS.givingBetween.IN_SPAN("g")} OFFSET 0) g GROUP BY g.donor_id) s
         JOIN donors d ON d.id = s.donor_id AND d.org_id = ?
        WHERE d.deleted_at IS NULL   -- ERASE-2: an erased person's years stay, as anonymous gifts with no one to open, so the columns foot
        ORDER BY d.id) t
     ORDER BY (t.y0 + t.y1 + t.y2) DESC`,
    [y0.from, y0.to, y1.from, y1.to, y2.from, y2.to, orgId, y2.from, y0.to, orgId]);
  const donors = rows.map(r => {
    const c0 = Number(r.y0), c1 = Number(r.y1), c2 = Number(r.y2);
    return {
      id: r.id, name: r.name, email: r.email, assignedTo: r.assigned_to_name,
      y0: c0, y1: c1, y2: c2,
      // YoY change on the two most recent years, the number that matters most.
      changePct: c1 > 0 ? Math.round((c0 - c1) / c1 * 1000) / 10 : (c0 > 0 ? null : 0),
      trend: c0 > c1 ? "up" : c0 < c1 ? "down" : "flat",
    };
  });
  // REPORTS-4: each year's total and givers, and the growth, through sources.
  const yr = b => ({ from: b.from, to: b.to });
  const figures = await reportFigures(orgId, {
    t0: { key: "gifts", params: yr(y0) }, t1: { key: "gifts", params: yr(y1) }, t2: { key: "gifts", params: yr(y2) },
    d0: { key: "givers", params: yr(y0) }, d1: { key: "givers", params: yr(y1) }, d2: { key: "givers", params: yr(y2) },
    growth: { key: "giving-change", params: { from: y0.from, to: y0.to, prevFrom: y1.from, prevTo: y1.to } },
  });
  return {
    figures,
    yearMode: p.yearMode,
    span: { cut: sp.cut, through: sp.through, sentence: sp.sentence },
    // Each year's total and givers are the sources' values, and open them.
    // REPORTS-5: and what an old system's report said for that year, when one
    // was imported: beside Steward's total, never added into it.
    years: await Promise.all([[p.year - 2, y2, "t2", "d2"], [p.year - 1, y1, "t1", "d1"], [p.year, y0, "t0", "d0"]].map(async ([yy, b, t, d]) => ({
      year: yy, label: label(yy), from: b.from, to: b.to, total: figures[t].value, donors: figures[d].value, source: figures[t].source, donorsSource: figures[d].source,
      imported: await figureSources.historicalGiving(orgId, b.from, b.to) }))),
    orgGrowthPct: figures.growth.value,
    labels: { y0: label(p.year), y1: label(p.year - 1), y2: label(p.year - 2) },
    rows: donors,
  };
}

// Annual report [Core]: the year-end summary. Total giving, gift/donor counts,
// new vs returning, growth vs prior year, donor retention for the year, and
// the by-fund / by-campaign breakdown — one page a board wants at year end.
async function reportAnnual(orgId, p) {
  // TRUTH-1: every query here is money, so a soft or matching credit row is in
  // none of them (its rows foot to the gifts source, which leaves them out).
  // FIX-60: a year still running is cut at today and compared with the same
  // stretch of the year before (`priorSpan`), never with all of it. Retention
  // keeps the whole prior year: it asks who of LAST year's donors came back.
  const prior = reportYearBounds(p.year - 1, p.yearMode, p.fiscalStartMonth);
  const sp = await yearSpans(p, [reportYearBounds(p.year, p.yearMode, p.fiscalStartMonth), prior]);
  const [cur, priorSpan] = sp.years;
  // REPORTS-SPEED-2: the reads below are independent and go out together; the
  // report lane (server/shared/reportLane.js) lets at most a third of the pool
  // run them, so one Annual no longer holds nine of the ten connections.
  const pTotals = query(
    `SELECT COUNT(*) FILTER (WHERE ${NUMBERS.giftCount.COUNTED("g")})::int AS gift_count, COALESCE(SUM(g.amount),0) AS total,
            ${NUMBERS.money.GIVERS("g", "d")}::int AS unique_donors,
            COALESCE(AVG(g.amount) FILTER (WHERE ${NUMBERS.giftCount.COUNTED("g")}),0) AS avg_gift
     FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
     WHERE g.org_id = ? AND ${PERSON_COUNTS("d")} AND g.date >= ? AND g.date <= ? AND ${COUNTS_ROW("g")}`,
    [orgId, cur.from, cur.to]);
  const pPriorT = query(
    `SELECT COUNT(*) FILTER (WHERE ${NUMBERS.giftCount.COUNTED("g")})::int AS gift_count, COALESCE(SUM(g.amount),0) AS total,
            ${NUMBERS.money.GIVERS("g", "d")}::int AS unique_donors
     FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
     WHERE g.org_id = ? AND ${PERSON_COUNTS("d")} AND g.date >= ? AND g.date <= ? AND ${COUNTS_ROW("g")}`,
    [orgId, priorSpan.from, priorSpan.to]);
  // REPORTS-SPEED-2: the new/returning split read here (each period donor's
  // first gift, a subquery per person) was never shown: newDonors and
  // returningDonors below are the `givers` figures' values, which replace it.
  // 68 ms of a 25,000-person org's Annual, gone; the answer is unchanged.
  // Retention: donors who gave in the prior year and gave again this year
  // (NUMBERS-3: shared/numbers/retained.js, so a refund is not giving again).
  const pRet = NUMBERS.retained.retention(query, orgId, cur, prior)
    .then(r => ({ prior_donors: r.prior, retained: r.retained }));
  const pByFund = query(
    `SELECT COALESCE(x.name,'Unrestricted (no fund)') AS name, MIN(x.id) AS key_id, COUNT(DISTINCT x.id)::int AS key_ids, COALESCE(SUM(gf.amount),0) AS total, COUNT(*) FILTER (WHERE ${NUMBERS.giftCount.COUNTED("g")})::int AS gift_count
     FROM gifts g JOIN donors d ON d.id = g.donor_id
     JOIN ${NUMBERS.fundLines.GIFT_FUND_ROWS("g")} gf ON gf.gift_id = g.id   -- GIFTS-2: a split gift by its lines
     LEFT JOIN fin_funds x ON x.id = gf.fund_id AND x.org_id = g.org_id
     WHERE g.org_id = ? AND ${PERSON_COUNTS("d")} AND g.date >= ? AND g.date <= ? AND ${COUNTS_ROW("g")}
     GROUP BY 1 ORDER BY total DESC`, [orgId, cur.from, cur.to]);
  const pByCampaign = query(
    `SELECT COALESCE(x.name, NULLIF(g.campaign,''), 'No campaign') AS name, MIN(x.id) AS key_id, COUNT(DISTINCT x.id)::int AS key_ids, COALESCE(SUM(g.amount),0) AS total, COUNT(*) FILTER (WHERE ${NUMBERS.giftCount.COUNTED("g")})::int AS gift_count
     FROM gifts g JOIN donors d ON d.id = g.donor_id
     LEFT JOIN campaigns x ON x.id = g.campaign_id AND x.org_id = g.org_id
     WHERE g.org_id = ? AND ${PERSON_COUNTS("d")} AND g.date >= ? AND g.date <= ? AND ${COUNTS_ROW("g")}
     GROUP BY 1 ORDER BY total DESC`, [orgId, cur.from, cur.to]);
  // REPORTS-4: the year's figures through their sources; the page shows them.
  const yw = { from: cur.from, to: cur.to };
  const pFigures = reportFigures(orgId, {
    total: { key: "gifts", params: yw }, giftCount: { key: "gifts", params: { ...yw, measure: "count" } },
    uniqueDonors: { key: "givers", params: yw }, avgGift: { key: "gifts", params: { ...yw, measure: "mean" } },
    growthPct: { key: "giving-change", params: { ...yw, prevFrom: priorSpan.from, prevTo: priorSpan.to } },
    priorTotal: { key: "gifts", params: { from: priorSpan.from, to: priorSpan.to } },
    newDonors: { key: "givers", params: { ...yw, first: "new" } }, returningDonors: { key: "givers", params: { ...yw, first: "returning" } },
    retentionRate: { key: "retention-window", params: { from1: prior.from, to1: prior.to, from0: cur.from, to0: cur.to } },
  });
  const [[totals], [priorT], ret, byFund, byCampaign, figures] = await Promise.all([pTotals, pPriorT, pRet, pByFund, pByCampaign, pFigures]);
  const groupSource = (r, param) => r.key_ids === 1 ? { key: "gifts", params: { ...yw, [param]: r.key_id } }
    : r.key_ids === 0 && param === "fund" ? { key: "gifts", params: { ...yw, fund: "none" } } : null;
  const total = Number(totals.total), priorTotal = Number(priorT.total);
  const grand = arr => arr.reduce((s, r) => s + Number(r.total), 0);
  return {
    year: p.year, yearMode: p.yearMode, label: reportYearLabel(p.year, p),
    priorLabel: reportYearLabel(p.year - 1, p),
    span: { cut: sp.cut, through: sp.through, sentence: sp.sentence, from: cur.from, to: cur.to, priorFrom: priorSpan.from, priorTo: priorSpan.to },
    total, giftCount: totals.gift_count, uniqueDonors: totals.unique_donors,
    avgGift: Math.round(Number(totals.avg_gift) * 100) / 100,
    priorTotal, priorGiftCount: priorT.gift_count, priorUniqueDonors: priorT.unique_donors,
    growthPct: priorTotal > 0 ? Math.round((total - priorTotal) / priorTotal * 1000) / 10 : null,
    newDonors: null, returningDonors: null,   // the figures' values, set below (REPORTS-SPEED-2: kept here for the answer's key order)
    priorDonors: ret.prior_donors, retainedDonors: ret.retained,
    retentionRate: ret.prior_donors > 0 ? Math.round(ret.retained / ret.prior_donors * 1000) / 10 : null,
    ...Object.fromEntries(Object.entries(figures).map(([k, f]) => [k, f.value])),
    figures,
    byFund: byFund.map(r => ({ source: groupSource(r, "fund"), name: r.name, total: Number(r.total), giftCount: r.gift_count, pct: total > 0 ? Math.round(Number(r.total) / total * 1000) / 10 : 0 })),
    byCampaign: byCampaign.map(r => ({ source: groupSource(r, "campaign"), name: r.name, total: Number(r.total), giftCount: r.gift_count, pct: total > 0 ? Math.round(Number(r.total) / total * 1000) / 10 : 0 })),
  };
}

// Robust solicitations report [Team]: the marquee oversight artifact. Open
// asks by stage + stage-weighted forecast, asks vs closes by officer over the
// period, and aging prospects (open asks whose donor has stalled in-stage).
async function reportSolicitations(orgId, p) {
  // Open asks grouped by the donor's current pipeline stage.
  const stageRows = await query(
    `SELECT d.stage AS stage, COUNT(*)::int AS cnt, COALESCE(SUM(o.target_amount),0) AS ask
     FROM opportunities o JOIN donors d ON d.id = o.donor_id AND d.org_id = o.org_id
     WHERE o.org_id = ? AND o.status = 'open' AND d.deleted_at IS NULL AND d.erased_at IS NULL
     GROUP BY d.stage`, [orgId]);
  const stageMap = Object.fromEntries(stageRows.map(r => [r.stage, r]));
  let openTotal = 0, weightedTotal = 0;
  const byStage = ALL_PIPELINE_STAGES.map(st => {
    const ask = Number(stageMap[st]?.ask || 0), cnt = stageMap[st]?.cnt || 0;
    const weight = STAGE_WEIGHT[st] ?? 0;
    openTotal += ask; weightedTotal += ask * weight;
    return { stage: st, count: cnt, ask, weight, weighted: Math.round(ask * weight * 100) / 100 };
  });
  // Asks vs closes by officer, over the report period (p.from..p.to).
  const officers = await query("SELECT id, name, portfolio_color FROM users WHERE org_id=? ORDER BY name", [orgId]);
  const openByOfficer = await query(
    `SELECT officer_id, COUNT(*)::int AS cnt, COALESCE(SUM(target_amount),0) AS amt
     FROM opportunities WHERE org_id=? AND ${require("../../shared/numbers/giftPerson").NOT_ERASED_ID("opportunities.donor_id")} AND status='open' GROUP BY officer_id`, [orgId]);
  const madeByOfficer = await query(
    `SELECT officer_id, COUNT(*)::int AS cnt, COALESCE(SUM(target_amount),0) AS amt
     FROM opportunities WHERE org_id=? AND ${require("../../shared/numbers/giftPerson").NOT_ERASED_ID("opportunities.donor_id")} AND ${inOrgDays("created_at", "org_id", "?", "?")} GROUP BY officer_id`,
    [orgId, p.from, p.to]);
  const wonByOfficer = await query(
    `SELECT officer_id, COUNT(*)::int AS cnt, COALESCE(SUM(gift_amount),0) AS amt
     FROM opportunities WHERE org_id=? AND ${require("../../shared/numbers/giftPerson").NOT_ERASED_ID("opportunities.donor_id")} AND status='won' AND ${inOrgDays("closed_at", "org_id", "?", "?")} GROUP BY officer_id`,
    [orgId, p.from, p.to]);
  // Lost asks decided in the window — the OTHER half of the win-rate denominator.
  // Symmetric with won (marking an ask lost stamps closed_at=NOW(), like won).
  const lostByOfficer = await query(
    `SELECT officer_id, COUNT(*)::int AS cnt, COALESCE(SUM(target_amount),0) AS amt
     FROM opportunities WHERE org_id=? AND ${require("../../shared/numbers/giftPerson").NOT_ERASED_ID("opportunities.donor_id")} AND status='lost' AND ${inOrgDays("closed_at", "org_id", "?", "?")} GROUP BY officer_id`,
    [orgId, p.from, p.to]);
  const idx = rows => Object.fromEntries(rows.map(r => [r.officer_id, r]));
  const op = idx(openByOfficer), md = idx(madeByOfficer), wn = idx(wonByOfficer), ls = idx(lostByOfficer);
  const byOfficer = officers.map(o => {
    const asksMade = md[o.id]?.cnt || 0, giftsClosed = wn[o.id]?.cnt || 0, giftsLost = ls[o.id]?.cnt || 0;
    const decided = giftsClosed + giftsLost;
    return {
      officerId: o.id, name: o.name, color: o.portfolio_color,
      openAsks: op[o.id]?.cnt || 0, openAskAmount: Number(op[o.id]?.amt || 0),
      asksMade, asksMadeAmount: Number(md[o.id]?.amt || 0),
      giftsClosed, giftsClosedAmount: Number(wn[o.id]?.amt || 0),
      lostAsks: giftsLost, lostAskAmount: Number(ls[o.id]?.amt || 0),
      decidedAsks: decided,
      // Win rate = won / (won + lost) — DECIDED asks only. Open asks are NOT
      // losses (an unclosed ask isn't a loss), so they never dilute the rate.
      // null when nothing is decided yet → the UI shows "—"/"No decided asks yet".
      winRate: decided > 0 ? Math.round(giftsClosed / decided * 1000) / 10 : null,
    };
  });
  // Aging prospects: open asks whose donor's most recent move into their
  // current stage is oldest — the stalled solicitations that need a nudge.
  const aging = await query(
    `SELECT d.id, d.name, d.stage, d.assigned_to_name, o.target_amount, o.name AS opp_name,
            (SELECT MAX(m.created_at) FROM moves m WHERE m.org_id=d.org_id AND m.donor_id=d.id AND m.to_stage=d.stage) AS last_move,
            GREATEST(0, EXTRACT(DAY FROM NOW() - COALESCE(
              (SELECT MAX(m.created_at) FROM moves m WHERE m.org_id=d.org_id AND m.donor_id=d.id AND m.to_stage=d.stage),
              d.updated_at, d.created_at))::int) AS stage_age
     FROM opportunities o JOIN donors d ON d.id = o.donor_id AND d.org_id = o.org_id
     WHERE o.org_id = ? AND o.status='open' AND d.deleted_at IS NULL AND d.erased_at IS NULL
     ORDER BY stage_age DESC LIMIT 25`, [orgId]);
  // Attribution FIX — open PLEDGES alongside open asks: both are
  // committed-but-unpaid forward-looking money (the ask-vs-gift model), so the
  // oversight artifact shows them side by side. Never merged into a raised
  // figure anywhere — a pledge's payments count when they arrive, as gifts.
  const pledgeRow = await query(
    `SELECT COUNT(*)::int AS cnt, COALESCE(SUM(p.amount - COALESCE(pp.paid,0)),0) AS amt
     FROM pledges p
     LEFT JOIN ${require("../../shared/numbers/pledges").PAID_BY_PLEDGE} pp ON pp.pledge_id=p.id
     WHERE p.org_id=? AND p.status='open'`, [orgId, orgId]);
  return {
    from: p.from, to: p.to,
    forecast: { open: Math.round(openTotal * 100) / 100, weighted: Math.round(weightedTotal * 100) / 100 },
    openPledges: { count: pledgeRow[0]?.cnt || 0, total: Number(pledgeRow[0]?.amt || 0) },
    byStage, byOfficer,
    aging: aging.map(r => ({ id: r.id, name: r.name, stage: r.stage, assignedTo: r.assigned_to_name,
      ask: Number(r.target_amount || 0), oppName: r.opp_name, stageAge: Number(r.stage_age) || 0 })),
  };
}

async function reportBookkeeper(orgId, p) {
  // MOPUP-3: the fund filter selects by FUND LINE (shared/numbers/fundLines.js FUND_HIT), so a
  // split gift's $200 line on the chosen fund is found, and only that line is
  // in the file. reportGiftWhere's own filter reads gifts.fund_id (the largest line).
  const BF = NUMBERS.fundLines;
  const fundId = p.fundId || null;
  const pAll = fundId ? { ...p, fundId: null } : p;
  const params = [];
  let where = reportGiftWhere(pAll, orgId, params);
  where += ` AND ${NUMBERS.money.MONEY("g")}`;
  if (fundId) { where += ` AND ${BF.FUND_HIT("g")}`; params.push(fundId); }

  const rows = await query(
    `SELECT LEFT(g.date, 10) AS date,
            ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name,
            ${require("../../shared/numbers/giftPerson").PERSON_ID("d")} AS donor_id,
            g.amount AS amount,
            COALESCE(f.name, '') AS fund,
            COALESCE(g.payment_method, '') AS payment_method,
            COALESCE(NULLIF(g.external_id, ''), NULLIF(g.stripe_payment_id, ''), '') AS reference,
            COALESCE(g.check_number, '') AS check_number,
            COALESCE(g.processor_fee_amount, 0) AS processor_fee_amount,
            -- NUMBERS-3 (D-6): whether it is on a deposit is the one predicate
            -- (shared/numbers/deposited.js), never whether deposit_ref is set
            -- (only Undo wrote it); the column names the deposit when it has a name.
            ${NUMBERS.deposited.DEPOSIT_LABEL("g")} AS deposit_ref,
            ${NUMBERS.deposited.DEPOSITED("g")} AS on_deposit,
            COALESCE(${p.bankDays ? require("../../shared/numbers/booksGifts").BANK_DAY("g") : "g.deposited_on"}, '') AS deposited_on,
            COALESCE(g.type, '') AS gift_type, g.property_description, g.stock_shares, g.stock_ticker,
            COALESCE(g.notes, '') AS notes,
            (g.pledge_id IS NOT NULL) AS pledge_payment,
            (g.recurring_subscription_id IS NOT NULL) AS recurring,
            COALESCE(r.receipt_number, '') AS receipt_number,
            g.id AS gift_id, g.fund_id AS fund_id,
            ${NUMBERS.giftCount.COUNTED("g")} AS counted   -- HONEST-7 item 3: a gift as Finance counts it
       FROM gifts g
       JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
       LEFT JOIN fin_funds f ON f.id = g.fund_id AND f.org_id = g.org_id
       LEFT JOIN receipts r ON r.gift_id = g.id AND r.org_id = g.org_id AND r.type = 'gift' AND r.voided_at IS NULL
      WHERE ${where}
      ORDER BY g.date, LOWER(${require("../../shared/numbers/giftPerson").PERSON_NAME("d")}), g.id`, params);

  // The grand total, asked of the DATABASE — a second, independent answer to
  // the same question, and the thing the row sum is checked against. It is
  // asked for EXACTLY, not pre-rounded to the same two decimals the file uses:
  // rounding it here would make the two sides agree by construction, and a
  // number that cannot disagree is not a check.
  const tParams = [];
  let tWhere = reportGiftWhere(pAll, orgId, tParams);
  tWhere += ` AND ${NUMBERS.money.MONEY("g")}`;
  if (fundId) { tWhere += ` AND ${BF.FUND_HIT("g")}`; tParams.push(fundId); }
  const [tot] = await query(
    `SELECT COUNT(*)::int AS n, COALESCE(SUM(${fundId ? BF.FUND_CENTS("g") : "g.amount * 100"}), 0)::text AS cents
       ${REPORT_GIFT_FROM} ${tWhere}`, fundId ? [fundId, ...tParams] : tParams);

  const giftRows = rows.map(r => {
    const cents = bkCents(r.amount);
    const feeCents = bkCents(r.processor_fee_amount);
    const nonCash = DEP.isNonCash({ type: r.gift_type }), at = (p.bankDays && !nonCash && p.bankDays.moved[r.gift_id]) || null;
    return {
      date: r.date,
      donorName: r.donor_name,
      donorId: r.donor_id,
      cents,
      amount: bkDollars(cents),
      // FIX-11 Part 3 — the processor's cut, the net, and which bank line this
      // gift is part of. The fee is what the PROCESSOR took, never the
      // donor-covers-the-fee amount above it (those are two different numbers
      // and `cover_fee_amount` is the other one).
      feeCents,
      fee: bkDollars(feeCents),
      netCents: cents - feeCents,
      net: bkDollars(cents - feeCents),
      deposit: at ? at.ref : r.deposit_ref || "",
      onDeposit: !!at || r.on_deposit === true,
      depositedOn: at ? at.day : r.deposited_on || "",
      type: r.gift_type,
      notes: r.notes,
      ...(p.bankDays && nonCash ? { property: r } : {}),   // FIX-314: the non-cash file says what was given
      cashOrNot: nonCash ? "Non-cash" : "Cash",
      fund: r.fund,
      paymentMethod: GIFT_METHOD_NAME(r.payment_method) || "",   // GIFTS-3: one name per method ("Bank transfer (ACH)")
      checkNumber: r.check_number,
      reference: r.reference,
      pledgePayment: r.pledge_payment ? "Yes" : "No",
      recurring: r.recurring ? "Yes" : "No",
      receiptNumber: r.receipt_number,
      giftId: r.gift_id,
      fundId: r.fund_id || null,
      counted: r.counted === true,
    };
  });
  // MOPUP-2: a gift split across funds is one row per fund line (splitGiftRows.js).
  const split = splitGiftRows(giftRows,
    await NUMBERS.fundLines.partsFor(query, orgId, giftRows.map(r => r.giftId)), bkDollars);
  // MOPUP-3: filtered to a fund, only that fund's lines are the file.
  const out = fundId ? split.filter(r => r.fundId === fundId) : split;
  const giftCount = giftCountOf(out);

  // TOTALS BY FUND, over the same rows. A gift with no fund is its own line,
  // named for what it is — never silently dropped and never folded into
  // whichever fund happens to sort first.
  const byFundMap = new Map();
  for (const row of out) {
    const name = row.fund || "Unrestricted (no fund)";   // FEEL-1
    const e = byFundMap.get(name) || { name, cents: 0, giftCount: 0 };
    e.cents += row.cents; e.giftCount += 1;
    byFundMap.set(name, e);
  }
  const byFund = [...byFundMap.values()].sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name))
    .map(f => ({ ...f, amount: bkDollars(f.cents) }));
  // HONEST-10 item 3 (fleet: "Bookkeeper report fund rows sum to 253 vs 249 gifts (+4 rows, dollars foot exactly)"). A
  // gift split across funds is in each fund it reached, so the fund counts may add to more than the gifts. Legitimate,
  // and said in one sentence beside the list, with the numbers that make the difference.
  const fundRowsCount = byFund.reduce((n, f) => n + f.giftCount, 0);
  const linesPer = new Map();
  for (const r of out) if (r.giftId) linesPer.set(r.giftId, (linesPer.get(r.giftId) || 0) + 1);
  const splitGifts = [...linesPer.values()].filter(n => n > 1).length;
  const byFundSentence = fundRowsCount > giftCount
    ? `A gift split across funds is counted in each fund it went to, so these counts add to ${fundRowsCount.toLocaleString("en-US")} for ${giftCount.toLocaleString("en-US")} ${giftCount === 1 ? "gift" : "gifts"} (${splitGifts.toLocaleString("en-US")} split ${splitGifts === 1 ? "gift" : "gifts"}). The dollars are divided, so they add to the total exactly.`
    : null;

  // THE ASSERTION, IN CENTS, BEFORE ANY FILE IS WRITTEN — bookkeeper.js.
  const rowCents = out.reduce((s, r) => s + r.cents, 0);
  const refusals = bookkeeperRefusals(out, byFund, Number(tot?.cents || 0), Number(tot?.n || 0));

  // ── WHAT IS MISSING, BEFORE THE FILE IS WRITTEN ─────────────────────────
  // FIX-11 Part 3 item 3. The August file had four gifts worth $57,500 with no
  // payment method and one worth $25,000 with no fund, and nothing said so:
  // the file was correct and quietly incomplete, which is the worst of the two
  // ways a file can be wrong. Each count carries the gift ids behind it so the
  // screen can open the rows rather than making somebody go looking.
  const feeCents = out.reduce((s, r) => s + r.feeCents, 0);
  const noMethod = out.filter(r => !String(r.paymentMethod || "").trim()
    || /^(needs you|unknown)$/i.test(String(r.paymentMethod).trim()));
  const noFund = out.filter(r => !String(r.fund || "").trim());
  const chequesNoNumber = out.filter(r => /check|cheque/i.test(String(r.paymentMethod || ""))
    && !String(r.checkNumber || "").trim());
  // NUMBERS-3: the one meaning of deposited and the one list of banked money
  // (shared/numbers/deposited.js), the same set Finance and month close read.
  // A gift that does not say how it arrived is "no payment method" above.
  const noDeposit = out.filter(r => !r.onDeposit && r.cashOrNot === "Cash" && NUMBERS.deposited.isBanked({ payment_method: r.paymentMethod }));
  // POLISH-1 Part 5: the banner read "57 gifts no fund (46693.95)": the CSV's
  // bare decimal, printed at a person. `amount` stays the file's shape;
  // `display` is the money as a person reads it, through the one formatter.
  // `noun` lets a check be called a check ("11 checks with no number").
  const issue = (key, label, rows2, fix, noun = "gift") => rows2.length
    ? { key, label, noun, count: giftCountOf(rows2), cents: rows2.reduce((s, r) => s + r.cents, 0),
        amount: bkDollars(rows2.reduce((s, r) => s + r.cents, 0)),
        display: require("../money/cents").formatCents(rows2.reduce((s, r) => s + r.cents, 0)),
        giftIds: [...new Set(rows2.map(r => r.giftId))].slice(0, 2000), fix }
    : null;
  const issues = [
    issue("no_method", "with no payment method", noMethod, "Open each gift and say how the money arrived."),
    issue("no_fund", "with no fund", noFund, "Open each gift and designate it, or set a default unrestricted fund."),
    issue("no_check_number", "with no number", chequesNoNumber, "Add the number from the check or the deposit slip.", "check"),
    issue("no_deposit", "not matched to a deposit", noDeposit, "Record the deposit on the deposit sheet, or match the payout."),
  ].filter(Boolean);

  // REPORTS-4: the count and total open the same gifts through `gifts`.
  const bkBase = { from: p.from, to: p.to, bookkeeper: true, ...(p.fundId ? { fund: p.fundId } : {}), ...(p.campaignId ? { campaign: p.campaignId } : {}) };
  const figures = p.bankDays ? undefined : await reportFigures(orgId, { total: { key: "gifts", params: bkBase }, giftCount: { key: "gifts", params: { ...bkBase, measure: "count" } } });
  return {
    figures,
    from: p.from, to: p.to,
    columns: BOOKKEEPER_COLUMNS,
    rows: out,
    byFund,
    byFundSentence,
    totalCents: rowCents,
    total: bkDollars(rowCents),
    feeCents,
    fee: bkDollars(feeCents),
    netCents: rowCents - feeCents,
    net: bkDollars(rowCents - feeCents),
    nonCashCents: out.filter(r => r.cashOrNot === "Non-cash").reduce((s, r) => s + r.cents, 0),
    giftCount,
    // HONEST-7 item 3: what the rows are, beside the gifts Finance counts (shared/numbers/exportFooting.js). The month
    // close reads this same answer (reportHooks.run), so its claim and the file cannot differ.
    footing: require("../../shared/numbers/exportFooting").giftFileFooting(out),
    issues,
    // A sentence, because a count with no sentence is a number nobody acts on.
    issueSentence: issues.length
      ? issues.map(i => `${i.count} ${i.noun}${i.count === 1 ? "" : "s"} ${i.label}`
          + (i.cents ? ` (${i.display})` : "")).join(", ")
        + ". Fix them or export anyway."
      : null,
    balanced: refusals.length === 0,
    exportRefused: bookkeeperRefusalMessage(refusals),
  };
}

// ── FIX-11 Part 3 — THE DEPOSITS FILE ────────────────────────────────────
// One row per DEPOSIT LINE, which is the shape a bank statement has and the
// shape QuickBooks' and Xero's bank-deposit imports take. The gift-detail file
// above is one row per gift, and reconciling a statement from it meant adding
// gifts up by hand until they matched a line.
//
// It reads THE SAME gifts through THE SAME query, so the two files cannot
// disagree about a gift: `reportBookkeeper` is called and its rows are grouped.
// There is no second query and no second set of exclusions.
//
// FIX-314 · THE ONE DIFFERENCE IS THE DAY. This file goes by the day the money
// reached the bank (reports/bankDays.js); the gift file goes by the gift's own
// date. So a deposit is whole, in one month, and when that makes the two files
// add to different totals, `crossing` says by how much and opens the gifts.
async function reportDeposits(orgId, p) {
  const stripe = await BANK.stripeDays(orgId), days = BANK.dayArgs(stripe.moved, DEP.NON_CASH_TYPES), part = !!(p.fundId || p.campaignId);
  const ownDay = [], ownWhere = reportGiftWhere({ ...p, fundId: null }, orgId, ownDay);
  // One fund's or one campaign's gifts are part of a deposit, so neither what Stripe paid out nor the other file is compared.
  const [detail, payouts] = await Promise.all([reportBookkeeper(orgId, { ...p, bankDays: { days, moved: stripe.moved } }),
    part ? [] : BANK.payoutsIn(orgId, stripe, p.from, p.to)]);
  const crossing = part ? [] : await BANK.crossing({ rows: detail.rows, from: p.from, to: p.to, where: `${ownWhere} AND ${NUMBERS.money.MONEY("g")}`, args: ownDay, days });

  // The deposit account each kind of money lands in, from the accounting
  // mapping the Connections screen already keeps, so the file names the
  // bookkeeper's own account rather than a word Steward made up.
  let depositAccounts = {};
  try {
    const [c] = await query(
      `SELECT mapping FROM bookkeeping_connections
        WHERE org_id=? AND status <> 'disconnected' ORDER BY created_at DESC LIMIT 1`, [orgId]);
    const m = c && (typeof c.mapping === "string" ? JSON.parse(c.mapping || "{}") : c.mapping);
    depositAccounts = (m && m.depositAccounts) || {};
  } catch { depositAccounts = {}; }
  // GIFTS-3: a mapping saved for "ach" or "bank transfer" still holds for the one name "Bank transfer (ACH)".
  const accountFor = r => { const k = String(r.paymentMethod || "").toLowerCase();
    return depositAccounts[k] || (k === "bank transfer (ach)" ? depositAccounts.ach || depositAccounts["bank transfer"] : "") || depositAccounts.default || ""; };

  const built = DEP.depositGroups(detail.rows.map(r => ({
    cents: r.cents, feeCents: r.feeCents, type: r.type, fund: r.fund,
    paymentMethod: r.paymentMethod, date: r.date,
    depositedOn: r.depositedOn, depositRef: r.deposit,
    depositAccount: accountFor(r),
    donorName: r.donorName, description: r.notes, property: r.property, giftId: r.giftId,
  })), { payouts, account: accountFor({ paymentMethod: "Credit Card" }) });

  // THE ASSERTION, IN CENTS, BEFORE ANY FILE IS WRITTEN. The cash gifts and
  // the non-cash gifts are counted independently of the grouping and the
  // grouping is checked against them, so a gift that fell out of both lists
  // cannot be silent.
  const expectedCash = detail.rows.filter(r => r.cashOrNot === "Cash").reduce((s, r) => s + r.cents, 0);
  const expectedNonCash = detail.rows.filter(r => r.cashOrNot === "Non-cash").reduce((s, r) => s + r.cents, 0);
  const refusals = DEP.depositsRefusals(built, expectedCash, expectedNonCash);
  // A gift-detail file that will not be written must not become a deposits
  // file either: they are the same money.
  const refusedMessage = detail.exportRefused || DEP.depositsRefusalMessage(refusals);

  return {
    from: p.from, to: p.to,
    flavours: Object.entries(DEP.DEPOSIT_FLAVOURS).map(([key, f]) =>
      ({ key, label: f.label, confidence: f.confidence, note: f.note, headers: f.headers })),
    groups: built.groups.map(g => ({ ...g, gross: bkDollars(g.grossCents), feeAmount: bkDollars(g.feeCents), otherAmount: bkDollars(g.otherCents), netAmount: bkDollars(g.netCents) })),
    nonCash: built.nonCash.map(r => ({ ...r, amount: bkDollars(r.cents) })),
    // FIX-60: a day of unmatched gifts is not a deposit
    depositCount: built.groups.filter(g => g.matched).length,
    undepositedDays: built.groups.filter(g => !g.matched).length,
    grossCents: built.grossCents, gross: bkDollars(built.grossCents),
    feeCents: built.feeCents, fee: bkDollars(built.feeCents),
    otherCents: built.otherCents, netCents: built.netCents, net: bkDollars(built.netCents),
    crossing,
    nonCashCents: built.nonCashCents, nonCashTotal: bkDollars(built.nonCashCents),
    unmatchedCents: built.unmatchedCents, unmatched: bkDollars(built.unmatchedCents),
    giftCount: detail.giftCount,
    issues: detail.issues,
    issueSentence: detail.issueSentence,
    sentence: DEP.depositsSentence(built),
    balanced: !refusedMessage,
    exportRefused: refusedMessage,
  };
}

function reportToCsv(key, data, opts = {}) {
  switch (key) {
    case "giving-summary": {
      const headers = ["Month", "Gifts", "Total", "Unique donors"];
      const rows = data.monthly.map(m => [m.month, m.gifts, m.total, m.donors]);
      rows.push(["TOTAL", data.giftCount, data.total, data.uniqueDonors]);
      return { headers, rows };
    }
    case "by-group":
      return {
        headers: ["Name", "Total", "Gifts", "Unique donors", "% of total"],
        rows: data.rows.map(r => [r.name, r.total, r.giftCount, r.uniqueDonors, r.pct]),
      };
    case "lybunt":
      return {
        headers: ["Name", "Email", "Assigned to", "Last gift date", "Last gift amount", `Gave ${reportYearLabel(data.year - 1, data)}`, "Lifetime giving"],
        rows: data.rows.map(r => [r.name, r.email, r.assignedTo, r.lastGiftDate, r.lastGiftAmount, r.priorYearTotal, r.lifetimeGiving]),
      };
    case "sybunt":   // LEDGER-1: the last year each person gave, and what they gave in it
      return {
        headers: ["Name", "Email", "Assigned to", "Last gift date", "Last gift amount", "Last year they gave (from)", "Last year they gave (to)", "Gave in their last year", "Lifetime giving"],
        rows: data.rows.map(r => [r.name, r.email, r.assignedTo, r.lastGiftDate, r.lastGiftAmount, r.lastYear ? r.lastYear.from : "", r.lastYear ? r.lastYear.to : "", r.priorYearTotal, r.lifetimeGiving]),
      };
    case "retention":
      return {
        headers: ["Year", "Prior-year donors", "Retained", "Retention %", "Prior-year dollars", "Retained dollars", "Dollar retention %", "First-year donors", "First-year retained", "First-year retention %"],
        rows: data.rows.map(r => [r.label, r.priorDonors, r.retainedDonors, r.retentionRate, r.priorDollars, r.retainedDollars, r.dollarRetentionRate, r.firstYearDonors, r.firstYearRetained, r.firstYearRetentionRate]),
      };
    case "top-donors":
      return {
        headers: ["Rank", "Name", "Total", "Gifts", "Last gift date"],
        rows: [...data.rows.map(r => [r.rank, r.name, r.total, r.giftCount, r.lastGiftDate]), ...require("./topDonors").closingCells(data)],   // FIX-211
      };
    case "year-over-year":   // HISTORY-1
      return {
        headers: ["Fiscal year", "From", "To", "Total", "Gifts", "Largest gift", "Change", "Donors", "New", "Retained", "Reactivated", "Retention %", "Same point last year", "Same point to"],
        rows: data.years.map(r => [r.label + (r.current ? " (so far)" : ""), r.from, r.to, r.total, r.giftCount, r.largest, r.change, r.donors, r.newDonors, r.retained, r.reactivated,
          r.retentionRate == null ? "" : Math.round(r.retentionRate * 1000) / 10, r.current && data.samePoint ? data.samePoint.total : "", r.current && data.samePoint ? data.samePoint.to : ""]),
      };
    case "three-year":
      return {
        // FIX-60: the file says which days every column counts.
        headers: ["Donor", "Email", "Assigned to", data.labels.y2, data.labels.y1, data.labels.y0,
          data.span && data.span.sentence ? `YoY change % (${data.span.sentence})` : "YoY change %"],
        rows: data.rows.map(r => [r.name, r.email, r.assignedTo, r.y2, r.y1, r.y0, r.changePct === null ? "new" : r.changePct]),
      };
    case "annual": {
      const rows = [
        ["Total giving", data.total], ["Gifts", data.giftCount], ["Unique donors", data.uniqueDonors],
        ["Average gift", data.avgGift], ["New donors", data.newDonors], ["Returning donors", data.returningDonors],
        ["Growth vs prior year %", data.growthPct === null ? "n/a" : data.growthPct],
        ["Prior year, same days", data.priorTotal], ["Compared over", data.span ? data.span.sentence : ""],
        ["Donor retention %", data.retentionRate === null ? "n/a" : data.retentionRate],
        ["", ""], ["BY FUND", ""],
        ...data.byFund.map(f => [f.name, f.total]),
        ["", ""], ["BY CAMPAIGN", ""],
        ...data.byCampaign.map(c => [c.name, c.total]),
      ];
      return { headers: ["Metric", "Value"], rows };
    }
    // BUILD-103 Part 6 — peer-to-peer, through the ONE CSV layer like every
    // other report. No email column: a fundraiser's address is the org's to
    // hold, and a CSV is a file that gets forwarded.
    case "p2p-fundraisers": {
      const headers = ["Campaign", "Team", "Fundraiser", "Status", "Goal", "Raised", "Gifts"];
      const rows = data.rows.map(r => [r.campaign, r.team, r.name, r.status, r.goal ?? "", r.raised, r.gifts]);
      rows.push(["TOTAL", "", `${data.totals.fundraisers} fundraisers`, "", "", data.totals.raised, ""]);
      return { headers, rows };
    }
    case "p2p-teams": {
      const headers = ["Campaign", "Team", "Status", "Fundraisers", "Goal", "Raised"];
      const rows = data.rows.map(r => [r.campaign, r.name, r.status, r.members, r.goal ?? "", r.raised]);
      rows.push(["TOTAL", `${data.totals.teams} teams`, "", "", "", data.totals.raised]);
      return { headers, rows };
    }
    // BUILD-100 (grants) Part 5 — the two computed grant reports export through
    // the ONE `sendReportCsv` like every other, so the injection guard and the
    // BOM come for free rather than being re-remembered.
    case "grant-deadlines": {
      const headers = ["Funder", "Programme", "Deadline", "Due", "Officer", "State", "Days overdue", "Note"];
      const rows = data.rows.map(r => [r.funder, r.program, r.deadline, r.dueDate, r.officer,
                                       r.state, r.overdueDays || "", r.note]);
      return { headers, rows };
    }
    case "grant-restricted": {
      const headers = ["Funder", "Programme", "Fund", "Restriction", "Awarded", "Received",
                       "Spent", "Still owed", "Remaining to spend", "Restricted until"];
      const rows = data.rows.map(r => [r.funder, r.program, r.fund, r.restriction,
                                       r.awarded, r.received, r.spent, r.outstanding,
                                       r.remaining, r.releaseDate || ""]);
      // The TOTAL row is the org position, blank-separated so a spreadsheet
      // never reads it as another grant.
      rows.push(new Array(headers.length).fill(""));
      const t = new Array(headers.length).fill("");
      t[0] = "TOTAL"; t[4] = data.totals.awarded; t[5] = data.totals.received;
      t[6] = data.totals.spent; t[7] = data.totals.outstanding; t[8] = data.totals.remaining;
      rows.push(t);
      return { headers, rows };
    }
    case "bookkeeper": {
      // FIX-11 Part 3 — NO TOTALS ROWS IN THE CSV BODY.
      //
      // This used to append a blank row, a TOTAL row, another blank, a
      // "TOTALS BY FUND" heading, a line per fund and a second TOTAL — inside
      // the same file, under the gift columns. It reads beautifully in a
      // spreadsheet and it is the reason a QuickBooks import of the August
      // file would have booked six phantom transactions, one of them for
      // $240,853: an importer reads rows, not layout.
      //
      // The totals have not been lost. They are on the payload the screen
      // shows above the button, and in the XLSX they are a SECOND SHEET. In
      // the CSV there is one header row and then gifts, to the last line.
      const flavour = BK.giftFlavour(opts && opts.flavour);
      if (flavour && flavour.columns) {
        return {
          headers: flavour.columns.map(c => c[0]),
          rows: data.rows.map(r => flavour.columns.map(([, get]) => get(r))),
        };
      }
      const headers = data.columns.map(c => c.label);
      return { headers, rows: data.rows.map(r => data.columns.map(c => r[c.key])) };
    }
    case "deposits": {
      // One row per deposit line, in the column order the chosen tool wants.
      // No totals rows, for the same reason: this file is imported, not read.
      const f = DEP.DEPOSIT_FLAVOURS[String((opts && opts.flavour) || "steward").toLowerCase()]
        || DEP.DEPOSIT_FLAVOURS.steward;
      return { headers: f.headers, rows: f.rows({ groups: data.groups }) };
    }
    case "non-cash": {
      // The non-cash gifts, as their own file. Never a section inside the
      // deposits file: that file is imported as bank transactions, and a stock
      // gift never reached a bank.
      return { headers: DEP.NON_CASH_HEADERS, rows: DEP.nonCashRows({ nonCash: data.nonCash }) };
    }
    case "members-directory":
      return { headers: ["Name", "Email", "Phone", "Level", "Status", "Member since", "Expires"],
               rows: data.rows.map(r => [r.name, r.email, r.phone, r.level, r.status, r.joined_on, r.expires_on || "Lifetime"]) };
    case "members-by-level": {
      const rows = data.rows.map(r => [r.name, r.price, r.current, r.lapsed, c2d(r.revenueCents)]);
      rows.push(["TOTAL", "", data.totals.current, data.totals.lapsed, c2d(data.totals.revenueCents)]);
      return { headers: ["Level", "Price", "Current members", "Lapsed members", "Membership revenue this year"], rows };
    }
    case "members-expiring":
      return { headers: ["Name", "Email", "Level", "Status", "Expires"], rows: data.rows.map(r => [r.name, r.email, r.level, r.status, r.expires_on]) };
    case "members-lapsed":
      return { headers: ["Name", "Email", "Last level", "Lapsed", "Years as a member"], rows: data.rows.map(r => [r.name, r.email, r.level, r.lapsed_on, r.years]) };
    case "members-new-renewed": {
      const rows = data.rows.map(r => [r.month, r.new_members, r.renewed]);
      rows.push(["TOTAL", data.totals.newMembers, data.totals.renewed]);
      return { headers: ["Month", "New members", "Renewed"], rows };
    }
    case "membership-revenue": {
      const rows = data.rows.map(r => [r.month, c2d(r.membershipCents), c2d(r.donationCents)]);
      rows.push(["TOTAL", c2d(data.totals.membershipCents), c2d(data.totals.donationCents)]);
      return { headers: ["Month", "Membership revenue", "Donation revenue"], rows };
    }
    case "solicitations": {
      const rows = [
        ["FORECAST: open asks", data.forecast.open], ["FORECAST: stage-weighted", data.forecast.weighted],
        ["", ""], ["OPEN ASKS BY STAGE", ""],
        ...data.byStage.map(s => [s.stage, `${s.count} asks · ${s.ask}`]),
        ["", ""], ["BY OFFICER (open / made / closed)", ""],
        ...data.byOfficer.map(o => [o.name, `open ${o.openAsks} ($${o.openAskAmount}) · made ${o.asksMade} · closed ${o.giftsClosed} ($${o.giftsClosedAmount})`]),
      ];
      return { headers: ["", ""], rows };
    }
  }
}

// ── BUILD-100 (grants) Part 5 — the two computed grant reports ─────────────
// Both read the functions Parts 2 and 4 already own. A report that recomputed
// a restricted balance its own way would eventually disagree with the screen,
// and the screen is what an officer trusts.
async function reportGrantDeadlines(orgId, p = {}) {
  const M = await grantMsMod();
  const org = await orgTz(orgId);
  const today = orgToday(org);                                       // ORG_TZ_SEAM_OK
  const days = Number.isFinite(Number(p.days)) ? Math.max(1, Math.min(730, Number(p.days))) : 90;
  const leadDays = await orgLeadDays(orgId);
  const rows = await query(
    `SELECT m.*, g.program, g.status, g.funder, g.officer_id, ${require("../../shared/numbers/giftPerson").GRANT_FUNDER("g")}, u.name AS officer_name
       FROM grant_milestones m
       JOIN grants g ON g.id = m.grant_id AND g.org_id = m.org_id
       LEFT JOIN donors d ON d.id = g.funder_donor_id AND d.org_id = g.org_id
       LEFT JOIN users u ON u.id = g.officer_id AND u.org_id = g.org_id
      WHERE m.org_id = ? AND g.is_sample IS NOT TRUE
        AND m.state NOT IN ('done','skipped')
      ORDER BY m.due_date ASC`, [orgId]);
  const all = rows.map(r => ({ ...milestoneRow(r, M, today, leadDays), officerName: r.officer_name || "(nobody)" }));
  // OVERDUE COUNTS. A deadline three days past is more owed than one three days
  // out, and a window that excluded it would answer the wrong question.
  const within = all.filter(m => {
    const d = M.daysBetween(today, m.dueDate);
    return d !== null && d <= days;
  });
  return {
    today, windowDays: days,
    rows: within.map(m => ({
      funder: m.funderName || "(not named)", program: m.program || "(not stated)",
      deadline: m.kindLabel, dueDate: m.dueDate, officer: m.officerName,
      state: m.state, overdueDays: m.overdueDays, note: m.sentence,
    })),
    total: within.length,
    overdue: within.filter(m => m.band === "overdue").length,
    waiting: within.filter(m => m.state === "waiting").length,
  };
}

async function reportGrantRestricted(orgId) {
  const R = await restrictedMod();
  const org = await orgTz(orgId);
  const today = orgToday(org);                                       // ORG_TZ_SEAM_OK
  const rows = await grantMoneyRows(orgId, "AND g.status IN ('awarded','reporting','closed')");
  const balances = rows.map(r => grantBalanceFrom(R, r, today));
  const restricted = balances.filter(b => b.restricted);
  const totals = R.restrictedTotals(balances);
  return {
    today,
    rows: restricted
      .sort((a, b) => b.remainingCents - a.remainingCents)
      .map(b => ({
        funder: b.funderName || "(not named)", program: b.program || "(not stated)",
        fund: b.fundName || "Unrestricted (no fund)", restriction: b.restriction,
        awarded: b.awarded, received: b.received, spent: b.spent,
        outstanding: b.outstanding, remaining: b.remaining,
        releaseDate: b.releaseDate, overspent: b.overspent, note: b.sentence,
      })),
    totals: {
      grants: totals.grants,
      awarded: toDollars(totals.awardedCents), received: toDollars(totals.receivedCents),
      spent: toDollars(totals.spentCents), outstanding: toDollars(totals.outstandingCents),
      remaining: toDollars(totals.remainingCents), overspentGrants: totals.overspentGrants,
    },
    // Summed in cents and exposed so a reader can reconcile the total against
    // the rows without trusting the dollars.
    totalsCents: {
      awarded: totals.awardedCents, received: totals.receivedCents, spent: totals.spentCents,
      outstanding: totals.outstandingCents, remaining: totals.remainingCents,
    },
    definitions: Object.fromEntries(R.RESTRICTED_METRICS.map(m => [m.key, m.definition])),
    spendSourceNote: R.SPEND_SOURCE_NOTE,
  };
}
// ── BUILD-101 Part 5 — MEMBERSHIP REPORTS ─────────────────────────────────
// Read paths like every other report, on the one CSV layer. Money is summed
// in the database in integer CENTS; membership money and donation money are
// two columns and never one "revenue" total. A membership payment is a gift
// some membership points at (memberships.gift_id); everything else is a
// donation.
const MB_GIFT_SQL = `EXISTS (SELECT 1 FROM memberships x WHERE x.org_id=g.org_id AND x.gift_id=g.id)`;
async function mbReportToday(orgId) { return orgToday(await orgTz(orgId)); }   // ORG_TZ_SEAM_OK

async function reportMembersDirectory(orgId) {
  const rows = await query(
    `SELECT d.name, d.email, d.phone, l.name AS level, m.status, m.joined_on, m.expires_on
       FROM memberships m JOIN membership_levels l ON l.id=m.level_id AND l.org_id=m.org_id
       JOIN donors d ON d.id=m.donor_id AND d.org_id=m.org_id AND d.deleted_at IS NULL AND d.erased_at IS NULL
      WHERE m.org_id=? AND m.status IN ('active','grace') ORDER BY d.name`, [orgId]);
  return { rows, sentence: "Everyone who holds a membership now, active or in grace." };
}
async function reportMembersByLevel(orgId) {
  const yo = await orgForYears(orgId);
  const fy = reportYearBounds(reportCurrentYear("fiscal", yo), "fiscal", orgTime.orgFiscalStartMonth(yo));   // ORG_TZ_SEAM_OK
  const rows = await query(
    `SELECT l.id, l.name, l.price,
            (SELECT COUNT(*)::int FROM memberships m WHERE m.org_id=l.org_id AND ${require("../../shared/numbers/memberRows").ON_FILE_ID("m.donor_id")} AND m.level_id=l.id AND m.status IN ('active','grace')) AS current,
            (SELECT COUNT(*)::int FROM memberships m WHERE m.org_id=l.org_id AND ${require("../../shared/numbers/memberRows").ON_FILE_ID("m.donor_id")} AND m.level_id=l.id AND m.status='lapsed' AND ${LAPSED_MEMBER_SQL}) AS lapsed,
            (SELECT ${NUMBERS.givingBetween.SPAN_CENTS("g")} FROM gifts g JOIN memberships m ON m.gift_id=g.id AND m.org_id=g.org_id
               JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id AND d.deleted_at IS NULL
              WHERE g.org_id=l.org_id AND m.level_id=l.id) AS revenue_cents
       FROM membership_levels l WHERE l.org_id=? ORDER BY l.position, l.price`, [fy.from, fy.to, orgId]);
  return { from: fy.from, to: fy.to,
    rows: rows.map(r => ({ name: r.name, price: Number(r.price), current: r.current, lapsed: r.lapsed, revenueCents: Number(r.revenue_cents) })),
    totals: { current: rows.reduce((a, r) => a + r.current, 0), lapsed: rows.reduce((a, r) => a + r.lapsed, 0),
              revenueCents: rows.reduce((a, r) => a + Number(r.revenue_cents), 0) },
    sentence: "Current counts active and in-grace members; lapsed counts people, once. Revenue is membership payments this fiscal year." };
}
async function reportMembersExpiring(orgId) {
  const today = await mbReportToday(orgId);
  const rows = await query(
    `SELECT d.name, d.email, l.name AS level, m.status, m.expires_on, d.id AS donor_id
       FROM memberships m JOIN membership_levels l ON l.id=m.level_id AND l.org_id=m.org_id
       JOIN donors d ON d.id=m.donor_id AND d.org_id=m.org_id AND d.deleted_at IS NULL AND d.erased_at IS NULL
      WHERE m.org_id=? AND m.status IN ('active','grace') AND m.expires_on BETWEEN ? AND ?
      ORDER BY m.expires_on, d.name`, [orgId, today, orgTime.addDays(today, 60)]);
  return { from: today, to: orgTime.addDays(today, 60), rows, sentence: "Memberships held now that expire in the next 60 days." };
}
async function reportMembersLapsed(orgId) {
  const rows = await query(
    `SELECT d.name, d.email, l.name AS level, COALESCE(m.status_changed_on, m.expires_on) AS lapsed_on, d.id AS donor_id,
            (SELECT COUNT(*)::int FROM memberships t WHERE t.org_id=m.org_id AND t.donor_id=m.donor_id AND t.status IN ('active','grace','lapsed','renewed')) AS years
       FROM memberships m JOIN membership_levels l ON l.id=m.level_id AND l.org_id=m.org_id
       JOIN donors d ON d.id=m.donor_id AND d.org_id=m.org_id AND d.deleted_at IS NULL AND d.erased_at IS NULL
      WHERE m.org_id=? AND m.status='lapsed' AND ${LAPSED_MEMBER_SQL}
      ORDER BY lapsed_on DESC, d.name`, [orgId]);
  return { rows, sentence: "People whose most recent membership lapsed and who hold none now." };
}
// New vs renewed, by month, the last twelve months. A membership's month is
// the date of the payment that bought it; one given without a payment
// (complimentary, imported) counts in the month it starts.
async function reportMembersNewRenewed(orgId) {
  const today = await mbReportToday(orgId);
  // The first day of the month eleven months back: twelve calendar months.
  const [ty, tm] = today.split("-").map(Number);
  const back = ty * 12 + (tm - 1) - 11;
  const start = `${Math.floor(back / 12)}-${String(back % 12 + 1).padStart(2, "0")}-01`;
  const rows = await query(
    `SELECT LEFT(COALESCE(g.date, m.starts_on), 7) AS month,
            COUNT(*) FILTER (WHERE m.renewed_from IS NULL)::int AS new_members,
            COUNT(*) FILTER (WHERE m.renewed_from IS NOT NULL)::int AS renewed
       FROM memberships m LEFT JOIN gifts g ON g.id=m.gift_id AND g.org_id=m.org_id
      WHERE m.org_id=? AND ${require("../../shared/numbers/memberRows").ON_FILE_ID("m.donor_id")} AND COALESCE(g.date, m.starts_on) BETWEEN ? AND ?
      GROUP BY 1 ORDER BY 1`, [orgId, start, today]);
  return { from: start, to: today, rows,
    totals: { newMembers: rows.reduce((a, r) => a + r.new_members, 0), renewed: rows.reduce((a, r) => a + r.renewed, 0) },
    sentence: "A membership counts in the month of the payment that bought it; one given without a payment counts in the month it starts." };
}
// Membership revenue BESIDE donation revenue: two columns, this fiscal year
// by month, and never summed into one figure.
async function reportMembershipRevenue(orgId) {
  const yo = await orgForYears(orgId);
  const fy = reportYearBounds(reportCurrentYear("fiscal", yo), "fiscal", orgTime.orgFiscalStartMonth(yo));   // ORG_TZ_SEAM_OK
  const rows = await query(
    `SELECT LEFT(g.date, 7) AS month,
            ${NUMBERS.money.MONEY_CENTS("g", MB_GIFT_SQL)} AS membership_cents,
            ${NUMBERS.money.MONEY_CENTS("g", `NOT ${MB_GIFT_SQL}`)} AS donation_cents
       FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id AND d.deleted_at IS NULL
      WHERE g.org_id=? AND ${NUMBERS.givingBetween.IN_SPAN("g")} GROUP BY 1 ORDER BY 1`, [orgId, fy.from, fy.to]);
  const out = rows.map(r => ({ month: r.month, membershipCents: Number(r.membership_cents), donationCents: Number(r.donation_cents) }));
  return { from: fy.from, to: fy.to, rows: out,
    totals: { membershipCents: out.reduce((a, r) => a + r.membershipCents, 0), donationCents: out.reduce((a, r) => a + r.donationCents, 0) },
    sentence: "Membership payments and donations this fiscal year, side by side. They are two lines and are never added into one revenue figure." };
}
const c2d = c => (Number(c) / 100).toFixed(2);

// ── BUILD-103 Part 6 — THE TWO PEER-TO-PEER REPORTS ─────────────────────
// Fundraisers by campaign, and teams by campaign. Both sum the SAME gift rows
// the P2P screen and the public page sum, so a saved report and the screen
// cannot show different figures.
async function reportP2PFundraisers(orgId) {
  const rows = await query(
    `SELECT gp.title AS campaign, t.name AS team, ${require("../../shared/numbers/giftPerson").FUNDRAISER_NAME()} AS name, pf.status,
            pf.personal_goal_amount AS goal,
            COALESCE((SELECT SUM(${require("../../shared/numbers/refunds").KEPT_AMOUNT("g")}) FROM gifts g WHERE g.peer_fundraiser_id=pf.id AND ${require("../../shared/numbers/countsInTotals").COUNTS_ALONE("g")}),0)::float AS raised,
            COALESCE((SELECT COUNT(*) FROM gifts g WHERE g.peer_fundraiser_id=pf.id AND ${NUMBERS.money.GIFT("g")} AND ${require("../../shared/numbers/countsInTotals").COUNTS_ALONE("g")}),0)::int AS gifts
       FROM peer_fundraisers pf
       JOIN giving_pages gp ON gp.id=pf.giving_page_id
       LEFT JOIN p2p_teams t ON t.id=pf.team_id
      WHERE pf.org_id=? ORDER BY gp.title, raised DESC, pf.name`, [orgId]);
  return {
    rows: rows.map(r => ({ campaign: r.campaign, team: r.team || "", name: r.name, status: r.status,
      goal: r.goal == null ? null : Number(r.goal), raised: Number(r.raised), gifts: r.gifts })),
    totals: { raised: rows.reduce((a, r) => a + Number(r.raised), 0), fundraisers: rows.length,
              notYet: rows.filter(r => Number(r.raised) === 0).length },
    sentence: "Every fundraiser on every peer-to-peer campaign, and what came in through their own page. Raised is a live sum over the gifts, in cents. A fundraiser at zero has not received a gift yet; nobody is emailed from a report.",
  };
}
async function reportP2PTeams(orgId) {
  const rows = await query(
    `SELECT gp.title AS campaign, t.name, t.status, t.goal_amount AS goal,
            (SELECT COUNT(*)::int FROM peer_fundraisers pf WHERE pf.team_id=t.id AND pf.status='active') AS members,
            COALESCE((SELECT SUM(${require("../../shared/numbers/refunds").KEPT_AMOUNT("g")}) FROM gifts g JOIN peer_fundraisers pf ON pf.id=g.peer_fundraiser_id
                       WHERE pf.team_id=t.id AND ${require("../../shared/numbers/countsInTotals").COUNTS_ALONE("g")}),0)::float AS raised
       FROM p2p_teams t JOIN giving_pages gp ON gp.id=t.giving_page_id
      WHERE t.org_id=? ORDER BY gp.title, raised DESC, t.name`, [orgId]);
  return {
    rows: rows.map(r => ({ campaign: r.campaign, name: r.name, status: r.status, members: r.members,
      goal: r.goal == null ? null : Number(r.goal), raised: Number(r.raised) })),
    totals: { raised: rows.reduce((a, r) => a + Number(r.raised), 0), teams: rows.length },
    sentence: "Every team on every peer-to-peer campaign. A team's raised is summed from the gifts its fundraisers brought in, never a stored counter, so it always agrees with the campaign's own total.",
  };
}

const REPORT_HANDLERS = {
  "giving-summary": reportGivingSummary,
  // FIX-11 Part 3 — one row per deposit line, from the same gifts the
  // bookkeeper file reads. `non-cash` is the same computation read from the
  // other end: the gifts that are revenue and never reached a bank.
  "deposits": reportDeposits,
  "non-cash": reportDeposits,
  "by-group": reportByGroup,
  "lybunt": (orgId, p) => reportBuntList(orgId, p, "lybunt"),
  "sybunt": (orgId, p) => reportBuntList(orgId, p, "sybunt"),
  "retention": reportRetention,
  "top-donors": reportTopDonors,
  "three-year": reportThreeYear,
  // HISTORY-1 — each fiscal year beside the one before (shared/numbers/byYear.js).
  "year-over-year": async (orgId, p) => require("../../shared/numbers/byYear").orgByYear(query, { ...p.org, id: orgId }, p.today,
    { heavy: require("../../db").queryNoJit }),   // REPORTS-SPEED-2: its one pass, JIT off
  "annual": reportAnnual,
  "solicitations": reportSolicitations,
  // BUILD-87 Part 4 — the bookkeeper's export. A read path like every other
  // report, on the BUILD-79 file layer; there is no second export path.
  "bookkeeper": reportBookkeeper,
  // BUILD-100 (grants) Part 5 — the two grant reports that are COMPUTED rather
  // than queried. They call the SAME functions the screens do, so a saved
  // report and the screen can never show different figures (BUILD-98 Part 3's
  // rule). Expressing either as a second query would be a second computation.
  "grant-deadlines": reportGrantDeadlines,
  "grant-restricted": reportGrantRestricted,
  // BUILD-101 Part 5 — memberships.
  "members-directory": reportMembersDirectory,
  "members-by-level": reportMembersByLevel,
  "members-expiring": reportMembersExpiring,
  "members-lapsed": reportMembersLapsed,
  "members-new-renewed": reportMembersNewRenewed,
  "membership-revenue": reportMembershipRevenue,
  // BUILD-103 Part 6 — peer-to-peer.
  "p2p-fundraisers": reportP2PFundraisers,
  "p2p-teams": reportP2PTeams,
};

// Gifts by month, this year beside last year, from the giving-summary handler
// itself — the Reports tab's monthly figures, twice, aligned by fiscal month.
async function reportByMonthVsLastYear(orgId, p) {
  const prev = { ...p, year: p.year - 1, ...reportYearBounds(p.year - 1, p.yearMode, p.fiscalStartMonth) };
  const [cur, last] = await Promise.all([reportGivingSummary(orgId, p), reportGivingSummary(orgId, prev)]);
  const idx = (ym, start) => (Number(ym.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(ym.slice(5, 7)) - Number(start.slice(5, 7));
  const rows = [];
  for (let i = 0; i < 12; i++) {
    const c = cur.monthly.find(m => idx(m.month, p.from) === i);
    const l = last.monthly.find(m => idx(m.month, prev.from) === i);
    const ym = orgTime.addDays(p.from, i * 31).slice(0, 7);
    rows.push({ month: ym, thisYear: c ? c.total : 0, lastYear: l ? l.total : 0 });
  }
  return { from: p.from, to: p.to, rows, total: cur.total, lastTotal: last.total };
}

// Per handler, column by column, in reportToCsv's order: money (summed in the
// foot), price (money, not summed), count (summed), number, pct, date, month.
const STD_DISPLAY = {
  "lybunt": [null, null, null, "date", "money", "money", "money"],
  "sybunt": [null, null, null, "date", "money", "money", "money"],
  "retention": [null, "number", "number", "pct", "money", "money", "pct", "number", "number", "pct"],
  "top-donors": ["number", null, "money", "count", "date"],
  "grant-deadlines": [null, null, null, "date", null, null, "number", null],
  "grant-restricted": [null, null, null, null, "money", "money", "money", "money", "money", "date"],
  "members-by-level": [null, "price", "count", "count", "money"],
  "members-expiring": [null, null, null, null, "date"],
  "members-lapsed": [null, null, null, "date", "number"],
  "members-new-renewed": ["month", "count", "count"],
  "membership-revenue": ["month", "money", "money"],
};
// The row's person, where a row is one.
const STD_PERSON = {
  "lybunt": r => r.id, "sybunt": r => r.id, "top-donors": r => r.id,
  "members-expiring": r => r.donor_id, "members-lapsed": r => r.donor_id,
};

async function runStandardReport(orgId, std, opts = {}) {
  if (std.kind === "builder") return runBuilderDef(orgId, std.def);
  if (std.handler === "ack-backlog") return require("./ackBacklogReport").ackBacklogReport(orgId, opts);   // POLISH-14 item 6
  if (std.handler === "lost") return require("./lostReport").lostReport(orgId);   // COUNTS-1: lapse.js lostSql, Re-engage's Lost & Found
  const p = parseReportParams({ ...std.params }, await orgForYears(orgId));   // ORG_TZ_SEAM_OK
  if (std.handler === "by-month-vs-last-year") {
    const d = await reportByMonthVsLastYear(orgId, p);
    return { columns: [{ key: "month", label: "Month", type: "text", display: "month" }, { key: "thisYear", label: "This year", type: "money" }, { key: "lastYear", label: "Last year", type: "money" }],
             rows: d.rows, totals: { count: d.rows.length, sums: [{ key: "thisYear", label: "This year", cents: rbCents(d.total) }, { key: "lastYear", label: "Last year", cents: rbCents(d.lastTotal) }] } };
  }
  const data = await REPORT_HANDLERS[std.handler](orgId, p);
  // The SAME shaping the Reports tab's CSV uses — one table, one definition.
  const { headers, rows } = reportToCsv(std.handler, data);
  // FIX-2 B — how each cell READS on screen (`display`) and whose row it is
  // (`_pid`). `type` stays "text": the PDF formats by `type` and the CSV by
  // value, so neither file changes by a byte.
  const hints = STD_DISPLAY[std.handler] || [];
  const pidOf = STD_PERSON[std.handler];
  const dataRows = Array.isArray(data?.rows) ? data.rows : [];
  return { columns: headers.map((h, i) => ({ key: "c" + i, label: h, type: "text", ...(hints[i] ? { display: hints[i] } : {}) })),
           rows: rows.map((r, j) => {
             const o = Object.fromEntries(r.map((v, i) => ["c" + i, v]));
             const pid = pidOf && j < dataRows.length ? pidOf(dataRows[j]) : null;
             if (pid) o._pid = pid;
             return o;
           }),
           totals: { count: rows.length, sums: [] }, raw: data };
}

async function savedReportFor(orgId, userId, id) {
  await RB_READY;
  const std = RB.STANDARD_REPORTS.find(r => "std:" + r.key === id);
  if (std) return { id, name: std.name, question: std.question, standard: true, kind: std.kind, def: std.def || null, std };
  const [r] = await query("SELECT * FROM saved_reports WHERE id=? AND org_id=? AND (shared = true OR owner_id = ?)", [id, orgId, userId]);
  if (!r) return null;
  return { id: r.id, name: r.name, question: r.question, standard: false, kind: "builder", def: asJson(r.definition, {}), row: r };
}

async function runSaved(orgId, rep, opts = {}) {
  return rep.standard ? runStandardReport(orgId, rep.std, opts) : runBuilderDef(orgId, rep.def);
}
return { REPORT_HANDLERS, buntPredicate, dashboardsMod, parseReportParams, reportToCsv, runSaved, samePointLastYearSource, savedReportFor };
}

module.exports = { mount };
