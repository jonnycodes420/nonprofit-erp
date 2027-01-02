// server/imports/sheetFinish.js · FIX-237 items 1 and 2. A SPREADSHEET THAT IS SAVED IS NEVER CALLED "NOT IMPORTED", AND ITS
// LAST STEPS ARE DONE EVEN IF STEWARD STOPS.
//
// A file is written in one transaction, and its `imports` row is in it. What follows the commit (the after-change step, Data
// health, the audit entry, the receipt) ran once, in the process that saved the file. When that process
// stopped in between, the job row still said "running", and after three quiet minutes Steward called it rolled back: "Nothing was
// written", about a file that was in. So:
//
//   IS IT IN?     Only the `imports` row says so: never the job's progress, and never the gifts (a list of people has none).
//                 readJob() is the one reading of a job, for the import window, the commit when the file arrives again and the
//                 concierge's Load. Home's card, the bell and the email read the same row (bigJobs.js).
//                 The one that wrote it asks Postgres how its transaction ended (howItEnded), because a commit can lose its
//                 answer and land seconds later, when the row isn't there to see yet.
//   WHAT IS LEFT  `import_finish`, written in the file's transaction, deleted when the last step is done.
//   WHO DOES IT   The import, straight away. If its server stops, `finishImports` finds it once it has been quiet for three
//                 minutes, and the `importFinish` job does it: five tries, then it is listed with the other stopped jobs.
//
// Every step is safe to run twice, or is claimed in the transaction that does it (once()). A step that fails never keeps "done"
// from her. Undo wins: once she has pressed it, nothing here runs. A GET writes nothing.
"use strict";
const DB = require("../../db");
const JQ = require("../jobs/jobQueue");
const BJ = require("./bigJobs");

const QUIET = `interval '${BJ.QUIET_MS} milliseconds'`;   // a running job nobody has touched for this long died with its server
const BEAT_MS = 30 * 1000;
const RUNNING = new Map();          // job id → its promise, in this process
const NOTE = "Steward restarted just after your file was saved. Everything in it is in, so don't import it again.";
const RESTARTED = BJ.RESTARTED;
const outside = (sql, args) => DB.queryOutside(sql, args);
const parse = v => (typeof v === "string" ? JSON.parse(v) : v);

const isIn = async (orgId, id) => (await outside("SELECT 1 FROM imports WHERE id=? AND org_id=?", [id, orgId])).length > 0;

// The job, with what is true of its file. `q` is a transaction's own query where the caller is in one.
const JOB = where => `SELECT j.*, (i.id IS NOT NULL) AS is_in, (i.reversed_at IS NOT NULL OR i.undo_state IS NOT NULL) AS undone, (j.updated_at < NOW() - ${QUIET}) AS untouched
    FROM sheet_import_jobs j LEFT JOIN imports i ON i.id = j.id AND i.org_id = j.org_id WHERE j.org_id=? AND ${where}`;
const stopped = j => j.status === "running" && j.untouched && !RUNNING.has(j.id);
async function jobRow(q, orgId, id) { return (await q(JOB("j.id=?"), [orgId, id]))[0] || null; }
async function sameFile(q, orgId, key) { return (await q(JOB("j.request_key=? AND j.status='running' ORDER BY j.started_at DESC LIMIT 1"), [orgId, key]))[0] || null; }
// The run of these same cells that is in, not undone, and whose server stopped before anybody was told.
async function cutOff(orgId, key) {
  const [j] = await outside(JOB(`j.request_key=? AND i.reversed_at IS NULL AND i.undo_state IS NULL AND i.id IS NOT NULL
      AND ((j.status='running' AND j.updated_at < NOW() - ${QUIET}) OR j.result->>'stopped' = 'true') ORDER BY j.started_at DESC LIMIT 1`), [orgId, key]);
  return j ? j.id : null;
}

