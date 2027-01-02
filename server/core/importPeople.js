// server/core/importPeople.js · FIX-95. WHAT AN IMPORT CHANGED ON SOMEONE ALREADY HERE, AND PUTTING IT BACK.
//
// Undoing an import wrote each person's old value over whatever was there, so a phone, a custom field or an opt-out she
// had corrected since was blanked. THE ONE RULE, for every door: a value goes back only if it is still what the import
// wrote. If it is anything else, somebody changed it (a second file counts as somebody), it stays, and Undo says so.
//
//   · A door says once which import its transaction is (mark). The database then keeps what was there and what was written
//     on everyone the import did not create (import_person_changes: server/db/changes/2026-12-27-fix95.js).
//   · A phone and its "doesn't work" mark go together, and so does the whole address: if any part changed, all of it stays.
//   · Roles and tags are lists: only what the file added comes off, and nobody is left with no role.
//   · A value somebody has said themselves since stays, even though it reads the same: she set it again, another file said it
//     too, a record merged in held it, or they unsubscribed (HELD below).
//   · Imports from before this build saved less. For those, History (person_changes) says what the file wrote and what
//     changed after it. Where it doesn't, the value stays, and every do-not mark and "deceased" stays (legacyRows).
// The confirm, the write and the result all read one statement (decideSql), so they can't disagree. The write compares
// and writes in that one statement, on rows it holds, so an edit made while an undo runs is never lost.
"use strict";
const { BLOCKS, COLS, LISTS, FOLLOWS } = require("../db/changes/2026-12-27-fix95");
const { GIFT } = require("../../shared/numbers/money");
const { wordOf } = require("../donors/personChanges");

const BATCH = 2000;
const parts = (list, n = BATCH) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };
const FLAGS = ["do_not_contact", "do_not_solicit", "do_not_mail", "do_not_email", "do_not_call"];
const MARKS = [...FLAGS, "deceased"], blockOf = new Map(BLOCKS.flatMap(b => b.map(c => [c, b])));
// How a column is stored, where it isn't text.
const TYPES = { ...Object.fromEntries([...FLAGS, "email_unreachable", "phone_unreachable", "address_unmailable", "deceased", "imported_sustainer", "board_member", "planned_giving"].map(c => [c, "boolean"])),
  ...Object.fromEntries(["birth_month", "birth_day", "birth_year", "wealth_rating"].map(c => [c, "smallint"])), imported_sustainer_amount: "numeric",
  ...Object.fromEntries(["email_unreachable_at", "address_unmailable_at", "wealth_rating_set_at"].map(c => [c, "timestamptz"])),
  ...Object.fromEntries(["person_types", "custom_fields", "external_donor_ids"].map(c => [c, "jsonb"])) };
// The profile's words where a block is not one field.
const WORDS = { birth_month: "birthday", household_id: "household", imported_sustainer: "monthly giver", external_donor_id: "ID in your old system", external_donor_ids: "other IDs" };

// What other products know and Core doesn't (PRODUCTS-1). Each hands its part over when it is first asked for (server/boot/signalReaders.js):
//   unsubscribed({ org, emails, since, notFrom })   SQL: one of these addresses asked to stop since then; with no notFrom, in no
//                                                   file's words at all (server/outreach/askedToStop.js)
//   volunteers({ org, person, notFrom })            SQL: they have hours, a sign-up or a check this import didn't write (server/volunteers/stillOne.js)
//   autoMoves.of(query, orgId, donorIds) and .take(x, orgId, moveIds)   the stage moves Steward made by itself (server/majorGifts/autoMoves.js)
const known = {}, wire = p => { Object.assign(known, p); };
const asks = k => { if (!known[k]) require("../boot/signalReaders"); return known[k]; };

// ── What a door calls ─────────────────────────────────────────────────────
// `x(sql, params)` runs one statement on the door's own transaction.
// A step inside an import that isn't the file's doing: it isn't kept as something the file changed, so Undo doesn't put it back,
// nor as somebody's word. In the caller's transaction, which the two settings live in.
async function notTheFiles(x, step) {
  const [was] = await x("SELECT COALESCE(current_setting('steward.import_id', true), '') AS i, COALESCE(current_setting('steward.changed_by', true), '') AS b", []);
  const set = (i, b) => x("SELECT set_config('steward.import_id', ?, true), set_config('steward.changed_by', ?, true)", [i, b]);
  await set("", "undo");
  const out = await step();
  await set(was.i, was.b);
  return out;
}
const mark = (x, importId) => x("SELECT set_config('steward.import_id', ?, true)", [importId]);
// The stage and roles of the people a door is about to put gifts on, before it does. Kept from the first call.
async function snapshot(x, orgId, importId, ids) {
  for (const p of parts([...new Set((ids || []).filter(Boolean))])) await x(`INSERT INTO import_person_changes (org_id, import_id, donor_id, before)
      SELECT d.org_id, ?, d.id, jsonb_build_object('stage', d.stage, 'person_types', d.person_types) FROM donors d
       WHERE d.org_id = ? AND d.id = ANY(?::text[]) AND d.created_import_id IS DISTINCT FROM ? AND d.erased_at IS NULL
      ON CONFLICT (org_id, import_id, donor_id) DO NOTHING`, [importId, orgId, p, importId]);
}
// A file that says "do not call" about someone already marked changes nothing, but it is one more reason the mark stays. Every
// door that can read one of these hands said() what its file says; only the marks that are on are kept.
const flagsHeld = c => Object.entries({ do_not_email: c.optOut || c.doNotEmail || c.unsubscribed, do_not_contact: c.doNotContact, do_not_solicit: c.doNotSolicit, do_not_mail: c.doNotMail, do_not_call: c.doNotCall, deceased: c.deceased })
  .filter(([, v]) => v === true || v === "true" || (v && typeof v === "object")).map(([k]) => k);
