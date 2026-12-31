// server/imports/bigJobs.js · FIX-71 item 3. A BIG JOB SAYS IT IS RUNNING, HOW FAR IT IS, AND WHEN IT IS DONE.
//
// Undoing a 100,000-row import ran 72 minutes and only the Imports screen knew. An import or an undo of more than BIG_ROWS
// rows is now read here, once, for every place that shows it: the card on Home (GET /home/cards `jobs`, then GET
// /import-jobs/big while one runs), the line in the bell when it ends (GET /atlas/activity), and one email to the person
// who started it. The numbers are the job's own (sheet_import_jobs; imports.undo_state); nothing is kept twice.
//
// THE ESTIMATE IS WORKED OUT, NOT GUESSED: how long this job has taken for what it has done, over what is left. It is not
// said until a twentieth of the work and ten seconds are behind it, and then always as "about".
"use strict";
const CORE = require("../core/bigJobs");   // the screens ask there; this file answers (registered at the end)

const BIG_ROWS = 10000;
const SHOWN_HOURS = 24;                 // a finished one stays on Home this long
const QUIET_MS = 3 * 60 * 1000;         // an import nobody has touched this long died with its server (server/imports/sheetFinish.js reads it too)
const RESTARTED = "The server restarted while this file was being written, so it was rolled back. Import the file again.";
const N = x => Number(x || 0).toLocaleString("en-US");
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const obj = v => (typeof v === "string" ? JSON.parse(v) : v) || {};

// done, total: of the whole job. from: { at, done } where this attempt began. → whole minutes left, or null
function minutesLeft({ done, total, from, now = Date.now() }) {
  const did = done - (from.done || 0), ms = now - new Date(from.at).getTime();
  if (!(total > 0) || did < total / 20 || ms < 10000 || done > total) return null;
  return Math.max(0, Math.ceil(((total - done) * (ms / did)) / 60000));
}
const leftWords = m => (m == null ? "" : m <= 1 ? "About a minute left at the pace so far." : `About ${N(m)} minutes left at the pace so far.`);
const took = (a, b) => { const s = Math.max(1, Math.round((new Date(b) - new Date(a)) / 1000)); return s < 90 ? `${s} seconds` : `${Math.round(s / 60)} minutes`; };

// FIX-88 item 2: what a job is called. A file's name ("05-load-10000.csv") is not a word for what she did, so a card names
// the import by what it brought in and its sentence keeps the file's name; the name leads only while the counts aren't known.
// FIX-90 item 6: that is the bell and the email. Home's card never says the file's name, running or done (Settings, Imports,
// one press away, keeps it).
const things = (gifts, people) => (Number(gifts) > 0 ? `${N(gifts)} ${Number(gifts) === 1 ? "gift" : "gifts"}` : Number(people) > 0 ? `${N(people)} ${Number(people) === 1 ? "person" : "people"}` : "");

function view({ id, kind, file, rows, status, done, total, from, startedAt, endedAt, result, error, who, gifts, people, home = false }) {
  const what = things(gifts, people), named = !!what && (kind === "undo" || status === "done");
  const name = named ? (kind === "undo" ? `your import of ${what}` : what) : home ? `${kind === "undo" ? "your import" : "your file"}${Number(rows) > 0 ? ` of ${N(rows)} ${kind === "undo" ? "records" : "rows"}` : ""}` : file ? `“${file}”` : "your file", doing = kind === "undo" ? "Undoing" : "Importing";
  const size = kind === "undo" ? `${N(rows)} records to take back` : `${N(rows)} rows`;
  const left = status === "running" ? minutesLeft({ done, total, from }) : null;
  const pct = status === "running" ? (total > 0 ? Math.min(99, Math.floor((done / total) * 100)) : 0) : status === "done" ? 100 : null;
  return { id: `${kind}:${id}`, importId: id, kind, file: file || null, rows, status, done, total, percent: pct, minutesLeft: left, startedAt, endedAt: endedAt || null, who: who || null,
    title: status === "running" ? `${doing} ${name}` : status === "done" ? `Finished ${doing.toLowerCase()} ${name}` : `${doing} ${name} stopped`,
    sentence: `${named && file && !home ? `The file was “${file}”. ` : ""}${status === "running"
      ? done >= total && total > 0 ? `${size}. ${kind === "undo" ? "Everything it wrote is taken back" : "Everything is written"}; the last checks are running.`
        : `${size}, ${pct}% done. ${leftWords(left) || "Steward says how long is left once a little more is done."} You can keep working; the totals settle when it finishes.`
      : status === "done" ? `${result || (kind === "undo" ? "The import was taken back." : "The file is in.")} It took ${took(startedAt, endedAt)}.`
      : kind === "undo" ? `${error || "It stopped before it finished."} Press Undo again on the Imports screen to finish it; nothing is removed twice.`
      : `${error || "The import stopped."} Nothing was written.`}` };
}

