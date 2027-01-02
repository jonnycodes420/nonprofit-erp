// server/core/renewalBack.js · FIX-270, FIX-272. THE MEMBERSHIP A GIFT PAID FOR, when the gift goes and when it comes back.
//
// The memberships product answers (server/memberships/renewalBack.js and giftPaid.js register here).
//
//   find(db, orgId, giftIds, { source })       reads only → { back, kept: [{ donorId, name }] }
//   giveBack(db, orgId, giftIds, { source })   inside the transaction that removes the gifts, before anything else in it
// For the one gift somebody deletes or refunds in full, who is asked first:
//   ask(db, orgId, giftId, door, { answer, asked })   "delete" | "refund" → null, or { asked, renewal, membershipId, level, title, message, cancelLabel, keepLabel }
//   turn(db, orgId, { giftId, kept })   FIRST in the transaction, before any person or gift is held: the member's "membership" turn
//                                  `asked` comes back with her answer. Given both, null when the answer still fits what was asked
//   settle(db, orgId, giftId, who, asked)   she said yes: the renewal is undone, or the membership canceled → { kept, words }
//   forward(db, orgId, kept, who)       the gift is back: what settle did is undone, unless staff changed it since → { words }
//   stillRuns(db, orgId, giftId)        "The Friend membership it paid for still runs to Jan 8, 2028.", for a gift nobody here took back; or ""
//   paying(db, orgId, giftIds)          the ones of these gifts that pay for a membership somebody has now
"use strict";
const M = {};
const register = f => Object.assign(M, f);
const call = name => (...a) => { if (!M[name]) require("../boot/signalReaders"); return M[name](...a); };
module.exports = { register, ...Object.fromEntries(["find", "giveBack", "ask", "turn", "settle", "forward", "stillRuns", "paying"].map(n => [n, call(n)])) };
