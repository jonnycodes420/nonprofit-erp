// server/donors/rhythmUnit.js · FLOWS-6 (W-1110-Donors-33X). ONE VERDICT PER PERSON.
//
// After a person was linked to a foundation, the tag said Current (their giving
// unit gave: server/donors/currentThrough.js) while Giving rhythm, which reads
// only their own gifts, said "Due now · Late". Two verdicts on one screen. Now
// the rhythm reads the same giving unit as the tag: when the person is Current
// only through a household or gives-through link and their own next gift is
// due or late, the rhythm says both in one sentence:
//   "Their own giving: due now. Current through Harborview Fund."
// and is no longer drawn as late. A read only: nothing here writes.
"use strict";

async function rhythmForUnit(query, orgId, donorId, rhythm, today, viewer = null) {
  if (!rhythm || !(rhythm.dueNow || rhythm.late)) return rhythm;
  const DS = require("./donorStatus");
  const { row } = await DS.statusFor(orgId, donorId, { today });
  const through = await require("./currentThrough").currentThrough(query, orgId, donorId, row, today, viewer);
  if (!through || !through.name) return rhythm;   // FIX-232: a link that isn't theirs is no link: their own giving, as it is
  return {
    ...rhythm,
    sentence: `Their own giving: ${rhythm.dueNow ? "due now" : "late"}. Current through ${through.name}.`,
    through: { name: through.name, how: through.how },
    late: false,
  };
}

// FIX-273: late only as of the last day Steward could read where their gifts come from (`unread`, the longest unread first).
// Somebody late before that still is.
function rhythmSeen(rhythm, gifts, unread) {
  if (!unread.length || !(rhythm.dueNow || rhythm.late)) return rhythm;
  const on = unread[0].since, then = require("../../shared/numbers/drift").assessDrift(gifts.filter(({ date }) => date <= on), on);
  return then && then.late ? rhythm : { ...rhythm, dueNow: false, late: false };
}

module.exports = { rhythmForUnit, rhythmSeen };
