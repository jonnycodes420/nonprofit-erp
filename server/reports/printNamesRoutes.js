// server/reports/printNamesRoutes.js · FIX-200. THE ADDRESSES OF "NAMES FOR THE ANNUAL REPORT".
//
//   GET  /reports/annual-names          the list for a year, what to look at first, and what this person may do with it: the first
//                                       names of each part and how many there are in all, never more than 500 names in one answer
//        ?part=level:50000&skip=100     the next names of one part
//   GET  /reports/annual-names/level-counts?from=500000,100000   how many names each level would hold, while she types them
//   GET  /reports/annual-names.csv      Level and Name, two columns. Never an amount
//   POST /reports/annual-names/answer   how names print, or that they don't
//   POST /reports/annual-names/undo     the answers just given, taken back
//   POST /reports/annual-names/levels   the organization's giving levels for printed lists
//
// Above /reports/:key, which would catch the first two (Express order). A viewer changes nothing (shared/viewOnly.js, by
// method), somebody who sees only their own people is closed out of every /reports address (server/auth/portfolioRoutes.js:
// half a list would look whole), and so is a volunteer coordinator.
"use strict";
const express = require("express");
const LANE = require("../shared/reportLane");
const D = require("../../db");
const PN = require("./printNames");
const { csvCell } = require("../shared/csvCell");
const { largeExportStops, largeExportRefused, LARGE_EXPORT_SENTENCE } = require("../auth/exportGuard");
const { toCents } = require("../money/cents");

const routers = { r1: express.Router() };
const YEARS_MAX = 40;

