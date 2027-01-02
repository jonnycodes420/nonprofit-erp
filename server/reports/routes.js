// server/reports/routes.js — reports, saved reports, the report builder and the rows behind a figure.
//
// SPLIT-1: moved VERBATIM from routes/crm.js. Nothing in it changed.
//
// routes/crm.js mounts it: each router below sits inside crm.js's r0 or r1 at the
// place its routes held in the one file, so Express tries them in the same order.
// mount() runs once at the end of boot with server.js's ctx and what the helper
// modules hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") (scripts/lib/readSource.js).
const express = require("express");
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex
// FIX-11 Part 3 — the bookkeeper's two files. Pure: grouping, the fee line,
// the net and the assertion that the deposits foot (depositsFile.js), and the
// column sets each tool wants (bookkeeper.js), declared once so the screen,
// this router and routes/finance.js cannot disagree about any of them.
const DEP = require("../finance/depositsFile");
const BK = require("../finance/bookkeeper");
// SCALE-2: org-wide figures are stored per org and served until something changes.
const OS = require("../orgs/orgSummary");
const LANE = require("../shared/reportLane");   // REPORTS-SPEED-2: report statements share a third of the pool
// WEALTH-1: who may see the Wealth Score. Module scope, so rowAnswers.js asks the same question (REPORTS-7).
const WA = require("../wealth/access");
const RR = require("../auth/roleRules");   // FIX-253
const mayWealth = req => WA.maySee(req.user.userId, req.user.orgId);

const routers = {
  r1: express.Router(),
};

