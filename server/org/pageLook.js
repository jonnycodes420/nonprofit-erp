// server/org/pageLook.js · COMMS-4. THE LOOK NEW PAGES AND EMAILS START IN (Brand and photos, "Your look").
//
// Read when a page or an email is made, never later: picking another look changes nothing already made.
"use strict";
const { query } = require("../../db");

// The look she picked, or null when nobody has picked one.
async function orgLook(orgId) {
  const [r] = await query(`SELECT page_look FROM portal_settings WHERE org_id = ?`, [orgId]);
  const { LOOK_KEYS } = await import("../../shared/looks.js");
  return r && LOOK_KEYS.includes(r.page_look) ? r.page_look : null;
}
// A new email in that look: an email keeps its look on its footer (shared/emailLooks.js lookOf). One that
// already names a look keeps it.
async function wearing(orgId, blocks) {
  const look = await orgLook(orgId);
  return !look || !Array.isArray(blocks) ? blocks : blocks.map(b => (b && b.type === "footer" && !b.look ? { ...b, look } : b));
}
module.exports = { orgLook, wearing };
