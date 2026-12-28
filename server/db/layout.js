// server/db/layout.js · FIX-100. ONE FINGERPRINT OF THE REAL LAYOUT, so staging and production can be compared.
//
// Read from the database's own catalog, never from the code: tables, columns with their types and defaults, indexes and
// whether each is finished, constraints, triggers and functions in `public`. Left out: column order, and roles, grants,
// policies and extensions, because production is on Supabase and staging isn't, so those always differ. Reads the catalog
// only: no row of anyone's is read.
"use strict";
const crypto = require("crypto");

// Made on purpose in one of the two copies only (server/shared/stagingEnv.js), so it says nothing about a missed change.
const ONE_COPY_ONLY = ["staging_mail_capture"];

const NOT_AN_EXTENSIONS = (cls, oid) => `NOT EXISTS (SELECT 1 FROM pg_depend x WHERE x.classid = '${cls}'::regclass AND x.objid = ${oid} AND x.deptype = 'e')`;
const TABLES = `SELECT c.oid, c.relname FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
   AND c.relname <> ALL($1) AND ${NOT_AN_EXTENSIONS("pg_class", "c.oid")}`;
const READ = `WITH t AS (${TABLES})
  SELECT 'table' AS kind, relname AS name, '' AS def FROM t
  UNION ALL SELECT 'column', t.relname || '.' || a.attname, format_type(a.atttypid, a.atttypmod)
      || CASE WHEN a.attnotnull THEN ' not null' ELSE '' END || COALESCE(' default ' || pg_get_expr(d.adbin, d.adrelid), '')
      || CASE WHEN a.attidentity <> '' THEN ' identity ' || a.attidentity::text ELSE '' END || CASE WHEN a.attgenerated <> '' THEN ' generated' ELSE '' END
      || COALESCE((SELECT ' collate ' || o.collname FROM pg_collation o WHERE o.oid = a.attcollation AND o.collname <> 'default'), '')
    FROM t JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  UNION ALL SELECT 'index', t.relname || '.' || i.relname, pg_get_indexdef(x.indexrelid) || CASE WHEN x.indisvalid THEN '' ELSE ' (not finished)' END
    FROM t JOIN pg_index x ON x.indrelid = t.oid JOIN pg_class i ON i.oid = x.indexrelid
  UNION ALL SELECT 'constraint', t.relname || '.' || k.conname, pg_get_constraintdef(k.oid)
    FROM t JOIN pg_constraint k ON k.conrelid = t.oid AND k.contype IN ('p', 'u', 'f', 'c', 'x')
  UNION ALL SELECT 'trigger', t.relname || '.' || g.tgname, pg_get_triggerdef(g.oid) || CASE WHEN g.tgenabled = 'O' THEN '' ELSE ' (' || g.tgenabled::text || ')' END
    FROM t JOIN pg_trigger g ON g.tgrelid = t.oid AND NOT g.tgisinternal
  UNION ALL SELECT 'function', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
      COALESCE(pg_get_function_result(p.oid), '') || ' ' || p.provolatile::text || ' ' || p.prosrc
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND ${NOT_AN_EXTENSIONS("pg_proc", "p.oid")}`;

// A name in `public` or `extensions` is written with or without its schema, depending on the connection's search_path.
const plain = s => String(s).replace(/\b(public|extensions)\./g, "");

// → [{ kind, name, def }], sorted. `db` is anything with query(sql, params) → { rows }.
async function read(db) {
  const { rows } = await db.query(READ, [ONE_COPY_ONLY]);
  const key = r => `${r.kind} ${r.name}`;
  return rows.map(r => ({ kind: r.kind, name: r.name, def: plain(r.def) })).sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}
const fingerprint = rows => crypto.createHash("sha256").update(rows.map(r => `${r.kind}\t${r.name}\t${r.def}`).join("\n")).digest("hex").slice(0, 16);

// ── what /health says ───────────────────────────────────────────────────────
// Taken once the indexes boot builds in the background are finished; "not yet" until then. Some tables are still made while
// the app runs, so an answer older than ten minutes is taken again behind the read that found it.
const NOT_YET = "not yet";
const OLD_MS = 10 * 60 * 1000, TRIES = 20;
let taken = null, takenAt = 0, busy = false, started = null;

const BACKGROUND = () => ["./list5Indexes", "./scale4Indexes", "./fix80Indexes"].flatMap(f => require(f).INDEXES.map(i => i.name));
async function finished(db) {
  const names = BACKGROUND();
  const { rows } = await db.query(`SELECT COUNT(*)::int AS n FROM pg_index x JOIN pg_class c ON c.oid = x.indexrelid
    WHERE c.relnamespace = 'public'::regnamespace AND x.indisvalid AND c.relname = ANY($1)`, [names]);
  return rows[0].n >= names.length;
}
async function take(db) {
  if (busy) return;
  busy = true;
  try { taken = fingerprint(await read(db)); takenAt = performance.now(); }
  catch (e) { console.error("[schema] the layout was not read (server continues):", e.message); }
  finally { busy = false; }
}
// Another process may be the one building them, so this looks rather than assumes. After ten minutes it reads what is there:
// an index that never finishes is a difference worth seeing.
async function start(db, { every = 30000 } = {}) {
  for (let i = 0; i < TRIES && !(await finished(db).catch(() => false)); i++) await new Promise(r => { const t = setTimeout(r, i < 3 ? 1000 : every); if (t.unref) t.unref(); });
  await take(db);
  started = db;
}
function now() {
  if (started && !busy && performance.now() - takenAt > OLD_MS) { takenAt = performance.now(); take(started); }
  return taken || NOT_YET;
}

module.exports = { read, fingerprint, start, now, NOT_YET, ONE_COPY_ONLY };
