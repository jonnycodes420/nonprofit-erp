// server/core/signals.js · SIGNALS-1. EVERY PRODUCT TELLS CORE WHAT IT NOTICED ABOUT A PERSON.
//
// A door that writes something about a person (a gift, hours, a check-in, a declined card) writes a signal WITH
// it, in the same transaction, and any product that wants the whole person reads signals here. No product reads
// another's tables for it.
//
//   signal(personId, kind, facts, actor, opts)   one signal
//   signalMany(orgId, list, actor, opts)         many, in one statement
//   tell(orgId, kind, ids, actor, opts)          the signal of a row just written, its facts read back from that row
//   together(fn)                                 the row and its signal, saved together or not at all
//   wrote(orgId, kind, actor, write)  together, for a write that answers its rows
//   statement(orgId, row, n)                     the same insert as a piece of the door's own SQL (recordGift)
//   signalsFor(personId, { orgId, kinds, since })    one person's, newest first
//   recentSignals(orgId, { kinds, since })           the org's, newest first
//
// WRITING. signal() refuses to run outside a transaction: a signal saved beside its row can be there without it.
// `opts.on` is a withTransaction client; without one the open ambient transaction is used. The key is the kind and
// the source row unless the door names one, so the same thing told twice is one signal. The person must be this
// org's and not erased, and is held FOR KEY SHARE, so an erasure either waits for the signal and deletes it, or is
// seen and the signal is not written. (ERASE-2b has the reason.)
//
// READING. Rows from before this build have no signal, and no row was changed at deploy. So each product states its
// own rows as signals too (signalSources.js): for a kind with a source, the product's row as it stands now is the
// truth, and the stored signal adds who did it. A row that was deleted, unchecked or undone is therefore not a signal
// any more, whoever forgot to say so. A kind with no source (a merge, an import landing) is the stored row alone.
"use strict";
const orgTime = require("../../shared/numbers/orgTime");
const { query, queryTx, withAmbientTransaction, inAmbientTransaction } = require("../db/query");
const { newId } = require("../shared/newId");
const { KINDS, checkedFacts } = require("./signalKinds");
const SOURCES = require("./signalSources");

const COLS = "id, org_id, person_id, kind, facts, occurred_at, source_id, idem_key, import_id, created_by, created_by_name";

// One signal ready to store. `at` is when it happened: a moment, or a day (read at noon UTC, so it stays that day).
function rowOf(orgId, s, actor, importId = null) {
  if (!actor || !actor.id) throw new Error("signal: say who did it (an actor with an id)");
  const facts = checkedFacts(s.kind, s.facts);
  const sourceId = s.sourceId == null ? null : String(s.sourceId);
  if (!s.key && !sourceId) throw new Error(`signal: ${s.kind} needs its source row's id, or a key`);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(s.at || facts.date || "")) ? String(s.at || facts.date) : null;
  return { id: newId("sig"), person_id: s.personId || null, kind: s.kind, facts,
    occurred_at: day ? `${day}T12:00:00Z` : new Date(s.at || Date.now()).toISOString(),
    source_id: sourceId, idem_key: s.key ? `${s.kind}:${s.key}` : `${s.kind}:${sourceId}`,
    import_id: s.importId || importId || null, created_by: String(actor.id), created_by_name: actor.name || null };
}

const RECORD = "jsonb_to_recordset($A::jsonb) AS x(id text, person_id text, kind text, facts jsonb, occurred_at timestamptz, source_id text, idem_key text, import_id text, created_by text, created_by_name text)";
const PICK = "x.id, $B, x.person_id, x.kind, x.facts, x.occurred_at, x.source_id, x.idem_key, x.import_id, x.created_by, x.created_by_name";

const RENEW = `DO UPDATE SET facts = EXCLUDED.facts, occurred_at = EXCLUDED.occurred_at, person_id = EXCLUDED.person_id, created_by = EXCLUDED.created_by, created_by_name = EXCLUDED.created_by_name
  WHERE person_signals.facts IS DISTINCT FROM EXCLUDED.facts OR person_signals.occurred_at IS DISTINCT FROM EXCLUDED.occurred_at`;

