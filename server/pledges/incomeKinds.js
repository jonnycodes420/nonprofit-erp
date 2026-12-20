// server/pledges/incomeKinds.js · QBO-2 item 2. A payment on an employer's match is a matching gift (server/core/incomeKinds.js).
"use strict";
require("../core/incomeKinds").paidFor("matching", g => `EXISTS (SELECT 1 FROM pledges mp WHERE mp.org_id = ${g}.org_id AND mp.id = ${g}.pledge_id AND mp.is_match = true)`);
