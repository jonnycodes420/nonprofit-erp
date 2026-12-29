// server/core/eventName.js · FIX-236. A GIFT'S EVENT, BY THE NAME IT HAS NOW, AS SQL, FOR ANOTHER PRODUCT TO ASK.
//
// Events registers the question from its own file (server/events/eventName.js).
//
//   nameSql(alias) -> SQL for the name of the event the gift `alias` belongs to, null when it belongs to none
"use strict";
let known = null;
const register = f => { known = f; };
const nameSql = alias => { if (!known) require("../boot/signalReaders"); return known(alias); };

module.exports = { register, nameSql };