// The receipt of a file whose job never wrote one. From what was saved with it, or, for one an older Steward saved, its own run.
async function receiptOf(orgId, id) {
  const [f] = await outside("SELECT left_over FROM import_finish WHERE import_id=? AND org_id=?", [id, orgId]);
  if (f) { const l = JSON.parse(f.left_over); return { status: l.status, body: l.body }; }
  const [i] = await outside("SELECT gifts_created, donors_created, summary_json FROM imports WHERE id=? AND org_id=?", [id, orgId]);
  if (!i) return null;
  const s = parse(i.summary_json) || {}, c = s.counts || {}, gifts = Number(i.gifts_created) || 0, people = Number(i.donors_created) || 0;
  const n = (k, one, many) => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;
  const parts = [gifts ? n(gifts, "gift", "gifts") : "", people ? n(people, "new person", "new people") : ""].filter(Boolean);
  return { status: 201, body: { importId: id, giftsCreated: gifts, giftCents: c.giftCents || 0, donorsCreated: people, pledgesCreated: c.pledgesCreated || 0, pledgeCents: c.pledgeCents || 0, duplicates: c.duplicates || 0,
    aside: (s.aside || []).length, sentence: parts.length ? `Imported ${parts.join(", ")}.` : "Your file is in.", headline: s.headline || null, giftLine: s.giftLine || null, sheetRows: s.sheetRows || null,
    receipt: s.receipt || null, rowChecks: s.rowChecks || null, lostLines: s.lostLines || null, connections: s.connections || null, undatedGifts: (s.undatedGiftIds || []).length, undo: await deps.undoOf(orgId, id) } };
}

// What a job really is, whatever its row was left saying. Reads only. `over`: the caller watched it end in this process.
async function readJob(orgId, id, { over = false } = {}) {
  const j = await jobRow(outside, orgId, id);
  if (!j) return null;
  // One the caller watched, that isn't in and says nothing of failing, was left for the queue: nobody knows yet, so it is still running.
  const ended = stopped(j) || (over && j.is_in && j.status === "running");
  if (j.is_in && (ended || j.status === "failed" || (j.status === "done" && !(parse(j.result) || {}).body))) {
    const restarted = ended ? !over : j.status === "done" || String(j.error || "").startsWith("The server restarted");
    j.result = { ...((await receiptOf(orgId, id)) || {}), stopped: restarted };
    j.status = "done"; j.error = null; j.finished_at = j.finished_at || j.updated_at;
  } else if (ended) { j.status = "failed"; j.error = RESTARTED; }
  const r = parse(j.result);
  if (r && r.stopped && r.body && !j.undone) j.result = { ...r, body: { ...r.body, note: NOTE } };   // an import she has undone isn't in any more
  return j;
}

// While its server lives, a job is touched, however long one of its steps takes.
function keepTouched(id) {
  const t = setInterval(() => { DB.runOutside("UPDATE sheet_import_jobs SET updated_at=NOW() WHERE id=? AND status='running'", [id]).catch(() => {}); }, BEAT_MS);
  if (t.unref) t.unref();
  return () => clearInterval(t);
}

// In the file's own transaction, last: what is left once it commits. left: { status, body, touched, filled, moved }. Gives back the
// transaction's id, which is how its end is asked about.
const save = async (query, orgId, importId, left) => (await query("INSERT INTO import_finish (import_id, org_id, left_over) VALUES (?,?,?) RETURNING txid_current()::text AS xid", [importId, orgId, JSON.stringify(left)]))[0].xid;

// "committed", "aborted", or null when Postgres hasn't said within `ms`. With no id the COMMIT was never sent.
async function howItEnded(xid, ms = Number(process.env.IMPORT_COMMIT_WAIT_MS) || 2 * 60 * 1000) {
  if (!xid) return "aborted";
  for (const end = performance.now() + ms; performance.now() < end; await new Promise(r => setTimeout(r, 250))) {
    const [t] = await outside("SELECT txid_status(?::bigint) AS s", [xid]).catch(() => []);
    if (t && (t.s === "committed" || t.s === "aborted")) return t.s;
  }
  return null;
}

// A step that must not happen twice, claimed in the transaction that does it.
const once = (importId, step, fn) => DB.withAmbientTransaction(async () => {
  const mine = await DB.query("UPDATE import_finish SET steps_done = array_append(steps_done, ?) WHERE import_id=? AND NOT (? = ANY(steps_done)) RETURNING import_id", [step, importId, step]);
  if (mine.length) await fn();
});

let deps = null;   // { finishJob, undoOf } from routes/sheetImport.js

