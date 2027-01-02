// server/jobs/carryOver.js · FIX-149. WHAT A JOB LEAVES TO THE ONE WAITING BEHIND IT.
//
// Only one job of a key may wait. So a job that has to go back on the queue (it failed, its worker stopped, somebody
// pressed Retry) while another of its key waits is closed into that one. It used to leave nothing behind: a rescoring of
// 20 people that failed was closed into one person's, and the other 19 had no score for up to six hours.
//
// A kind whose jobs share a key and carry DIFFERENT work has a rule here: how two payloads become one. A kind with no rule
// is closed only into a job carrying the same work; otherwise it is stopped and listed (jobQueue.giveBack).
// A new kind of job: one key per gift or event, or a rule here.
//
// The rules live here and not beside each handler, because the process that gives a job back (a script, the web, the next
// worker's reaper) may not have that handler loaded. They are SQL, so the handover is the one statement that closes the job.
// `w` and `j` are SQL expressions: the waiting job's payload and the returning one's.
"use strict";
const MAX_PEOPLE = 2000;   // more people than this in one job is a rescoring of everybody

const idsOf = p => `COALESCE(${p}->'donorIds', '[]'::jsonb)`;
const both = (w, j) => `(SELECT COALESCE(jsonb_agg(DISTINCT x), '[]'::jsonb) FROM jsonb_array_elements_text(${idsOf(w)} || ${idsOf(j)}) x)`;
// A scores job that names nobody is for everybody, as its handler reads it.
const everybody = p => `(COALESCE((${p}->>'full')::boolean, false) OR jsonb_array_length(${idsOf(p)}) = 0)`;
const scores = (w, j) => `jsonb_build_object('orgId', ${w}->'orgId',
  'full', ${everybody(w)} OR ${everybody(j)} OR jsonb_array_length(${both(w, j)}) > ${MAX_PEOPLE}, 'donorIds', ${both(w, j)})`;

// `keepsTries`: the waiting job takes the failed tries and the wait with the work, so one that always fails still stops at
// five, however many new asks arrive behind it.
const RULES = {
  "handler:scores": { merge: scores, keepsTries: true },
  dataHealthRecheck: { merge: w => w, keepsTries: false },   // FIX-305: the whole organization is read each time, so the one waiting is the next run
  testProbe: { merge: w => w, keepsTries: false },   // the suites' probe: the one waiting is the next run
};

const list = names => names.length ? names.map(n => `'${n}'`).join(", ") : "NULL";
const hasRule = name => `${name} IN (${list(Object.keys(RULES))})`;
const keepsTries = name => `${name} IN (${list(Object.keys(RULES).filter(n => RULES[n].keepsTries))})`;
const merged = (name, w, j) => `CASE ${name} ${Object.entries(RULES).map(([n, r]) => `WHEN '${n}' THEN ${r.merge(w, j)}`).join(" ")} ELSE ${w} END`;

module.exports = { MAX_PEOPLE, RULES, hasRule, keepsTries, merged };
