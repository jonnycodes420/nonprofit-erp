// server/core/bigJobs.js · FIX-71 item 3. WHAT BIG JOB IS RUNNING, FOR ANY SCREEN THAT ASKS.
//
// Home, the bell, a stored report and a person's History ask here. The product that runs the jobs answers
// (server/imports/bigJobs.js registers itself), so none of them names its code or its tables.
//
//   bigJobs(query, orgId, { hours })   every big job running, or ended lately
//   bellLines(query, orgId)            one line for each that ended this week
//   runningNow(query, orgId)           "import", "undo" or null, of any size
//   fileNames(query, orgId, ids)       Map: an import's id -> its file's name
//   noticeLines(query, orgId, opts)    FIX-77: every import that ended, and every undo, lately (server/core/bell.js)
"use strict";
let answers = null;
const register = a => { answers = a; };
const ask = name => (...args) => { if (!answers) require("../boot/signalReaders"); return answers[name](...args); };

// What the jobs' product needs of Core: how a queued job stands, and who started it.
const queued = async (query, ids) => new Map((ids.length ? await query("SELECT id, status, last_error FROM job_queue WHERE id = ANY(?::text[])", [ids]) : []).map(j => [j.id, j]));
const starter = async (query, orgId, userId) => {
  const [[org], [user]] = await Promise.all([query("SELECT * FROM orgs WHERE id = ?", [orgId]), query("SELECT id, email FROM users WHERE id = ? AND org_id = ?", [userId, orgId])]);
  return { org, user };
};

// FIX-84 item 6: the finished cards on Home this person closed ("<card id>:<status>", users.big_jobs_closed), and closing one
// (her newest 50 kept). Read and written here, on her own row, so a closed card stays closed in any window.
const closedCards = async (query, orgId, userId) => {
  const [u] = userId ? await query("SELECT big_jobs_closed AS c FROM users WHERE id = ? AND org_id = ?", [userId, orgId]) : [];
  const c = u && (typeof u.c === "string" ? JSON.parse(u.c) : u.c);
  return new Set(Array.isArray(c) ? c : []);
};
const closeCard = (query, orgId, userId, key) => query(`UPDATE users SET big_jobs_closed = (SELECT COALESCE(jsonb_agg(v ORDER BY n), '[]'::jsonb) FROM (
    SELECT v, n FROM jsonb_array_elements_text(COALESCE(big_jobs_closed, '[]'::jsonb) || to_jsonb(?::text)) WITH ORDINALITY x(v, n)
     ORDER BY n DESC LIMIT 50) last) WHERE id = ? AND org_id = ?`, [key, userId, orgId]);

module.exports = { closedCards, closeCard, register, bigJobs: ask("bigJobs"), bellLines: ask("bellLines"), runningNow: ask("runningNow"), fileNames: ask("fileNames"), noticeLines: ask("noticeLines"), queued, starter };