function mount(ctx) {
const {
  ACTIVITY_DEFINITIONS, RB_READY, REPORT_HANDLERS, actor, asJson, checkWriteAccess, composeActivityReport,
  computeDriftForDonors, computeRetentionRate, figureSources, orgForYears, orgTime, orgToday, orgTz,
  parseReportParams, query, rbCompiler, rbCustomDefs, rbFormatCell, reportCsvCell, reportToCsv, requireAdmin, requireAuth,
  run, runBuilderDef, runSaved, runSavedReportScheduleForOrg, savedReportFor, uuid, wrap, reportHooks,
} = ctx;
let RB = null;
RB_READY.then(m => { RB = m; });
let app = routers.r1;

// ── FIX-2 A — THE ROWS BEHIND A FIGURE ─────────────────────────────────────
// One endpoint shape for every number Steward shows. The caller's org only
// (req.user.orgId is the first argument of every source's query), read-only
// (a GET that writes nothing), paginated (?page, ?pageSize up to 200), and
// computed by the SAME source the figure was: figureSources.js is the one
// definition of each, so the rows and the number cannot disagree. A source
// name is from a fixed registry; a parameter it does not know is ignored and
// a malformed one is refused, never guessed.
// THE ONE DOOR in front of a figure's rows, its people and its file (FIX-253: it was written twice). A figure says in its
// own declaration that it needs the Major gifts tick (server/figures/majorGiftsRule.js); one that names the Wealth Score
// opens only for someone who may see it (WEALTH-1). True when it has refused.
async function figureRefused(req, res, params) {
  if (figureSources.needsMajorGifts(String(req.params.source), params) && RR.needsMajorGifts(req, res)) return true;
  if (WA.names(params)) { if (!(await mayWealth(req))) { res.status(403).json(WA.REFUSAL); return true; } RR.took(req, "wealth"); }
  return false;
}
app.get("/figures/:source/rows", requireAuth, wrap(async (req, res) => {
  const { page, pageSize, ...params } = req.query;
  if (await figureRefused(req, res, params)) return;
  try {
    const out = await figureSources.figure(req.user.orgId, { key: String(req.params.source), params },
      { computeRetentionRate, computeDriftForDonors }, { page, pageSize });
    if (!out) return res.status(404).json({ error: "Steward has no figure by that name." });
    res.json(out);
  } catch (e) {
    if (e instanceof figureSources.FigureParamError) return res.status(400).json({ error: e.message });
    throw e;
  }
}));

// ── REPORTS-4 · A FIGURE'S ROWS, TO KEEP ───────────────────────────────────
// The same rows the drawer shows (figureSources.allRows, through figure()), as
// a file, or as the people in them so the drawer can save them as a Group.
// Both are GETs that write nothing; the Group is made by POST /groups and
// POST /groups/:id/members, the routes Groups already has, so the audit write
// and Undo are theirs. A percentage's rows are the people it counts.
async function figureRowsFor(req, res) {
  const { page, pageSize, ...params } = req.query;
  if (await figureRefused(req, res, params)) return null;
  try {
    const rows = await figureSources.allRows(req.user.orgId, { key: String(req.params.source), params },
      { computeRetentionRate, computeDriftForDonors });
    if (!rows) { res.status(404).json({ error: "Steward has no figure by that name." }); return null; }
    return rows;
  } catch (e) {
    if (e instanceof figureSources.FigureParamError) { res.status(400).json({ error: e.message }); return null; }
    throw e;
  }
}
const { csvCell } = require("../shared/csvCell");   // REDTEAM-1: one guard, tab and CR too
app.get("/figures/:source/export.csv", requireAuth, wrap(async (req, res) => {
  const rows = await figureRowsFor(req, res);
  if (!rows) return;
  if (await require("../auth/exportGuard").largeExportRefused(req, res, rows.length)) return;   // SECURE-2 item 8
  const lines = [["Name", "Date", "Amount", "Detail", "Kind"].join(",")];
  for (const r of rows) lines.push([r.name, r.date || "", r.amount === null || r.amount === undefined ? "" : Number(r.amount).toFixed(2), r.detail || "", r.type || ""].map(csvCell).join(","));
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${String(req.params.source).replace(/[^a-z0-9-]/gi, "")}-rows.csv"`);
  res.send(lines.join("\r\n") + "\r\n");
}));
app.get("/figures/:source/people", requireAuth, wrap(async (req, res) => {
  const rows = await figureRowsFor(req, res);
  if (!rows) return;
  // EVENTS-3: a party's row (a household who came together) is all its people
  const ids = [...new Set(rows.flatMap(r => Array.isArray(r.people) ? r.people.map(x => x.donorId) : [r.donorId]).filter(Boolean))];
  res.json({ donorIds: ids, rows: rows.length });
}));
function sendReportCsv(res, filename, headers, rows) {
  const body = [headers, ...rows].map(r => r.map(reportCsvCell).join(",")).join("\r\n") + "\r\n";
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(body);
}

// ── REPORT-BUILDER ROUTES ──────────────────────────────────────────────────
// WEALTH-1: a definition that reads the Wealth Score is for someone who may see it (WA, mayWealth: top of file).
// FIX-253: and one that lists everybody's asks, for someone with the Major gifts tick.
const defRefused = async (req, res, def) => {
  if (RB.usesAsks(def) && RR.needsMajorGifts(req, res)) return true;
  if (!RB.usesWealth(def) || (await mayWealth(req))) return false;
  res.status(403).json(WA.REFUSAL);
  return true;
};
app.get("/report-builder/catalogue", requireAuth, wrap(async (req, res) => {
  await RB_READY;
  const defs = await rbCustomDefs(req.user.orgId);
  const seesWealth = await mayWealth(req);
  res.json({
    entities: RB.ENTITY_KEYS.filter(k => !RB.usesAsks({ entity: k }) || RR.hasMajorGifts(req.user)).map(k => {
      const E = RB.ENTITIES[k];
      const custom = E.custom ? defs.filter(d => d.entity === E.custom.entity && RB.CUSTOM_KEY.test(d.key)).map(d => RB.fieldFor(k, "cf:" + d.key, defs)).filter(Boolean) : [];
      return { key: k, label: E.label, fields: [...Object.entries(E.fields).filter(([, f]) => !f.wealth || seesWealth).map(([fk, f]) => ({ key: fk, label: f.label, type: f.type, groupOnly: !!f.groupOnly,
          ...(f.type === "when" ? { takes: f.takes || null, period: !!f.period, words: f.words } : {}), ...(f.sum ? { sum: true } : {}), ...(f.columnOnly ? { columnOnly: true } : {}) })),
        ...custom.map(f => ({ key: f.key, label: f.label, type: f.type, custom: true, ...(f.long ? { long: true } : {}) }))] };
    }),
    ops: Object.entries(RB.OPS).map(([k, o]) => ({ key: k, label: o.label, types: o.types })),
    // REPORTS-7: the sentence's windows, where it starts, and its chips (shared/reportBuilder.js).
    periods: RB.PERIOD_KEYS.map(k => ({ key: k, words: RB.PERIOD_WORDS[k] })),
    start: RB.STARTING_SENTENCE,
    starters: RB.STARTERS,
  });
}));

// Run a definition that has not been saved. A read; changes nothing.
// REPORTS-7: `countOnly` is the sentence's answer, the same statement's count and sums without the rows.
async function runUnsaved(req, res, definition, countOnly) {
  await RB_READY;
  if (await defRefused(req, res, definition)) return;
  const out = await runBuilderDef(req.user.orgId, definition || {}, { countOnly });
  if (out.errors) return res.status(400).json({ error: out.errors.join(" "), errors: out.errors });
  // REPORTS-9: nothing found, and she is looking at it: the one filter whose removal brings back the most.
  if (req.query.near === "1" && out.totals.count === 0) out.nearest = await require("./builderChoices").nearest(query, req.user.orgId, rbCompiler, definition);
  res.json(out);
}
app.post("/report-builder/run", requireAuth, wrap(async (req, res) => runUnsaved(req, res, req.body?.definition, req.body?.countOnly === true)));
// REPORTS-7: the same run as a GET, which is what it is. The Build a report box and the builder's table ask
// this way: a POST is a write to the app (api.js), and each count threw away the page's reads and followed
// the worker, so Reports opened in 10 requests.
app.get("/report-builder/run", requireAuth, wrap(async (req, res) => {
  let definition;
  try { definition = JSON.parse(String(req.query.definition || "{}")); } catch { return res.status(400).json({ error: "That report could not be read." }); }
  return runUnsaved(req, res, definition, req.query.countOnly === "1");
}));

app.get("/saved-reports", requireAuth, wrap(async (req, res) => {
  await RB_READY;
  // SAFE-5 item 5 (fleet: "after a schedule was added and removed ... the label still reads '· weekly'"): the label is
  // the report's schedules as they stand now, read here: a live, switched-on schedule's frequency, else its Monday email.
  const mine = await query(
    `SELECT r.id, r.name, r.question, r.shared, r.owner_id, r.owner_name, r.updated_at,
            COALESCE((SELECT s.frequency FROM report_schedules s WHERE s.org_id = r.org_id AND s.target = 'report:' || r.id
                       AND s.deleted_at IS NULL AND s.enabled IS NOT FALSE ORDER BY s.created_at LIMIT 1), r.schedule) AS schedule
       FROM saved_reports r
      WHERE r.org_id=? AND (r.shared = true OR r.owner_id = ?) ORDER BY r.name`, [req.user.orgId, req.user.userId]);
  res.json({
    standard: (await mayWealth(req) ? RB.STANDARD_REPORTS : RB.STANDARD_REPORTS.filter(r => !r.wealth)).map(r => ({ id: "std:" + r.key, name: r.name, question: r.question })),
    saved: mine.map(r => ({ id: r.id, name: r.name, question: r.question, shared: r.shared, mine: r.owner_id === req.user.userId,
      ownerName: r.owner_name, schedule: r.schedule, updatedAt: r.updated_at })),
  });
}));

app.post("/saved-reports", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  await RB_READY;
  const name = String(req.body?.name || "").trim().slice(0, 120);
  const def = req.body?.definition || {};
  if (!name) return res.status(400).json({ error: "Give the report a name." });
  if (await defRefused(req, res, def)) return;
  const v = RB.validateDefinition(def, { customDefs: await rbCustomDefs(req.user.orgId) });
  if (!v.ok) return res.status(400).json({ error: v.errors.join(" ") });
  const schedule = RB.SCHEDULES.includes(req.body?.schedule ?? null) ? (req.body?.schedule ?? null) : null;
  const [u] = await query("SELECT name FROM users WHERE id=?", [req.user.userId]);
  const id = newId("rpt");
  await run(`INSERT INTO saved_reports (id,org_id,name,question,definition,shared,owner_id,owner_name,schedule,created_by,created_by_name)
             VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [id, req.user.orgId, name, String(req.body?.question || "").slice(0, 300) || null, JSON.stringify(def),
     req.body?.shared === true, req.user.userId, u?.name || null, schedule, actor(req).id, actor(req).name]);
  res.status(201).json({ id });
}));

// Only the owner edits or deletes; a shared report is readable by the org and
// changeable by the person who made it.
app.put("/saved-reports/:id", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  await RB_READY;
  const [r] = await query("SELECT * FROM saved_reports WHERE id=? AND org_id=? AND owner_id=?", [req.params.id, req.user.orgId, req.user.userId]);
  if (!r) return res.status(404).json({ error: "Not found" });
  const def = req.body?.definition ?? asJson(r.definition, {});
  if (await defRefused(req, res, def)) return;
  const v = RB.validateDefinition(def, { customDefs: await rbCustomDefs(req.user.orgId) });
  if (!v.ok) return res.status(400).json({ error: v.errors.join(" ") });
  const schedule = req.body && "schedule" in req.body ? (RB.SCHEDULES.includes(req.body.schedule) ? req.body.schedule : null) : r.schedule;
  // FIX-181: a group can keep up with this report, and an approved email can go to that group.
  const { said } = await require("../core/ownRules").around("saved_reports", req, r.id, () => run(`UPDATE saved_reports SET name=?, question=?, definition=?, shared=?, schedule=?, updated_at=NOW() WHERE id=? AND org_id=?`,
    [String(req.body?.name ?? r.name).trim().slice(0, 120) || r.name, req.body?.question ?? r.question, JSON.stringify(def),
     typeof req.body?.shared === "boolean" ? req.body.shared : r.shared, schedule, r.id, req.user.orgId]));
  res.json({ ok: true, ...(said ? { waits: said } : {}) });
}));

// SAFE-5 item 5: Delete goes through the one Remove (removal.js kind saved_report): the confirm's words, the
// trash, its schedules stopping with it, and Undo. Only the owner deletes, as before.
app.delete("/saved-reports/:id", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const [r] = await query("SELECT id FROM saved_reports WHERE id=? AND org_id=? AND owner_id=?", [req.params.id, req.user.orgId, req.user.userId]);
  if (!r) return res.status(404).json({ error: "Not found" });
  return require("../../routes/removal").removeThrough(req, res, "saved_report", r.id, { ok: true });
}));

app.get("/saved-reports/:id/run", LANE.middleware, requireAuth, wrap(async (req, res) => {
  const rep = await savedReportFor(req.user.orgId, req.user.userId, req.params.id);
  if (!rep) return res.status(404).json({ error: "Not found" });
  if (await defRefused(req, res, rep.def)) return;
  // REPORTS-8: all=1 is every row, as the CSV takes them (the file made from this answer, reportFile.js).
  const out = await runSaved(req.user.orgId, rep, { from: req.query.from, to: req.query.to, page: req.query.page, all: req.query.all === "1" });   // POLISH-14: a paged report's range and page
  if (out.errors) return res.status(400).json({ error: out.errors.join(" ") });
  const { raw, ...rest } = out; void raw;
  res.json({ report: { id: rep.id, name: rep.name, question: rep.question, standard: rep.standard, definition: rep.def }, ...rest });
}));

app.get("/saved-reports/:id/csv", LANE.middleware, requireAuth, wrap(async (req, res) => {
  const rep = await savedReportFor(req.user.orgId, req.user.userId, req.params.id);
  if (!rep) return res.status(404).json({ error: "Not found" });
  if (await defRefused(req, res, rep.def)) return;
  const out = await runSaved(req.user.orgId, rep, { from: req.query.from, to: req.query.to, all: true });   // POLISH-14: a file is the whole range
  if (out.errors) return res.status(400).json({ error: out.errors.join(" ") });
  const slug = String(rep.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "report";
  sendReportCsv(res, `${slug}.csv`, out.columns.map(c => c.label), out.rows.map(r => out.columns.map(c => r[c.key])));
}));

app.get("/saved-reports/:id/pdf", LANE.middleware, requireAuth, wrap(async (req, res) => {
  const rep = await savedReportFor(req.user.orgId, req.user.userId, req.params.id);
  if (!rep) return res.status(404).json({ error: "Not found" });
  if (await defRefused(req, res, rep.def)) return;
  // REPORTS-6: one renderer (server/reports/reportPdf.js) for this download, a schedule's preview and
  // its attachment, under the org's name and logo, dated, with what each column means.
  const out = await reportHooks.renderSavedReportPdf(req.user.orgId, req.user.userId, rep, { from: req.query.from, to: req.query.to });   // POLISH-14: a file is the whole range
  if (out.errors) return res.status(400).json({ error: out.errors.join(" ") });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${String(rep.name).replace(/[^\w -]/g, "")}.pdf"`);
  res.end(out.pdf);
}));

