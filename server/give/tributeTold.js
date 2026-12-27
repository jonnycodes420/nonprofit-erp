// server/give/tributeTold.js · FIX-92 item 6. The person a tribute tells, by name or else by email (server/core/giftTold.js).
"use strict";
require("../core/giftTold").toldBy(g => `(SELECT COALESCE(NULLIF(TRIM(tn.notify_name), ''), tn.notify_email) FROM tribute_notices tn
              WHERE tn.gift_id = ${g}.id AND tn.org_id = ${g}.org_id ORDER BY tn.created_at LIMIT 1)`);
