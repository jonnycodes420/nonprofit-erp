// server/volunteers/since.js · FIX-128. When somebody became a volunteer, for the "Someone signs up to volunteer" journey's
// look back (server/outreach/journeys.js). SQL over one person (alias). Loaded by server/boot/signalReaders.js.
"use strict";
// The day somebody first signed up to volunteer: a place on a shift, a yes to their application, their record, or a shift served.
require("../core/volunteerSince").register(alias => `(SELECT MIN(v.at) FROM (
              SELECT created_at AS at FROM volunteer_signups WHERE org_id = ${alias}.org_id AND person_id = ${alias}.id AND status <> 'cancelled'
    UNION ALL SELECT COALESCE(decided_at, submitted_at) FROM volunteer_applications WHERE org_id = ${alias}.org_id AND person_id = ${alias}.id AND status = 'approved'
    UNION ALL SELECT created_at FROM volunteer_records WHERE org_id = ${alias}.org_id AND person_id = ${alias}.id
    UNION ALL SELECT CASE WHEN date ~ '^\\d{4}-\\d{2}-\\d{2}' THEN LEFT(date, 10)::date::timestamptz END FROM volunteer_shifts WHERE org_id = ${alias}.org_id AND person_id = ${alias}.id) v)`);
