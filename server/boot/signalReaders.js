// server/boot/signalReaders.js · SIGNALS-1. LOADS EACH PRODUCT'S SIGNAL READERS (server/core/signalSources.js).
// Wiring only (docs/architecture/products.json "wiring"): it is the one file that names every product's.
"use strict";
require("../core/signalReaders");
require("../pledges/signals");
require("../imports/bigJobs");   // FIX-71: the jobs running now (server/core/bigJobs.js)
require("../donors/trashTwin");   // FIX-93: a new online person whose email is on somebody in the Trash
require("../atlas/regreetDrafts");   // FIX-302 (server/core/afterDeath.js)
require("../atlas/homeFacts");   // FIX-71: how many answers she pinned (server/core/homeFacts.js)
require("../atlas/personRows");   // FIX-96: whether Atlas has a line about this person (server/core/personHas.js)
require("../events/signals");
require("../volunteers/signals");
require("../grants/signals");
require("../outreach/signals");
require("../thanks/giftCloses");   // FIX-70: what a thanked gift closes (server/donors/giftSignals.js onThanks)
require("../pledges/heldByKey");   // FIX-152: the pledges an earlier import wrote (server/core/atOneEmail.js)
require("../pledges/pledgeLine");   // FIX-150: the line a changed pledge leaves (server/core/pledgeLines.js)
require("../pledges/healthDates");   // FIX-291: the dates Data health moved, and their Undo (server/core/pledgeDateFixes.js)
require("../imports/titlesReader");   // FIX-294: what a name was written with (server/dataHealth/writtenApart.js)
require("../events/auctionPlaced");   // FIX-163: the item an auction gift bought (server/core/auctionPlaced.js)
require("../events/auctionPaid");   // FIX-231: whether a won item is paid, and what stops asking when it is (server/core/itemPaid.js)
require("../outreach/itemPaid");
require("../receipts/itemReceipts");
require("../events/incomeKinds");   // QBO-2: what a gift bought (server/core/incomeKinds.js)
require("../pledges/incomeKinds");
require("../outreach/ownSteps");   // FIX-85: the step labels that are Steward's own words (server/insights/channel.js)
require("../receipts/featureState");   // ATLAS-28: what each feature is doing now (server/core/featureStates.js)
require("../mail/featureState");
require("../mail/mailboxAccess");   // FIX-186: closing a mailbox whose owner has left (server/core/mailboxDoors.js)
require("../imports/depositSlips");   // FIX-86: the bank slips still standing (server/core/deposits.js)
require("../give/finishLink").wire({ ...require("../events/startedOn"), giveKind: require("../volunteers/volunteerPage").GIVE_KIND_SQL });   // FIX-289: where "finish your gift" goes
require("../give/planFailure");   // FIX-86: a failed card's plan, and its task (server/core/cardFailed.js)
require("../give/planMove");   // FIX-93: a plan's own rows, when it moves to a live person (server/core/onlinePerson.js)
require("../give/planBackRows");   // FIX-161: a lost plan's row, put back (server/core/planBack.js)
require("../give/trashPlans");   // FIX-161: the plans that keep somebody in the Trash (server/donors/trashHolds.js)
require("../memberships/trashTerm");   // FIX-93: the term a gift renews when its member is in the Trash (server/core/onlinePerson.js)
require("../give/planChanges");   // FIX-199: what became of a running plan (server/core/runningPlans.js)
require("../give/chargingPlans");   // FIX-302: the gifts still running on somebody who died (server/core/afterDeath.js)
require("../thanks/afterDeathTasks");   // FIX-302: its task, and a waiting thank-you's greeting
require("../majorGifts/regreetDrafts");   // FIX-302: a waiting milestone draft's greeting
require("../memberships/planTerm");   // FIX-199: the membership a plan renews (server/donors/planLines.js)
require("../tasks/cardFailedTask");
require("../give/lateGifts");   // FIX-273: the monthly plans and the connections behind a silence (server/core/missedStep.js)
require("../tasks/lateSteps");
require("../tasks/quietTask");
require("../majorGifts/planBegan");
require("../tasks/openWork");   // FIX-318: the open steps and tasks somebody holds (server/core/openWork.js)
require("../qbo/companyName");   // FIX-86: which QuickBooks company it is (server/core/accountNames.js)
require("../majorGifts/plannedLine");   // FIX-87: a planned gift and its timeline line (server/donors/ownLine.js)
require("../give/tributeTold");   // FIX-92: who a gift's tribute tells (server/core/giftTold.js)
require("../give/giftDoors");   // FIX-118: the page, fundraiser or connection a gift came through (server/core/giftDoors.js)
require("../give/proposalAsk");   // FIX-159: whether a proposal that waited asks for more (server/shared/heldGiftAsk.js)
require("../give/planStart");   // FIX-87: a canceled plan closes its welcome (server/donors/planHistory.js)
require("../thanks/welcomeClose");
require("../thanks/contactStep");   // FIX-285: a contact, or a journey, never loses a gift's thank-you
require("../majorGifts/autoMoves");   // FIX-95: what an import's undo asks of the moves and the unsubscribes (server/core/importPeople.js)
require("../outreach/askedToStop");
require("../outreach/bellWaiting");   // FIX-134: the emails that wait for an admin's yes (server/core/bellWaiting.js)
require("../outreach/unsubscribeRows");   // FIX-146: the stopped address and the sequences (server/core/unsubscribed.js)
require("../outreach/surveyErase");   // FIX-241: their survey answers go with them (server/erasure/alsoErase.js)
require("../atlas/erase");   // FIX-241: and what was told to Steward about them, their copies for the books, their household, the trash, files
require("../qbo/erase");
require("../qbo/changed");   // FIX-124: a sent gift whose campaign was given its ID (server/money/campaignByName.js)
require("../erasure/home");
require("../erasure/ownRows");
require("../erasure/uploads");
require("../imports/eraseJobs");
require("../admin/sales/bookingFiles");
require("../finance/disputeErase");
require("../volunteers/stillOne");
require("../majorGifts/dateReminders");   // FIX-116: the rows of a journey that starts from an own date (server/core/ownDates.js)
require("../majorGifts/fundAsks");   // FIX-264: who has an open ask for two funds (server/core/fundClash.js)
require("../majorGifts/draftedSteps");   // FIX-167: the sequence steps that became a draft (server/core/enrolledPerson.js)
require("../volunteers/since");   // FIX-128: when somebody first signed up to volunteer (server/core/volunteerSince.js)
require("../majorGifts/stageMoves");   // FIX-109: the moves, for the list of stage changes another tool reads (server/core/stageChanges.js)
require("../imports/headerWords");   // FIX-111: how a file names an amount, a day and an email (server/core/importWords.js)
require("../outreach/campaignName");   // FIX-109: what a gift's campaign is called now (server/core/campaignName.js)
require("../events/eventName");   // FIX-236: what a gift's event is called now (server/core/eventName.js)
require("../outreach/draftFund");   // FIX-236: a draft's words as a donor may read them (server/core/draftWords.js)
require("../receipts/receiptParts");   // FIX-301: what a gift of property is called (server/core/propertyWords.js)
require("../outreach/phoneAlerts");   // FIX-119: her meetings, and what her phone was sent (server/core/phone/door.js)
require("../receipts/giftPapers");   // FIX-212: what went out for a gift, and the day its import saved (server/core/savedGiftFacts.js)
require("../imports/savedDays");
require("../majorGifts/takeBack");   // FIX-240: what an Undo asks before it takes a row back (server/core/takeBack.js)
require("../outreach/takeBack");
require("../outreach/giftStarts");   // FIX-270: what a gift started (server/core/giftStarts.js)
require("../memberships/renewalBack");   // FIX-270: the term a gift renewed (server/core/renewalBack.js)
require("../memberships/giftPaid");   // FIX-272: the question before such a gift is deleted or refunded
require("../events/takeBack");
require("../volunteers/takeBack");
require("../groups/takeBack");
require("../mail/sendPlan");   // FIX-161: whether an email about a canceled plan would go (server/core/planTold.js)