// Ops/test hook: drive the exact scheduled path for the caller's org.
app.post("/saved-reports/run-schedule", requireAuth, requireAdmin, wrap(async (req, res) => {
  const [org] = await query("SELECT id, name, timezone FROM orgs WHERE id=?", [req.user.orgId]);
  const weekKey = /^wk:\d{4}-\d{2}-\d{2}$/.test(String(req.body?.weekKey || "")) ? req.body.weekKey : "wk:" + orgToday(await orgTz(req.user.orgId));   // ORG_TZ_SEAM_OK
  res.json(await runSavedReportScheduleForOrg(org, { weekKey }));
}));


// Reports are read paths — requireAuth only, never checkWriteAccess (a
// read_only org keeps full report access, consistent with GETs/exports
// everywhere else).
// GET /reports/activity?start=&end=&scope=mine|org — BUILD-88a A.5.
// The activity report over ANY window, from the one counter. It exists as a
// route because a figure you cannot take apart is a figure nobody can audit:
// the week is the sum of its days, and this is what lets anyone — the suite
// included — check that rather than take it on trust.
app.get("/reports/activity", requireAuth, wrap(async (req, res) => {
  const ymd = v => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : null);
  const org = await orgTz(req.user.orgId);
  const today = orgToday(org);                                    // ORG_TZ_SEAM_OK
  const wk = orgTime.orgPeriodBounds(org, "week", 0);
  const start = ymd(req.query.start) || wk.start;
  const end = ymd(req.query.end) || today;
  if (start > end) return res.status(400).json({ error: "start must be on or before end" });
  const scope = req.query.scope === "mine" ? "mine" : "org";
  const report = await composeActivityReport(req.user.orgId, { start, end }, scope === "mine" ? req.user.userId : null);
  res.json({ ...report, definitions: ACTIVITY_DEFINITIONS });
}));

