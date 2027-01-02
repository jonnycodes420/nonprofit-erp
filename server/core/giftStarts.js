// server/core/giftStarts.js · FIX-270. WHAT A GIFT STARTED: its journeys and email sequences.
//
// Outreach answers (server/outreach/giftStarts.js registers here). Whoever takes a gift away asks this and nothing else.
//
//   find(db, orgId, giftIds)          reads only → { plans, enrollments, resumes, emailed }
//   takeOut(db, orgId, giftIds, who)  takes them out as if the gift never came → the same shape, as it was taken
//   stop(db, orgId, giftIds, who)     FIX-272. The gift was here and goes: what it started stops and is kept → server/outreach/giftStarts.js
//   putBack(db, orgId, kept)          the gift is back: what still carries stop's reason goes on. Every door that calls stop keeps
//                                     `kept` with its Undo, and its Undo calls this
//   EMPTY_PLAN                        SQL: journey `p` stopped that way with nothing sent or done, so a new gift starts afresh
//   CLEAR_PLAN, CLEAR_PLACE           SQL, in the statement that writes the new start: such a journey (params: org, person, journey, event, gift three
//                                     times, org) or place in a sequence (org, sequence, person, gift three times, org) is removed → its id
//   GIFT_HERE                         SQL for the statement that writes a start: the gift (id, id, org) is still here, and can't be
//                                     taken away until the start is saved. KEY SHARE, not SHARE: it waits for a gift being removed
//                                     and for nothing else anybody does to one for long (a merge, a refund, an edit). FIX-272: one refunded in full counts as gone. No gift: always true.
// And what Core itself answers for them, because gifts, people and their timeline are its rows:
//   ofImport, isHere, hold    an import's gifts; is this gift still on file; hold these people's rows, in one order everywhere, as a merge does
//   FIRST_ONLY(e)             SQL: row `e` (org_id, donor_id, enrolled_at) began once one of these gifts was in, and the person has no
//                             other gift that counts (params: the gifts' ids, twice)
//   lineOf                    the timeline lines a gift wrote
"use strict";
const { GIFT, NOT_REFUNDED } = require("../../shared/numbers/money");
const GIFT_HERE = `(?::text IS NULL OR EXISTS (SELECT 1 FROM gifts sg WHERE sg.id=?::text AND sg.org_id=?::text AND ${NOT_REFUNDED("sg")} FOR KEY SHARE))`;
const ofImport = async (query, orgId, importId) => (await query("SELECT id FROM gifts WHERE org_id=? AND import_id=?", [orgId, importId])).map(g => g.id);
const isHere = async (query, orgId, giftId) => (await query("SELECT 1 FROM gifts WHERE id=? AND org_id=?", [giftId, orgId])).length > 0;
const hold = (query, orgId, ids) => query("SELECT id FROM donors WHERE org_id=? AND id = ANY(?::text[]) ORDER BY id FOR NO KEY UPDATE", [orgId, ids]);
const FIRST_ONLY = e => `(EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = ${e}.org_id AND g.donor_id = ${e}.donor_id AND g.id = ANY(?::text[]) AND ${e}.enrolled_at >= g.created_at - INTERVAL '1 minute')
    AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = ${e}.org_id AND g.donor_id = ${e}.donor_id AND ${GIFT("g")} AND g.id <> ALL(?::text[])))`;
// SQL for a row `x` (org_id, donor_id) that names no gift. Which of these gifts is theirs, the earliest (params: the ids); and one of these is
// theirs and no other gift of theirs is on file, refunded or not, so only a gift that is GONE stops a start (params: the ids, twice).
const FIRST_OF = x => `(SELECT g.id FROM gifts g WHERE g.org_id = ${x}.org_id AND g.donor_id = ${x}.donor_id AND g.id = ANY(?::text[]) ORDER BY g.created_at, g.id LIMIT 1)`;
const NO_OTHER = x => `(EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = ${x}.org_id AND g.donor_id = ${x}.donor_id AND g.id = ANY(?::text[]))
    AND NOT EXISTS (SELECT 1 FROM gifts og WHERE og.org_id = ${x}.org_id AND og.donor_id = ${x}.donor_id AND og.id <> ALL(?::text[]) AND og.refund_of IS NULL AND og.type IS DISTINCT FROM 'refund'))`;
// SQL. Whoever gave gift `id`, when that isn't the person row `x` (org_id, donor_id) is about, and else null; GIVER_BACK: only when they were
// one record with that person and are two again, because a merge was undone.
const GIVER = (x, id) => `(SELECT g.donor_id FROM gifts g WHERE g.org_id = ${x}.org_id AND g.id = ${id} AND g.donor_id <> ${x}.donor_id)`;
const GIVER_BACK = (x, id) => `(SELECT g.donor_id FROM gifts g JOIN donor_merges m ON m.org_id = g.org_id AND m.kept_id = ${x}.donor_id AND m.merged_id = g.donor_id AND m.undone_at IS NOT NULL
    WHERE g.org_id = ${x}.org_id AND g.id = ${id} LIMIT 1)`;