async function said(x, orgId, importId, list) {
  for (const p of parts(list.filter(s => s.flags.length))) await x(`INSERT INTO import_person_changes AS c (org_id, import_id, donor_id, before, after)
      SELECT d.org_id, ?, d.id, jsonb_build_object('stage', d.stage, 'person_types', d.person_types) || f.j, f.j
        FROM (SELECT o.id, jsonb_agg(DISTINCT e.f) AS flags FROM jsonb_to_recordset(?::jsonb) AS o(id text, flags jsonb), jsonb_array_elements_text(o.flags) AS e(f) GROUP BY o.id) v
        JOIN donors d ON d.id = v.id AND d.org_id = ? AND d.erased_at IS NULL AND d.created_import_id IS DISTINCT FROM ?
        CROSS JOIN LATERAL (SELECT jsonb_object_agg(k.c, to_jsonb(d) -> k.c) AS j FROM jsonb_array_elements_text(v.flags) AS e(f), jsonb_array_elements_text(?::jsonb -> e.f) AS k(c)
              WHERE to_jsonb(d) ->> e.f = 'true') f
       WHERE f.j IS NOT NULL
      ON CONFLICT (org_id, import_id, donor_id) DO UPDATE SET before = EXCLUDED.before || c.before, after = EXCLUDED.after || c.after`,
    [importId, JSON.stringify(p), orgId, importId, JSON.stringify(Object.fromEntries(MARKS.map(f => [f, blockOf.get(f)])))]);
}
// The donor role a recent gift gave them, written by recordGift after the import's transaction: what was there, and that. Never
// the list as it stands now, which can hold a role she added in between.
const gaveDonorRole = (x, orgId, importId) => x(`UPDATE import_person_changes c SET after = c.after || jsonb_build_object('person_types', w.was || '["donor"]'::jsonb)
    FROM donors d, import_person_changes o CROSS JOIN LATERAL (SELECT COALESCE(NULLIF(o.after -> 'person_types', 'null'::jsonb), NULLIF(o.before -> 'person_types', 'null'::jsonb), '["donor"]'::jsonb) AS was) w
   WHERE c.org_id = ? AND c.import_id = ? AND o.org_id = c.org_id AND o.import_id = c.import_id AND o.donor_id = c.donor_id AND d.id = c.donor_id
     AND jsonb_exists(d.person_types, 'donor') AND NOT jsonb_exists(w.was, 'donor')`, [orgId, importId]);

// ── A merge ───────────────────────────────────────────────────────────────
// What the record merged in held is somebody's: that record is gone, so an import's undo can't take the same thing off the one
// that's left. `theirs` names each by its block, role, tag or custom field, on every import that changed the person kept.
const blank = v => v == null || v === "" || v === false;
const list = v => { try { const j = typeof v === "string" ? JSON.parse(v) : v; return Array.isArray(j) ? j.map(String) : []; } catch { return []; } };
const holds = r => [
  ...BLOCKS.filter(b => !LISTS.has(b[0]) && b.some(c => !FOLLOWS.has(c) && c !== "country" && c !== "state" && !blank(r[c]))).map(b => b[0]),
  ...(r.person_types == null ? ["donor"] : list(r.person_types)).map(x => "role:" + x), ...list(r.tags).map(x => "tag:" + x.toLowerCase()),
  ...Object.entries(r.custom_fields && typeof r.custom_fields === "object" ? r.custom_fields : {}).filter(([, v]) => !blank(v)).map(([k]) => "custom:" + k)];
// Before the merge writes the kept person; what it writes from here is the merge's word too. One statement.
const merged = (x, orgId, mergeId, keptId, other) => x(`WITH h AS (UPDATE import_person_changes SET theirs = ?::jsonb || theirs WHERE org_id = ? AND donor_id = ? RETURNING 1)
    SELECT set_config('steward.changed_by', ?, true), (SELECT COUNT(*) FROM h) AS n`, [JSON.stringify(Object.fromEntries(holds(other).map(k => [k, mergeId]))), orgId, keptId, mergeId]);
// The merge is undone: its word goes with it, and putting the two records back isn't anybody changing them.
const unmerged = (x, orgId, mergeId, keptId) => x(`WITH h AS (UPDATE import_person_changes SET theirs = COALESCE((SELECT jsonb_object_agg(e.k, e.v) FROM jsonb_each(theirs) AS e(k, v) WHERE e.v <> to_jsonb(?::text)), '{}'::jsonb)
      WHERE org_id = ? AND donor_id = ? RETURNING 1) SELECT set_config('steward.changed_by', 'undo', true), (SELECT COUNT(*) FROM h) AS n`, [mergeId, orgId, keptId]);
// Somebody said this about themselves (FIX-146: the unsubscribe page), so no import they are in can take it off again. Their own
// word takes the place of whatever is there: a merge's goes when it is undone.
const saidThemselves = (x, orgId, ids, key, who) => x("UPDATE import_person_changes SET theirs = theirs || jsonb_build_object(?::text, ?::text) WHERE org_id = ? AND donor_id = ANY(?::text[]) AND theirs ->> ? IS DISTINCT FROM ?", [key, who, orgId, ids, key, who]);

