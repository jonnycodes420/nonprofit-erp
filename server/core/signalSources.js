// server/core/signalSources.js · SIGNALS-1. EACH PRODUCT STATES ITS OWN ROWS AS SIGNALS.
//
// A product registers a function per kind it notices (a kind two products notice has two, and both are read). It reads the product's own tables and answers rows of
//   { personId, sourceId, date, at?, facts, label?, by?, importId?, ref? }
// `facts` as signalKinds.js lists them; `label` the name of the thing (an event, a survey), read now and never stored;
// `words` what a colleague typed on the row (a role, a note), also read now and never stored;
// `ref` what opens the row (shared/itemLinks.js). The function takes { q, orgId, people, ids, since, until, limit }
// and must keep to all of them: `q` may be a transaction's client, `people` null means everyone in the org, and `ids`
// is the product's own row ids (signals.tell, right after a door wrote them).
// server/boot/signalReaders.js loads them, and is loaded on the first read, so a script or the seed has them too.
"use strict";
const sources = new Map();
const register = (kind, fn) => (sources.get(kind) || sources.set(kind, []).get(kind)).push(fn);
let loaded = false;
function load() { if (!loaded) { loaded = true; require("../boot/signalReaders"); } }
const has = kind => { load(); return sources.has(kind); };
const read = async (kind, opts) => { load(); const out = []; for (const fn of sources.get(kind)) out.push(...await fn(opts)); return out; };

// The end of a source's WHERE: the people, the days and the limit, with their values in order.
function window({ people, ids, since, until, limit }, { person, row, day, order = "" }) {
  const sql = [], args = [];
  if (people) { sql.push(`AND ${person} = ANY(?::text[])`); args.push(people); }
  if (ids) { sql.push(`AND ${row} = ANY(?::text[])`); args.push(ids); }
  if (since) { sql.push(`AND ${day} >= ?`); args.push(since); }
  if (until) { sql.push(`AND ${day} <= ?`); args.push(until); }
  if (limit) { sql.push(`${order || `ORDER BY ${day} DESC NULLS LAST`} LIMIT ?`); args.push(Number(limit)); }
  return { sql: sql.join(" "), args };
}
module.exports = { register, has, read, window };
