// server/outreach/giftThankYou.js · FIX-103. IS THE THANK-YOU FOR THIS GIFT READY?
//
//   GET /thank-yous/for-gifts?ids=a,b   { gifts: [{ giftId, state, draftId, covers, day, reason }] }, all of one sitting in one read
//
// The message a saved gift shows (client/src/components/gifts/SavedGift.jsx) asks this a few times and stops. The answer is
// shared/numbers/thankBacklog.js lettersFor: draftStates and the thank-you list's own rule, so the message never offers a
// letter the list would not. It reads only, and only this organization's gifts. One it can't find
// (removed a moment later, or never here) is left out of the answer: the message is still up when a gift is deleted under it,
// and that is not an error to show her. So it is a list to filter, not one gift's own address, which would owe a 404.
"use strict";
const express = require("express");
const { lettersFor } = require("../../shared/numbers/thankBacklog");

const routers = { r1: express.Router() };
const MOST = 200;   // gifts asked about at once: one sitting of Save and add another

function mount({ query, requireAuth, wrap, THANK_YOU_PLEDGE_FLOOR_CENTS }) {
  routers.r1.get("/thank-yous/for-gifts", requireAuth, wrap(async (req, res) => {
    const orgId = req.user.orgId;
    const ids = String(req.query.ids || "").split(",").filter(Boolean).slice(0, MOST).map(s => s.slice(0, 64));
    const since = await require("../../routes/crm").reportHooks.thanksSince(orgId);
    const found = await lettersFor(query, orgId, ids, { since, floorCents: THANK_YOU_PLEDGE_FLOOR_CENTS });
    res.json({ gifts: [...found].map(([giftId, s]) => ({ giftId, ...s })) });
  }));
}
module.exports = { routers, mount };
