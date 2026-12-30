// server/reports/rowAnswers.js · REPORTS-7 item 5. THE ANSWER BESIDE EACH REPORT.
//
// Every row on Reports carries its report's answer on the right ("61 people", "$12,300", "3 due"). Three rules:
//
//   THE SAME FUNCTION. A row's answer is asked of the report's own route, in process, exactly as the report
//   page asks it (GET /reports/lybunt, /saved-reports/std:<key>/run, a saved report's run), and one of that
//   answer's own figures is taken. Nothing is counted here. A report with no single honest number (a table by
//   month, by year or by fund, a cohort) has no entry in ANSWERS and shows none.
//
//   READ FROM THE STORED ANSWERS. Each answer is stored in the org's store (server/orgs/orgSummary.js, key
//   `report-answer|*|/reports/answer?id=<id>`), current while nothing the org wrote since could move it (every
//   watched table counts: the answer names none). GET /reports/answers reads every current one in ONE statement
//   and works nothing out on the request. What is missing or out of date is not served: the row shows no number,
//   and the worker is asked to work it out (one job per org, `report-answers:<org>`); the next read has it.
//
//   NEVER AN OLD NUMBER. The job asks each report fresh (the store's FRESH mark, through the route), so a report
//   that keeps its own stored answer (SYBUNT, the giving summary) is worked out again, never handed back stale.
//
// Who sees what: an answer is the org's (one stored answer, not one per person), and the read hands out only
// the answers of reports this person can open: a saved report she can see, and a report that reads the Wealth
// Score only to someone who may see it. A person who sees only their own portfolio gets no answers: theirs
// would differ from the org's, and the row says nothing rather than the org's number.
"use strict";
const express = require("express");
const inProcess = require("../shared/inProcess");
const OS = require("../orgs/orgSummary");
const JQ = require("../jobs/jobQueue");
const RR = require("../auth/roleRules");   // FIX-253

const routers = { r1: express.Router() };
const NAME = "report-answer";
const JOB = "handler:report-answers";
const keyOf = id => `${NAME}|*|/reports/answer?id=${id}`;
const pathOf = id => `/reports/answer?id=${encodeURIComponent(id)}`;

// Each answerable report: where its own route is, and which of its own figures is the answer.
//   kind "count": { value, noun }   "money": { value }   "builder": { entity, totals } (worded by the box's own words)
const figure = (f, kind, noun) => (f && f.value != null ? { kind, value: Number(f.value), ...(noun ? { noun } : {}) } : null);
const rowsOf = noun => d => (Array.isArray(d.rows) ? { kind: "count", value: d.rows.length, noun } : null);
const ANSWERS = {
  "giving-summary": { path: fy => `/reports/giving-summary?year=${fy}&yearMode=fiscal`, pick: d => figure(d.figures && d.figures.total, "money") },
  lybunt: { path: fy => `/reports/lybunt?year=${fy}&yearMode=fiscal`, pick: d => figure(d.figures && d.figures.people, "count", "person") },
  sybunt: { path: fy => `/reports/sybunt?year=${fy}&yearMode=fiscal`, pick: d => figure(d.figures && d.figures.people, "count", "person") },
  // Top 50 lifetime opens Top donors over every year, fifty people, as the page asks it.
  "std:top-50": { path: () => "/reports/top-donors?scope=lifetime&limit=50", pick: d => figure(d.figures && d.figures.topTotal, "money") },
  "std:by-fund": { path: fy => `/reports/by-group?groupBy=funds&year=${fy}&yearMode=fiscal`, pick: d => figure(d.figures && d.figures.grandTotal, "money") },
  "std:ack-backlog": { std: true, pick: d => figure(d.figures && d.figures.count, "count", "gift") },
  "std:lapsed-24": { std: true, pick: rowsOf("person") },
  "std:grant-deadlines-90": { std: true, pick: rowsOf("due") },
  "std:members-expiring": { std: true, pick: rowsOf("member") },
  "std:members-lapsed": { std: true, pick: rowsOf("member") },
  "std:p2p-fundraisers": { std: true, pick: rowsOf("fundraiser") },
};
// A ready-made report built from a definition with no grouping: its count and money, as its foot reads them.
const BUILDER_STD = ["first-time", "monthly-givers", "pledges-outstanding", "volunteers-who-give", "grants-pipeline", "donors-by-wealth", "board-giving"];
for (const k of BUILDER_STD) ANSWERS["std:" + k] = { std: true, builder: true };
const builderAnswer = d => (d && d.totals && d.report && d.report.definition && !d.report.definition.groupBy
  ? { kind: "builder", entity: d.report.definition.entity, totals: d.totals } : null);
const WEALTH_IDS = new Set(["std:donors-by-wealth"]);

