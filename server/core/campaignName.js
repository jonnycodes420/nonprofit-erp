// server/core/campaignName.js · FIX-109. A GIFT'S CAMPAIGN, BY THE NAME IT HAS NOW, AS SQL, FOR ANOTHER PRODUCT TO ASK.
//
// Outreach owns the campaigns and registers the question from its own file (server/outreach/campaignName.js).
//
//   nameSql(alias) -> SQL for the name of the campaign the gift `alias` is in, null when it is in none
//   all(orgId)     -> every campaign, [{ id, name }], for a message that names one (FIX-111)
"use strict";
let known = null, list = null;
const register = (f, every) => { known = f; list = every; };
const nameSql = alias => { if (!known) require("../boot/signalReaders"); return known(alias); };
const all = async orgId => { if (!list) require("../boot/signalReaders"); return list(orgId); };

module.exports = { register, nameSql, all };
