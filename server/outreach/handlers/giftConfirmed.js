// server/outreach/handlers/giftConfirmed.js · FIX-70 item 5. "The amount is right" was pressed, so what waited for it
// (the thank-you draft, the step, the journeys; server/outreach/giftDay.js) runs now. Core's confirm says it happened
// (server/donors/giftConfirm.js onConfirmed) and never reaches into this product (PRODUCTS-1).
"use strict";
require("../../donors/giftConfirm").onConfirmed("giftDay", (deps, { orgId }) => require("../giftDay").releaseDueHolds(deps, { orgId }));
