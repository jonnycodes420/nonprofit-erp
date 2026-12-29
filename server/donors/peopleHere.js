// server/donors/peopleHere.js · FIX-209. Of these ids, the people on this organization's file now (not in the Trash, not
// erased), with whose they are: what a bulk press may write to. An id from another organization is simply not found.
"use strict";
const { query } = require("../../db");

const peopleHere = (orgId, ids) => query(
  `SELECT id, name, assigned_to, assigned_to_name FROM donors
    WHERE org_id = ? AND deleted_at IS NULL AND erased_at IS NULL AND id = ANY(?::text[])`, [orgId, ids]);

module.exports = { peopleHere };