// ── What goes back, and what stays ────────────────────────────────────────
// One value, with nothing, "" and false all the same nothing.
const N = (j, k) => (TYPES[k] === "timestamptz" ? `COALESCE((${j} ->> '${k}')::timestamptz, 'epoch')` : `COALESCE(NULLIF(NULLIF(NULLIF(${j} ->> '${k}', 'false'), ''), '[]'), '')`);
const row = (j, cols) => `(${cols.filter(c => !FOLLOWS.has(c)).map(c => N(j, c)).join(", ")}, 1)`;
const ROLES = j => `COALESCE(NULLIF(${j} -> 'person_types', 'null'::jsonb), '["donor"]'::jsonb)`;   // none stored reads as a donor, everywhere
const same = (a, b) => `(${a} @> ${b} AND ${b} @> ${a})`;
// Somebody has said this since, whatever it reads now (HELD): it is named in `theirs`, a later import wrote the same thing, or
// their address unsubscribed. An undo's own write is none of these.
const HELD = (k, cols) => `(jsonb_exists(s.theirs, '${k}') OR EXISTS (SELECT 1 FROM unnest(s.later) AS o(j) WHERE jsonb_exists(o.j -> 'a', '${k}') AND ${row("(o.j -> 'a')", cols)} = ${row("s.a", cols)})
    ${k !== "do_not_email" ? "" : `OR ${asks("unsubscribed")({ org: "s.org_id", emails: ["s.c ->> 'email'", "s.a ->> 'email'", "s.b ->> 'email'"], since: "s.at", notFrom: "s.imp" })}`})`;

