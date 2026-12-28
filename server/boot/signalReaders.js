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
require("../imports/depositSlips");   // FIX-86: the bank slips still standing (server/core/deposits.js)
require("../give/planFailure");   // FIX-86: a failed card's plan, and its task (server/core/cardFailed.js)
require("../tasks/cardFailedTask");
require("../qbo/companyName");   // FIX-86: which QuickBooks company it is (server/core/accountNames.js)
require("../majorGifts/plannedLine");   // FIX-87: a planned gift and its timeline line (server/donors/ownLine.js)
require("../give/tributeTold");   // FIX-92: who a gift's tribute tells (server/core/giftTold.js)
require("../give/planStart");   // FIX-87: a canceled plan closes its welcome (server/donors/planHistory.js)
require("../thanks/welcomeClose");
require("../majorGifts/autoMoves");   // FIX-95: what an import's undo asks of the moves and the unsubscribes (server/core/importPeople.js)
require("../outreach/askedToStop");
require("../volunteers/stillOne");
