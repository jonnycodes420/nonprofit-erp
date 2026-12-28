// server/insights/notAGift.js · FIX-113. "NOT A GIFT" IS A WAY A PERSON TAKES A GIFT OUT.
// The payment stays in Finance as revenue, and a connection that reads back that far must not bring it in as a gift again.
// Registered with Core (server/connections/takenOut.js), which never reads this product's table itself.
"use strict";
require("../connections/takenOut").on("not_a_gift", "SELECT r.row_data AS g, r.donor_id FROM insight_reviews r WHERE r.org_id = ? AND r.decision = 'not_gift'");
