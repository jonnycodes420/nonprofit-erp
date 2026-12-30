// server/core/creditWords.js · FIX-257. WHAT A SOFT CREDIT'S ROW SAID, ON THE NOTE OF A GIFT THAT WAS ALREADY HERE.
//
// A soft credit has no anonymous mark. When its row says "Is Anonymous?: Yes" and the gift it credits is already in Steward,
// the words (shared/giftExtras.js creditSays) go on that gift's note, once, in the import's transaction. The import keeps what it
// put where (summary_json.giftExtras.heldNotes), and Undo takes exactly those words off, leaving anything typed since.
"use strict";

// credits: [{ existingGiftId, says: [words] }] → [{ giftId, words }], only what was written
async function putOn(query, orgId, credits) {
  const out = [];
  for (const c of credits) for (const words of c.says) {
    const wrote = await query("UPDATE gifts SET notes = CONCAT_WS('. ', NULLIF(notes, ''), ?::text) WHERE org_id = ? AND id = ? AND POSITION(?::text IN COALESCE(notes, '')) = 0 RETURNING id", [words, orgId, c.existingGiftId, words]);
    if (wrote.length) out.push({ giftId: c.existingGiftId, words });
  }
  return out;
}

async function takeOff(run, orgId, held) {
  for (const { giftId, words } of held || []) {
    await run("UPDATE gifts SET notes = REPLACE(REPLACE(REPLACE(notes, '. ' || ?::text, ''), ?::text || '. ', ''), ?::text, '') WHERE org_id = ? AND id = ? AND POSITION(?::text IN notes) > 0",
      [words, words, words, orgId, giftId, words]);
  }
}

module.exports = { putOn, takeOff };
