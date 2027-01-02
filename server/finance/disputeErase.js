// server/finance/disputeErase.js · FIX-241. A gift the bank took back is kept whole, so it can be put back if the bank returns it. An erased
// person's is kept without their words. Loaded by server/boot/signalReaders.js.
"use strict";
require("../erasure/alsoErase").onFamily("disputes", async ({ step, orgId, about: { ids } }) => {
  await step(`UPDATE dispute_reversals SET gift_snapshot = gift_snapshot || '{"notes":null,"memo":null,"tribute_name":null,"quid_pro_quo_desc":null,"refund_reason":null,"property_description":null,"cheque_asset_id":null,"custom_fields":{}}'::jsonb
     WHERE org_id = $1 AND gift_snapshot ->> 'donor_id' = ANY($2::text[])`, [orgId, ids]);
});
