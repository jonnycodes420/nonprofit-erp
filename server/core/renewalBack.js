// server/core/renewalBack.js · FIX-270. THE MEMBERSHIP TERM A GIFT RENEWED, and giving the one before it back.
//
// The memberships product answers (server/memberships/renewalBack.js registers here).
//
//   find(db, orgId, giftIds, { source })       reads only → { back, kept: [{ donorId, name }] }
//   giveBack(db, orgId, giftIds, { source })   inside the transaction that removes the gifts, before anything else in it
"use strict";
let M = null;
const register = f => { M = f; };
const it = () => { if (!M) require("../boot/signalReaders"); return M; };
module.exports = { register, find: (...a) => it().find(...a), giveBack: (...a) => it().giveBack(...a) };
