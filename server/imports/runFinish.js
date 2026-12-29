// server/imports/runFinish.js · FIX-237 item 4. THE SERVER FINISHES A WORKBOOK, A NOTES FILE OR AN OLDER GIFT FILE, NOT THE BROWSER.
//
// The browser's requests still do every step straight away when all is well. What a stop, a closed tab or a lost connection left is in
// import_finish (runSaved.js), and once it has been quiet for three minutes the importFinish job (sheetFinish.js) hands it here.
// Every step can be run twice, or is claimed in the transaction that writes it. Undo's lock is held from the first step to the last
// one that writes, and an import she has undone gets nothing more.
"use strict";
const DB = require("../../db");
const FIN = require("./sheetFinish");
const RS = require("./runSaved");
const outside = (sql, args) => DB.queryOutside(sql, args);

let deps = null;   // from server/imports/routes.js: { importId, parseMoneyOrThrow, recalcPledgePayment, markDonorsForGeocoding, kickRecentWork, writeImportReadoutOnce, recomputeScoresForOrg, orgTz, orgToday }
const mount = d => { deps = d; };

const today = async orgId => deps.orgToday(await deps.orgTz(orgId));   // ORG_TZ_SEAM_OK

// x: { orgId, importId, who, left }
const STEPS = {
  tables: ({ left }) => (left.big ? require("../../middleware/analyzeAfterImport").analyzeAfterImportGuarded("combined-import") : null),
  totals: ({ orgId, left }) => (left.affected.length ? require("../effects/afterChange").recalcDonorSummaryBatch(DB.query, left.affected, orgId) : null),
  // The recent gifts, the after-change step and who else to credit are a job of their own; this only makes sure it is asked for.
  recent: async ({ orgId, importId }) => {
    const [j] = await outside("SELECT 1 FROM import_recent_jobs WHERE import_id=? AND org_id=? AND status='running'", [importId, orgId]);
    if (j) await deps.kickRecentWork(orgId, importId);
  },
  stages: async ({ orgId, left }) => (left.affected.length ? require("../core/suggestStage").suggestStages(DB.run, orgId, left.affected, await today(orgId), left.stages === "unplaced" ? { unplacedOnly: true } : { except: left.explicit }) : null),
  geocode: ({ orgId }) => deps.markDonorsForGeocoding(orgId),
  fields: ({ importId, orgId, who, left }) => FIN.once(importId, "fields", () => writeFieldEvents(orgId, who, left.fields)),
  semantics: ({ orgId, importId, who, left }) => (left.semantics ? require("./semantics").apply(deps, orgId, who, { ...left.semantics, importId }, { late: true, held: true }) : null),
  // LIVE-1, for a notes file: its people's lists and rhythms, then the scores its receipt shows before and after.
  people: ({ orgId, left }) => require("../effects/afterChange").afterChange(orgId, left.touched, { door: "history_import", history: true, recalc: false }),
  scores: async ({ orgId, importId, left }) => { await deps.recomputeScoresForOrg(orgId); await saveEngagement(orgId, importId, { before: left.before, after: await spread(orgId, left.touched) }); },
  complete: ({ orgId, importId, who }) => RS.completeRun(orgId, importId, who),
  onboarded: ({ orgId, importId }) => require("../mail/onboarded").stampOnboardedFromImport(DB.query, orgId, importId),
  due: ({ orgId, importId }) => require("../onboard/totals").markDue(DB.query, orgId, importId),
  readout: ({ orgId, importId }) => deps.writeImportReadoutOnce(orgId, importId),
  audit: ({ orgId, importId }) => FIN.once(importId, "audit", async () => {
    if (await hasAudit(orgId, importId)) return;   // the browser's own request wrote it
    if (!(await require("./importAudit").importCommitted(null, orgId, importId))) throw new Error("the entry was not written");
  }),
};
const FILE = ["tables", "totals", "recent", "stages", "geocode", "fields", "semantics", "complete", "onboarded", "due", "readout", "audit"];
const NOTES = ["people", "scores", "complete", "audit"];
const stepsOf = kind => (kind === "history" ? NOTES : FILE);

const hasAudit = async (orgId, id) => (await DB.query("SELECT 1 FROM fin_audit_log WHERE org_id=? AND action='imported' AND entity_id=? LIMIT 1", [orgId, id])).length > 0;

// BUILD-78 Part 9: one entry for the custom values a file wrote on people, and one for its gifts. fields: JSON of { entity, detail }.
async function writeFieldEvents(orgId, who, fields) {
  for (const f of fields || []) {
    const { entity, detail } = JSON.parse(f);
    await DB.run("INSERT INTO custom_field_events (id,org_id,entity,field_id,entity_id,event,detail,created_by,created_by_name) VALUES (?,?,?,NULL,NULL,'values_written',?,?,?)",
      [deps.importId("cfe_"), orgId, entity, RS.json(detail), who.id, who.name]);
  }
}