const late = async ({ orgId, importId, left }) => { left.touched = [...new Set([...(left.touched || []), ...await require("../core/keptAddresses").markLate(orgId, importId)])]; };
const STEPS = {
  // LIST-2: the tables the next screen reads, before she sees "done" (guarded, never blocks). FIX-126: and before the
  // import's own duplicate check just below, which read its new gifts as if the org had none.
  tables: () => require("../../middleware/analyzeAfterImport").analyzeAfterImportGuarded("sheet-import"),
  // FIX-59 · DATA HEALTH IS CURRENT. The import's own check runs before it says done, so its "Review N possible duplicates"
  // task is part of the run the moment she sees the receipt (and Undo takes it).
  health: ({ orgId, importId }) => require("../../routes/dataHealth").runDataHealth(orgId, { trigger: "import", importId }),
  // FIX-189: somebody added while the file was being saved, with an email it says "do not" about. Asked first, and again later for one
  // whose own save was still under way.
  onList: x => late(x), onListAgain: x => late(x),
  // ONBOARD-3: a new org's first donor file makes "Does this match your old system?" due, before Home.
  totals: ({ orgId, importId }) => require("../onboard/totals").markDue(DB.query, orgId, importId),
  // after the commit, outside it: the one after-change step for everyone touched. FIX-62: written before it says done,
  // or a restart between the two lost the step, and the lists read Lapsing and On track from before the file (ledger2).
  people: ({ orgId, left }) => require("../effects/afterChange").afterChange(orgId, left.touched, { door: "sheet_import", history: true }),
  // FIX-212: a thank-you still waiting about a gift this import moved is written again, for its new day or amount.
  thanks: ({ orgId, left }) => require("../donors/moveGift").redraft(orgId, left.moved || []),
  // FIX-116: whose own date starts a reminder today, for the receipt.
  dates: async ({ orgId, left }) => { left.body.remindersToday = await require("../donors/customFieldUse").importSays(orgId, left.filled); },
  // They start behind her answer: a long list takes a while. The hourly sweep starts the same ones; each date starts one, once.
  reminders: ({ orgId, left }) => require("../donors/customFieldUse").importStarts(orgId, left.filled),
};
const BEFORE_UNDO_LOCK = ["tables", "health"];   // Data health takes Undo's lock itself, for its task
const AFTER = ["onListAgain", "totals", "people", "thanks", "dates"];

async function doSteps(names, x) {
  for (const name of names) {
    if (x.done.has(name)) continue;
    try { await STEPS[name](x); x.done.add(name); }
    catch (e) { console.error(`[sheet-import] ${name}, after ${x.importId} was saved:`, e.message); x.wrong.push(`${name}: ${e.message}`); }
  }
}
// The receipt, then FIX-77 item 6's one plain audit entry.
async function close(x, req) {
  const { orgId, importId, left } = x;
  await require("../shared/raceHold").at(`import-done:${orgId}`);
  if (!x.told) await deps.finishJob(importId, "done", { status: left.status, body: left.body, ...(x.restarted ? { stopped: true } : {}) });
  try {
    await once(importId, "audit", async () => { if (!(await require("./importAudit").importCommitted(req, orgId, importId))) throw new Error("the entry was not written"); });
  } catch (e) { console.error("[sheet-import] audit entry:", importId, e.message); x.wrong.push(`audit: ${e.message}`); }
}
// What starts behind her answer, then nothing is left.
async function behind(x) {
  const { importId } = x;
  await doSteps(["reminders"], x);
  if (!x.wrong.length) return DB.runOutside("DELETE FROM import_finish WHERE import_id=?", [importId]);
  await DB.runOutside(`UPDATE import_finish SET steps_done = ARRAY(SELECT DISTINCT s FROM unnest(steps_done || ?::text[]) AS s) WHERE import_id=?`, [[...x.done], importId]);
}

const notYet = (importId, e) => console.error("[sheet-import] saved, and not finished yet:", importId, e && (e.stack || e.message));
// The import's own turn, straight after its commit. Never throws: the file is in, and what fails here is tried again by the job.
async function finishNow(req, orgId, importId, left) {
  const x = { orgId, importId, left, done: new Set(), wrong: [] };
  try { await doSteps(["onList", ...BEFORE_UNDO_LOCK, ...AFTER], x); await close(x, req); }
  catch (e) { return notYet(importId, e); }
  behind(x).catch(e => notYet(importId, e));   // never waited for
}

