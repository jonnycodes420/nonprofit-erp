// server/core/importPutBack.js · FIX-71 item 3. AN UNDO PUTS PEOPLE BACK A BATCH AT A TIME.
//
// Undoing a 100,000-row import took 72 minutes on the hosted database. The gifts went 2,000 to a statement; what the file
// had changed on people who were already here (a tag, a phone, a custom field, a household, a flag) went back one or two
// statements a person, and each statement there crosses the network. Here each is one statement a batch, whatever the
// number of people. The rules are the ones undo.js had: only what this run wrote, only on this org's people.
// In Core because the people are Core's: the undo (server/imports/) asks here and names no table of theirs.
"use strict";
const BATCH = 2000;
const parts = (list, n = BATCH) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };

// What an undo has to put back, for its progress line.
const sizeOf = sj => (sj.tagsAdded || []).length + (sj.personChanges || []).length;

// flags: [{ donorId, flag }], the flag already checked against the caller's list of columns.
async function flagsOff({ run }, orgId, flags) {
  const by = new Map();
  for (const f of flags) by.set(f.flag, [...(by.get(f.flag) || []), f.donorId]);
  for (const [flag, ids] of by) {
    if (!/^do_not_[a-z]+$/.test(flag)) continue;
    for (const p of parts(ids)) await run(`UPDATE donors SET ${flag} = false WHERE org_id = ? AND id = ANY(?::text[])`, [orgId, p]);
  }
}

// added: [{ donorId, tags }]. Only the tags this run added come off, whatever their case.
async function tagsOff({ query, run }, orgId, added, onStep = async () => {}) {
  const drop = new Map();
  for (const t of added) { const s = drop.get(t.donorId) || new Set(); for (const x of t.tags || []) s.add(String(x).toLowerCase()); drop.set(t.donorId, s); }
  let done = 0;
  for (const ids of parts([...drop.keys()])) {
    const rows = await query("SELECT id, tags FROM donors WHERE org_id = ? AND id = ANY(?::text[])", [orgId, ids]);
    const next = rows.map(d => {
      let tags = []; try { tags = JSON.parse(d.tags || "[]"); } catch { tags = []; }
      return [d.id, JSON.stringify((Array.isArray(tags) ? tags : []).filter(x => !drop.get(d.id).has(String(x).toLowerCase())))];
    });
    if (next.length) await run("UPDATE donors d SET tags = v.tags FROM unnest(?::text[], ?::text[]) AS v(id, tags) WHERE d.org_id = ? AND d.id = v.id",
      [next.map(x => x[0]), next.map(x => x[1]), orgId]);
    await onStep(done += ids.length);
  }
}

async function householdsOff({ run }, orgId, ids) {
  for (const p of parts(ids)) await run("UPDATE donors SET household_id = NULL WHERE org_id = ? AND id = ANY(?::text[])", [orgId, p]);
}
async function sustainersOff({ run }, orgId, ids) {
  for (const p of parts(ids)) await run("UPDATE donors SET imported_sustainer = false, imported_sustainer_amount = NULL WHERE org_id = ? AND id = ANY(?::text[])", [orgId, p]);
}