const lineOf = async (query, orgId, giftId) => (await query("SELECT id FROM interactions WHERE org_id=? AND gift_id=?", [orgId, giftId])).map(r => r.id);
const SKIPPED = "Skipped, the gift was removed";

// ── What staff read (FIX-272). Only what was really stopped, and no zeros.
const count = (n, one) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`, both = (a, b) => [a, b].filter(Boolean).join(" and ");
const went = n => (n ? `${n === 1 ? "1 email" : `${n.toLocaleString("en-US")} emails`} it started already went.` : "");
const WORDS = {
  // One gift: "The journey and email sequence it started are stopped. 1 email it started already went."
  stoppedWords({ journeys = [], sequences = [], emailed = 0, failed = false } = {}) {
    if (failed) return "The journey or emails it started could not be stopped just now. Stop them on the person's profile.";
    const j = journeys.length, s = sequences.length, n = j + s;
    if (!n) return "";
    return [`The ${both(j && (j > 1 ? count(j, "journey") : "journey"), s && (s > 1 ? count(s, "email sequence") : "email sequence"))} it started ${n > 1 ? "are" : "is"} stopped.`, went(emailed)].filter(Boolean).join(" ");
  },
  // Many gifts: "4 journeys and 2 email sequences they started are stopped."
  stoppedByMany({ journeys = [], sequences = [], emailed = 0 } = {}) {
    const j = journeys.length, s = sequences.length, n = j + s;
    return n ? [`${both(j && count(j, "journey"), s && count(s, "email sequence"))} they started ${n > 1 ? "are" : "is"} stopped.`, went(emailed).replace("it started", "they started")].filter(Boolean).join(" ") : "";
  },
  // Put back: "Its journey and email sequence go on." What didn't come back isn't named.
  goOnWords({ journeys = 0, sequences = 0, stays = [], late = 0 } = {}, many = false) {
    if (late) return [WORDS.goOnWords({ journeys, sequences, stays }, many), `${count(late, "email")} came due while the ${many ? "gifts were" : "gift was"} away, so ${late > 1 ? "they wait as drafts" : "it waits as a draft"} for you to send.`].filter(Boolean).join(" ");
    const n = journeys + sequences, other = !stays.length ? "" : stays.length === 1 ? `The ${stays[0].name || "older"} journey stays stopped, because they are in ${stays[0].other || "another journey"} now.`
      : `${count(stays.length, "journey")} stay stopped, because those people are in another one now.`;
    if (other) return [WORDS.goOnWords({ journeys, sequences }, many), other].filter(Boolean).join(" ");
    if (!n) return "";
    if (many) return `${both(journeys && count(journeys, "journey"), sequences && count(sequences, "email sequence"))} ${n > 1 ? "go" : "goes"} on.`;
    return `Its ${both(journeys && (journeys > 1 ? count(journeys, "journey") : "journey"), sequences && (sequences > 1 ? count(sequences, "email sequence") : "email sequence"))} ${n > 1 ? "go" : "goes"} on.`;
  },
  // The delete, which names the journey itself (giftThanks.js): "It was taken out of the email sequence First gift emails."
  outOfWords({ sequences = [], emailed = 0 } = {}) {
    return [sequences.length ? `It was taken out of the email ${sequences.length > 1 ? "sequences" : "sequence"} ${sequences.length > 1 ? `${sequences.slice(0, -1).join(", ")} and ${sequences[sequences.length - 1]}` : sequences[0]}.` : "", went(emailed)].filter(Boolean).join(" ");
  },
  // The timeline, for a full refund: "Stopped the New donor welcome journey, because its gift was refunded."
  timelineWords({ journeys = [], sequences = [] } = {}, why = "its gift was refunded") {
    const all = [...journeys.map(n => `the ${n} journey`), ...sequences.map(n => `the email sequence ${n}`)];
    return all.length ? `Stopped ${all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}` : all[0]}, because ${why}.` : "";
  },
};
// The kept parts of many gifts as one, for one putBack.
function together(list) {
  const out = {};
  for (const k of list) for (const [part, rows] of Object.entries(k)) out[part] = [...(out[part] || []), ...rows];
  return out;
}
const KEPT_STEP = "A newer next step is open, so the one this gift started stays closed.";
let S = null;
const register = f => { S = f; };
const it = () => { if (!S) require("../boot/signalReaders"); return S; };
module.exports = { GIFT_HERE, FIRST_ONLY, FIRST_OF, NO_OTHER, GIVER, GIVER_BACK, ofImport, isHere, hold, lineOf, register, find: (...a) => it().find(...a), takeOut: (...a) => it().takeOut(...a),
  SKIPPED, stop: (...a) => it().stop(...a), putBack: (...a) => it().putBack(...a), thanksToGiver: (...a) => it().thanksToGiver(...a), EMPTY_PLAN: () => it().emptyPlan(), CLEAR_PLAN: () => it().clearPlan(), CLEAR_PLACE: () => it().clearPlace(), KEPT_STEP, together, ...WORDS };