function mount(ctx) {
  const { orgTime, orgTz, query, requireAuth, wrap } = ctx;
  const app = routers.r1;
  let RB = null;
  const rb = async () => (RB = RB || await import("../../shared/reportBuilder.js"));
  const reportYearOf = async orgId => {
    const [o] = await query("SELECT vocabulary_json FROM orgs WHERE id=?", [orgId]);
    return orgTime.orgReportYear({ ...(await orgTz(orgId)), vocabulary_json: o ? o.vocabulary_json : null }, "fiscal");
  };
  const usesAsks = s => require("./asksReport").usesAsks(typeof s.definition === "string" ? JSON.parse(s.definition) : s.definition);
  const isSavedId = id => /^rpt_[\w-]+$/.test(id);   // the saved report route says whether this person may run it

  // ONE answer, through its report's own route, as the person asking (the job asks as the report's owner).
  // Stored by the org's store, so the bulk read below finds it. A GET that writes nothing but the store.
  // FIX-253: asked before the store, which keeps one answer for the whole organization.
  const mayRead = wrap(async (req, res, next) => {
    const id = String(req.query.id || "");
    if (!isSavedId(id)) return next();
    const [r] = await query("SELECT definition FROM saved_reports WHERE id=? AND org_id=?", [id, req.user.orgId]);
    if (r && usesAsks(r) && RR.needsMajorGifts(req, res)) return;
    next();
  });
  app.get("/reports/answer", requireAuth, mayRead, OS.cached(NAME, { perUser: false }), wrap(async (req, res) => {
    const id = String(req.query.id || "");
    const spec = ANSWERS[id] || (isSavedId(id) ? { saved: true, builder: true } : null);
    if (!spec) return res.status(404).json({ error: "That report has no answer of its own." });
    const auth = { authorization: req.headers.authorization || "" };
    const path = spec.path ? spec.path(await reportYearOf(req.user.orgId)) : `/saved-reports/${encodeURIComponent(id)}/run`;
    // Fresh, never a stored answer of the report's own that is out of date.
    const r = await inProcess.get(path, { headers: auth, mark: OS.FRESH });
    if (r.status !== 200) return res.json({ id, answer: null, status: r.status });
    const body = JSON.parse(r.body);
    res.json({ id, answer: spec.builder ? builderAnswer(body) : spec.pick(body) });
  }));

  // Every report this person can open that has an answer, with its saved report ids and their owners.
  async function idsFor(orgId, userId, { everyone = false } = {}) {
    const saved = await query(`SELECT id, owner_id, definition FROM saved_reports WHERE org_id=?${everyone ? "" : " AND (shared = true OR owner_id = ?)"}`,
      everyone ? [orgId] : [orgId, userId]);
    return { fixed: Object.keys(ANSWERS), saved };
  }

  // THE READ. Current answers only, in one statement; what is missing goes to the worker.
  app.get("/reports/answers", requireAuth, wrap(async (req, res) => {
    const orgId = req.user.orgId;
    if (require("../auth/portfolio").isScoped(req.user)) return res.json({ answers: {}, pending: 0 });
    const R = await rb();
    const mayWealth = await require("./routes").mayWealth(req);   // the report route's own Wealth Score rule
    const { fixed, saved } = await idsFor(orgId, req.user.userId);
    const ids = [...fixed.filter(id => mayWealth || !WEALTH_IDS.has(id)),
      ...saved.filter(s => RR.hasMajorGifts(req.user) || !usesAsks(s)).filter(s => mayWealth || !R.usesWealth(typeof s.definition === "string" ? JSON.parse(s.definition) : s.definition)).map(s => s.id)];
    const stored = await OS.storedMany(orgId, ids.map(keyOf));
    const answers = {};
    let pending = 0;
    for (const id of ids) {
      const body = stored.get(keyOf(id));
      if (body == null) { pending++; continue; }
      const a = JSON.parse(body).answer;
      if (a) answers[id] = a;
    }
    if (pending) await schedule(orgId);
    res.json({ answers, pending });
  }));

  // THE WORK (the worker's): every answer of the org not current, each through its route, as its owner.
  async function fill(orgId) {
    const { fixed, saved } = await idsFor(orgId, null, { everyone: true });
    // FIX-253: a report about asks is worked out as the first admin (computeFresh, nobody named), since its owner may no longer open it.
    const owner = new Map(saved.map(s => [s.id, usesAsks(s) ? null : s.owner_id]));
    const ids = [...fixed, ...saved.map(s => s.id)];
    const stored = await OS.storedMany(orgId, ids.map(keyOf));
    let n = 0;
    for (const id of ids) {
      if (stored.get(keyOf(id)) != null) continue;
      await OS.computeFresh({ org_key: orgId, path: pathOf(id), user_id: owner.get(id) || null })
        .catch(e => console.error("[report-answers]", id, e.message));
      n++;
    }
    return { orgId, worked: n };
  }
  JQ.handle(JOB, p => fill(p.orgId));
}

// One waiting job per org: a page read a moment after another is the same work.
async function schedule(orgId) {
  try { return await JQ.enqueue({ name: JOB, orgId, key: `report-answers:${orgId}`, payload: { orgId }, runAfterMs: 0 }); }
  catch (e) { console.error("[report-answers] enqueue:", e.message); return null; }
}

module.exports = { routers, mount, ANSWERS, keyOf, schedule };
