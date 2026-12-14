// server/volunteers/erasedShift.js · SAFE-8 item 3. AN ERASED VOLUNTEER'S SHIFTS ARE KEPT AS HOURS, NOT AS A PERSON.
//
// Fleet (13 to 14 Dec): "Volunteers Records shows an erased person's Nov 24, 2026 3 h shift with Edit and Remove
// controls." Their hours stay in every hour total (the books of service are kept like the books of money), shown as
// "Erased volunteer" with no link (shared/numbers/giftPerson.js), and no one can change or remove them: the screen
// has no Edit or Remove on the row, and the server refuses both here, since neither route names a person and
// middleware/erasedGuard.js only reads the person a request names.
"use strict";
const { query } = require("../../db");

const KEPT = "These hours are kept from a volunteer who was erased. They count in your totals and can't be changed or removed.";

// Whether shift `id` (this org's) belongs to an erased person.
async function shiftOfErased(orgId, id) {
  const [r] = await query(`SELECT 1 FROM volunteer_shifts s JOIN donors d ON d.id = s.person_id AND d.org_id = s.org_id
                            WHERE s.id = ? AND s.org_id = ? AND d.erased_at IS NOT NULL`, [id, orgId]);
  return !!r;
}

// Express: answers 410 with the sentence when the shift in :id is an erased volunteer's; else next().
const refuseErasedShift = async (req, res, next) => {
  try { if (await shiftOfErased(req.user.orgId, String(req.params.id))) return res.status(410).json({ error: KEPT, sentence: KEPT }); next(); }
  catch (e) { next(e); }
};

module.exports = { KEPT, shiftOfErased, refuseErasedShift };
