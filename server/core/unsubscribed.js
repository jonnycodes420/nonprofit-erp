// server/core/unsubscribed.js · FIX-146. WHAT AN UNSUBSCRIBE SAVES IN ANOTHER PRODUCT'S TABLES.
//
// The list of stopped addresses and the sequences somebody is in are Outreach's. It hands its three answers in here
// (server/outreach/unsubscribeRows.js, loaded by server/boot/signalReaders.js), so the link and the merge never name its tables.
//
//   save(client, orgId, email, from, donorIds)   the address stopped for this organization, once, and those people's sequences closed
//   saveEverywhere(email, from, donorIds)           the same with no organization on the link: the address is stopped everywhere
//   since(client, orgId, emails, when)           whether anybody pressed the link for one of these addresses since then
"use strict";
let rows = null;
const wire = r => { rows = r; };
const get = () => { if (!rows) require("../boot/signalReaders"); return rows; };

module.exports = {
  wire,
  save: (...a) => get().save(...a),
  saveEverywhere: (...a) => get().saveEverywhere(...a),
  since: (...a) => get().since(...a),
};
