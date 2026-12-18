// scripts/seed/volpage-roles.js · VOL-PAGE-1, moved out of scripts/ci/seed-demo.js unchanged (DONOR-2).
// What each of Harborlight's three volunteer roles asks of you, on the volunteer page.
"use strict";

async function seedRoleWords({ q, ORG }) {
  const ROLE_WORDS = {
    vo_b72_shore: ["Two hours, most Saturdays, as often as suits you", "None. Gloves, bags and a team lead are waiting for you"],
    vo_b72_tutor: ["One hour a week, the same afternoon, for a school term", "Patience, and a background check before your first session"],
    vo_b72_gala:  ["One evening a year, about five hours", "A warm welcome at the door; lifting a few chairs"],
  };
  for (const [id, [commitment, skills]] of Object.entries(ROLE_WORDS)) {
    await q(`UPDATE volunteer_opportunities SET commitment=$1, skills=$2 WHERE id=$3 AND org_id=$4`, [commitment, skills, id, ORG]);
  }
}

module.exports = { seedRoleWords };
