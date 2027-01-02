// server/dataHealth/nameFixUndo.js · FIX-179. UNDO TAKES BACK WHAT THE FIX PUT IN, AND NOTHING ADDED SINCE.
//
// The one Undo for Data health's name fixes (name_fixes): a couple made into two people, a name cleaned of a note, a name put in
// ordinary letters. It used to write the old name back and delete the second person without looking at what happened in between:
// a gift on one second person failed the whole batch, hours and a do not contact went with them, and somebody erased since got
// their name back. Now each record is held and looked at first, inside the save. One where anything was added or changed stays as
// it is; the others in the batch are undone. Never a half-undone couple.
//
//   what leaves a fix alone     the record is in the Trash or erased, or has another name than the fix gave it. For a couple, also:
//     the first person          their spouse's name or household was changed; marked deceased, since the living one would go; or
//                               somebody was merged into them, since that merge's own Undo puts back a copy from before this one
//     the second person         in the Trash, erased or gone; somebody was merged into them; any row in MERGE_REFS (the merge's
//                               complete list, a change to their own record included); or a mark or a detail that isn't the first's.
//                               That is both a no set on them and one since taken off the first: back as one record, either is lost.
//                               Taken off them, too: the client mark and "mail came back" (SILENT), which no history row says
//     the household it made     renamed, holds somebody or something else, or is named in the copy a merge since would put back
//   what isn't a change         a do not email the split itself gave the second person, from an unsubscribe by link that marked
//                               nobody (coupleSplit.js): the first never had it, and nobody took it off them
//   what doesn't                anything else about the first person. It is theirs, and stays with the record
"use strict";
const { queryTx, runTx } = require("../../db");
const { rowsAbout } = require("../donors/mergeMoves");

// Steward writes these by itself about anybody on file, so they say nothing about what a person did. The first six are in
// MERGE_REFS; they go with the second person.
const BY_ITSELF = {
  email_said_no: "what the couple's record had said, kept on the second person too (FIX-123). One they said since comes with an address of their own, which counts",
  donor_scores: "the after-change step scores everybody",
  donor_rhythm: "the after-change step works out everybody's giving rhythm",
  person_signals: "what Steward noticed; the thing noticed (a gift, a note) counts on its own",
  group_sweep_seen: "a smart group's own memory of who its rule has let in",
  group_crossings: "the line that says a rule let them in. A group a person put them in is group_members, and counts",
  donor_drift: "a stored answer, worked out again when asked",
  donor_gift_summary: "a stored total of gifts, kept by the gifts table",
};
// The columns of the second person that aren't compared: who they are and where they live (a change to those is in
// person_changes), and what Steward works out.
const NOT_COMPARED = new Set(["id", "org_id", "name", "spouse_name", "household_id", "kind", "stage", "status", "person_types", "address", "address2", "city", "state", "zip", "country", "county",
  "created_at", "updated_at", "created_by", "created_by_name", "latitude", "longitude", "geocoded_at", "geocode_status", "geocode_provider", "geocode_key",
  "total_giving", "gift_count", "first_gift_date", "last_gift_date", "last_gift_amount", "suggested_stage", "score_confidence", "score_last_updated", "score_rationale"]);
const NOTHING = new Set(["null", "false", "0", '""', "[]", "{}", '"[]"', '"{}"']);
// The marks person_changes doesn't keep: which of these couples' first person was given it after the fix.
const SILENT = {
  is_client: `SELECT n.id FROM name_fixes n WHERE n.org_id=? AND n.id = ANY(?) AND (EXISTS (SELECT 1 FROM fin_audit_log l WHERE l.org_id = n.org_id AND l.entity_id = n.donor_id AND l.created_at > n.created_at AND l.action = 'marked as a client')
      OR EXISTS (SELECT 1 FROM client_marks c WHERE c.org_id = n.org_id AND c.created_at > n.created_at AND jsonb_exists(c.donor_ids::jsonb, n.donor_id)))`,
  address_unmailable: "SELECT n.id FROM name_fixes n JOIN donors d ON d.id = n.donor_id AND d.org_id = n.org_id WHERE n.org_id=? AND n.id = ANY(?) AND d.address_unmailable_at > n.created_at",
};
const OF_A_HOUSEHOLD = ["tasks", "receipts", "memberships", "portfolio_members"];   // the rows that can name a household