// `on` is a client; otherwise the open ambient transaction, and it is an error to have neither.
function within(on, kind) {
  if (on) return (sql, params) => queryTx(on, sql, params);
  if (!inAmbientTransaction()) throw new Error(`signal: ${kind} must be written in its row's transaction (signals.together)`);
  return query;
}

async function signalMany(orgId, list, actor, { on = null, importId = null, renew = false } = {}) {
  const rows = (list || []).filter(s => s && s.personId).map(s => rowOf(orgId, s, actor, importId));
  if (!rows.length) return [];
  const q = within(on, rows[0].kind);
  const out = [];
  for (let i = 0; i < rows.length; i += 2000) {
    const part = rows.slice(i, i + 2000);   // the ids as a list, not a join: a big import's rows have no counts yet
    out.push(...await q(
      `WITH x AS (SELECT * FROM ${RECORD.replace("$A", "$1")}),
            who AS (SELECT d.id FROM donors d WHERE d.org_id = $2 AND d.erased_at IS NULL AND d.id = ANY($3::text[]) ORDER BY d.id FOR KEY SHARE)
       INSERT INTO person_signals (${COLS})
       SELECT ${PICK.replace("$B", "$2")} FROM x JOIN who ON who.id = x.person_id
       ON CONFLICT (org_id, idem_key) ${renew ? RENEW : "DO NOTHING"} RETURNING id, person_id, kind, source_id`, [JSON.stringify(part), orgId, [...new Set(part.map(r => r.person_id))]]));
  }
  return out;
}

async function signal(personId, kind, facts, actor, { orgId = null, sourceId = null, at = null, key = null, importId = null, on = null } = {}) {
  if (!KINDS[kind]) throw new Error(`signal: "${kind}" is not on the list in docs/architecture/products.json`);
  if (!personId) return null;
  let org = orgId;
  if (!org) {
    const [d] = await within(on, kind)("SELECT org_id FROM donors WHERE id = $1", [personId]);
    if (!d) return null;
    org = d.org_id;
  }
  const [w] = await signalMany(org, [{ personId, kind, facts, sourceId, at, key, importId }], actor, { on });
  return w ? w.id : null;
}

// The signal of rows a door has just written: the product states them (signalSources.js), so what is stored is what
// will be read. A row that is not a signal (a gift dated next month, a guest only invited) tells nothing. Telling the
// same row again is the same signal; it is brought up to date only when the thing itself moved (thanked again later).
async function tell(orgId, kind, ids, actor, { on = null, key = null, importId = null } = {}) {
  if (!actor || !actor.id) throw new Error("signal: say who did it (an actor with an id)");
  const list = [...new Set([].concat(ids || []).filter(Boolean).map(String))], out = [];
  if (!list.length) return out;
  const q = within(on, kind);
  if (!SOURCES.has(kind)) throw new Error(`signal: ${kind} has no reader to tell it from`);
  for (let i = 0; i < list.length; i += 2000) {
    const rows = await SOURCES.read(kind, { q, orgId, ids: list.slice(i, i + 2000) });
    out.push(...await signalMany(orgId, rows.map(r => ({ personId: r.personId, kind, facts: r.facts, sourceId: r.sourceId, at: r.at || r.date,
      key, importId: r.importId })), actor, { on, importId, renew: !key }));
  }
  return out;
}
// Signals whose own row is gone for good.
const forget = (orgId, kind, sourceIds, { on = null } = {}) => (on ? (s, p) => queryTx(on, s, p) : query)(
  "DELETE FROM person_signals WHERE org_id = $1 AND kind = $2 AND source_id = ANY($3::text[])", [orgId, kind, [].concat(sourceIds).map(String)]);

// Joins the transaction already open, or opens one. Put the row and its signal in here and nothing else.
const together = fn => (inAmbientTransaction() ? fn() : withAmbientTransaction(fn));
// The same for a door whose write answers the rows it wrote (RETURNING id): those rows, each with its signal.
const wrote = (orgId, kind, actor, write) => together(async () => {
  const rows = await write();
  await tell(orgId, kind, (rows || []).map(r => r.id), actor);
  return rows;
});

