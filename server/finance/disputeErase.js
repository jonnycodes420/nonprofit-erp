// server/finance/disputeErase.js · FIX-241. A gift the bank took back is kept whole, so it can be put back if the bank returns it. An erased
// person's is kept without their words. Loaded by server/boot/signalReaders.js.
//
// Somebody else's letter about a tribute gift was to be sent to them: their street goes from it. It is no word anybody could look for, so it
// goes with the name or the address it stands beside (the name alone only when no other address is there).
"use strict";
require("../erasure/alsoErase").onFamily("disputes", async ({ step, orgId, about: { ids } }) => {
  await step(`UPDATE dispute_reversals SET gift_snapshot = gift_snapshot || '{"notes":null,"memo":null,"tribute_name":null,"quid_pro_quo_desc":null,"refund_reason":null,"property_description":null,"cheque_asset_id":null,"custom_fields":{}}'::jsonb
     WHERE org_id = $1 AND gift_snapshot ->> 'donor_id' = ANY($2::text[])`, [orgId, ids]);
});

require("../erasure/alsoErase").onFamily("tribute-letters", async ({ step, orgId, about }) => {
  const p = require("../erasure/eraseWords").pattern({ ...about, emails: [] }, { as: "name" }), mine = "lower(btrim(notify_email)) = ANY($2::text[])";
  await step(`UPDATE tribute_notices SET notify_address = NULL WHERE org_id = $1 AND (${mine}${p ? ` OR (notify_name ~* $3 AND COALESCE(btrim(notify_email), '') = '')` : ""})`, [orgId, about.emails, ...(p ? [p] : [])]);
});
