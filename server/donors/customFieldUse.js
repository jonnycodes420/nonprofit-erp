// server/donors/customFieldUse.js · FIX-116. WHAT ELSE DEPENDS ON A FIELD SHE
// ADDED HERSELF.
//
// Custom fields are Core's, and a journey that starts from one is Outreach's,
// so Core asks through here and never reaches into that product (PRODUCTS-1,
// the way giftRemoved.js does). Outreach registers at boot
// (server/outreach/handlers/customFieldUse.js); with nobody registered, a field
// archives as it always has.
"use strict";
let user = null;
// u: { question(orgId, field) -> null | { title, sentence, confirm, keep, journeys, dates },
//      putAway(client, orgId, field, who) -> [names turned off],
//      valuesSaved(orgId, donorId), imported(orgId, donorIds) -> [...],
//      importSays(orgId, donorIds) -> [...], importStarts(orgId, donorIds) }
const register = u => { user = u; };
// The question to ask before the field is archived, or null when nothing uses it.
const question = async (orgId, field) => (user ? user.question(orgId, field) : null);
const putAway = async (client, orgId, field, who) => (user ? user.putAway(client, orgId, field, who) : []);
// A value was just saved on one person: what depends on it is worked out before
// she sees the answer. It never fails the save.
async function valuesSaved(orgId, donorId) {
  if (!user) return;
  try { await user.valuesSaved(orgId, donorId); } catch (e) { console.error("[custom fields] after a save:", e.message); }
}
// An import wrote values on these people: what the import's own summary should add.
async function imported(orgId, donorIds) {
  if (!user || !donorIds.length) return [];
  try { return await user.imported(orgId, donorIds); } catch (e) { console.error("[custom fields] after an import:", e.message); return []; }
}
// FIX-237: the two halves of it, for an import that keeps what is left until it is done. importStarts ends when they have started, with
// their first step open, and it says when it failed. Safe to run twice.
const importSays = async (orgId, donorIds) => (user && donorIds.length ? user.importSays(orgId, donorIds) : []);
const importStarts = async (orgId, donorIds) => { if (user && donorIds.length) await user.importStarts(orgId, donorIds); };
module.exports = { register, question, putAway, valuesSaved, imported, importSays, importStarts };