// recordGift saves the gift and its event in ONE statement, so its signal is a piece of that statement: it lands
// when `from` (the CTE the gift insert is) returned a row. `n` is the last placeholder the statement already uses.
function statement(orgId, s, actor, { from, n }) {
  const row = rowOf(orgId, s, actor);
  return { sql: `INSERT INTO person_signals (${COLS})
     SELECT ${PICK.replace("$B", `$${n + 2}`)} FROM ${RECORD.replace("$A", `$${n + 1}`)} CROSS JOIN (SELECT 1 FROM ${from} LIMIT 1) made
       JOIN donors who ON who.id = x.person_id AND who.org_id = $${n + 2} AND who.erased_at IS NULL
     ON CONFLICT (org_id, idem_key) DO NOTHING RETURNING id`, params: [JSON.stringify([row]), orgId] };
}

// ── Core's own rules ────────────────────────────────────────────────────────
// Erased: nothing of theirs is left, and what is written names no one, not even by the id of the record that remains.
async function erasePerson(on, orgId, ids, actor) {   // `ids`: them, and the records merged into them
  await queryTx(on, "DELETE FROM person_signals WHERE org_id = $1 AND person_id = ANY($2::text[])", [orgId, [].concat(ids)]);
  const r = rowOf(orgId, { kind: "person.erased", facts: {}, key: newId("er") }, actor);
  await queryTx(on, `INSERT INTO person_signals (${COLS}) VALUES ($1,$2,NULL,$3,'{}'::jsonb,$4,NULL,$5,NULL,$6,$7)`,
    [r.id, orgId, r.kind, r.occurred_at, r.idem_key, r.created_by, r.created_by_name]);
}
const dropImport = (orgId, importId) => query("DELETE FROM person_signals WHERE org_id = $1 AND import_id = $2 RETURNING id", [orgId, importId]);

// ── Reading ─────────────────────────────────────────────────────────────────
const stamp = moment => new Date(moment).toISOString();   // a moment, never a day
function checkKinds(kinds) {
  const list = kinds && kinds.length ? [...new Set(kinds)] : Object.keys(KINDS);
  for (const k of list) if (!KINDS[k]) throw new Error(`signal: "${k}" is not on the list in docs/architecture/products.json`);
  return list;
}

