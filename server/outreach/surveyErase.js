// server/outreach/surveyErase.js · FIX-241. AN ERASED PERSON HAS NO SURVEY ANSWERS.
// The ones on their record, and the ones sent with one of their addresses before they were on file. An anonymous answer says
// nothing of who sent it, so it is nobody's and stays. Loaded by server/boot/signalReaders.js.
"use strict";
const ALSO = require("../erasure/alsoErase");
ALSO.on("survey-answers", ({ step, orgId, donorId, emails }) => step(
  `DELETE FROM survey_responses WHERE org_id = $1 AND anonymous IS NOT TRUE AND (donor_id = $2 OR (donor_id IS NULL AND LOWER(TRIM(respondent_email)) = ANY($3::text[])))`, [orgId, donorId, emails || []]));
// And the copy of their data has the same ones. `alone`: the addresses nobody else here has.
ALSO.onExport("surveyAnswers", ({ rows, orgId, ids, alone }) => rows(`SELECT s.title AS survey, r.respondent_name, r.respondent_email, r.answers, r.submitted_at FROM survey_responses r LEFT JOIN surveys s ON s.id = r.survey_id AND s.org_id = r.org_id
   WHERE r.org_id = $1 AND r.anonymous IS NOT TRUE AND (r.donor_id = ANY($2::text[]) OR (r.donor_id IS NULL AND LOWER(TRIM(r.respondent_email)) = ANY($3::text[]))) ORDER BY r.submitted_at`, [orgId, ids, alone]));