// HISTORY-1 · BY YEAR: one person's giving by fiscal year (shared/numbers/byYear.js).
app.get("/donors/:id/by-year", requireAuth, wrap(async (req, res) => {
  const org = await orgTz(req.user.orgId);   // ORG_TZ_SEAM_OK
  const out = await require("../../shared/numbers/byYear").donorByYear(query, { ...org, id: req.user.orgId }, req.params.id, orgToday(org));
  if (!out) return res.status(404).json({ error: "Donor not found" });
  res.json(out);
}));

// REPORTS-SPEED-1: Retention, Annual and SYBUNT's common asks are stored too, and
// stale only when a table they read changes (server/reports/storedReports.js).
// SPEED-4: and Three-year and Year over year, each with the tables it reads.
const STORED = require("./storedReports");
// FIX-253: Solicitations is the Proposals page as a report (every open ask, each colleague's, the people gone quiet), so
// it opens for the same people. Asked before the store, so no kept copy answers for it.
const MAJOR_GIFTS_REPORTS = new Set(["solicitations"]);
const majorGiftsReport = (req, res, next) => { if (MAJOR_GIFTS_REPORTS.has(req.params.key) && RR.needsMajorGifts(req, res)) return; next(); };
// A kept answer lives for the day, across a deploy. The giving summary's shape changed (FIX-243: which days an old total is
// for), so its key says so: raise it whenever that answer's shape or rule changes, and an earlier build's is never read.
const GIVING_SUMMARY_V = "v2";
app.get("/reports/:key", LANE.middleware, requireAuth, majorGiftsReport, OS.cached("report", { perUser: false,
  vary: req => (req.params.key === "giving-summary" ? GIVING_SUMMARY_V : null),
  when: req => (req.params.key === "giving-summary" && !req.query.format) || STORED.isStoredAsk(req),
  reads: req => STORED.depsFor(req.params.key), stale: req => STORED.mayBeStale(req.params.key) }), wrap(async (req, res) => {
  const { key } = req.params;
  if (!REPORT_HANDLERS[key]) return res.status(404).json({ error: "Unknown report" });
  // SCALE-4: a report's statements share one answer per statement, as a bundle's do
  // (requestLimits memoize): Annual asked 9 of its 36 again, three-year 7 of 27.
  require("../shared/requestLimits").memoize();
  let p;
  try { p = parseReportParams(req.query, await orgForYears(req.user.orgId)); }   // ORG_TZ_SEAM_OK
  catch (e) { return res.status(e.status === 400 ? 400 : 500).json({ error: e.message }); }
  const data = await REPORT_HANDLERS[key](req.user.orgId, p);
  if (p.format === "csv") {
    // BUILD-87 Part 4 — a report that has declared itself unbalanced REFUSES
    // to become a file, and says why. Asserted in cents by the handler, before
    // a single byte is written.
    if (data && data.exportRefused) {
      console.error("[report] export refused:", key, data.exportRefused);
      return res.status(409).json({ error: "export_unbalanced", message: data.exportRefused });
    }
    // THE FLAVOUR IS HONOURED HERE, which is the whole of item 0. The Monthly
    // close screen offered Steward / QuickBooks / Xero as three `<span>`s and
    // the download ignored them, because only routes/finance.js could see the
    // column sets. A flavour Steward does not know is refused BY NAME rather
    // than quietly falling back to one that looks similar.
    const flavour = String(req.query.flavour || "").trim().toLowerCase();
    if (flavour) {
      const known = key === "deposits"
        ? Object.prototype.hasOwnProperty.call(DEP.DEPOSIT_FLAVOURS, flavour)
        : !!BK.giftFlavour(flavour);
      if (!known) {
        return res.status(400).json({ error: "unknown_flavour",
          message: `Steward does not know a bookkeeping format called "${flavour}".` });
      }
    }
    const asked = key === "deposits" || key === "non-cash" || key === "bookkeeper" ? { flavour } : {};
    const { headers, rows } = reportToCsv(key, data, asked);
    if (await require("../auth/exportGuard").largeExportRefused(req, res, rows.length)) return;   // SECURE-2 item 8
    const suffix = key === "retention" ? p.yearMode
      : key === "top-donors" && p.scope === "lifetime" ? "lifetime"
      : ["lybunt", "sybunt", "annual", "three-year"].includes(key) ? `${p.yearMode === "fiscal" ? "fy" : "cy"}${p.year}`
      : `${p.from}_${p.to}`;
    const flavourTag = flavour && flavour !== "steward" ? `-${flavour}` : "";
    return sendReportCsv(res, `${key}${flavourTag}-${suffix}.csv`, headers, rows);
  }
  res.json(data);
}));
// FIX-9 Part B.4 — `sendReportCsv` is THE csv writer: the injection guard and
// the header rules live in it, so the volunteer group's export uses this one
// rather than growing a second. It is declared inside mount() like everything
// else in this file, so it is handed out the way `run` is rather than exported
// from module scope, where it does not exist.
reportHooks.sendCsv = sendReportCsv;
}

module.exports = { routers, mount, mayWealth };   // REPORTS-7: rowAnswers asks the same Wealth Score question here