// Rows of (id, name, put, kept, wrote) for the people of `src`, a SELECT of (org_id, imp, id, b, a, at, theirs): `put` the columns to
// write and their values, `kept` the fields somebody changed since, `wrote` whether the import changed them at all.
function decideSql(src) {
  const puts = [], kept = [], wrote = [];
  for (const cols of BLOCKS.filter(([k]) => !LISTS.has(k))) {
    const k = cols[0], did = `jsonb_exists(s.a, '${k}') AND ${row("s.b", cols)} IS DISTINCT FROM ${row("s.a", cols)}`;
    const still = `${row("s.c", cols)} = ${row("s.a", cols)} AND NOT ${HELD(k, cols)}`;
    wrote.push(`(${did})`);
    puts.push(`CASE WHEN ${did} AND ${still} THEN jsonb_build_object(${cols.map(c => `'${c}', s.b -> '${c}'`).join(", ")}) ELSE '{}'::jsonb END`);
    kept.push(`CASE WHEN ${did} AND ${row("s.c", cols)} <> ${row("s.b", cols)} AND NOT (${still}) THEN ARRAY['${k}'] ELSE '{}'::text[] END`);
  }
  // roles: only the ones the file added come off; "donor" stays on someone who has given besides, "volunteer" on someone with
  // hours of their own, and any role somebody gave them since
  const all = `(${ROLES("s.a")} - ARRAY(SELECT jsonb_array_elements_text(${ROLES("s.b")})))`, added = `(${all} - s.roles)`;
  const rest = `(${ROLES("s.c")} - ARRAY(SELECT jsonb_array_elements_text(${added})))`;
  const roles = `CASE WHEN ${rest} = '[]'::jsonb OR (${same(ROLES("s.c"), ROLES("s.a"))} AND ${all} = ${added}) THEN s.b -> 'person_types' ELSE ${rest} END`;
  wrote.push(`(jsonb_exists(s.a, 'person_types') AND ${added} <> '[]'::jsonb)`);
  puts.push(`CASE WHEN jsonb_exists(s.a, 'person_types') AND ${added} <> '[]'::jsonb AND NOT ${same(ROLES("s.c"), `COALESCE(NULLIF(${roles}, 'null'::jsonb), '["donor"]'::jsonb)`)} THEN jsonb_build_object('person_types', ${roles}) ELSE '{}'::jsonb END`);
  // tags: the same, whatever their case
  const tags = j => `steward_text_list(${j} ->> 'tags')`, lows = j => `SELECT LOWER(q.v) FROM jsonb_array_elements_text(${tags(j)}) AS q(v)`;
  const mine = `(${lows("s.a")} EXCEPT ${lows("s.b")})`, drop = `${mine} EXCEPT SELECT SUBSTR(h.k, 5) FROM jsonb_object_keys(s.theirs) AS h(k) WHERE h.k LIKE 'tag:%'
      EXCEPT (SELECT LOWER(q.v) FROM unnest(s.later) AS o(j), jsonb_array_elements_text(${tags("(o.j -> 'a')")}) AS q(v) WHERE LOWER(q.v) NOT IN (${lows("(o.j -> 'b')")}))`;
  wrote.push(`(jsonb_exists(s.a, 'tags') AND s.a ->> 'tags' IS DISTINCT FROM s.b ->> 'tags')`);
  puts.push(`CASE WHEN jsonb_exists(s.a, 'tags') AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(${tags("s.c")}) AS e(t) WHERE LOWER(e.t) IN (${drop}))
      THEN jsonb_build_object('tags', CASE WHEN s.c ->> 'tags' = s.a ->> 'tags' AND NOT EXISTS (${mine} EXCEPT (${drop})) THEN s.b ->> 'tags' ELSE
        (SELECT '[' || COALESCE(STRING_AGG(to_json(e.t)::text, ',' ORDER BY e.n), '') || ']' FROM jsonb_array_elements_text(${tags("s.c")}) WITH ORDINALITY AS e(t, n) WHERE LOWER(e.t) NOT IN (${drop})) END) ELSE '{}'::jsonb END`);
  // custom fields: each on its own. With none left it is as empty as it was, never a field the file found there.
  wrote.push(`COALESCE(f.wrote, false)`);
  puts.push(`CASE WHEN f.back IS NOT NULL THEN jsonb_build_object('custom_fields', CASE WHEN s.ccf - f.back || f.old <> '{}'::jsonb THEN s.ccf - f.back || f.old
      WHEN s.b -> 'custom_fields' = '{}'::jsonb THEN '{}'::jsonb ELSE 'null'::jsonb END) ELSE '{}'::jsonb END`);
  kept.push(`COALESCE(f.kept, '{}'::text[])`);
  const obj = j => `CASE WHEN jsonb_typeof(${j} -> 'custom_fields') = 'object' THEN ${j} -> 'custom_fields' ELSE '{}'::jsonb END`;
  const still = `(s.ccf ->> e.k = e.v AND NOT jsonb_exists(s.theirs, 'custom:' || e.k) AND NOT EXISTS (SELECT 1 FROM unnest(s.later) AS o(j)
      WHERE (${obj("(o.j -> 'a')")}) ->> e.k = e.v AND (${obj("(o.j -> 'b')")}) ->> e.k IS DISTINCT FROM e.v))`;
  // The two OFFSET 0s keep Postgres from working the same thing out again for every column that reads it.
  return `SELECT * FROM (SELECT s.id, s.name, ${puts.join(" ||\n ")} AS put, ${kept.join(" || ")} AS kept, (${wrote.join(" OR ")}) AS wrote
    FROM (SELECT r.*, d.name, to_jsonb(d) AS c, ${obj("to_jsonb(d)")} AS ccf,
              ARRAY(SELECT jsonb_build_object('b', o.before, 'a', o.after) FROM import_person_changes o WHERE o.donor_id = r.id AND o.org_id = r.org_id AND o.import_id <> r.imp AND o.saved_at > r.at) AS later,
              ARRAY(SELECT SUBSTR(h.k, 6) FROM jsonb_object_keys(r.theirs) AS h(k) WHERE h.k LIKE 'role:%')
              || CASE WHEN COALESCE(d.imported_total, 0) > 0 OR EXISTS (SELECT 1 FROM gifts hg WHERE hg.org_id = d.org_id AND hg.donor_id = d.id AND ${GIFT("hg")} AND hg.import_id IS DISTINCT FROM r.imp) THEN ARRAY['donor'] ELSE '{}'::text[] END
              || CASE WHEN jsonb_exists(${ROLES("r.a")}, 'volunteer') AND ${asks("volunteers")({ org: "r.org_id", person: "r.id", notFrom: "r.imp" })} THEN ARRAY['volunteer'] ELSE '{}'::text[] END
              || ARRAY(SELECT x.v FROM import_person_changes o, jsonb_array_elements_text(${ROLES("o.after")}) AS x(v) WHERE o.donor_id = r.id AND o.org_id = r.org_id AND o.import_id <> r.imp AND o.saved_at > r.at
                         AND jsonb_exists(o.after, 'person_types') AND NOT jsonb_exists(${ROLES("o.before")}, x.v)) AS roles
            FROM (${src}) r JOIN donors d ON d.org_id = r.org_id AND d.id = r.id AND d.erased_at IS NULL OFFSET 0) s
    LEFT JOIN LATERAL (SELECT true AS wrote, ARRAY_AGG(e.k) FILTER (WHERE ${still}) AS back,
              COALESCE(jsonb_object_agg(e.k, ${obj("s.b")} -> e.k) FILTER (WHERE ${still} AND jsonb_exists(${obj("s.b")}, e.k)), '{}'::jsonb) AS old,
              ARRAY_AGG('custom:' || e.k) FILTER (WHERE NOT COALESCE(${still}, false) AND COALESCE(s.ccf ->> e.k, '') <> COALESCE(${obj("s.b")} ->> e.k, '')) AS kept
            FROM jsonb_each_text(${obj("s.a")}) AS e(k, v) WHERE COALESCE(e.v, '') <> COALESCE(${obj("s.b")} ->> e.k, '') HAVING COUNT(*) > 0) f ON TRUE OFFSET 0) z`;
}

// ── The people of one import ──────────────────────────────────────────────
// { ids, legacy }: everyone the import changed and, for an import from before this build, what it saved then, how many keep a mark
// it set, and whether any value is one History can't account for.
async function source(query, orgId, imp) {
  const saved = (await query("SELECT donor_id FROM import_person_changes WHERE org_id = ? AND import_id = ? ORDER BY donor_id", [orgId, imp.id])).map(r => r.donor_id);
  if (saved.length || imp.keeps_people != null) return { imp: imp.id, ids: saved, legacy: null };
  const rows = await legacyRows(query, orgId, imp);
  return { imp: imp.id, ids: [...rows.keys()], legacy: rows, marks: rows.marks, unsure: rows.unsure };
}
// The SELECT decideSql reads, for some of them or all.
const srcOf = (orgId, s, ids) => (s.legacy
  ? { sql: "SELECT ?::text AS org_id, ?::text AS imp, v.id, v.b, v.a, v.at::timestamptz AS at, v.theirs FROM jsonb_to_recordset(?::jsonb) AS v(id text, b jsonb, a jsonb, at text, theirs jsonb)", args: [orgId, s.imp, JSON.stringify(ids.map(id => s.legacy.get(id)))] }
  : { sql: "SELECT i.org_id, i.import_id AS imp, i.donor_id AS id, i.before AS b, i.after AS a, i.saved_at AS at, i.theirs FROM import_person_changes i WHERE i.org_id = ? AND i.import_id = ? AND i.donor_id = ANY(?::text[])", args: [orgId, s.imp, ids] });