// How engaged the people a notes file touched are, for its receipt's before and after.
async function spread(orgId, touched) {
  const out = {};
  if (!touched.length) return out;
  const rows = await DB.query(
    `SELECT COALESCE(s.band, 'none') AS band,
            EXISTS (SELECT 1 FROM interactions i WHERE i.org_id=? AND i.donor_id=d.id AND i.type NOT IN ('gift','payment','email_open')) AS has_history
       FROM donors d LEFT JOIN donor_scores s ON s.donor_id=d.id AND s.org_id=d.org_id
      WHERE d.org_id=? AND d.id = ANY(?)`, [orgId, orgId, touched]);
  for (const x of rows) { const k = x.has_history ? x.band : "no_history"; out[k] = (out[k] || 0) + 1; }
  return out;
}
const saveEngagement = (orgId, id, engagement) => DB.run("UPDATE imports SET summary_json = summary_json || ?::jsonb WHERE id=? AND org_id=?", [JSON.stringify({ engagement }), id, orgId]);

async function take(names, x) {
  for (const name of names) {
    if (x.done.has(name)) continue;
    try { await STEPS[name](x); x.done.add(name); }
    catch (e) {
      if (e instanceof RS.Answered) { x.done.add(name); continue; }
      console.error(`[import] ${name}, after ${x.importId} was saved:`, e.message); x.wrong.push(`${name}: ${e.message}`);
    }
  }
}

const readLeft = async (orgId, id) => (await outside("SELECT kind, left_over, steps_done, created_at::text AS at FROM import_finish WHERE import_id=? AND org_id=?", [id, orgId]))[0] || null;
// Nothing is left. A part of the file that came in meanwhile has left something new, and that stays.
const over = (id, at) => DB.runOutside("DELETE FROM import_finish WHERE import_id=? AND created_at = ?::timestamptz", [id, at]);

// A file nobody finished. Called by the importFinish job.
async function finish(orgId, importId) {
  if (await RS.going(importId)) return { skipped: "still running" };
  const out = await DB.withAdvisoryLock(`import-undo:${orgId}:${importId}`, async () => {
    const f = await readLeft(orgId, importId);
    if (!f) return { skipped: "finished" };
    const [r] = await outside("SELECT actor_user_id, actor_user_name, reversed_at, undo_state FROM imports WHERE id=? AND org_id=?", [importId, orgId]);
    if (!r || r.reversed_at || r.undo_state) { await over(importId, f.at); return { skipped: r ? "undone" : "gone" }; }
    const x = { orgId, importId, left: JSON.parse(f.left_over), who: { id: r.actor_user_id, name: r.actor_user_name }, done: new Set(f.steps_done), wrong: [], at: f.at, kind: f.kind };
    await take(stepsOf(f.kind), x);
    await RS.did(importId, [...x.done]);
    return x;
  });
  if (out.skipped) return out;
  // Not in Undo's lock: Data health takes it itself, for its task, and a journey check can take a while.
  if (out.kind !== "history") {
    if (!out.done.has("health")) await health(orgId, importId).then(() => out.done.add("health"), e => out.wrong.push(`health: ${e.message}`));
    if (!out.done.has("reminders")) await require("../donors/customFieldUse").importStarts(orgId, out.left.dated || []).then(() => out.done.add("reminders"), e => out.wrong.push(`reminders: ${e.message}`));
  }
  await RS.did(importId, [...out.done]);
  if (out.wrong.length) throw new Error(`${importId} is saved; still to do: ${out.wrong.join("; ")}`);
  await over(importId, out.at);
  return { finished: importId };
}
const health = (orgId, importId) => require("../../routes/dataHealth").runDataHealth(orgId, { trigger: "import", importId });

// Behind the browser's last answer: what POST /imports always started, and then, with every step taken and the entry written, nothing is left.
function behind(orgId, importId, kind) {
  const go = async () => {
    const f = await readLeft(orgId, importId);
    if (kind !== "history") {
      for (const name of ["onboarded", "due"]) await STEPS[name]({ orgId, importId }).catch(e => console.error(`[import] ${name}:`, e.message));
      await health(orgId, importId);
    }
    if (!f) return;
    for (let i = 0; i < 40 && !(await hasAudit(orgId, importId)); i++) await new Promise(r => setTimeout(r, 250));   // the request's own entry is written as it ends
    const audit = await hasAudit(orgId, importId);
    await RS.did(importId, ["complete", "onboarded", "due", ...(kind === "history" ? [] : ["health"]), ...(audit ? ["audit"] : [])]);
    const now = await readLeft(orgId, importId), sem = now && JSON.parse(now.left_over).semantics;
    const [r] = sem ? await outside("SELECT summary_json FROM imports WHERE id=? AND org_id=?", [importId, orgId]) : [];
    const owed = !!sem && !(r && require("./semantics").has(RS.parse(r.summary_json), sem));
    const need = [...stepsOf(kind), ...(kind === "history" ? [] : ["health", "reminders"])].filter(s => s !== "semantics" || owed);
    if (now && need.every(s => now.steps_done.includes(s))) await over(importId, now.at);
  };
  setImmediate(() => go().catch(e => console.error("[import] behind the answer:", importId, e.message)));
}

module.exports = { mount, finish, behind, spread, writeFieldEvents, saveEngagement };
