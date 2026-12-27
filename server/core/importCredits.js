// server/core/importCredits.js · FIX-92 item 6. The soft credits one import made, for its check page (server/onboard/alsoInFile.js).
"use strict";
const GP = require("../../shared/numbers/giftPerson");

// The soft credits this import made: on its own gifts, and on gifts already in Steward (giftExtras.heldSoftCreditIds).
async function softCreditsOf(query, orgId, importId, summary) {
  const held = (summary && summary.giftExtras && summary.giftExtras.heldSoftCreditIds) || [];
  return query(`SELECT ${GP.PERSON_NAME("sd")} AS credited, ${GP.PERSON_NAME("d")} AS giver, ROUND(g.amount * 100)::bigint::float8 AS cents
      FROM gift_soft_credits sc
      JOIN gifts g ON g.id = sc.gift_id AND g.org_id = sc.org_id
      JOIN donors sd ON sd.id = sc.donor_id AND sd.org_id = sc.org_id AND sd.deleted_at IS NULL
      JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id AND d.deleted_at IS NULL
     WHERE sc.org_id = ? AND (g.import_id = ? OR sc.id = ANY(?::text[]))
     ORDER BY g.date, sd.name, sc.id`, [orgId, importId, held]);
}

module.exports = { softCreditsOf };