// How many it changed, how many go back whole, and who keeps something: the confirm and the result read this.
async function look(query, orgId, s) {
  const out = { changed: 0, whole: 0, kept: 0, first: [], marks: s.marks || 0, unsure: !!s.unsure };
  for (const ids of parts(s.ids)) {
    const src = srcOf(orgId, s, ids);
    const [r] = await query(`WITH x AS (${decideSql(src.sql)}), k AS (SELECT id, name, kept FROM x WHERE CARDINALITY(kept) > 0)
      SELECT (SELECT COUNT(*) FROM x WHERE wrote)::int AS changed, (SELECT COUNT(*) FROM x WHERE wrote AND CARDINALITY(kept) = 0)::int AS whole, (SELECT COUNT(*) FROM k)::int AS kept,
             (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'kept', f.kept)), '[]'::jsonb) FROM (SELECT * FROM k ORDER BY name, id LIMIT 5) f) AS first`, src.args);
    out.changed += r.changed; out.whole += r.whole; out.kept += r.kept;
    out.first = [...out.first, ...r.first].sort((a, b) => (a.name || "").localeCompare(b.name || "") || (a.id < b.id ? -1 : 1)).slice(0, 5);
  }
  if (out.first.some(p => p.kept.some(k => k.startsWith("custom:")))) {
    const labels = new Map((await query("SELECT key, label FROM custom_field_defs WHERE org_id = ?", [orgId])).map(d => [d.key, d.label]));
    for (const p of out.first) p.kept = p.kept.map(k => (k.startsWith("custom:") ? { label: labels.get(k.slice(7)) || k.slice(7).replace(/_/g, " ") } : k));
  }
  return out;
}

// FIX-292: the last charge is kept only beside the monthly mark, so it goes when the mark does.
// Everything still as the import wrote it, back to what was there. Compared and written in one statement a batch, on rows held
// from the statement before it; decided once (MATERIALIZED), or Postgres works it all out again for each person. Returns the people whose address went back and who have a map
// point, or were looked for on the map: it follows.
async function putBack({ withTransaction, queryTx }, orgId, s, onStep = async () => {}) {
  const moved = []; let done = 0;
  const value = c => (TYPES[c] === "jsonb" ? `NULLIF(v.put -> '${c}', 'null'::jsonb)` : `(v.put ->> '${c}')::${TYPES[c] || "text"}`);
  for (const ids of parts(s.ids)) {
    const src = srcOf(orgId, s, ids);
    const rows = await withTransaction(async c => {
      await queryTx(c, "SELECT set_config('steward.changed_by', 'undo', true) FROM donors WHERE org_id = ? AND id = ANY(?::text[]) ORDER BY id FOR UPDATE", [orgId, ids]);
      return queryTx(c, `WITH v AS MATERIALIZED (${decideSql(src.sql)}) UPDATE donors d SET ${COLS.map(k => `${k} = CASE WHEN jsonb_exists(v.put, '${k}') THEN ${value(k)} ELSE d.${k} END`).join(", ")},
          imported_sustainer_last_gift = CASE WHEN jsonb_exists(v.put, 'imported_sustainer') AND (v.put ->> 'imported_sustainer') IS DISTINCT FROM 'true' THEN NULL ELSE d.imported_sustainer_last_gift END
          FROM v WHERE d.org_id = ? AND d.id = v.id AND v.put <> '{}'::jsonb RETURNING d.id, (jsonb_exists(v.put, 'address') AND d.geocode_status IS NOT NULL) AS address`, [...src.args, orgId]);
    });
    for (const r of rows) if (r.address) moved.push(r.id);
    await onStep(done += ids.length);
  }
  return moved;
}

// FIX-138: how many people who were here have a mark this import put on (do not, deceased, monthly giver) and are without it now.
async function marksOff(query, orgId, s) {
  if (s.legacy || !s.ids.length) return 0;
  const off = [...MARKS, "imported_sustainer"].map(k => `(i.after ->> '${k}' = 'true' AND i.before ->> '${k}' IS DISTINCT FROM 'true' AND d.${k} IS NOT TRUE)`).join(" OR ");
  return (await query(`SELECT COUNT(*)::int AS n FROM import_person_changes i JOIN donors d ON d.org_id = i.org_id AND d.id = i.donor_id
    WHERE i.org_id = ? AND i.import_id = ? AND (${off})`, [orgId, s.imp]))[0].n;
}

