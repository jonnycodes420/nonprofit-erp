// server/reports/sourceModules.js · COMMS-3. THE FIGURE SOURCES THAT LIVE IN THEIR OWN MODULES.
// figureSources.js merges these into SOURCES. Moved out of figureSources.js (which sits at its
// big-files ceiling) unchanged: each line is one module's sources, with the brief that added it.
"use strict";

module.exports = function sourceModules({ FigureParamError, query }) {
  return Object.assign({},
    // HISTORY-1: By year (the profile) and Year over year (Reports), in their own module.
    require("./yoySources")({ FigureParamError }),
    require("./movesSource")({ FigureParamError }),   // AGENT-6: why giving changed, person by person
    require("./ledgerSources")({ FigureParamError }),   // TRUTH-3: the ledger's three figures
    require("../donors/broughtInSources")(), require("../donors/householdSources")(),   // CONNECT-1: who someone brought in; HOUSEHOLD-1: a household row's this year
    require("../donors/recordsGapSources")(),   // FLOWS-10 item 14: who is on the Donors tab and not a record
    require("../onboard/totalsSources")(),   // ONBOARD-3: what explains a year that differs from the old system
    require("../volunteers/volunteerSources")(), require("../donors/givesThroughSources")(),   // VOL-3: the Volunteers header cards open their rows; NUMBERS-8: Gives through
    require("../outreach/audienceSources")({ FigureParamError, query }),   // COMMS-3: Audience's reach bar and cards
    require("../outreach/campaignAudienceSource")({ FigureParamError }),   // DONOR-3: the email editor's Who it goes to
    require("../outreach/thanksSources")({ query }),   // NUMBERS-10 item 2: the gifts older than the thank-you window
    require("../majorGifts/plannedSources")(),   // HOME-7: Home's Planned giving card, the people who hold a bequest
    require("../finance/xeroSources")(),   // CONNECT-5: the gifts waiting to go to Xero
    require("../imports/migrations/sources")({ query }),   // MIGRATE-1: the verification sheet
    require("../imports/checkTable").sources({ query }),   // FIX-65: an import's check page, one table
    require("../finance/booksMorning").sources({ FigureParamError }),   // BOOKS-1: the morning check's three figures
    require("../outreach/madeSources")(), require("../memberships/monthlySources")(),   // COMMS-4: sent for you, who hasn't heard since, monthly members
    require("../org/brandUses").usesSource({ pages: id => require("../give/publicPages").listPagesFlat(id),   // COMMS-4: where the brand shows, from each product's own list
      emails: id => require("../outreach/made").emailsMade(id, { typesFor: require("../../routes/mailTypes").typesFor }) }),
    require("../atlas/weekSources")(),   // ATLAS-17 item 6: what changed this week, people added and imports
    require("../core/bellSources")({ query }),   // FIX-118: the gifts and refunds past the 40 the bell lists
    require("../outreach/journeyAddSources")(),   // FIX-206: who an add to a journey started before it stopped, and who it didn't reach
    require("./printNamesSources")({ FigureParamError, query }),   // FIX-200: the gifts behind a printed name, and who isn't on the list
    require("../core/phone/sources")({ query }),   // FIX-119: the gifts that would have rung her phone
  );
};
