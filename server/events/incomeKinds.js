// server/events/incomeKinds.js · QBO-2 item 2. Programs' answers to "what did this gift buy?" (server/core/incomeKinds.js).
"use strict";
const { paidFor } = require("../core/incomeKinds");
paidFor("ticket", g => `EXISTS (SELECT 1 FROM event_attendees ea WHERE ea.org_id = ${g}.org_id AND ea.registration_gift_id = ${g}.id)`);
paidFor("membership", g => `EXISTS (SELECT 1 FROM memberships mb WHERE mb.org_id = ${g}.org_id AND mb.gift_id = ${g}.id)`);
paidFor("sale", g => `EXISTS (SELECT 1 FROM auction_items ai WHERE ai.org_id = ${g}.org_id AND ai.paid_gift_id = ${g}.id)`);
