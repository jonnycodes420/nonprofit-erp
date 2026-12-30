// server/core/pledgeDateFixes.js · FIX-291. THE PLEDGE DATES DATA HEALTH MOVED.
//
// Data health and Recent changes are Core's; the pledges are Money's (server/pledges/healthDates.js registers here).
//
//   recent(query, orgId, userId, days, limit)   her presses that still have an Undo: { batch_id, at, n }
//   undo(orgId, batchId, confirmed)             null when there is nothing to undo; { ask } when it would email donors and she hasn't
//                                               said yes, with nothing changed; else what went back and the line that says so
"use strict";
let D = null;
const register = d => { D = d; };
const it = () => { if (!D) require("../boot/signalReaders"); return D; };

module.exports = { register, recent: (...a) => it().recent(...a), undo: (...a) => it().undo(...a) };
