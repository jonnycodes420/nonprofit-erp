// server/db/changeActor.js · FIX-71 item 6. A STATEMENT THAT CHANGES A PERSON SAYS WHO IS CHANGING THEM.
//
// History shows every change to a person, from what to what, and the database keeps each one (person_changes, written by
// a trigger on donors: server/db/ddl/builds/2026-12-19-fix71.js). The trigger sees every door (a form, an import, a
// merge, a job), but not who is at it. So a statement that updates donors starts with a comment naming the actor and the
// audit row its request will write, and the trigger reads it back with current_query(). A comment costs no round trip
// and leaves nothing on the connection.
//
// Nothing a person typed goes in the comment: an id, a route and a row id, each cut to [A-Za-z0-9_:./-].
"use strict";
const SCOPE = require("./orgScope");   // FIX-99

const CHANGES_PEOPLE = /\bupdate\s+(?:only\s+)?(?:public\.)?"?donors"?\b|\binsert\s+into\s+(?:public\.)?"?donors"?[\s(][\s\S]*\bdo\s+update\b/i;
const MARK = "/*steward ";
const clean = v => String(v == null ? "" : v).replace(/[^A-Za-z0-9_:./-]/g, "").replace(/\*|\/\//g, "").slice(0, 90);

// Who is acting now: set by the audit middleware for a request (middleware/auditTrail.js), so this file reads no request.
let readRequest = () => null;
const fromRequests = fn => { readRequest = fn; };

function who() {
  const r = readRequest();
  if (r) return r;
  const job = require("../jobs/jobTick").current();
  return job ? { who: require("../jobs/jobAudit").jobActor(job).id, row: "" } : { who: "system:steward", row: "" };
}
// The statement, with its actor in front when it changes people. One already marked is left alone.
function text(sql) {
  if (typeof sql !== "string" || sql.startsWith(MARK) || !CHANGES_PEOPLE.test(sql)) return sql;
  const w = who();
  return `${MARK}who=${clean(w.who)} row=${clean(w.row)} */ ${sql}`;
}
const query = q => (typeof q === "string" ? text(q) : q && typeof q.text === "string" ? Object.assign(Object.create(Object.getPrototypeOf(q)), q, { text: text(q.text) }) : q);

// pg's Client, marking what it sends. A pool.query that waits for a connection is sent from another request's context, so
// server/db/pool.js marks it before it waits.
// FIX-99: and every statement is looked at on its way (orgScope.js), which changes neither it nor its answer.
const marked = Client => class extends Client {
  query(q, ...rest) { return SCOPE.watch(q, rest, (q2, rest2) => super.query(query(q2), ...rest2)); }
};

module.exports = { text, query, marked, fromRequests, CHANGES_PEOPLE };
