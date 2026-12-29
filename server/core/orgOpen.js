// server/core/orgOpen.js · FIX-190. IS THIS ORGANIZATION STILL OPEN, ASKED AS ONE ROW IS TAKEN.
//
// A job's list is read once (orgSendsSql in server/mail/mailPolicy.js) and worked through for minutes. Archived in between, the
// next person still got theirs. So each email's own claim asks again. `id` is the column holding the row's organization.
"use strict";
const orgOpenSql = id => `NOT EXISTS (SELECT 1 FROM orgs arch WHERE arch.id = ${id} AND arch.archived_at IS NOT NULL)`;
module.exports = { orgOpenSql };