function mount(ctx) {
const { actor, checkWriteAccess, orgForYears, parseReportParams, query, reportCurrentYear, reportYearBounds, requireAuth, run, wrap } = ctx;
const app = routers.r1;

// The year asked for, or the last one that has ended; with nobody in that one, the one that is running.
async function listFor(req, asked = req.query) {
  const org = await orgForYears(req.user.orgId);   // ORG_TZ_SEAM_OK
  const params = q => { try { return parseReportParams({ ...q, yearMode: asked.yearMode }, org); } catch (e) { throw Object.assign(e, { sentence: "Steward can't read that year. Pick one from the list." }); } };
  const read = async year => { const p = params({ year }); return { p, list: await PN.printNames(query, req.user.orgId, p) }; };
  const current = params({});
  if (asked.year !== undefined) return { current, ...(await read(asked.year)) };
  const ended = await read(current.year - 1);
  if (ended.list.rows.length) return { current, ...ended };
  const running = await read(current.year);
  return { current, ...(running.list.rows.length ? running : ended) };
}

// The years to choose from: back to the first gift given by name, and always the last one that ended.
async function yearsTo(orgId, current) {
  const { fyLabelFromEnd } = await import("../../shared/fiscalPeriod.js");
  const first = await PN.firstDayByName(query, orgId), out = [];
  for (let y = current.year; out.length < YEARS_MAX; y--) {
    const to = reportYearBounds(y, current.yearMode, current.fiscalStartMonth).to;
    if (y < current.year - 1 && (!first || to < first)) break;
    out.push({ year: y, label: current.yearMode === "fiscal" ? fyLabelFromEnd(y, current.fiscalStartMonth) : String(y) });
  }
  return out;
}

// May this person take n names away? Copy and Download are one question: "" when they may, or the sentence that says why not.
async function takeAway(req, n) {
  const V = await import("../../shared/viewOnly.js");
  if (req.user.role === V.VIEWER) {
    const [o] = await query("SELECT viewer_exports_off FROM orgs WHERE id = ?", [req.user.orgId]);
    if (o && o.viewer_exports_off === true) return V.VIEWER_EXPORT_OFF_SENTENCE;
  }
  return (await largeExportStops(req, n)) ? LARGE_EXPORT_SENTENCE : "";
}
const printing = ({ sections }) => sections.reduce((n, s) => n + s.rows.length, 0);

// A refusal is a sentence she can act on.
const said = fn => wrap(async (req, res) => {
  try { await fn(req, res); }
  catch (e) { if (!e.sentence) throw e; res.status(e.status || 400).json({ error: "not_saved", sentence: e.sentence, message: e.sentence }); }
});

app.get("/reports/annual-names", LANE.middleware, requireAuth, said(async (req, res) => {
  const { placed, copyText, firstPage, morePart } = await import("../../shared/printNames.js");
  const { current, p, list } = await listFor(req);
  if (req.query.part !== undefined) return res.json({ rows: morePart(list.rows, list.levels, String(req.query.part), Math.max(0, parseInt(req.query.skip, 10) || 0)) });
  const years = await yearsTo(req.user.orgId, current), whole = placed(list.rows, list.levels), cantTakeAway = await takeAway(req, printing(whole)), page = firstPage(list.rows, list.levels);
  res.json({ year: p.year, yearMode: p.yearMode, label: (years.find(y => y.year === p.year) || { label: String(p.year) }).label, from: p.from, to: p.to, today: p.today, running: p.to >= p.today,
    years, levels: list.levels, ...page, left: { anonymous: list.anonymousOnly.length, refunded: list.refunded.length }, cantTakeAway, text: cantTakeAway ? "" : copyText(whole.sections, false) });
}));

app.get("/reports/annual-names/level-counts", LANE.middleware, requireAuth, said(async (req, res) => {
  const { placed, LEVELS_MAX } = await import("../../shared/printNames.js"), { list } = await listFor(req);
  const from = [...new Set(String(req.query.from || "").split(",").filter(x => /^\d{1,12}$/.test(x)).map(Number))].slice(0, LEVELS_MAX);
  const { sections } = placed(list.rows, from.map(c => ({ name: String(c), fromCents: c })));
  res.json({ counts: from.map(c => ({ fromCents: c, count: (sections.find(s => s.fromCents === c) || { rows: [] }).rows.length })) });
}));

// A viewer whose organization has turned exports off never reaches this (viewOnly.js isExportPath).
app.get("/reports/annual-names.csv", LANE.middleware, requireAuth, said(async (req, res) => {
  const { placed, csvRows } = await import("../../shared/printNames.js");
  const { p, list } = await listFor(req), out = placed(list.rows, list.levels), n = printing(out);
  if (await largeExportRefused(req, res, n)) return;
  if (req.audit) req.audit.rows(n);
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="names-for-the-annual-report-${p.yearMode === "fiscal" ? "fy" : ""}${p.year}.csv"`);
  res.send("\ufeff" + csvRows(out.sections, req.query.anonymous === "1" && list.anonymousOnly.length > 0).map(r => r.map(csvCell).join(",")).join("\r\n") + "\r\n");
}));

app.post("/reports/annual-names/answer", requireAuth, checkWriteAccess, said(async (req, res) => {
  const { answers, year, yearMode } = req.body || {};
  // The page says which year she was looking at, so an answer about something that changed since is refused in words. Without
  // a year it is saved as given: what it was based on decides whether it holds, and one that doesn't is only asked again.
  const again = year === undefined ? "" : PN.lookAgain((await listFor(req, { year, yearMode })).list, answers), ids = await PN.answer(D, req.user.orgId, actor(req), answers);
  if (req.audit) req.audit.summary(`Chose how ${ids.length === 1 ? "a name prints" : `${ids.length} names print`} in the annual report`, { count: ids.length, entityType: "print_names" });
  res.json({ ids, again });
}));

app.post("/reports/annual-names/undo", requireAuth, checkWriteAccess, said(async (req, res) => {
  const n = await PN.undoAnswers(D, req.user.orgId, (req.body || {}).ids);
  if (req.audit) req.audit.summary(`Took back how ${n === 1 ? "a name prints" : `${n} names print`} in the annual report`, { count: n, entityType: "print_names" });
  res.json({ undone: n });
}));

app.post("/reports/annual-names/levels", requireAuth, checkWriteAccess, said(async (req, res) => {
  const { readLevels } = await import("../../shared/printNames.js"), read = readLevels((req.body || {}).levels, toCents);
  if (read.problem) return res.status(400).json({ error: "not_saved", sentence: read.problem, message: read.problem });
  await run("UPDATE orgs SET name_levels = ?::jsonb WHERE id = ?", [JSON.stringify(read.levels), req.user.orgId]);
  res.json({ levels: read.levels });
}));
}

module.exports = { routers, mount };