// Everything the decision reads, for the whole batch, with every record in it held.
async function look(client, orgId, fixes, { refs, refMatch }) {
  const q = (s, a) => queryTx(client, s, a), ids = [...new Set(fixes.flatMap(f => [f.donor_id, f.created_donor_id]).filter(Boolean))];
  const people = new Map((await q("SELECT id, to_jsonb(d.*) AS j FROM donors d WHERE org_id=? AND id = ANY(?) ORDER BY id FOR UPDATE", [orgId, ids])).map(r => [r.id, r.j]));
  const erased = new Set((await q("SELECT person_id FROM erasure_records WHERE org_id=? AND person_id = ANY(?)", [orgId, ids])).map(r => r.person_id));
  for (const [id, d] of people) if (d.erased_at) erased.add(id);
  const couples = fixes.filter(f => f.kind === "comma_couple"), seconds = couples.map(f => f.created_donor_id).filter(Boolean), homes = couples.map(f => f.created_household_id).filter(Boolean);
  const added = seconds.length ? await rowsAbout(q, orgId, seconds, refs.filter(([t]) => !(t in BY_ITSELF)), refMatch) : new Set();
  const of = couples.map(f => f.id), fixIds = async (s) => new Set(of.length ? (await q(s, [orgId, of])).map(r => r.id) : []);
  const merged = await fixIds(`SELECT n.id FROM name_fixes n WHERE n.org_id=? AND n.id = ANY(?) AND EXISTS (SELECT 1 FROM donor_merges m WHERE m.org_id = n.org_id AND m.undone_at IS NULL AND (m.kept_id = n.created_donor_id
      OR (m.created_at > n.created_at AND (m.kept_id = n.donor_id OR n.created_household_id IN (m.kept_before ->> 'household_id', m.merged_before ->> 'household_id')))))`);
  const tookOff = await fixIds(`SELECT n.id FROM name_fixes n WHERE n.org_id=? AND n.id = ANY(?) AND EXISTS (SELECT 1 FROM person_changes p WHERE p.org_id = n.org_id AND p.donor_id = n.donor_id
      AND p.created_at > n.created_at AND p.before ->> 'do_not_email' = 'true')`);
  const givenSince = {}; for (const c of Object.keys(SILENT)) givenSince[c] = await fixIds(SILENT[c]);
  // The first person's name or spouse, changed after the fix's own change of them.
  const renamed = await fixIds(`SELECT n.id FROM name_fixes n WHERE n.org_id=? AND n.id = ANY(?) AND EXISTS (SELECT 1 FROM person_changes p WHERE p.org_id = n.org_id AND p.donor_id = n.donor_id
      AND p.created_at > n.created_at AND jsonb_exists_any(p.after, ARRAY['name','spouse_name']) AND NOT (COALESCE(p.before ->> 'name', '') = n.before_name AND COALESCE(p.after ->> 'name', '') = n.after_name))`);
  const lived = new Map();   // household -> who is in it
  if (homes.length) for (const r of await q("SELECT id, household_id FROM donors WHERE org_id=? AND household_id = ANY(?)", [orgId, homes])) lived.set(r.household_id, [...(lived.get(r.household_id) || []), r.id]);
  const used = new Set(homes.length ? (await q([`SELECT id AS h FROM households WHERE org_id=? AND id = ANY(?) AND edited_at IS NOT NULL`,
    ...OF_A_HOUSEHOLD.map(t => `SELECT household_id AS h FROM ${t} WHERE org_id=? AND household_id = ANY(?)`)].join(" UNION "), [null, ...OF_A_HOUSEHOLD].flatMap(() => [orgId, homes]))).map(r => r.h) : []);
  return { people, erased, added, merged, tookOff, givenSince, renamed, lived, used };
}

// Has anything been added or changed since this fix?
function changedSince(f, { people, added, merged, tookOff, givenSince, renamed, lived, used }) {
  const a = people.get(f.donor_id), on = d => !!d && !d.deleted_at && !d.erased_at;
  if (!on(a) || a.name !== f.after_name) return true;
  if (f.kind !== "comma_couple") return false;
  const home = f.created_household_id || f.before_household_id;
  if (a.deceased || merged.has(f.id) || renamed.has(f.id) || (a.household_id || null) !== (home || null)) return true;
  if (f.created_household_id && (used.has(home) || (lived.get(home) || []).some(id => id !== a.id && id !== f.created_donor_id))) return true;
  if (!f.created_donor_id) return false;
  const b = people.get(f.created_donor_id);
  if (!on(b) || added.has(b.id) || b.household_id !== a.household_id) return true;
  if (Object.keys(SILENT).some(c => a[c] && !b[c] && !givenSince[c].has(f.id))) return true;
  const fromTheSplit = c => c === "do_not_email" && !a[c] && !tookOff.has(f.id);
  return Object.keys(b).some(c => { const v = JSON.stringify(b[c]); return !NOT_COMPARED.has(c) && !fromTheSplit(c) && !NOTHING.has(v) && v !== JSON.stringify(a[c]); });
}

