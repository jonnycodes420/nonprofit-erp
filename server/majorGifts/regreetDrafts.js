// server/majorGifts/regreetDrafts.js · FIX-302. A waiting milestone draft nobody has reviewed follows the greeting
// after a death and its Undo (server/core/afterDeath.js). One somebody edited or reviewed is left as they wrote it.
"use strict";
const { run } = require("../../db");

const swapFirstLine = (orgId, donorId, from, to) => run(`UPDATE milestone_drafts SET body = ? || SUBSTR(body, ?::int)
    WHERE org_id = ? AND donor_id = ? AND body LIKE ? AND status = 'pending_review' AND reviewed_at IS NULL`,
  [to, from.length + 1, orgId, donorId, `${from}\n`.replace(/[\\_%]/g, "\\$&") + "%"]);

require("../core/afterDeath").on({ drafts: { milestone: swapFirstLine } });
