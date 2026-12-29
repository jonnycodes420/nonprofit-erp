// server/outreach/handlers/giftWebhooks.js · FIX-109. A NEW GIFT IS TOLD TO THE TOOLS THAT ASKED, WHICHEVER WAY IT CAME IN.
//
// It was one line in the public API, so a gift from Stripe, a giving page, a check or the form told nobody. It writes waiting rows
// (server/connections/webhooksOut.js tellGift) and posts nothing.
//
// WHICH GIFTS is the rule every live trigger uses (giftFacts.js `fires`): never an import and never old history, because a Zap may write
// to donors and a file of old gifts would set off thousands. One thing differs. "Already thanked elsewhere" is a reason not to thank
// again, not a reason to stay silent: a grant's payment she typed today carries it, and is told.
//
// Idempotent: a message is keyed by the gift, and an address has one row a key.
"use strict";
const OUTBOX = require("../../shared/outbox");
const { storedCents } = require("../../money/cents");
const { fires } = require("./giftFacts");

const live = p => fires({ ...p, thankedElsewhere: false });
const refund = p => storedCents(p.amount) < 0 && !p.oldHistory && !p.fromImport;   // tellGift asks whether it is really one

OUTBOX.on("gift.recorded", "giftWebhooks", (p, deps) => deps.tellGift({ orgId: p.orgId, giftId: p.giftId }), { applies: p => live(p) || refund(p) });
