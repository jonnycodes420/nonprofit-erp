// server/volunteers/stillOne.js · FIX-95. IS THIS PERSON A VOLUNTEER FOR A REASON OTHER THAN THIS IMPORT?
//
// A file can make someone who was already here a volunteer. When it is undone the role goes, unless they have hours, a
// sign-up or a check the file didn't write (server/core/importPeople.js). Every argument is SQL.
// Loaded by server/boot/signalReaders.js.
"use strict";
require("../core/importPeople").wire({
  volunteers: ({ org, person, notFrom }) => `(EXISTS (SELECT 1 FROM volunteer_shifts v WHERE v.org_id = ${org} AND v.person_id = ${person} AND v.import_id IS DISTINCT FROM ${notFrom})
      OR EXISTS (SELECT 1 FROM volunteer_signups v WHERE v.org_id = ${org} AND v.person_id = ${person} AND v.status <> 'cancelled')
      OR EXISTS (SELECT 1 FROM volunteer_credentials v WHERE v.org_id = ${org} AND v.person_id = ${person} AND v.import_id IS DISTINCT FROM ${notFrom}))`,
});
