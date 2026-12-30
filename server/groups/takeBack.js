// server/groups/takeBack.js · FIX-240. A GROUP BY RULE, FOR AN UNDO (server/core/takeBack.js).
"use strict";
const GR = require("./groups");

// Does this group's rule hold this person now? null: it isn't a group by rule (any more), so no change of theirs puts them in it.
async function ruleHolds(orgId, groupId, donorId) {
  const g = await GR.groupById(orgId, groupId);
  return g && g.kind === "dynamic" ? GR.isMember(orgId, g, donorId) : null;
}

require("../core/takeBack").wire({ parts: { ruleHolds } });
