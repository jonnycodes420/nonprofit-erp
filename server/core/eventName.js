// server/core/eventName.js · FIX-236. A GIFT'S EVENT, BY THE NAME IT HAS NOW, AS SQL, FOR ANOTHER PRODUCT TO ASK.
//
// Events registers the question from its own file (server/events/eventName.js).
//
//   nameSql(alias) -> SQL for the name of the event the gift `alias` belongs to, null when it belongs to none
//   all(orgId)     -> every event, [{ name }], for a message that names one (FIX-277)
"use strict";
let known = null, list = null;
const register = (f, every) => { known = f; list = every; };
const nameSql = alias => { if (!known) require("../boot/signalReaders"); return known(alias); };
const all = async orgId => { if (!list) require("../boot/signalReaders"); return list(orgId); };

module.exports = { register, nameSql, all };
