// server/give/handlers/giftStarts.js · FIX-70 item 6. A gift came from somebody, by any door (the form, Stripe, a file, a
// connected source, a check typed in): the gift they had started and not finished is finished, and its step on the Thread
// closes with it. Before this the step waited for the hourly sweep. Closing twice is closing once.
"use strict";
const OUTBOX = require("../../shared/outbox");
const STEPS = () => require("../giftStartSteps");

OUTBOX.on("gift.recorded", "giftStarts", p => STEPS().closeFinished(p.orgId, { donorIds: [p.donorId] }));
OUTBOX.on("donor.changed", "giftStarts", p => STEPS().closeFinished(p.orgId, { donorIds: p.donorIds }));