// The import is undone: its copy of everyone's details goes. A later import over the same people had saved what this one wrote
// as "what was there"; that is now what was there before this one, so undoing both leaves neither. Never where somebody said it
// themselves in between: then it was theirs when the later file came, and it stays.
async function forget(x, orgId, importId) {
  const asked = asks("unsubscribed")({ org: "e.org_id", emails: ["d.email", "e.before ->> 'email'", "e.after ->> 'email'"], since: "e.saved_at" });
  const carry = BLOCKS.filter(b => !["tags", "custom_fields"].includes(b[0])).map(b => { const k = b[0], roles = k === "person_types";
    const eq = roles ? "l.before -> 'person_types' = e.after -> 'person_types'" : `${row("l.before", b)} = ${row("e.after", b)}`;
    return `CASE WHEN jsonb_exists(e.after, '${k}') AND jsonb_exists(l.before, '${k}') AND ${eq} AND NOT jsonb_exists(e.theirs, '${k}')${k === "do_not_email" ? ` AND NOT ${asked}` : ""}
        THEN jsonb_build_object(${b.map(c => `'${c}', e.before -> '${c}'`).join(", ")}) ELSE '{}'::jsonb END`; });
  await x(`UPDATE import_person_changes l SET created_at = LEAST(l.created_at, e.created_at), before = l.before || jsonb_build_object('stage', e.before -> 'stage') || ${carry.join(" ||\n ")}
      FROM import_person_changes e JOIN donors d ON d.id = e.donor_id WHERE e.org_id = ? AND e.import_id = ? AND l.org_id = e.org_id AND l.donor_id = e.donor_id AND l.import_id <> e.import_id AND l.saved_at > e.saved_at`, [orgId, importId]);
  await x("DELETE FROM import_person_changes WHERE org_id = ? AND import_id = ?", [orgId, importId]);
}

// ── Imports from before this build ────────────────────────────────────────
// What each saved was only what was there. History has every change since with its time: the import's own is the one nearest
// to when it was committed that starts from what it saved, and what that change wrote is what the import wrote. A change after
// it to the same field is somebody's, whatever it wrote. With no such row (History began on 21 December 2026) nobody can say
// whether the value there now is the file's or hers, so it stays. A do-not mark or "deceased" always stays: a real unsubscribe
// was not written down apart from the file's before this build, and taking one off mails someone who said no.
async function legacyRows(query, orgId, imp) {
  const sj = typeof imp.summary_json === "string" ? JSON.parse(imp.summary_json || "{}") : imp.summary_json || {};
  const out = new Map(), at = p => { if (!out.has(p)) out.set(p, { id: p, b: {}, a: {}, at: null, keys: [] }); return out.get(p); };
  for (const c of sj.personChanges || []) { const r = at(c.id); for (const [k, v] of Object.entries(c.before || {})) if (COLS.includes(k) && !(k in r.b)) r.b[k] = v; }   // named twice: what they had first
  for (const f of sj.flagsSet || []) if (FLAGS.includes(f.flag) && !(f.flag in at(f.donorId).b)) at(f.donorId).b[f.flag] = false;
  for (const t of sj.tagsAdded || []) { const r = at(t.donorId); r.tags = [...(r.tags || []), ...(t.tags || [])]; }
  for (const v of sj.customValuesSet || []) { const r = at(v.donorId); r.keys.push(...(v.keys || [])); r.wasNull = !!v.wasNull; }
  for (const id of sj.householdAssigned || []) at(id).house = true;
  for (const id of sj.sustainerFlagged || []) Object.assign(at(id).b, { imported_sustainer: false, imported_sustainer_amount: null });
  out.marks = 0; out.unsure = false;
  const committed = new Date(imp.committed_at || imp.created_at).getTime();
  const late = committed + 15 * 60000;   // a big file's own changes come after the time on it, which is when it began
  const nothing = v => v == null || v === "" || v === false || JSON.stringify(v) === "[]";
  const eq = (x, y) => (nothing(x) && nothing(y)) || JSON.stringify(x) === JSON.stringify(y);
  for (const ids of parts([...out.keys()])) {
    const now = new Map((await query(`SELECT d.id, to_jsonb(d) AS c, (SELECT h.import_id FROM households h WHERE h.id = d.household_id) AS house_import FROM donors d
        WHERE d.org_id = ? AND d.id = ANY(?::text[]) AND d.created_import_id IS DISTINCT FROM ?`, [orgId, ids, imp.id])).map(r => [r.id, r]));
    const joined = new Map();
    for (const m of await query("SELECT kept_id, merged_before AS other FROM donor_merges WHERE org_id = ? AND kept_id = ANY(?::text[]) AND undone_at IS NULL AND created_at > ?::timestamptz", [orgId, ids, new Date(committed).toISOString()])) joined.set(m.kept_id, [...(joined.get(m.kept_id) || []), ...holds(m.other || {})]);
    const log = new Map();
    for (const r of await query(`SELECT donor_id, before, after, created_at::text AS at, EXTRACT(EPOCH FROM created_at) * 1000 AS ms FROM person_changes
        WHERE org_id = ? AND donor_id = ANY(?::text[]) AND created_at > ?::timestamptz - INTERVAL '2 hours' ORDER BY created_at, id`, [orgId, ids, new Date(committed).toISOString()])) log.set(r.donor_id, [...(log.get(r.donor_id) || []), r]);
    for (const id of ids) {
      const r = out.get(id), cur = now.get(id);
      if (!cur) { out.delete(id); continue; }
      const rows = log.get(id) || [];
      r.theirs = Object.fromEntries((joined.get(id) || []).map(k => [k, "merge"]));
      const held = MARKS.filter(k => k in r.b && nothing(r.b[k]) && cur.c[k] === true);
      if (held.length) out.marks++;
      for (const c of MARKS.flatMap(k => blockOf.get(k))) delete r.b[c];
      // the change that was the import's own, and what it wrote. `from` and `to` read one value out of a change, `key` names it.
      const wrote = (key, from, to, was, current) => {
        const hits = rows.filter(x => !eq(from(x), to(x)));
        const own = hits.filter(x => eq(from(x), was) && x.ms <= late).sort((x, y) => Math.abs(x.ms - committed) - Math.abs(y.ms - committed))[0];
        if (own) { if (!r.at || own.at > r.at) r.at = own.at; if (hits.some(x => x.ms > own.ms)) r.theirs[key] = "someone"; return to(own); }
        if (!eq(was, current)) { r.theirs[key] = "someone"; out.unsure = true; }
        return current;
      };
      for (const k of Object.keys(r.b).filter(c => !LISTS.has(c))) {
        const b = blockOf.get(k);
        r.a[k] = wrote(b[0], x => x.before[k], x => x.after[k], r.b[k], cur.c[k]);
        // the rest of the block: the import didn't touch it, so it was the same before and after
        for (const o of b) if (!(o in r.a) && !(o in r.b)) { const next = rows.find(x => x.ms > committed && o in x.after && !(k in x.after && eq(x.after[k], r.a[k]))); r.a[o] = r.b[o] = next ? next.before[o] : cur.c[o]; }
      }
      // a list: the change that was the import's own put it there; put there again after that, it is somebody's
      const adds = (k, v) => rows.filter(x => k in x.after && list(x.after[k]).some(e => e.toLowerCase() === v) && !list(x.before[k]).some(e => e.toLowerCase() === v));
      const again = (k, pre, v) => { const a = adds(k, v.toLowerCase()), own = a.find(x => x.ms <= late); if (a.some(x => x !== own && x.ms > (own ? own.ms : late))) r.theirs[pre] = "someone"; };
      if ("person_types" in r.b) {   // with no change of the import's in History, no role comes off
        const own = rows.find(x => "person_types" in x.after && eq(x.before.person_types, r.b.person_types) && x.ms <= late);
        if (own) { r.a.person_types = own.after.person_types; for (const v of list(r.a.person_types)) again("person_types", "role:" + v, v); } else delete r.b.person_types;
      }
      for (const t of r.tags || []) again("tags", "tag:" + String(t).toLowerCase(), String(t));
      if (r.tags) { r.b.tags = "[]"; r.a.tags = JSON.stringify(r.tags); }
      if (r.keys.length || r.wasNull) {
        r.b.custom_fields = r.wasNull ? null : {};
        r.a.custom_fields = Object.fromEntries(r.keys.map(k => [k, wrote("custom:" + k, x => ((x.before || {}).custom_fields || {})[k], x => ((x.after || {}).custom_fields || {})[k], null, (cur.c.custom_fields || {})[k])]));
      }
      // no household in History, so only one this import made
      if (r.house && cur.house_import === imp.id) { r.b.household_id = null; r.a.household_id = cur.c.household_id; }
      out.set(id, { id, b: r.b, a: r.a, theirs: r.theirs, at: r.at || new Date(committed).toISOString() });
    }
  }
  return out;
}