// Every big import and undo that is running, or ended in the last `hours`. One statement each; both tables are short for an org.
// `home` (FIX-84 item 6): what Home shows this person. An import that has been undone is the undo's card now, not its own,
// and a card she closed stays closed wherever she signs in (users.big_jobs_closed). The bell and the email read it all.
async function bigJobs(query, orgId, { hours = SHOWN_HOURS, home = null } = {}) {
  const [ins, undos, closed] = await Promise.all([
    query(`SELECT j.id, j.file_name, j.rows, j.status, j.done, j.total, j.error, j.started_at, j.finished_at, j.created_by_name, COALESCE(j.result -> 'body' -> 'headline' ->> 'sentence', i.summary_json -> 'headline' ->> 'sentence') AS said,
                  (j.updated_at < NOW() - (? * interval '1 millisecond')) AS quiet, (i.reversed_at IS NOT NULL OR i.undo_state IS NOT NULL) AS undone, (i.id IS NOT NULL) AS is_in, i.committed_at, i.gifts_created, i.donors_created
             FROM sheet_import_jobs j LEFT JOIN imports i ON i.id = j.id AND i.org_id = j.org_id
            WHERE j.org_id = ? AND j.rows > ? AND (j.status = 'running' OR j.finished_at > NOW() - (? * interval '1 hour')) ORDER BY j.started_at DESC LIMIT 10`, [QUIET_MS, orgId, BIG_ROWS, hours]),
    query(`SELECT i.id, COALESCE(i.source_filename, i.name) AS file_name, i.undo_state, i.reversed_at, i.reversed_by, i.gifts_created, i.donors_created
             FROM imports i
            WHERE i.org_id = ? AND COALESCE((i.undo_state ->> 'size')::int, 0) > ?
              AND (i.reversed_at IS NULL OR i.reversed_at > NOW() - (? * interval '1 hour')) ORDER BY i.committed_at DESC LIMIT 10`, [orgId, BIG_ROWS, hours]),
    home ? CORE.closedCards(query, orgId, home) : new Set(),
  ]);
  // FIX-237: a file that is in was imported, whatever its job was left saying when its server stopped
  const stateOf = j => (j.is_in && (j.quiet || j.status === "failed") ? "done" : j.status === "running" && j.quiet ? "failed" : j.status);
  const out = ins.filter(j => !(home && j.undone)).map(j => view({ id: j.id, home: !!home, kind: "import", file: j.file_name, rows: Number(j.rows), status: stateOf(j), done: Number(j.done), total: Number(j.total),
    from: { at: j.started_at, done: 0 }, startedAt: j.started_at, endedAt: j.finished_at || (stateOf(j) === "done" ? j.committed_at : null), result: j.said, error: j.status === "running" ? "The server restarted while this file was being written." : j.error, who: j.created_by_name, gifts: j.gifts_created, people: j.donors_created }));
  const queue = await CORE.queued(query, undos.map(i => obj(i.undo_state).jobId).filter(Boolean));
  for (const i of undos) {
    const st = obj(i.undo_state), o = st.overall || {}, q = queue.get(st.jobId) || {};
    const status = i.reversed_at && st.status !== "running" ? "done" : st.status === "failed" || q.status === "dead" ? "failed" : "running";
    const at = st.queuedAt || st.startedAt || i.reversed_at;
    if (status === "failed" && st.endedAt && Date.now() - new Date(st.endedAt) > hours * 3600e3) continue;
    out.push(view({ id: i.id, home: !!home, kind: "undo", file: i.file_name, rows: Number(st.size), status, done: Number(o.done) || 0, total: Number(o.total) || 0, from: o.from || { at, done: 0 }, startedAt: at,
      endedAt: i.reversed_at, result: st.result && st.result.sentence, error: st.error || q.last_error, who: i.reversed_by, gifts: i.gifts_created, people: i.donors_created }));
  }
  const shut = closed;
  // a closed card is kept in the list, marked, so the newest that ended is still the one Home asks about (an older one never shows)
  return out.map(j => (shut.has(`${j.id}:${j.status}`) && j.status !== "running" ? { ...j, closed: true } : j))
    .sort((a, b) => (b.status === "running") - (a.status === "running") || new Date(b.startedAt) - new Date(a.startedAt));
}