// The columns a file may change on a person already here, and how each is stored.
const TEXT = "email phone address address2 city state zip external_donor_id about_them phone_unreachable_reason address_unmailable_reason".split(" ");
const BOOL = "do_not_email do_not_contact do_not_mail do_not_call deceased phone_unreachable address_unmailable".split(" ");
const PUT_BACK = { ...Object.fromEntries(TEXT.map(c => [c, "text"])), ...Object.fromEntries(BOOL.map(c => [c, "boolean"])), address_unmailable_at: "timestamptz", person_types: "jsonb" };
// changes: [{ id, before: { column: value } }]. A column the list doesn't name stays as it stands.
async function peopleBack({ run }, orgId, changes, onStep = async () => {}) {
  const by = new Map();
  for (const c of changes) {
    const b = by.get(c.id) || {};
    for (const [k, v] of Object.entries(c.before || {})) if (PUT_BACK[k] && !(k in b)) b[k] = v;   // named twice: what they had first
    if (Object.keys(b).length) by.set(c.id, b);
  }
  let done = 0;
  for (const p of parts([...by])) {
    const cols = Object.keys(PUT_BACK).filter(k => p.some(([, b]) => k in b));
    const was = k => (PUT_BACK[k] === "jsonb" ? `NULLIF(v.b -> '${k}', 'null'::jsonb)` : `(v.b ->> '${k}')::${PUT_BACK[k]}`);
    await run(`UPDATE donors d SET ${cols.map(k => `${k} = CASE WHEN jsonb_exists(v.b, '${k}') THEN ${was(k)} ELSE d.${k} END`).join(", ")}
                 FROM jsonb_to_recordset(?::jsonb) AS v(id text, b jsonb) WHERE d.org_id = ? AND d.id = v.id`,
      [JSON.stringify(p.map(([id, b]) => ({ id, b }))), orgId]);
    await onStep(done += p.length);
  }
}

// set: [{ donorId, keys, wasNull }]. The keys this run filled go; someone who had no custom fields has none again.
async function customValuesBack({ run }, orgId, set) {
  for (const p of parts(set.filter(x => (x.keys || []).length || x.wasNull))) {
    await run(`UPDATE donors d SET custom_fields = CASE WHEN v.n AND (d.custom_fields - v.k) = '{}'::jsonb THEN NULL ELSE d.custom_fields - v.k END
                 FROM (SELECT x.id, bool_or(x.n) AS n, array_agg(e.k) FILTER (WHERE e.k IS NOT NULL) || '{}'::text[] AS k
                         FROM jsonb_to_recordset(?::jsonb) AS x(id text, n boolean, keys jsonb) LEFT JOIN LATERAL jsonb_array_elements_text(x.keys) AS e(k) ON TRUE GROUP BY x.id) v
                WHERE d.org_id = ? AND d.id = v.id AND d.custom_fields IS NOT NULL`,
      [JSON.stringify(p.map(x => ({ id: x.donorId, n: !!x.wasNull, keys: x.keys || [] }))), orgId]);
  }
}

// A staged import's hidden people, gone for good, five hundred at a time. A group another record holds is tried one by one,
// so only that person stays. Returns the ids that went.
async function discardStaged({ run }, orgId, importId, ids) {
  const gone = [];
  for (const p of parts(ids, 500)) {
    if (await run("DELETE FROM donors WHERE org_id = ? AND id = ANY(?::text[]) AND staged_import_id = ?", [orgId, p, importId]).then(() => true).catch(() => false)) { gone.push(...p); continue; }
    for (const id of p) {
      try { await run("DELETE FROM donors WHERE org_id = ? AND id = ? AND staged_import_id = ?", [orgId, id, importId]); gone.push(id); }
      catch (e) { console.error("[imports] undo kept a staged person another record holds:", id, e.code || e.message); }
    }
  }
  return gone;
}

// Back to the trash on the trash rows they came out of. rows: [{ id, record_id }]. Returns the people it moved.
const backToTrash = async (x, orgId, rows) => (await x(`UPDATE donors d SET deleted_at = r.created_at FROM deleted_records r
    WHERE d.org_id = ? AND r.org_id = d.org_id AND r.id = ANY(?::text[]) AND d.id = r.record_id AND d.deleted_at IS NULL RETURNING d.id`, [orgId, rows.map(r => r.id)])).map(d => d.id);
async function reopenTrashRows(x, orgId, patches) {
  for (const p of parts(patches, 500)) await x(`UPDATE deleted_records d SET restored_at = NULL, row_data = (d.row_data - '__bringBack' - '__links') || (v.x -> 'patch')
      FROM jsonb_array_elements(?::jsonb) AS v(x) WHERE d.org_id = ? AND d.id = v.x ->> 'id'`, [JSON.stringify(p), orgId]);
}

module.exports = { discardStaged, backToTrash, reopenTrashRows, sizeOf, flagsOff, tagsOff, householdsOff, sustainersOff, peopleBack, customValuesBack };
