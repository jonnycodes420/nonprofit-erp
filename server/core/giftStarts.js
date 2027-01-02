// server/core/giftStarts.js · FIX-270. WHAT A GIFT STARTED: its journeys and email sequences.
//
// Outreach answers (server/outreach/giftStarts.js registers here). Whoever takes a gift away asks this and nothing else.
//
//   find(db, orgId, giftIds)          reads only → { plans, enrollments, resumes, emailed }
//   takeOut(db, orgId, giftIds, who)  takes them out as if the gift never came → the same shape, as it was taken
//   GIFT_HERE                         SQL for the statement that writes a start: the gift (id, id, org) is still here, and can't be
//                                     taken away until the start is saved. KEY SHARE, not SHARE: it waits for a gift being removed
//                                     and for nothing else anybody does to one (a merge, a refund, an edit). No gift: always true.
// And what Core itself answers for them, because gifts, people and their timeline are its rows:
//   ofImport, isHere, hold    an import's gifts; is this gift still on file; hold these people's rows, in one order everywhere, as a merge does
//   FIRST_ONLY(e)             SQL: row `e` (org_id, donor_id, enrolled_at) began once one of these gifts was in, and the person has no
//                             other gift that counts (params: the gifts' ids, twice)
//   lineOf                    the timeline lines a gift wrote
"use strict";
const { GIFT } = require("../../shared/numbers/money");
const GIFT_HERE = "(?::text IS NULL OR EXISTS (SELECT 1 FROM gifts sg WHERE sg.id=?::text AND sg.org_id=?::text FOR KEY SHARE))";
const ofImport = async (query, orgId, importId) => (await query("SELECT id FROM gifts WHERE org_id=? AND import_id=?", [orgId, importId])).map(g => g.id);
const isHere = async (query, orgId, giftId) => (await query("SELECT 1 FROM gifts WHERE id=? AND org_id=?", [giftId, orgId])).length > 0;
const hold = (query, orgId, ids) => query("SELECT id FROM donors WHERE org_id=? AND id = ANY(?::text[]) ORDER BY id FOR NO KEY UPDATE", [orgId, ids]);
const FIRST_ONLY = e => `(EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = ${e}.org_id AND g.donor_id = ${e}.donor_id AND g.id = ANY(?::text[]) AND ${e}.enrolled_at >= g.created_at - INTERVAL '1 minute')
    AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = ${e}.org_id AND g.donor_id = ${e}.donor_id AND ${GIFT("g")} AND g.id <> ALL(?::text[])))`;
const lineOf = async (query, orgId, giftId) => (await query("SELECT id FROM interactions WHERE org_id=? AND gift_id=?", [orgId, giftId])).map(r => r.id);
let S = null;
const register = f => { S = f; };
const it = () => { if (!S) require("../boot/signalReaders"); return S; };
module.exports = { GIFT_HERE, FIRST_ONLY, ofImport, isHere, hold, lineOf, register, find: (...a) => it().find(...a), takeOut: (...a) => it().takeOut(...a) };