// FIX-84 item 6: she closes a finished card; Core keeps it on her own row (server/core/bigJobs.js), and Home never shows it again.
async function closeCard(query, orgId, userId, key) {
  const k = String(key || "").slice(0, 120);
  if (!/^(import|undo):[^:]+:(done|failed)$/.test(k)) return false;
  await CORE.closeCard(query, orgId, userId, k);
  return true;
}

// What the confirm says of the time, from this import's own run: an undo has not taken longer than the import it undoes.
async function undoTakes(query, orgId, imp) {
  if (imp.reversed_at || Number(imp.rows_in) <= BIG_ROWS) return "";
  const [j] = await query("SELECT started_at, finished_at FROM sheet_import_jobs WHERE id = ? AND org_id = ? AND finished_at IS NOT NULL", [imp.id, orgId]);
  return ` ${j ? `The import took ${took(j.started_at, j.finished_at)}, and taking it back takes about as long or less.` : "Taking back this many rows takes a few minutes."} It runs in the background: Home shows how far it is, and you can keep working.`;
}

// "import", "undo" or null: what is running for this org right now, of any size (a stored report says why it is a moment old).
async function runningNow(query, orgId) {
  const [r] = await query(`SELECT CASE WHEN EXISTS (SELECT 1 FROM sheet_import_jobs WHERE org_id = ? AND status = 'running' AND updated_at > NOW() - interval '3 minutes') THEN 'import'
      WHEN EXISTS (SELECT 1 FROM imports WHERE org_id = ? AND reversed_at IS NULL AND undo_state ->> 'status' = 'running') THEN 'undo' END AS job`, [orgId, orgId]);
  return (r && r.job) || null;
}

// The bell's lines: one for each big job that ended lately. They wait on nobody. FIX-118: `of` is the kind of notice it is; one
// that finished is drawn in its notice's words (server/core/bell.js), and one that stopped has only these.
const bellLines = async (query, orgId, { days = 7 } = {}) => (await bigJobs(query, orgId, { hours: 24 * days })).filter(j => j.status !== "running")
  .map(j => ({ id: "job:" + j.id, kind: "job", by: "Steward", state: "done", waits: false, undoable: false, line: `${j.title}. ${j.sentence}`, at: j.endedAt || j.startedAt, link: { tab: "imports", importId: j.importId },
    of: j.kind === "undo" ? "import_undone" : "import",
    ...(j.status === "failed" ? { stopped: true, title: `${j.kind === "undo" ? "Undoing" : "Importing"} ${j.file ? `“${j.file}”` : "a file"} stopped`, detail: j.sentence.replace(/^The file was “[^”]*”\. /, "").replace(/\.$/, "") } : {}) }));

// One email to the person who started it, when it ends. Staff mail: their own org's switches decide, and it goes once per job.
async function tellStarter({ query, notifyUserOnce, appUrl }, orgId, jobId, userId) {
  const j = (await bigJobs(query, orgId)).find(x => x.id === jobId && x.status !== "running");
  if (!j || !userId || String(userId).startsWith("system:")) return { sent: false, reason: "nothing_to_tell" };
  const { org, user: u } = await CORE.starter(query, orgId, userId);
  if (!org || !u) return { sent: false, reason: "no_recipient" };
  return notifyUserOnce({ org, userId: u.id, email: u.email, eventKey: `bigjob:${j.id}:${j.status}`, channel: "import", prefKind: null, subject: j.title,
    bodyHtml: `<p><strong>${esc(j.title)}.</strong></p><p>${esc(j.sentence)}</p><p><a href="${appUrl}${(await import("../../shared/itemLinks.js")).refPath({ kind: "import", id: j.importId })}">Open the import</a></p>` });
}

