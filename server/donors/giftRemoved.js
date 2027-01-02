// server/donors/giftRemoved.js · FIX-61. A GIFT IS ABOUT TO LEAVE THE FILE, INSIDE ITS OWN TRANSACTION.
// Stripe's full refund and lost dispute, and a void in QuickBooks (FIX-272), delete the gift's row. A product that names gifts
// (Outreach's shared thank-you drafts) says here what it must let go of first, so Core's webhook never reaches into that product (PRODUCTS-1).
"use strict";
const listeners = new Map();
// fn(client, { orgId, giftId, who, why, via }); `why` is said on the timeline (FIX-309); registered at boot (server/boot/steps-2.js), once per name.
const on = (name, fn) => { listeners.set(name, fn); };
async function removing(client, orgId, giftId, { who, why, via = "stripe" }) { for (const fn of listeners.values()) await fn(client, { orgId, giftId, who, why, via }); }
module.exports = { on, removing };
