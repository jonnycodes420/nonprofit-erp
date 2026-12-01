// shared/numbers/volunteerAsk.js · TRUST-3 item 2. WHO THE CROSSOVER COUNTS, ONCE.
//
// The fleet: "'Ask the 11 volunteers' opens a Volunteers page showing 9 volunteers." The button counted every record
// with the Volunteer role (paused, former and erased people too) while the Volunteers page counts Active volunteers.
// The count, the rows it opens and the Volunteers roster now read one rule: an Active volunteer, not deleted, not
// erased (TRUTH-2). Both figures on Gives and volunteers, the Home button and its rows read this module.
"use strict";
const { ACTIVE_SQL } = require("./volunteerStatus");

// SQL: person `d` is on the roster the Volunteers page counts.
const ON_ROSTER = (d = "d") =>
  `(${d}.deleted_at IS NULL AND ${d}.erased_at IS NULL AND ${d}.person_types @> '["volunteer"]'::jsonb AND ${ACTIVE_SQL(d)})`;
const GAVE = (d = "d") => `EXISTS (SELECT 1 FROM gifts g WHERE g.donor_id = ${d}.id AND g.org_id = ${d}.org_id)`;
// "Never been asked": no gift, and no logged conversation that was an ask.
const ASKED = (d = "d") => `EXISTS (SELECT 1 FROM interactions i WHERE i.donor_id = ${d}.id AND i.org_id = ${d}.org_id
                              AND (i.type IN ('ask','solicitation') OR lower(coalesce(i.note,'')) LIKE '%asked%'))`;

const WHERE = {
  gives_and_volunteers: (d = "d") => `${ON_ROSTER(d)} AND ${GAVE(d)}`,
  volunteer_never_asked: (d = "d") => `${ON_ROSTER(d)} AND NOT ${GAVE(d)} AND NOT ${ASKED(d)}`,
};

// { gives_and_volunteers, volunteer_never_asked } for one org: the counts the rows below foot to.
async function crossoverCounts(query, orgId) {
  const [r] = await query(
    `SELECT COUNT(*) FILTER (WHERE ${WHERE.gives_and_volunteers("d")})::int AS both,
            COUNT(*) FILTER (WHERE ${WHERE.volunteer_never_asked("d")})::int AS never
       FROM donors d WHERE d.org_id = ?`, [orgId]);
  return { gives_and_volunteers: Number(r && r.both) || 0, volunteer_never_asked: Number(r && r.never) || 0 };
}

const DEFINITIONS = {
  gives_and_volunteers: "Active volunteers with at least one gift on their record.",
  volunteer_never_asked: "Active volunteers with no gift and no logged conversation that was an ask.",
};

module.exports = { ON_ROSTER, WHERE, crossoverCounts, DEFINITIONS };
