// server/core/personHas.js · FIX-96. A PERSON'S PAGE ASKS ONLY ABOUT WHAT THEY HAVE.
//
// Opening a donor sent about 262 statements, and half came back empty: every product was asked for its rows about
// somebody who has none, some of them five times over. Now one statement per request asks which kinds of row this
// person has, and a read of a kind they have none of is not sent.
//
// EACH PRODUCT STATES ITS OWN CHECK, beside its signal reader (server/boot/signalReaders.js loads them). Core puts them
// in one statement and names nobody else's table.
//
// A CHECK MAY BE TOO WIDE, NEVER TOO NARROW. It is the organization and the person, and nothing else: no date, no
// status, no type. register() builds it from the table and the columns that hold a person's id, so there is nowhere to
// write a condition. A yes with no rows behind it costs one read. A no with a row behind it hides a fact, so:
//   · a read that finds rows by anything but this person's own id (a household, an email address) names a check that
//     covers that too, or is not skipped;
//   · a check that fails, or is not there, answers "not known", and every read runs.
//
// It lives for ONE request, in the request's own scope, for one person of one organization. It is never kept.
"use strict";
const { query } = require("../../db");
const LIMITS = require("../shared/requestLimits");

const CHECKS = new Map();   // kind -> an EXISTS body; $1 the organization, $2 the person
const NAME = /^[a-z_]+$/;

// register("programs.shifts", "volunteer_shifts", ["person_id"]) · `anyOf`: columns that hold a list of people.
function register(kind, table, columns, { anyOf = [] } = {}) {
  for (const n of [table, ...columns, ...anyOf]) if (!NAME.test(n)) throw new Error(`personHas: "${n}" is not a table or a column`);
  if (CHECKS.has(kind)) throw new Error(`personHas: ${kind} is registered twice`);
  if (!columns.length && !anyOf.length) throw new Error(`personHas: ${kind} names no column`);
  const who = [...columns.map(c => `x.${c} = $2`), ...anyOf.map(c => `x.${c} @> ARRAY[$2]::text[]`)];
  CHECKS.set(kind, `SELECT 1 FROM ${table} x WHERE x.org_id = $1 AND (${who.join(" OR ")})`);
}

let loaded = false;
function load() { if (!loaded) { loaded = true; require("../boot/signalReaders"); } }
const kinds = () => { load(); return [...CHECKS.keys()]; };
const statement = () => `SELECT ${kinds().map(k => `EXISTS (${CHECKS.get(k)}) AS "${k}"`).join(",\n       ")}`;

// This request is one person's page. The caller has already made sure the person is this organization's.
function open(orgId, personId) {
  const sc = LIMITS.live();
  if (!sc || !sc.read) return;
  sc.personHas = { orgId: String(orgId), personId: String(personId), answer: null };
}
const page = (orgId, who) => {
  const sc = LIMITS.live(), p = sc && sc.personHas;
  if (!p || p.orgId !== String(orgId)) return null;
  const ids = Array.isArray(who) ? who : [who];
  return ids.length > 0 && ids.every(i => i != null && String(i) === p.personId) ? p : null;
};
// Is this the very person whose page this request is?
const isPage = (orgId, who) => !!page(orgId, who);

// True only when it is known that this person has no row of any of these kinds.
async function none(kind, orgId, who) {
  const list = [].concat(kind);
  load();
  if (process.env.TEST_MODE === "1") for (const k of list) if (!CHECKS.has(k)) throw new Error(`personHas: no product states "${k}"`);
  const p = page(orgId, who);
  if (!p) return false;
  p.answer = p.answer || query(statement(), [p.orgId, p.personId]).then(r => r[0] || null)
    .catch(e => { if (e && e.code !== "request_abandoned") console.error("[person-has]", e.message); return null; });
  const has = await p.answer;
  return !!has && list.every(k => has[k] === false);
}
// The read, or `empty` when they have nothing it could find. `empty` is made afresh for each caller.
async function read(kind, orgId, who, ask, empty = () => []) {
  return (await none(kind, orgId, who)) ? empty() : ask();
}

// THE PERSON'S OWN ROW, and their scores, once per request. A page's parts each read a few columns of one donors row, some
// twenty times an open. On a person's page they share one read; anywhere else it is the plain read. Whether somebody in
// the Trash or erased may be shown is still each caller's rule, so the row comes with deleted_at and erased_at on it.
const shared = (name, sql) => async (orgId, id) => {
  const p = page(orgId, id);
  if (!p) return (await query(sql, [id, orgId]))[0] || null;
  p[name] = p[name] || query(sql, [p.personId, p.orgId]).then(r => r[0] || null);
  const row = await p[name];
  return row ? { ...row } : null;
};
const row = shared("row", "SELECT * FROM donors WHERE id = ? AND org_id = ?");
const scores = shared("scores", "SELECT * FROM donor_scores WHERE donor_id = ? AND org_id = ?");
// The row of somebody not in the Trash, or null.
const live = async (orgId, id) => { const d = await row(orgId, id); return d && d.deleted_at == null ? d : null; };
// Which of these people have been erased. For the page's own person, their row says.
async function erased(orgId, ids) {
  if (!ids.length) return new Set();
  if (isPage(orgId, ids)) { const d = await row(orgId, ids[0]); return new Set(d && d.erased_at != null ? [d.id] : []); }
  return new Set((await query("SELECT id FROM donors WHERE org_id = ? AND id = ANY(?::text[]) AND erased_at IS NOT NULL", [orgId, ids])).map(r => r.id));
}

module.exports = { register, open, isPage, none, read, kinds, statement, row, live, scores, erased };
