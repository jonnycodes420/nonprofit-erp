// server/pledges/justMade.js · FIX-283. Is one of these ids a pledge saved for one of these people since `from`?
// server/boot/steps-1.js hands it to middleware/erasedGuard.js: a pledge that was saved stays, so its answer stands.
"use strict";
const { query } = require("../../db");

const pledgeJustMade = async (ids, people, from) =>
  (await query("SELECT 1 FROM pledges WHERE id = ANY(?::text[]) AND donor_id = ANY(?::text[]) AND created_at >= ? LIMIT 1", [ids, people, from])).length > 0;

module.exports = { pledgeJustMade };
