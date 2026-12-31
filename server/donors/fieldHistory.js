// server/donors/fieldHistory.js · DATA-1 item 4. EACH FIELD ON THE PROFILE SHOWS ITS HISTORY.
//
//   GET /donors/:id/field-history?field=email
//
// No new store: every line is a row of the audit trail (fin_audit_log, written
// only by middleware/auditTrail.js) about this person whose before and after
// touch the field, newest first, with who, when and where it came from: typed
// on the record, an import (by its file's name), a merge, Data health, Atlas.
//
// The trail keeps no copy of a person's name, email, phone or address (FIX-12: it is kept for seven years and can't be
// edited, so an erased donor's details must not be in it). Those values come from person_changes (FIX-71,
// personChanges.js), which an erasure deletes; a change from before that table says who and when, without the values.
// An address's also come from the address history Data health and NCOA keep (donor_address_history).
"use strict";
const express = require("express");
const auditMw = require("../../middleware/auditTrail");

const routers = { r1: express.Router() };
const MARK = "[person]";
// the columns the trail writes as "[person]" on a person's row (middleware/auditTrail.js PERSON_FIELD_RE, and the name)
const SCRUBBED = /^(name|email|email2|phone|mobile|address|address2|zip|spouse_name)$/;
// The fields the profile offers History on, and the columns each one is.
const FIELDS = {
  name: { label: "Name", cols: ["name"] },
  email: { label: "Email", cols: ["email"] },
  email2: { label: "Second email", cols: ["email2"] },
  phone: { label: "Phone", cols: ["phone"] },
  mobile: { label: "Mobile", cols: ["mobile"] },
  address: { label: "Address", cols: ["address", "address2", "city", "state", "zip", "country"] },
  employer: { label: "Employer", cols: ["employer"] },
  about_them: { label: "About them", cols: ["about_them"] },
  spouse_name: { label: "Spouse or partner", cols: ["spouse_name"] },   // FIX-316
};
const PC = require("./personChanges");   // FIX-71
const partOf = (o, cols) => cols.filter(c => !blank(o[c])).map(c => String(o[c])).join(", ");   // the parts of the address that changed
const blank = v => v == null || String(v).trim() === "";
const shown = (v) => (blank(v) ? "" : String(v));
const joinAddr = o => o ? [o.address, o.address2, [o.city, [o.state, o.zip].filter(x => !blank(x)).join(" ")].filter(x => !blank(x)).join(", ")].filter(x => !blank(x)).join(", ") : "";