// ── A stage Steward moved because of the file ─────────────────────────────
// Back to where it was when the last thing that changed it was Steward itself, and the gifts and pledges still on record don't
// call for that move by the one lapse rule. The automatic moves and their timeline lines go with it; a person's own never do.
async function stagesBack({ query, withTransaction, queryTx }, orgId, importId, today) {
  const L = require("../../shared/numbers/lapse"), last = L.LAST_ON_RECORD("d"), lapsed = L.lapsedSql(last, today, "d.id"), hold = L.holdSql("d.id", today);
  const rows = await query(`SELECT d.id, d.stage, COALESCE(${lapsed.sql}, false) AS lapsed, (${last}) IS NOT NULL AS gave, ${hold.sql} AS held,
        (SELECT jsonb_agg(jsonb_build_object('f', p.before ->> 'stage', 't', p.after ->> 'stage', 'ms', EXTRACT(EPOCH FROM p.created_at) * 1000) ORDER BY p.created_at DESC, p.id)
           FROM person_changes p WHERE p.org_id = d.org_id AND p.donor_id = d.id AND p.created_at > c.created_at AND jsonb_exists(p.after, 'stage')) AS changes, EXTRACT(EPOCH FROM c.created_at) * 1000 AS since
      FROM import_person_changes c JOIN donors d ON d.org_id = c.org_id AND d.id = c.donor_id
     WHERE c.org_id = ? AND c.import_id = ? AND d.erased_at IS NULL AND d.stage IS DISTINCT FROM c.before ->> 'stage'`, [...lapsed.args, ...hold.args, orgId, importId]);
  const moves = new Map();
  for (const p of parts(rows.map(r => r.id))) for (const m of await asks("autoMoves").of(query, orgId, p)) moves.set(m.donor_id, [...(moves.get(m.donor_id) || []), m]);
  const back = [];
  for (const r of rows) {
    const left = (moves.get(r.id) || []).filter(m => m.ms > r.since), mine = [];
    let at = r.stage || null;
    for (const c of r.changes || []) {   // newest first, while each is Steward's own and leads to the one after it
      if ((c.t || null) !== at) break;
      const m = left.filter(x => (x.t || null) === (c.t || null) && (x.f || null) === (c.f || null)).sort((x, y) => Math.abs(x.ms - c.ms) - Math.abs(y.ms - c.ms))[0];
      if (!m || Math.abs(m.ms - c.ms) > 60000) break;
      left.splice(left.indexOf(m), 1); mine.push(m); at = c.f || null;
    }
    if (!mine.length || at === (r.stage || null)) continue;
    // to Lapsed: only when what is left still reads lapsed, or nothing is left. Out of Lapsed: only when it no longer does.
    if (at === "lapsed" ? !(r.lapsed || (!r.gave && !r.held)) : r.stage === "lapsed" && r.lapsed) continue;
    back.push({ id: r.id, from: r.stage, to: at, mine });
  }
  for (const p of parts(back)) await withTransaction(async c => {
    const gone = new Set((await queryTx(c, `UPDATE donors d SET stage = v.t FROM jsonb_to_recordset(?::jsonb) AS v(id text, f text, t text)
        WHERE d.org_id = ? AND d.id = v.id AND d.stage IS NOT DISTINCT FROM v.f RETURNING d.id`, [JSON.stringify(p.map(b => ({ id: b.id, f: b.from, t: b.to }))), orgId])).map(r => r.id));
    const lines = p.filter(b => gone.has(b.id)).flatMap(b => b.mine.map(m => ({ m: m.id, id: b.id, ms: m.ms, note: `Moved ${m.f || "Not set"} → ${m.t}: ${m.d}` })));
    await queryTx(c, `DELETE FROM interactions i USING jsonb_to_recordset(?::jsonb) AS v(id text, note text, ms float8) WHERE i.org_id = ? AND i.donor_id = v.id AND i.type = 'stage_change'
        AND i.created_by = 'system:stage-move' AND i.note = v.note AND i.created_at BETWEEN to_timestamp(v.ms / 1000) - INTERVAL '1 minute' AND to_timestamp(v.ms / 1000) + INTERVAL '1 minute'`, [JSON.stringify(lines), orgId]);
    await asks("autoMoves").take((sql, args) => queryTx(c, sql, args), orgId, lines.map(l => l.m));
  });
  return back.map(b => b.id);
}

