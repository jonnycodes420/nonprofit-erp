// server/give/handlers/giftStarts.js · FIX-70 item 6. A gift came from somebody, by any door (the form, Stripe, a file, a
// connected source, a check typed in): the gift they had started and not finished is finished, and its step on the Thread
// closes with it. Before this the step waited for the hourly sweep.
//
// Told once per org, not a job per gift (SPEED-4, outbox.onRelayed): an import of 2,465 gifts queued 2,465 of these and
// the undo waited behind them. One statement closes every start the batch finished; one missed is closed by the sweep.
"use strict";
const OUTBOX = require("../../shared/outbox");

OUTBOX.onRelayed(["gift.recorded", "donor.changed"], orgId => require("../giftStartSteps").closeFinished(orgId));
