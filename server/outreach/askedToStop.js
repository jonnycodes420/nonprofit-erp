// server/outreach/askedToStop.js · FIX-95. DID ONE OF THESE ADDRESSES ASK TO STOP SINCE THEN?
//
// Undoing an import takes off a "Do not email" the file set, unless the person has unsubscribed since
// (server/core/importPeople.js). The import's own line in the list is not them asking. With no
// `notFrom`, no file's is. Every argument is SQL.
// Loaded by server/boot/signalReaders.js.
"use strict";
require("../core/importPeople").wire({
  unsubscribed: ({ org, emails, since, notFrom }) => `EXISTS (SELECT 1 FROM email_suppressions u WHERE (u.org_id = ${org} OR u.org_id IS NULL) AND u.created_at > ${since}
        AND ${notFrom ? `u.source IS DISTINCT FROM 'import:' || ${notFrom}` : "u.source NOT LIKE 'import:%'"} AND LOWER(u.email) IN (${emails.map(e => `LOWER(${e})`).join(", ")}))`,
});
