// server/core/eventName.js · FIX-236. A GIFT'S EVENT, BY THE NAME IT HAS NOW, AS SQL, FOR ANOTHER PRODUCT TO ASK.
//
// Events registers the question from its own file (server/events/eventName.js).
//
//   nameSql(alias) -> SQL for the name of the event the gift `alias` belongs to, null when it belongs to none
//   all(orgId)     -> every event, [{ name }], for a message that names one (FIX-277)
//   byWords(query, orgId, names) -> the events whose gifts may only say their name, the only one of that name, [{ id, name }] (FIX-124)
"use strict";
let known = null, list = null, words = null;
const register = (f, every, said) => { known = f; list = every; words = said; };
const nameSql = alias => { if (!known) require("../boot/signalReaders"); return known(alias); };
const all = async orgId => { if (!list) require("../boot/signalReaders"); return list(orgId); };
const byWords = async (...a) => { if (!words) require("../boot/signalReaders"); return words(...a); };

module.exports = { register, nameSql, all, byWords };