// A file whose server stopped. Undo's lock is held from the last look at the run to the last step.
async function finishLater(orgId, importId) {
  const j = await jobRow(outside, orgId, importId);
  const [k] = await outside("SELECT kind FROM import_finish WHERE import_id=? AND org_id=?", [importId, orgId]);
  if (k && k.kind) return require("./runFinish").finish(orgId, importId);   // a workbook, a notes file or an older gift file
  if (RUNNING.has(importId) || (j && j.status === "running" && !j.untouched)) return { skipped: "still running" };
  if (!j || !j.is_in) {
    // nothing was saved: its transaction went with its server
    if (j) await DB.runOutside(`UPDATE sheet_import_jobs j SET status='failed', error=?, finished_at=NOW(), updated_at=NOW() WHERE id=? AND org_id=? AND status='running'
                                  AND NOT EXISTS (SELECT 1 FROM imports i WHERE i.id=j.id AND i.org_id=j.org_id)`, [RESTARTED, importId, orgId]);
    if (!j || !(await isIn(orgId, importId))) await DB.runOutside("DELETE FROM import_finish WHERE import_id=? AND org_id=?", [importId, orgId]);
    return { skipped: "not in" };
  }
  const [f] = await outside("SELECT left_over, steps_done FROM import_finish WHERE import_id=? AND org_id=?", [importId, orgId]);
  const told = j.status === "done" && !!(parse(j.result) || {}).body;
  const left = f ? JSON.parse(f.left_over) : null;
  const x = { orgId, importId, left, done: new Set(f ? f.steps_done : []), wrong: [], told, restarted: true };
  if (left && !j.undone) await doSteps(BEFORE_UNDO_LOCK, x);
  const out = await DB.withAdvisoryLock(`import-undo:${orgId}:${importId}`, async () => {
    const now = await jobRow(outside, orgId, importId);
    if (!now || !now.is_in) return { skipped: "gone" };
    if (now.undone || !left) {   // Undo has it now, or an older Steward saved it and kept no list of what was left
      if (!told) await deps.finishJob(importId, "done", { ...(await receiptOf(orgId, importId)), stopped: true }, { quiet: now.undone });
      await DB.runOutside("DELETE FROM import_finish WHERE import_id=?", [importId]);
      return { skipped: now.undone ? "undone" : "nothing kept" };
    }
    await doSteps(AFTER, x);
    await close(x, null);
    return { finished: importId };
  });
  if (!out.finished) return out;
  await behind(x);   // not in Undo's lock: a journey check can take a while, and one undone meanwhile has put its dates back
  if (x.wrong.length) throw new Error(`${importId} is saved; still to do: ${x.wrong.join("; ")}`);
  return out;
}

// Every import that has gone quiet with something left. One that used up its tries stays stopped until a person retries it.
async function sweep() {
  const gaveUp = (await JQ.deadKeys("importFinish")).map(k => k.slice("importFinish:".length));
  const rows = await outside(`SELECT x.id, x.org_id FROM (
        SELECT j.id, j.org_id FROM sheet_import_jobs j WHERE j.status='running' AND j.updated_at < NOW() - ${QUIET}
        UNION SELECT f.import_id, f.org_id FROM import_finish f LEFT JOIN sheet_import_jobs j ON j.id=f.import_id AND j.org_id=f.org_id
               WHERE COALESCE(j.updated_at, f.touched_at, f.created_at) < NOW() - ${QUIET}) x
     WHERE x.id <> ALL(?::text[]) LIMIT 50`, [gaveUp]);
  for (const r of rows) await JQ.enqueue({ name: "importFinish", orgId: r.org_id, key: `importFinish:${r.id}`, payload: { orgId: r.org_id, importId: r.id }, priority: JQ.PRIORITY.PERSON });
  return rows.length ? `queued ${rows.length} to finish` : null;
}

function mount(d) {
  deps = d;
  JQ.handle("importFinish", ({ orgId, importId }) => finishLater(orgId, importId));
  if (process.env.DISABLE_BACKGROUND_TICKS !== "1") JQ.define("finishImports", { everyMs: 60 * 1000, firstMs: 30 * 1000, run: () => sweep() });
}

module.exports = { mount, RUNNING, RESTARTED, isIn, jobRow, sameFile, cutOff, stopped, readJob, keepTouched, save, howItEnded, once, finishNow, finishLater, sweep };
