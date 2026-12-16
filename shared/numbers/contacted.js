// shared/numbers/contacted.js · AGENT-6. WHAT COUNTS AS CONTACT.
//
// A call, a meeting, an email or a stewardship touch logged with the person. A note on the record, a receipt and a bulk
// mailing are not contact. The Donors list's "Last contact" column and filter, and Atlas, read the types here.
"use strict";
const CONTACT_TYPES = Object.freeze(["call", "meeting", "email", "stewardship"]);
const CONTACT_IN = CONTACT_TYPES.map(t => `'${t}'`).join(",");
// SQL: interaction row `i` is a contact.
const IS_CONTACT = (i = "i") => `${i}.type IN (${CONTACT_IN})`;
module.exports = { CONTACT_TYPES, IS_CONTACT };
