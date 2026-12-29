// server/volunteers/takeBack.js · FIX-240. SHIFTS, HOURS AND THE VOLUNTEER ROLE, FOR AN UNDO (server/core/takeBack.js).
"use strict";
const { query } = require("../db/query");
const { SERVED_LIVE } = require("../../shared/numbers/served");

// Is anything else on file that makes them a volunteer: hours, a shift they are on, a check, their record, the coordinator's notes.
const volunteerStill = async (orgId, personId, { notRecord = null } = {}) => (await query(`SELECT (EXISTS (SELECT 1 FROM volunteer_shifts v WHERE v.org_id=? AND v.person_id=?)
    OR EXISTS (SELECT 1 FROM volunteer_signups v WHERE v.org_id=? AND v.person_id=? AND v.status <> 'cancelled')
    OR EXISTS (SELECT 1 FROM volunteer_credentials v WHERE v.org_id=? AND v.person_id=?)
    OR EXISTS (SELECT 1 FROM volunteer_notes v WHERE v.org_id=? AND v.person_id=?)
    OR EXISTS (SELECT 1 FROM volunteer_records v WHERE v.org_id=? AND v.person_id=? AND v.id IS DISTINCT FROM ?)) AS y`,
  [orgId, personId, orgId, personId, orgId, personId, orgId, personId, orgId, personId, notRecord]))[0].y;
const recordOf = async (orgId, personId) => (await query("SELECT id, hours_per_week, availability, roles, status FROM volunteer_records WHERE org_id=? AND person_id=?", [orgId, personId]))[0] || null;
const onShift = async (orgId, slotId, personId) => (await query("SELECT id, status, created_at FROM volunteer_signups WHERE org_id=? AND slot_id=? AND person_id=? ORDER BY created_at DESC LIMIT 1", [orgId, slotId, personId]))[0] || null;
// The rows that make them one, by id: whichever of Steward's own actions wrote one of these can be what still needs the role.
const volunteerRows = async (orgId, personId) => (await query(`SELECT id FROM volunteer_shifts WHERE org_id=? AND person_id=? UNION ALL SELECT id FROM volunteer_signups WHERE org_id=? AND person_id=? AND status <> 'cancelled'
    UNION ALL SELECT id FROM volunteer_notes WHERE org_id=? AND person_id=? UNION ALL SELECT id FROM volunteer_records WHERE org_id=? AND person_id=?`, [orgId, personId, orgId, personId, orgId, personId, orgId, personId])).map(r => r.id);
// Their hours served but these: a shift dated ahead has not counted toward a journey yet.
const hoursBut = async (orgId, personId, shiftId) => Number((await query(`SELECT COALESCE(SUM(hours),0) AS h FROM volunteer_shifts WHERE org_id=? AND person_id=? AND id<>? AND ${SERVED_LIVE("", "volunteer_shifts.org_id")}`, [orgId, personId, shiftId]))[0].h);

require("../core/takeBack").wire({ parts: { volunteerStill, volunteerRows, recordOf, onShift, hoursBut } });
