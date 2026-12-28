// server/core/suggestStage.js · THE STAGE AN IMPORT SUGGESTS, WORKED OUT FROM THE GIFTS (BUILD-83 Part 3.5).
//
// A suggestion, never a stage: a person places people. The workbook import (combined.js) and gift history (gifts.js) each
// had this statement; FIX-95's Undo needs it a third time, because a suggestion is worked out again from the gifts that are
// left and never restored. One statement now. It mirrors the browser's inferStage (Donors.jsx), its qualify and solicit
// bands included: someone who never gave but can be reached is Qualify, and $1,000 or more 90 to 180 days ago is Solicit.
"use strict";
const lapseRule = require("../../shared/numbers/lapseRule");
const LAPSE = require("../../shared/numbers/lapse");

// `today` is the org's own day (ORG_TZ_SEAM_OK: "days since the last gift" is civil arithmetic in the org's calendar).
// FIX-60: a pledge holds a person off Lapsed. unplacedOnly: only people nobody has given a stage. except: people the file
// placed itself. again: only people who have a suggestion already.
async function suggestStages(run, orgId, ids, today, { unplacedOnly = false, except = [], again = false } = {}) {
  const hold = LAPSE.holdSql("donors.id", today);
  await run(`UPDATE donors
         SET suggested_stage = CASE
           WHEN total_giving = 0 AND last_gift_date IS NULL
                AND (COALESCE(email,'') != '' OR COALESCE(phone,'') != '') THEN 'qualify'
           WHEN total_giving = 0 AND last_gift_date IS NULL            THEN 'prospect'
           WHEN last_gift_date IS NOT NULL
                AND (?::date - last_gift_date::date) >= ${lapseRule.LAPSED_DAYS}
                AND NOT ${hold.sql} THEN 'lapsed'
           WHEN last_gift_date IS NOT NULL
                AND (?::date - last_gift_date::date) < 90
                AND total_giving > 0                                   THEN 'steward'
           WHEN last_gift_date IS NOT NULL
                AND (?::date - last_gift_date::date) BETWEEN 90 AND 180
                AND total_giving >= 1000                                THEN 'solicit'
           WHEN total_giving > 0                                        THEN 'cultivate'
           ELSE 'prospect'
         END,
         updated_at = NOW()
         WHERE org_id = ? AND id = ANY(?) AND id <> ALL(?)
           AND deleted_at IS NULL${unplacedOnly ? " AND stage IS NULL" : ""}${again ? " AND suggested_stage IS NOT NULL" : ""}`,
    [today, ...hold.args, today, today, orgId, ids, except]);
}
module.exports = { suggestStages };