// The Notes without what the fix added. What somebody typed since stays, on the same line too.
async function notesBack(f, notes) {
  const { nameAndNotes } = await import("../../shared/nearNames.js"), said = nameAndNotes(f.before_name).notes || [];
  if (!said.length) return notes;
  const line = `From the name "${f.before_name}": ${said.join("; ")}`, was = String(f.before_notes || "").trim(), now = String(notes || "");
  if (now === (was ? `${was}\n${line}` : line)) return f.before_notes;
  const at = now.indexOf(line);
  if (at < 0) return notes;
  const before = now.slice(0, at), after = now.slice(at + line.length);
  return (after.startsWith("\n") ? before.replace(/\n$/, "") + (before ? after : after.slice(1)) : before + after.replace(/^ +/, "")).replace(/\n$/, "") || null;
}

async function putBack(client, orgId, f, a) {
  if (f.kind === "name_notes") return runTx(client, "UPDATE donors SET name=?, notes=?, updated_at=NOW() WHERE id=? AND org_id=?", [f.before_name, await notesBack(f, a.notes), f.donor_id, orgId]);
  if (f.kind === "name_case") return runTx(client, "UPDATE donors SET name=?, updated_at=NOW() WHERE id=? AND org_id=?", [f.before_name, f.donor_id, orgId]);   // DATA-1: only the name was written
  await runTx(client, "UPDATE donors SET name=?, spouse_name=?, household_id=?, updated_at=NOW() WHERE id=? AND org_id=?", [f.before_name, f.before_spouse_name, f.before_household_id, f.donor_id, orgId]);
  if (f.created_donor_id) {
    for (const t of Object.keys(BY_ITSELF)) await runTx(client, `DELETE FROM ${t} WHERE org_id=? AND ${t === "person_signals" ? "person_id" : "donor_id"}=?`, [orgId, f.created_donor_id]);
    await runTx(client, "DELETE FROM donors WHERE id=? AND org_id=?", [f.created_donor_id, orgId]);
  }
  if (f.created_household_id) await runTx(client, "DELETE FROM households WHERE id=? AND org_id=?", [f.created_household_id, orgId]);
}

// The line Data health shows. `left` is the names as they were before the fix, or null for one that names somebody erased.
function words(undone, left) {
  const back = `${undone.toLocaleString("en-US")} ${undone === 1 ? "name is back as it was" : "names are back as they were"}.`;
  if (!left.length) return `Undone. ${back}`;
  const more = left.length - 3, who = left.slice(0, 3).map(n => n || "an erased record").join("; ") + (more > 0 ? `; and ${more.toLocaleString("en-US")} more` : "");
  const why = `because something was added or changed since: ${who}.`;
  return undone ? `Undone. ${back} ${left.length === 1 ? "Left as it is now" : "Left as they are now"}, ${why}` : `Nothing was undone, ${why}`;
}

// Inside the save. Null when there is nothing to undo; else how many went back, whose, how many were left, and the line.
async function undo(client, orgId, batchId, kinds, merge) {
  const fixes = await queryTx(client, "SELECT * FROM name_fixes WHERE org_id=? AND batch_id=? AND kind = ANY(?) AND undone_at IS NULL ORDER BY id FOR UPDATE", [orgId, batchId, kinds]);
  if (!fixes.length) return null;
  const seen = await look(client, orgId, fixes, merge), donorIds = [], left = [];
  for (const f of fixes) {
    if (changedSince(f, seen)) { left.push([f.donor_id, f.created_donor_id].some(id => seen.erased.has(id)) ? null : f.before_name); continue; }
    await putBack(client, orgId, f, seen.people.get(f.donor_id));
    await runTx(client, "UPDATE name_fixes SET undone_at=NOW() WHERE id=? AND org_id=?", [f.id, orgId]);
    donorIds.push(f.donor_id);
  }
  return { undone: donorIds.length, left: left.length, donorIds, sentence: words(donorIds.length, left) };
}

module.exports = { undo, BY_ITSELF };
