// server/org/pageLook.js · COMMS-4. THE LOOK NEW PAGES AND EMAILS START IN (Brand and photos, "Your look").
//
// Read when a page or an email is made, never later: picking another look changes nothing already made.
"use strict";
const { query, run } = require("../../db");

// The look she picked, or null when nobody has picked one.
async function orgLook(orgId) {
  const [r] = await query(`SELECT page_look FROM orgs WHERE id = ?`, [orgId]);
  const { LOOK_KEYS } = await import("../../shared/looks.js");
  return r && LOOK_KEYS.includes(r.page_look) ? r.page_look : null;
}
// A new email in that look: an email keeps its look on its footer (shared/emailLooks.js lookOf). One that
// already names a look keeps it.
async function wearing(orgId, blocks) {
  const look = await orgLook(orgId);
  return !look || !Array.isArray(blocks) ? blocks : blocks.map(b => (b && b.type === "footer" && !b.look ? { ...b, look } : b));
}
// look is one of LOOK_KEYS (the route checks it).
const setOrgLook = (orgId, look) => run(`UPDATE orgs SET page_look = ? WHERE id = ?`, [look, orgId]);
// FIX-69 item 3: what a new page's starter words are written from (shared/starterWords.js): the
// org's name, its mission and its focus, read once when the page is made.
async function orgVoiceRow(orgId) {
  const [r] = await query(`SELECT name, mission, focus_area FROM orgs WHERE id = ?`, [orgId]);
  return r || {};
}
module.exports = { orgLook, setOrgLook, wearing, orgVoiceRow };
