// server/core/askedGifts.js · FIX-260. THE GIFTS AN IMPORT ASKED ABOUT AND NOBODY HAS ANSWERED YET.
//
//   waitingFor(query, orgId, importId)   { count, cents } or null, read now, so the line goes when the last one is answered
"use strict";
async function waitingFor(query, orgId, importId) {
  const rows = await query("SELECT amount_cents AS cents FROM gift_duplicate_questions WHERE org_id=? AND import_id=? AND door='file' AND status='open'", [orgId, importId]);
  let cents = 0;
  for (const r of rows) cents += r.cents;
  return rows.length ? { count: rows.length, cents } : null;
}
module.exports = { waitingFor };
