// server/core/volunteerSince.js · FIX-128. WHEN SOMEBODY BECAME A VOLUNTEER, AS SQL, FOR ANOTHER PRODUCT TO ASK.
//
// The volunteers product owns the tables and registers the question from its own file (server/volunteers/since.js).
//
//   volunteerSinceSql(alias) -> SQL for the moment the person `alias` first signed up to volunteer, null when they never did
"use strict";
let known = null;
const register = f => { known = f; };
const volunteerSinceSql = alias => { if (!known) require("../boot/signalReaders"); return known(alias); };

module.exports = { register, volunteerSinceSql };
