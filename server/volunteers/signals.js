// server/volunteers/signals.js · SIGNALS-1. HOURS SERVED, AS SIGNALS. A shift whose day has not come is a plan, not hours (served.js).
"use strict";
const { register, window } = require("../core/signalSources");
const { SERVED_LIVE } = require("../../shared/numbers/served");

register("shift.worked", async ({ q, orgId, ...w }) => {
  const end = window(w, { person: "s.person_id", row: "s.id", day: "LEFT(s.date, 10)", order: "ORDER BY LEFT(s.date, 10) DESC, s.id DESC" });
  const rows = await q(`SELECT s.id, s.person_id, LEFT(s.date, 10) AS date, s.hours, s.role, s.note, s.opportunity_id, s.slot_id, s.import_id, s.created_by, s.created_by_name, o.name AS opportunity
      FROM volunteer_shifts s LEFT JOIN volunteer_opportunities o ON o.id = s.opportunity_id AND o.org_id = s.org_id
     WHERE s.org_id = ? AND s.date IS NOT NULL AND s.date <> '' AND ${SERVED_LIVE("s", "s.org_id")} ${end.sql}`, [orgId, ...end.args]);
  return rows.map(s => ({ personId: s.person_id, sourceId: s.id, date: s.date, facts: { hundredths: Math.round(Number(s.hours || 0) * 100), date: s.date, opportunityId: s.opportunity_id || null, slotId: s.slot_id || null },
    label: s.opportunity || s.role || null, words: { role: s.role || null, note: s.note || null }, by: String(s.created_by || "").startsWith("system:") ? null : s.created_by_name, byId: s.created_by || null, importId: s.import_id, ref: { kind: "shift", id: s.id, donorId: s.person_id } }));
}, { has: ["programs.shifts"] });

// FIX-96: what a donor's page asks first: has this person any row here at all (server/core/personHas.js). The organization and
// the person, nothing narrower, so a row is never missed.
const HAS = require("../core/personHas");
HAS.register("programs.shifts", "volunteer_shifts", ["person_id"]);
HAS.register("programs.signups", "volunteer_signups", ["person_id"]);
