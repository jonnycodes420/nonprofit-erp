// server/dataHealth/mergeUndoCopies.js · FIX-275. THE COPIES OF A MERGE MADE BEFORE `kept_after`, MADE READY FOR ITS UNDO.
//
// A merge from before this build kept no copy of the record as the merge left it. It is worked out: today's record, with each change
// somebody made since (the person's History, person_changes) taken back off it. A fact History doesn't keep (a household, a photo) is the
// merge's when the other person had the same one, else somebody's since.
// And an earlier merge undone the old way, while this one stood, left what it had brought in this one's copy: that comes out of it.
"use strict";
const K = require("./mergeUndoKeeps"), { blank, same, parse, only } = K;

// What History says somebody changed on the kept person since: not a merge's own write, nor an Undo's.
const EDITS = `SELECT p.before FROM person_changes p LEFT JOIN fin_audit_log l ON l.id = p.audit_id AND l.org_id = p.org_id
   WHERE p.org_id = ? AND p.donor_id = ? AND p.created_at > ? AND p.created_at < NOW()
     AND COALESCE(l.request_path, '') NOT LIKE '%merge%' AND COALESCE(l.request_path, '') NOT LIKE '%split-to-household%'
     AND NOT (l.id IS NULL AND EXISTS (SELECT 1 FROM donor_merges x WHERE x.org_id = p.org_id AND x.kept_id = p.donor_id AND p.created_at BETWEEN x.created_at AND x.created_at + INTERVAL '5 seconds'))
   ORDER BY p.created_at DESC`;
const CUT = { notes: 500, about_them: 500, deceased_note: 500, funder_notes: 500 };   // History keeps the start of a long text

async function ready(queryTx, client, orgId, m, asOf = null) {
  if (m.kept_after) return;
  const firsts = await queryTx(client, "SELECT kept_before, merged_before FROM donor_merges WHERE org_id = ? AND kept_id = ? AND id <> ? AND undone_at > ? AND created_at < ? ORDER BY created_at DESC",
    [orgId, m.kept_id, m.id, m.created_at, m.created_at]);
  for (const f of firsts) m.kept_before = without(m.kept_before, f);
  const now = asOf || (await queryTx(client, "SELECT to_jsonb(d.*) AS j FROM donors d WHERE id = ? AND org_id = ?", [m.kept_id, orgId]))[0].j;
  const after = { ...now }, b = m.kept_before, o = m.merged_before, told = new Set();
  for (const r of await queryTx(client, EDITS, [orgId, m.kept_id, m.created_at])) for (const [c, v] of Object.entries(r.before || {})) {
    told.add(c);
    const whole = CUT[c] && typeof v === "string" && v.length >= CUT[c] ? [b[c], o[c]].find(x => typeof x === "string" && x.startsWith(v)) : null;
    after[c] = whole || v;
  }
  for (const cols of [...K.ONE, K.IMPORTED]) {
    if (cols.some(c => told.has(c))) { const from = cols.filter(c => told.has(c)).every(c => same(after[c], o[c])) ? o : b; for (const c of cols) if (!told.has(c)) after[c] = from[c] ?? null; }
    else if (cols !== K.IMPORTED && cols.every(c => !KEPT_IN_HISTORY.has(c)) && !cols.every(c => same(now[c], b[c])) && !cols.every(c => same(now[c], o[c]) || blank(now[c]))) Object.assign(after, only(b, cols));
  }
  m.kept_after = after;
}
// Somebody has just come back from a merge, maybe with an edit that was made while they were in it. The older merges into them are worked
// out now, from how they were when they went: History lists that edit as the Undo's own, and couldn't say later that somebody made it.
// Newest first: what an older one left is what the next one found.
async function readyUnder(queryTx, client, orgId, m) {
  let asOf = m.merged_before;
  for (const x of await queryTx(client, "SELECT * FROM donor_merges WHERE org_id = ? AND kept_id = ? AND undone_at IS NULL ORDER BY created_at DESC, id DESC FOR UPDATE", [orgId, m.merged_id])) {
    if (!x.kept_after) {
      await ready(queryTx, client, orgId, x, asOf);
      await queryTx(client, "UPDATE donor_merges SET kept_before = ?::jsonb, kept_after = ?::jsonb WHERE id = ? AND org_id = ?", [JSON.stringify(x.kept_before), JSON.stringify(x.kept_after), x.id, orgId]);
    }
    asOf = x.kept_before;
  }
}
const KEPT_IN_HISTORY = new Set(["name", "middle_name", "suffix", "salutation", "spouse_name", "contact_name", "employer", "about_them", "notes", "stage", "status", "donor_type", "assigned_to_name", "birth_month", "birth_day", "birth_year",
  "planned_giving", "board_member", "in_pipeline", "funder_type", "funder_ein", "funder_interests", "funder_cycle", "funder_notes", "wealth_rating"]);

// This merge's copy of the kept person, without what `first` (made before it, undone after it) had brought from its other person.
function without(copy, first) {
  const out = { ...copy }, b = first.kept_before, o = first.merged_before;
  const came = c => !blank(copy[c]) && same(copy[c], o[c]) && !same(copy[c], b[c]);
  for (const cols of [...K.ONE, K.DEATH, K.ADDRESS]) if (cols.some(came) && cols.every(c => came(c) || blank(copy[c]) || same(copy[c], b[c]))) Object.assign(out, only(b, cols), cols === K.ADDRESS ? only(b, K.PLACE) : {});
  for (const { slots, mark } of K.SLOTS) {
    const hers = slots.map(c => o[c]).filter(v => !blank(v));
    if (slots.some(c => hers.includes(copy[c]) && !slots.some(x => b[x] === copy[c]))) Object.assign(out, only(b, [...slots, ...mark]));
  }
  if (o.imported_total != null) Object.assign(out, only(b, K.IMPORTED));
  for (const c of [...require("./mergeMarks").OR_FLAGS, "auto_email_never"]) if (copy[c] && o[c] && !b[c]) out[c] = b[c] ?? false;
  if (!out.auto_email_never && copy.auto_email_never) Object.assign(out, only(b, K.AUTO));
  for (const c of K.LISTS) { const l = d => { const v = parse(d[c]); return Array.isArray(v) ? v : []; }, keep = l(copy).filter(x => l(b).includes(x) || !l(o).includes(x)); out[c] = typeof copy[c] === "string" ? JSON.stringify(keep) : keep; }
  for (const c of K.KEYED) {
    const x = parse(copy[c]), y = parse(o[c]) || {}, z = parse(b[c]) || {};
    if (!x || Array.isArray(x)) continue;
    const keep = Object.fromEntries(Object.entries(x).filter(([k, v]) => k in z || !same(y[k], v)));
    out[c] = Object.keys(keep).length || b[c] != null ? keep : null;
  }
  for (const c of K.WORKED_OUT) if (came(c)) out[c] = b[c] ?? null;
  return out;
}

module.exports = { ready, readyUnder, without };
