// server/org/orgForBrowser.js · FIX-172. THE ORGANIZATION'S ROW, AS A SIGNED-IN PERSON'S BROWSER GETS IT.
//
// Every answer that carries the row goes through here: signing in, GET /me, GET /org, saving it, switching, joining and
// finishing two-factor. `role` is the role the person holds in that organization.
"use strict";

// Read on the server only. No screen reads these from the row, so nobody's browser gets them.
const SERVER_ONLY = ["last_import_stats"];
// Not a volunteer coordinator's.
const NOT_COORDINATOR = ["other_income_this_year"];

function orgForBrowser(row, role) {
  if (!row) return row;
  const out = { ...row };
  for (const k of SERVER_ONLY) delete out[k];
  if (role === require("../auth/auth").VOLUNTEER_COORDINATOR) for (const k of NOT_COORDINATOR) delete out[k];
  return out;
}

module.exports = { orgForBrowser };