// The signals of one org: { id, personId, kind, date, at, facts, sourceId, importId, label, by, refs }.
//   people     these people only (a list of ids)
//   since/until   days, both counted
//   live       nobody in the Trash, nobody erased
//   rowsOnly   the products' rows alone, without who did each (a count needs no name; one read fewer)
//   forAsk     somebody who has died, or said not to be contacted or asked, is left out
//   q          run the reads through this (a seed's or a test's client); it must take ? placeholders
async function read(orgId, { people = null, kinds = null, since = null, until = null, limit = null, forAsk = false, live: onFile = false, rowsOnly = false, q = query } = {}) {
  const list = checkKinds(kinds);
  const who = people ? [...new Set(people.map(String))] : null;
  if (who && !who.length) return [];
  const opts = { q, orgId, people: who, since, until, limit };
  const live = (await Promise.all(list.filter(k => SOURCES.has(k)).map(async k => (await SOURCES.read(k, opts)).map(r => ({ ...r, kind: k }))))).flat();
  const stored = rowsOnly && list.every(k => SOURCES.has(k)) ? [] : await q(
    `SELECT s.id, s.person_id, s.kind, s.facts, s.occurred_at, ${orgTime.orgDateOfSql("s.occurred_at", orgTime.orgTzSql("s.org_id"))}::text AS day, s.source_id, s.import_id, s.created_by, s.created_by_name
       FROM person_signals s WHERE s.org_id = ? AND s.kind = ANY(?::text[])
        ${who ? "AND s.person_id = ANY(?::text[])" : ""} ${since ? "AND s.occurred_at >= ?::date" : ""} ${until ? "AND s.occurred_at < ?::date + 1" : ""}
      ORDER BY s.occurred_at DESC, s.id DESC ${limit ? "LIMIT ?" : ""}`,
    [orgId, list, ...(who ? [who] : []), ...(since ? [since] : []), ...(until ? [until] : []), ...(limit ? [Number(limit)] : [])]);
  const told = new Map(stored.map(s => [`${s.kind}|${s.source_id}|${s.person_id}`, s]));
  const out = live.map(r => {
    const t = told.get(`${r.kind}|${r.sourceId}|${r.personId}`);
    const by = t && !String(t.created_by).startsWith("system:") ? t.created_by_name : null;
    return { id: t ? t.id : `${r.kind}:${r.sourceId}`, personId: r.personId, kind: r.kind, date: r.date || null, at: r.at ? stamp(r.at) : r.date ? `${r.date}T12:00:00.000Z` : null,
      facts: r.facts || {}, sourceId: String(r.sourceId), importId: r.importId || null, label: r.label || null, by: r.by || by || null, byId: r.byId || null, words: r.words || null, ref: r.ref || null, told: !!t };
  });
  for (const s of stored) {
    if (SOURCES.has(s.kind) && !(s.facts && s.facts.what === "changed")) continue;   // the product's own row said it, or is gone
    const f = s.facts || {};
    out.push({ id: s.id, personId: s.person_id, kind: s.kind, date: f.date || s.day, at: stamp(s.occurred_at), facts: f, sourceId: s.source_id,
      importId: s.import_id, label: null, by: String(s.created_by).startsWith("system:") ? null : s.created_by_name, ref: null, told: true });
  }
  // Somebody erased has no signals, though rows of theirs stay in the figures with no name on them (an event's count).
  const gone = who && out.length ? new Set((await q("SELECT id FROM donors WHERE org_id = ? AND id = ANY(?::text[]) AND erased_at IS NOT NULL", [orgId, who])).map(d => d.id)) : new Set();
  const theirs = gone.size ? out.filter(s => !gone.has(s.personId)) : out;
  const rows = forAsk || onFile ? await only(q, orgId, theirs, forAsk) : theirs;
  rows.sort((a, b) => (String(b.date || "").localeCompare(String(a.date || "")) || String(b.at || "").localeCompare(String(a.at || "")) || String(b.id).localeCompare(String(a.id))));
  return limit ? rows.slice(0, limit) : rows;
}

// The people on file; for an ask, the people it may reach (the one do-not rule every ask already follows).
async function only(q, orgId, rows, forAsk) {
  const ids = [...new Set(rows.map(r => r.personId).filter(Boolean))];
  if (!ids.length) return [];
  const HAS = require("./personHas");
  if (HAS.isPage(orgId, ids)) {   // FIX-96: every row is the page's own person, and their row says all of this
    const d = await HAS.live(orgId, ids[0]);
    return d && d.erased_at == null && !(forAsk && (d.deceased === true || d.do_not_contact === true || d.do_not_solicit === true)) ? rows.filter(r => r.personId === d.id) : [];
  }
  const ok = new Set((await q(
    `SELECT d.id FROM donors d WHERE d.org_id = ? AND d.id = ANY(?::text[]) AND d.deleted_at IS NULL AND d.erased_at IS NULL
        ${forAsk ? "AND d.deceased IS NOT TRUE AND d.do_not_contact IS NOT TRUE AND d.do_not_solicit IS NOT TRUE" : ""}`, [orgId, ids])).map(d => d.id));
  return rows.filter(r => ok.has(r.personId));
}

async function signalsFor(personId, { orgId = null, ...opts } = {}) {
  let org = orgId;
  if (!org) { const [d] = await (opts.q || query)("SELECT org_id FROM donors WHERE id = ?", [personId]); if (!d) return []; org = d.org_id; }
  return read(org, { ...opts, people: [personId] });
}
const recentSignals = (orgId, opts = {}) => read(orgId, opts);

module.exports = { KINDS, signal, signalMany, tell, forget, together, wrote, statement, signalsFor, recentSignals, erasePerson, dropImport };
