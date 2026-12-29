// server/core/runningPlans.js · FIX-199. A RUNNING MONTHLY GIFT, FOR WHOEVER ISN'T GIVING.
//
// Stripe's webhook, the late-card emails and the supporter's own page each need to know what became of a plan, or to stop
// one. Giving owns plans and every change to them (server/give/planChanges.js, which registers itself here).
"use strict";
let PLANS = null;
const onPlans = p => { PLANS = p; };
const plans = () => { if (!PLANS) require("../boot/signalReaders"); return PLANS; };
module.exports = { onPlans, plans };