// Where a change came from, read off the row's own path and actor.
function sourceOf(r, importNames) {
  const p = String(r.request_path || "");
  const imp = require("./personChanges").importIdOf(r);
  if (r.actor_kind === "agent") return { kind: "atlas", words: "Atlas, approved by a person" };
  if (/\/data-health\/(merge|bulk-merge)/.test(p) || r.action === "merged") return { kind: "merge", words: "A merge" };
  if (/\/data-health\//.test(p)) return { kind: "data_health", words: "Data health" };
  if (/import/i.test(p)) return { kind: "import", words: imp && importNames.get(imp) ? `The import ${importNames.get(imp)}` : "An import" };
  if (r.actor_kind === "donor") return { kind: "portal", words: "The donor, through the portal" };
  if (r.actor_kind === "system" || String(r.user_id || "").startsWith("system:")) return { kind: "system", words: "Steward" };
  return { kind: "typed", words: "Typed on the record" };
}

function mount(ctx) {
  const { query, requireAuth, wrap } = ctx;
  routers.r1.get("/donors/:id/field-history", requireAuth, wrap(async (req, res) => {
    const orgId = req.user.orgId, id = req.params.id;
    const field = String(req.query.field || "");
    const F = FIELDS[field];
    if (!F) return res.status(400).json({ error: "bad_field", sentence: "History is kept for name, email, phone, mobile, address, employer, About them, and spouse or partner." });
    const [d] = await query(`SELECT id, created_at, created_import_id, ${[...new Set(Object.values(FIELDS).flatMap(f => f.cols))].join(", ")}
                               FROM donors WHERE id = ? AND org_id = ? AND erased_at IS NULL`, [id, orgId]);
    if (!d) return res.status(404).json({ error: "Donor not found" });
    // every row about this person: their record (entity_id), and a merge into them
    const raw = await query(
      `SELECT id, created_at, user_id, user_name, actor_kind, action, entity_type, entity_id, request_method, request_path, summary, changes, before_fields, after_fields
         FROM fin_audit_log
        WHERE org_id = ? AND (status_code IS NULL OR status_code < 400)
          AND (entity_id = ? OR changes->'record'->>'donor_id' = ?)
        ORDER BY created_at DESC, id DESC LIMIT 500`, [orgId, id, id]);
    const rows = await auditMw.resolveAuditNames(raw, orgId);
    const impIds = [...new Set([d.created_import_id, ...rows.map(require("./personChanges").importIdOf)].filter(Boolean))];
    const importNames = new Map((impIds.length ? await query("SELECT id, name FROM imports WHERE org_id = ? AND id = ANY(?)", [orgId, impIds]) : []).map(i => [i.id, i.name]));
    const kept = !F.cols.some(c => SCRUBBED.test(c));
    const lines = [];
    for (const r of rows) {
      const b = (r.changes && r.changes.before) || r.before_fields || {};
      const a = (r.changes && r.changes.after) || r.after_fields || {};
      const isCreate = r.action === "created" || (r.request_method === "POST" && !r.before_fields && r.entity_id === id && r.action !== "merged");
      // the trail's diff names only the columns that changed, even where it keeps no value ("[person]" both sides)
      const diff = r.changes && (r.changes.before || r.changes.after);
      const touched = isCreate ? [] : F.cols.filter(c => diff ? (c in (r.changes.after || {}) || c in (r.changes.before || {})) : JSON.stringify(a[c] ?? null) !== JSON.stringify(b[c] ?? null));
      const merged = r.action === "merged" && (r.changes && r.changes.record && r.changes.record.donor_id === id || r.entity_id === id);
      if (!touched.length && !merged && !isCreate) continue;
      if (isCreate && !F.cols.some(c => c !== "country" && !blank(a[c]))) continue;   // added without this field: nothing to say
      const from = sourceOf(r, importNames);
      const val = o => (F.cols.length > 1 ? (F.cols.some(c => o[c] === MARK) ? MARK : joinAddr(o)) : shown(o[F.cols[0]]));
      const oldV = isCreate ? "" : val(b), newV = val(a);
      const hidden = oldV === MARK || newV === MARK;
      lines.push({ id: r.id, at: r.created_at, who: r.user_name || (from.kind === "system" ? "Steward" : "Someone"),
        from: from.words, fromKind: from.kind,
        what: isCreate ? "Added" : merged && !touched.length ? "A record was merged in; the kept values may have changed" : "Changed",
        old: hidden ? null : oldV, new: hidden ? null : newV, valuesKept: !hidden });
    }
    // FIX-71 item 6: the values, from person_changes. The line of the same request takes them; a change with no line about
    // this person (an import, a merge, a job) is a line of its own.
    const changes = (await PC.changesOf(query, orgId, id)).filter(c => F.cols.some(col => col in c.after));
    const doors = await PC.doorsOf(query, orgId, changes, new Set());
    const doorImports = await PC.importNamesOf(query, orgId, [...doors.values()]);
    for (const c of changes) {
      const line = c.audit_id && lines.find(l => l.id === c.audit_id);
      const v = { old: F.cols.length > 1 ? partOf(c.before, F.cols) : shown(c.before[F.cols[0]]), new: F.cols.length > 1 ? partOf(c.after, F.cols) : shown(c.after[F.cols[0]]), valuesKept: true };
      if (line) { Object.assign(line, v); continue; }
      const from = doors.has(c.audit_id) ? sourceOf(doors.get(c.audit_id), doorImports) : { kind: "system", words: "Steward" };
      lines.push({ id: c.id, at: c.created_at, who: c.created_by_name, from: from.words, fromKind: from.kind, what: "Changed", ...v });
    }
    lines.sort((x, y) => new Date(y.at) - new Date(x.at));
    // an address's values, from the address history Data health and NCOA keep
    if (field === "address") {
      const ah = await query(`SELECT id, source, before, after, created_by_name, created_at FROM donor_address_history WHERE org_id = ? AND donor_id = ? ORDER BY created_at DESC`, [orgId, id]);
      const SRC = { tidy: "Data health (address tidied)", edit: "Data health", ncoa: "A change-of-address file", ncoa_unmailable: "A change-of-address file" };
      for (const h of ah) {
        // the audit line for the same change, a second or two apart, takes the values
        const twin = lines.find(l => Math.abs(new Date(l.at) - new Date(h.created_at)) < 5000);
        const v = { old: joinAddr(h.before), new: joinAddr(h.after), valuesKept: true };
        if (twin) Object.assign(twin, v);
        else lines.push({ id: h.id, at: h.created_at, who: h.created_by_name || "Someone", from: SRC[h.source] || "Data health", fromKind: "data_health", what: "Changed", ...v });
      }
      lines.sort((x, y) => new Date(y.at) - new Date(x.at));
    }
    // the record's first line when the trail has none for it (a person an import made has no row of their own)
    if (!lines.some(l => l.what === "Added") && d.created_import_id) {
      lines.push({ id: `created:${d.id}`, at: d.created_at, who: "Steward", from: importNames.get(d.created_import_id) ? `The import ${importNames.get(d.created_import_id)}` : "An import",
        fromKind: "import", what: "Added", old: null, new: null, valuesKept: false });
    }
    const current = F.cols.length > 1 ? joinAddr(d) : shown(d[F.cols[0]]);
    res.json({ field, label: F.label, current, rows: lines,
      note: kept || lines.every(l => l.valuesKept || l.what === "Added") ? null : `Changes made before December 19, 2026 say who and when, without the old ${F.label.toLowerCase()}: Steward didn't keep it then.` });
  }));
}

module.exports = { routers, mount, FIELDS, sourceOf };
