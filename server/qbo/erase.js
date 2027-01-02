// server/qbo/erase.js · FIX-241. WHAT THE COPY OF A GIFT FOR QUICKBOOKS OR XERO KEEPS OF AN ERASED PERSON.
//
// The row stays, so nothing is sent twice. Gone: the customer's name as it was sent, and the question "is this the same person?", which
// holds a name and an address. An entry that went out and was never answered is kept word for word so it can be finished as it was
// (tries.js). It isn't emptied, because an entry Steward can't describe could be sent a second time: the name in it, and in any other row
// of these tables, becomes "an erased person" (WORDS in server/erasure/personTables.js), and tries.js looks in QuickBooks before such an
// entry goes again.
"use strict";
const ALSO = require("../erasure/alsoErase");

ALSO.onFamily("bookkeeping", async ({ step, orgId, about }) => {
  const asks = "ask_customer ->> 'donorId' = ANY($2::text[])", gifts = "gift_id = ANY($3::text[])", args = [orgId, about.ids, await require("../erasure/personTables").idsIn(step, orgId, "gifts", about.ids)];
  await step(`UPDATE gift_bookkeeping_syncs SET sent_customer = NULL, ask_customer = NULL WHERE org_id = $1 AND (sent_donor_id = ANY($2::text[]) OR ${asks} OR ${gifts})`, args);
  await step(`UPDATE bookkeeping_entries SET ask_customer = NULL WHERE org_id = $1 AND (${asks} OR ${gifts}
     OR source_key IN (SELECT id FROM pos_sales WHERE org_id = $1 AND person_id = ANY($2::text[])))`, args);
});
