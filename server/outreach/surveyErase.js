// server/outreach/surveyErase.js · FIX-241. AN ERASED PERSON HAS NO SURVEY ANSWERS.
// The ones on their record, and the ones sent with one of their addresses before they were on file. An anonymous answer says
// nothing of who sent it, so it is nobody's and stays. Loaded by server/boot/signalReaders.js.
"use strict";
require("../erasure/alsoErase").on("survey-answers", ({ step, orgId, donorId, emails }) => step(
  `DELETE FROM survey_responses WHERE org_id = $1 AND anonymous IS NOT TRUE AND (donor_id = $2 OR (donor_id IS NULL AND LOWER(TRIM(respondent_email)) = ANY($3::text[])))`, [orgId, donorId, emails || []]));
