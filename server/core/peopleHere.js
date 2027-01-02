// server/core/peopleHere.js · IMPORT-15. EVERYBODY IN THE ORGANIZATION, as a file's rows are matched against them, oldest first.
// Moved from server/imports/combined.js. The rules for who a row is stay in server/imports/existingPeople.js. Reading only.
"use strict";
const withEmail = (q, orgId) => q(
    "SELECT id, name, salutation, middle_name, suffix, file_name_as_written, LOWER(email) AS e, external_donor_id FROM donors WHERE org_id=? AND email IS NOT NULL AND email != '' AND deleted_at IS NULL ORDER BY created_at, id",
    [orgId]);
// with a number from an old system, its own or one a merge brought along
const withFileId = (q, orgId) => q(
    `SELECT d.id, d.name, d.salutation, d.middle_name, d.suffix, d.file_name_as_written, d.email, d.spouse_name, h.name AS hh_name, d.external_donor_id, d.external_donor_ids
       FROM donors d LEFT JOIN households h ON h.id = d.household_id AND h.org_id = d.org_id
      WHERE d.org_id=? AND d.deleted_at IS NULL
        AND (d.external_donor_id IS NOT NULL OR d.external_donor_ids IS NOT NULL)
      ORDER BY d.created_at, d.id`, [orgId]);
const everybody = (q, orgId) => q("SELECT id, name, email, external_donor_id FROM donors WHERE org_id=? AND deleted_at IS NULL", [orgId]);
module.exports = { withEmail, withFileId, everybody };
