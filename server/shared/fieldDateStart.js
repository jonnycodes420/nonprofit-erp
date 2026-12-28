// server/shared/fieldDateStart.js · FIX-116. ONE PERSON, AT THE MOMENT A JOURNEY
// THAT STARTS FROM A DATE SHE KEEPS WOULD START THEM.
//
// journeyStart.js asks this whichever door the start came through, so the value
// read is the one on the person now, never the one a sweep read a minute ago.
"use strict";

// The field a journey names, whoever's it is: { id, key, label, archived_at } or null.
// Only this organization's, only a person's, only a date.
async function fieldOf(query, orgId, fieldId) {
  if (!fieldId) return null;
  const [f] = await query(`SELECT id, key, label, archived_at FROM custom_field_defs
                            WHERE id=? AND org_id=? AND entity='donor' AND type='date'`, [String(fieldId), orgId]);
  return f || null;
}

// { eventKey, fieldDate, importId } to start with, or { reason }. Puts the
// person's own value on `donor.field_date_value`, where journeyAnchor reads it.
async function forStart(query, orgId, template, donor, today, byHand) {
  const FD = await import("../../shared/fieldDate.js");
  const s = FD.fieldDateSettings(template.trigger_filters);
  const f = await fieldOf(query, orgId, s.fieldId);
  if (!f || f.archived_at) return { reason: "no_field_date" };
  donor.field_date_value = (donor.custom_fields || {})[f.key];
  const w = FD.dateWindow(donor.field_date_value, s, today);
  const no = FD.byHandReason(w);
  if (no) return { reason: no };
  if (!byHand && w.state !== "due") return { reason: "field_date_ahead" };
  // Once for a date, however the journey's settings have been changed since.
  const [held] = await query(
    `SELECT 1 FROM cultivation_plans WHERE org_id=? AND donor_id=? AND template_id=? AND trigger_event NOT LIKE '%:moved:%'
        AND field_date->>'fieldId'=? AND field_date->>'date'=? LIMIT 1`, [orgId, donor.id, template.id, f.id, w.day]);
  if (held && !byHand) return { reason: "already_enrolled_for_event" };
  return {
    // Somebody choosing to start them again for a date already used is allowed, and holds nothing.
    eventKey: held ? null : w.eventKey,
    fieldDate: { fieldId: f.id, value: w.value, date: w.day, every: s.every },
    // The import that added them, so undoing that import takes the reminder too.
    importId: byHand ? null : donor.created_import_id || null,
  };
}

// The last day a step is any use, for "once": one meant for before the date
// stays before it, one meant for the date itself stays on it, whatever other
// journeys need room for. null: this step may move as any other does.
function latestDay(fd, step) {
  if (!fd || fd.every !== "once" || !fd.date) return null;
  const meant = String(step.moved_from || step.due_date || "").slice(0, 10);
  if (!meant || meant > fd.date) return null;
  return meant < fd.date ? require("../../shared/numbers/orgTime").addDays(fd.date, -1) : fd.date;
}

// Puts each person's own value where journeyAnchor reads it, for the previews
// that ask about several journeys or people at once, and returns
// noDate(template, person) -> the reason a start by hand is refused, or null.
// `people` carry custom_fields.
async function putValues(query, orgId, templates, people, today) {
  const mine = (templates || []).filter(t => t && t.trigger_key === "field_date");
  if (!mine.length) return () => null;
  const JR = await import("../../shared/journeyStartRule.js");
  const defs = await query(`SELECT id, key FROM custom_field_defs WHERE org_id=? AND entity='donor' AND type='date' AND archived_at IS NULL`, [orgId]);
  const keyOf = new Map(defs.map(d => [d.id, d.key]));
  const valueFor = (t, p) => ((p && p.custom_fields) || {})[keyOf.get((t.trigger_filters || {}).fieldId)];
  if (mine.length === 1) for (const p of people || []) p.field_date_value = valueFor(mine[0], p);
  return (t, p) => (t.trigger_key === "field_date" ? JR.noDateReason(t, { field_date_value: valueFor(t, p) }, today) : null);
}

module.exports = { fieldOf, forStart, latestDay, putValues };
