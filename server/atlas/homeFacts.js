// server/atlas/homeFacts.js · FIX-71. How many answers this person pinned to Home, at most the twelve it shows (server/core/homeFacts.js): Home draws
// the pins, whose code and answers are read then, only when there is one.
"use strict";
require("../core/homeFacts").register({
  name: "pins",
  read: async (query, orgId, userId) => (await query(`SELECT id FROM ask_pins WHERE org_id = ? AND user_id = ? LIMIT 12`, [orgId, userId])).length,
});
