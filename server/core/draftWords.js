// server/core/draftWords.js · FIX-236. A SAVED THANK-YOU DRAFT AS A DONOR MAY READ IT, FOR ANY SCREEN THAT SHOWS ONE.
//
// Outreach writes the drafts and registers the answer (server/outreach/draftFund.js).
//
//   bodiesForDonors(query, orgId, [{ id, body }]) -> Map id -> body, no fund by its own name
"use strict";
let known = null;
const register = f => { known = f; };
const bodiesForDonors = (...a) => { if (!known) require("../boot/signalReaders"); return known(...a); };

module.exports = { register, bodiesForDonors };