// An undo's whole progress, from its steps: each step counts on from the ones before it.
function undoProgress({ size, gifts, put, people, totals }, from) {
  const parts = { "removing gifts": gifts, "putting back what the file changed": put, "moving the people this file created to the trash": people, "recomputing totals": totals };
  const order = Object.keys(parts), total = order.reduce((n, k) => n + (parts[k] || 0), 0) || size || 1;
  let done = 0;
  return (phase, k = 0) => {
    const at = order.indexOf(phase);
    const so = at < 0 ? (phase === "finishing" ? total : done) : order.slice(0, at).reduce((n, p) => n + (parts[p] || 0), 0) + Math.min(k, parts[phase] || 0);
    done = Math.max(done, so);
    return { done, total, from };
  };
}

function mount(app, { query, requireAuth, wrap }) {
  app.get("/import-jobs/big", requireAuth, wrap(async (req, res) => res.json({ jobs: await bigJobs(query, req.user.orgId, { home: req.user.userId }) })));
  app.post("/import-jobs/big/close", requireAuth, wrap(async (req, res) => {
    if (!(await closeCard(query, req.user.orgId, req.user.userId, req.body && req.body.id))) return res.status(400).json({ error: "not_closable", sentence: "Only a finished card can be closed." });
    res.status(201).json({ closed: true });
  }));
}

// FIX-77 item 4: every import that ended, and every undo, in the last `days`, of any size: one notice each for the bell.
// Read off the imports table as it stands, so each kind of file (a sheet, a gift history, a volunteer list, a books read)
// is told by the one row every import writes. FIX-118: the facts; the words are the bell's (server/core/bell.js), which
// lists the newest 40 of each and says how many more there are, so every row of the days asked for is read here. A
// connection's own check that brought nothing in is no news. `said` is what an undo says it did: all of it, or (when some
// of it stayed) the undo's own sentence, or null when it left none.
async function noticeLines(query, orgId, { days = 14 } = {}) {
  const rows = await query(`SELECT id, COALESCE(source_filename, name) AS file, committed_at, reversed_at, reversed_by, actor_user_id, actor_user_name, undo_state #>> '{result,sentence}' AS undo_said,
                                   COALESCE(donors_created, 0) AS people, COALESCE(gifts_created, 0) AS gifts, ROUND(COALESCE(dollars_created, 0) * 100)::bigint::float8 AS cents
                              FROM imports WHERE org_id = ? AND committed_at IS NOT NULL
                               AND (committed_at > NOW() - (? || ' days')::interval OR reversed_at > NOW() - (? || ' days')::interval)
                               AND NOT (shape = 'source' AND actor_user_id LIKE 'system:%' AND COALESCE(donors_created, 0) = 0 AND COALESCE(gifts_created, 0) = 0)`, [orgId, String(days), String(days)]);
  const from = Date.now() - days * 864e5, out = [];
  for (const i of rows) {
    const it = { importId: i.id, file: i.file || null, people: Number(i.people), gifts: Number(i.gifts), cents: i.cents }, system = /^system:/.test(i.actor_user_id || "");
    if (new Date(i.committed_at) > from) out.push({ ...it, kind: "import", at: i.committed_at, byId: i.actor_user_id || null, by: system ? null : i.actor_user_name || null });
    if (i.reversed_at && new Date(i.reversed_at) > from) out.push({ ...it, kind: "import_undone", at: i.reversed_at, byId: null, by: i.reversed_by || null,
      said: !i.undo_said ? null : /Nothing else was touched\.$/.test(i.undo_said) ? "What it added is taken back" : i.undo_said.replace(/^Undone\. /, "").replace(/( Nothing was sent| Undo sent nothing)?\.$/, "") });
  }
  return out.sort((a, b) => new Date(b.at) - new Date(a.at));
}

// An import's file, by its id.
const fileNames = async (query, orgId, ids) => new Map((ids.length ? await query("SELECT id, name FROM imports WHERE org_id = ? AND id = ANY(?)", [orgId, ids]) : []).map(i => [i.id, i.name]));

CORE.register({ bigJobs, bellLines, runningNow, fileNames, noticeLines });
module.exports = { noticeLines, runningNow, BIG_ROWS, QUIET_MS, RESTARTED, undoTakes, bigJobs, bellLines, tellStarter, undoProgress, minutesLeft, leftWords, mount };