// The whole of it, for a door whose undo is its own (the volunteer file, a read from QuickBooks), once its gifts are gone and
// the totals worked out again. Returns the sentences.
async function undoPeople(db, orgId, imp, today) {
  const s = await source(db.query, orgId, imp);
  await putBack(db, orgId, s);
  await stagesBack(db, orgId, imp.id, today);
  const says = sentences(await look(db.query, orgId, s));
  await forget(db.run, orgId, imp.id);
  return says;
}

// ── What Undo says ────────────────────────────────────────────────────────
const OLDER = "Steward didn't keep what this older import filled in on people who were already here, so those details stay.";
// Doors that saved nothing before this build. The note is said only when such a file met someone already here.
const SAVED_NOTHING = new Set(["workbook", "transaction", "aggregate", "wide", "both", "gift_file_with_donors"]);
async function olderNote(query, orgId, imp) {
  if (imp.keeps_people != null || !SAVED_NOTHING.has(imp.shape)) return "";
  const sj = typeof imp.summary_json === "string" ? JSON.parse(imp.summary_json || "{}") : imp.summary_json || {};
  if (Number(sj.donorsMatched) > 0) return OLDER;
  const [r] = await query("SELECT 1 AS y FROM gifts g JOIN donors d ON d.id = g.donor_id WHERE g.org_id = ? AND g.import_id = ? AND d.created_import_id IS DISTINCT FROM ? LIMIT 1", [orgId, imp.id, imp.id]);
  return r ? OLDER : "";
}
// An older import's marks (legacyRows) are said apart: nobody changed them, Steward just can't tell who asked.
const MARKED = n => `This import is from before Steward kept track of who asked to stop, so the do-not and deceased marks it set on ${n.toLocaleString("en-US")} ${n === 1 ? "person" : "people"} stay on.`;
const field = k => (k && k.label) || WORDS[k] || wordOf(k);
// { confirm, result }: "" when nothing somebody changed is left.
function sentences({ kept, first, marks = 0, unsure = false }) {
  const marked = marks ? MARKED(marks) : "";
  if (!kept) return { confirm: marked, result: marked };
  const named = first.map(p => `${p.name || "Someone"} (${p.kept.map(field).join(", ")})`), more = kept - named.length;
  if (more > 0) named.push(`${more.toLocaleString("en-US")} more`);
  const said = named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}` : named[0];
  const people = `${kept.toLocaleString("en-US")} ${kept === 1 ? "person has" : "people have"} details ${unsure ? "that changed since the import, or that Steward can't tell came from it" : "changed since the import"}`;
  return { confirm: [`${people}. Undo leaves those as they are.`, marked].filter(Boolean).join(" "), result: [`${people}, and those stay: ${said}.`, marked].filter(Boolean).join(" ") };
}

// FIX-275: what follows in this transaction puts a record as it was, and is nobody's change.
const putBackIsNobody = x => x("SELECT set_config('steward.changed_by', 'undo', true)", []);

module.exports = { putBackIsNobody, wire, notTheFiles, mark, snapshot, flagsHeld, said, gaveDonorRole, merged, unmerged, saidThemselves, source, look, putBack, marksOff, forget, stagesBack, undoPeople, sentences, olderNote, OLDER };
