// server/core/campaignName.js · FIX-109. A GIFT'S CAMPAIGN, BY THE NAME IT HAS NOW, AS SQL, FOR ANOTHER PRODUCT TO ASK.
//
// Outreach owns the campaigns and registers the question from its own file (server/outreach/campaignName.js).
//
//   nameSql(alias) -> SQL for the name of the campaign the gift `alias` is in, null when it is in none
"use strict";
let known = null;
const register = f => { known = f; };
const nameSql = alias => { if (!known) require("../boot/signalReaders"); return known(alias); };

module.exports = { register, nameSql };
