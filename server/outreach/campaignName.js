// server/outreach/campaignName.js · FIX-109. The name of a gift's campaign, for what another tool is told about the gift
// (server/connections/giftSays.js). Loaded by server/boot/signalReaders.js.
"use strict";
require("../core/campaignName").register(alias => `(SELECT cn.name FROM campaigns cn WHERE cn.id = ${alias}.campaign_id AND cn.org_id = ${alias}.org_id)`,
  orgId => require("../../db").query("SELECT id, name FROM campaigns WHERE org_id = ?", [orgId]));
