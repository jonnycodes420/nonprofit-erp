// server/donors/personChanges.js · FIX-71 item 6. WHAT CHANGED ON A PERSON, FROM WHAT TO WHAT.
//
// The audit log says who changed a person and when, and "[person]" for the value (FIX-12: it is kept seven years and
// can't be edited). The values are in person_changes, which the database writes for every door and an erasure deletes.
// History (GET /donors/:id/history) and a field's own history (GET /donors/:id/field-history) read both through here:
// an audit line about this person takes its values from the change the same request made, and a change whose request
// wrote no line about them (an import, a merge, a job) is a line of its own.
"use strict";
const MARK = "[person]";
const NOT_KEPT = "a value Steward didn't keep";   // a change from before this build, or an erased person's
const LIMIT = 400;

const WORDS = {
  name: "name", middle_name: "middle name", suffix: "suffix", salutation: "salutation", spouse_name: "spouse's name", contact_name: "contact's name",
  email: "email", email2: "second email", phone: "phone", mobile: "mobile", address: "address", address2: "address line 2", city: "city", state: "state",
  zip: "ZIP", country: "country", employer: "employer", about_them: "About them", notes: "notes", tags: "tags", stage: "stage", status: "status",
  donor_type: "donor type", person_types: "kinds of person", custom_fields: "custom fields", assigned_to_name: "owner", birth_month: "birth month",
  birth_day: "birth day", birth_year: "birth year", deceased: "deceased", deceased_date: "date of death", deceased_note: "note on the death",
  do_not_contact: "do not contact", do_not_solicit: "do not solicit", do_not_mail: "do not mail", do_not_email: "do not email", do_not_call: "do not call",
  planned_giving: "planned giving", board_member: "board member", in_pipeline: "in the pipeline", funder_type: "funder type", funder_ein: "funder EIN",
  funder_interests: "funder interests", funder_cycle: "funder cycle", funder_notes: "funder notes", capacity_tier: "giving capacity", wealth_rating: "wealth rating",
};
const wordOf = k => WORDS[k] || String(k).replace(/_/g, " ");
const parsed = v => { if (typeof v !== "string" || !/^\s*[[{]/.test(v)) return v; try { return JSON.parse(v); } catch { return v; } };
// A value as a person reads it: a list by its names, a yes or no, the words as typed.
function plain(v) {
  const x = parsed(v);
  if (x === MARK) return NOT_KEPT;
  if (x === true || x === false) return x ? "yes" : "no";
  if (Array.isArray(x)) return x.length ? x.map(i => (i && typeof i === "object" ? i.name || i.label || "an item" : String(i))).join(", ") : "nothing";
  if (x && typeof x === "object") { const n = Object.keys(x).length; return n ? `${n} ${n === 1 ? "field" : "fields"} filled in` : "nothing"; }
  return x == null || String(x).trim() === "" ? "nothing" : String(x);
}
const clip = s => (s.length > 60 ? s.slice(0, 59).replace(/\s+\S*$/, "") + "…" : s);
const quoted = v => { const s = plain(v); return s === "nothing" || s === NOT_KEPT || s === "yes" || s === "no" || /fields? filled in$/.test(s) ? s : `"${clip(s)}"`; };

// custom fields change by their own names, never as one object.
function spread(before, after, defs) {
  const b = { ...before }, a = { ...after };
  if (!("custom_fields" in a) && !("custom_fields" in b)) return { before: b, after: a };
  const cb = parsed(b.custom_fields) || {}, ca = parsed(a.custom_fields) || {};
  delete b.custom_fields; delete a.custom_fields;
  for (const k of new Set([...Object.keys(cb), ...Object.keys(ca)])) {
    if (JSON.stringify(cb[k] ?? null) === JSON.stringify(ca[k] ?? null)) continue;
    const label = defs.get(k) || k.replace(/_/g, " ");
    b[label] = cb[k] ?? null; a[label] = ca[k] ?? null;
  }
  return { before: b, after: a };
}
// "Changed the phone from "555-0100" to "555-0199""; every field is listed, the first three in full.
function sentence(before, after) {
  const keys = Object.keys({ ...before, ...after });
  const said = keys.slice(0, 3).map(k => `${wordOf(k)} from ${quoted(before[k])} to ${quoted(after[k])}`);
  const more = keys.slice(3).map(wordOf);
  return `Changed the ${said.join("; the ")}${more.length ? `; and the ${more.length > 1 ? more.slice(0, -1).join(", ") + " and " + more[more.length - 1] : more[0]}` : ""}`;
}

// The changes to one person, newest first. One request's changes are one change: from the first value to the last.
async function changesOf(query, orgId, donorId) {
  const raw = await query(`SELECT id, before, after, audit_id, created_at, created_by, created_by_name FROM person_changes
     WHERE org_id = ? AND donor_id = ? ORDER BY created_at DESC, id DESC LIMIT ${LIMIT}`, [orgId, donorId]);
  const out = [], by = new Map();
  for (const c of raw) {
    const first = c.audit_id && by.get(c.audit_id);   // newest first, so `first` holds the later values
    if (first) { first.before = { ...first.before, ...c.before }; first.after = { ...c.after, ...first.after }; continue; }
    const one = { ...c, before: { ...c.before }, after: { ...c.after } };
    if (c.audit_id) by.set(c.audit_id, one);
    out.push(one);
  }
  for (const c of out) for (const k of Object.keys(c.after)) {   // changed and changed back in the same request: no change
    if (JSON.stringify(c.before[k] ?? null) === JSON.stringify(c.after[k] ?? null)) { delete c.before[k]; delete c.after[k]; }
  }
  return out.filter(c => Object.keys(c.after).length);
}

// The audit rows behind changes that wrote no line about this person, so a line can say "the import spring.csv".
async function doorsOf(query, orgId, changes, seen) {
  const ids = [...new Set(changes.map(c => c.audit_id).filter(id => id && !seen.has(id)))];
  if (!ids.length) return new Map();
  const rows = await query(`SELECT id, user_id, user_name, actor_kind, action, request_path, after_fields FROM fin_audit_log WHERE org_id = ? AND id = ANY(?)`, [orgId, ids]);
  return new Map(rows.map(r => [r.id, r]));
}

const ABOUT_PERSON = /^(donor|person|people|contact|organisation|organization|stage)$/i;
const isAbout = (r, donorId) => String(r.entity_id || "") === String(donorId) && r.action !== "created" && r.action !== "deleted" && ABOUT_PERSON.test(String(r.entity_type || ""));

// History's rows (already described, newest first) with every change's values in them.
async function intoHistory({ query, orgId, donorId, rows, limit = 200, sourceOf }) {
  const changes = await changesOf(query, orgId, donorId);
  const defs = new Map((changes.some(c => "custom_fields" in c.after) ? await query(`SELECT id, label, key FROM custom_field_defs WHERE org_id = ?`, [orgId]) : [])
    .flatMap(d => [[d.id, d.label], [d.key, d.label]]).filter(([k]) => k));
  const byAudit = new Map(changes.filter(c => c.audit_id).map(c => [c.audit_id, c]));
  const used = new Set();
  const out = rows.map(r => {
    const c = byAudit.get(r.id);
    if (!isAbout(r, donorId)) return r;
    if (c) {
      used.add(c.id);
      const v = spread(c.before, c.after, defs);
      return { ...r, action: "updated", before: v.before, after: v.after, description: r.summary && r.action !== "updated" ? `${r.description}. ${sentence(v.before, v.after)}` : sentence(v.before, v.after) };
    }
    // from before this build: the line stays, and says the value wasn't kept instead of showing a mark
    const un = o => (o && typeof o === "object" ? Object.fromEntries(Object.entries(o).map(([k, x]) => [k, x === MARK ? NOT_KEPT : x])) : o);
    return { ...r, before: un(r.before), after: un(r.after) };
  });
  const oldest = rows.length >= limit ? new Date(rows[rows.length - 1].created_at) : null;   // a page of History ends where its rows do
  const own = changes.filter(c => !used.has(c.id) && (!oldest || new Date(c.created_at) >= oldest));
  const doors = await doorsOf(query, orgId, own, new Set());
  const importNames = await importNamesOf(query, orgId, [...doors.values()]);
  for (const c of own) {
    const door = c.audit_id && doors.get(c.audit_id);
    const from = door ? sourceOf(door, importNames) : null;
    const v = spread(c.before, c.after, defs);
    const where = from && from.kind !== "typed" && from.kind !== "system" ? ` (${from.words})` : "";
    out.push({ id: c.id, created_at: c.created_at, user_id: c.created_by, user_name: c.created_by_name, actor_kind: door ? door.actor_kind : "system",
      action: "updated", entity_type: "person", entity_id: donorId, before: v.before, after: v.after, description: sentence(v.before, v.after) + where });
  }
  return out.sort((x, y) => new Date(y.created_at) - new Date(x.created_at)).slice(0, limit);
}

// The import a line came from: the run its own audit row names (a file written at once has no id in its path), or the path's.
const IMPORT_ID = /\/(?:sheet-)?imports?\/([A-Za-z0-9_-]+)/;
const importIdOf = r => { const a = parsed(r.after_fields); return (a && typeof a === "object" && a.importId) || (String(r.request_path || "").match(IMPORT_ID) || [])[1] || null; };
async function importNamesOf(query, orgId, rows) {
  const ids = [...new Set(rows.map(importIdOf).filter(Boolean))];
  return require("../core/bigJobs").fileNames(query, orgId, ids);
}

// FIX-319: of `ids`, those THIS import made and marked deceased, with nobody having said so since. An import writes its
// marks as it adds a person, so History has no row for those and one for every mark turned on after: by hand, by a later
// file or by a merge (FIX-104's rule). The profile's button leaves a time on the person too.
async function fileMarkedDeceased(query, orgId, importId, ids) {
  if (!ids.length) return [];
  return query(
    `SELECT d.id, d.name FROM donors d
      WHERE d.org_id = ? AND d.created_import_id = ? AND d.id = ANY(?::text[]) AND d.deleted_at IS NULL AND d.deceased IS TRUE AND d.deceased_marked_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM person_changes p WHERE p.org_id = d.org_id AND p.donor_id = d.id AND p.after ->> 'deceased' = 'true')
      ORDER BY d.name, d.id`, [orgId, importId, ids]);
}

module.exports = { fileMarkedDeceased, importIdOf, changesOf, intoHistory, doorsOf, importNamesOf, sentence, plain, wordOf, WORDS, NOT_KEPT, MARK };
