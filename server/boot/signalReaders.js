// server/boot/signalReaders.js · SIGNALS-1. LOADS EACH PRODUCT'S SIGNAL READERS (server/core/signalSources.js).
// Wiring only (docs/architecture/products.json "wiring"): it is the one file that names every product's.
"use strict";
require("../core/signalReaders");
require("../pledges/signals");
require("../imports/bigJobs");   // FIX-71: the jobs running now (server/core/bigJobs.js)
require("../atlas/homeFacts");   // FIX-71: how many answers she pinned (server/core/homeFacts.js)
require("../events/signals");
require("../volunteers/signals");
require("../grants/signals");
require("../outreach/signals");
require("../thanks/giftCloses");   // FIX-70: what a thanked gift closes (server/donors/giftSignals.js onThanks)
require("../events/incomeKinds");   // QBO-2: what a gift bought (server/core/incomeKinds.js)
require("../pledges/incomeKinds");
require("../outreach/ownSteps");   // FIX-85: the step labels that are Steward's own words (server/insights/channel.js)
require("../receipts/featureState");   // ATLAS-28: what each feature is doing now (server/core/featureStates.js)
require("../mail/featureState");
require("../majorGifts/plannedLine");   // FIX-87: a planned gift and its timeline line (server/donors/ownLine.js)
require("../give/planStart");   // FIX-87: a canceled plan closes its welcome (server/donors/planHistory.js)
require("../thanks/welcomeClose");
