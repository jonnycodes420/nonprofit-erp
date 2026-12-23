// shared/numbers · NUMBERS-3. ONE HOME FOR EVERY GIVING NUMBER.
// docs/architecture/ARCHITECTURE.md "One home per number". Each module holds
// one concept: its SQL fragment and, where a screen needs it, its function.
"use strict";
module.exports = {
  fiscalYear: require("./fiscalYear"),
  wholeDollars: require("./wholeDollars"),   // PIPE-1
  orderFigures: require("./orderFigures"),   // ORDER-1
  money: require("./money"),
  allGifts: require("./allGifts"),
  countsInTotals: require("./countsInTotals"),
  unpostedGifts: require("./unpostedGifts"),
  ledgerSpan: require("./ledgerSpan"),   // POLISH-14: the ledger in a span (the board pack)   // POLISH-14: every gift on file, dated or not
  lifetime: require("./lifetime"),
  pipeline: require("./pipeline"),   // LEDGER-1: the Major Gifts pipeline, counted once
  driftFigures: require("./driftFigures"),   // LEDGER-1: Drift's heading from its rows
  reach: require("./reach"),   // COMMS-3: who you can reach, and how
  portfolioValue: require("./portfolioValue"),   // FLOWS-13
  givingBetween: require("./givingBetween"),
  lastGift: require("./lastGift"),
  thanks: require("./thanks"),   // FLOWS-14: which gifts wait for a thank-you
  firstGift: require("./firstGift"),
  retained: require("./retained"),
  retention: require("./retention"),   // FIX-67 item 2: retention this fiscal year, computed once
  deposited: require("./deposited"),
  donorTotals: require("./donorTotals"),
  events: require("./events"),
  lapse: require("./lapse"),
  tags: require("./tags"),
  households: require("./households"),
  everyone: require("./everyone"),   // INTEGRITY-1
  trash: require("./trash"),   // INTEGRITY-3
  ask: require("./ask"),
  pledges: require("./pledges"),
  fundSplit: require("./fundSplit"),   // LEDGER-2
  fundLines: require("./fundLines"),   // GIFTS-2
  goalPledges: require("./goalPledges"),   // GIFTS-2
  donorLabel: require("./donorLabel"),   // WALKB-2
  giftPerson: require("./giftPerson"),   // SAFE-8: who a gift or shift row names once the person was erased
  bunt: require("./bunt"),   // TRUTH-2
  journeyCounts: require("./journeyCounts"),   // FLOWS-20
  draftFigures: require("./draftFigures"),   // TRUTH-2
  draftRender: require("./draftRender"),   // TRUTH-3
  giftCount: require("./giftCount"),   // TRUTH-3
  wealthScore: require("./wealthScore"),   // WEALTH-1
  ledgerStatus: require("./ledgerStatus"),   // TRUTH-3
  defaultFund: require("./defaultFund"),   // LEDGER-3: the org's one unrestricted fund
  fundBooks: require("./fundBooks"),   // LEDGER-3: a fund's gifts beside its books
  fundCard: require("./fundCard"),
  fundScope: require("./fundScope"),   // SCOPE-1: a fund figure names its period; one display name per fund
  txnScope: require("./txnScope"),   // SCOPE-1: Transactions says what it counts and foots
  moneyInMonths: require("./moneyInMonths"),   // FIX-88: Finance's Money in, by month
  fundBridge: require("./fundBridge"),   // FIX-83: why two totals side by side differ
  fundGap: require("./fundGap"),   // NUMBERS-9: gifts on the books beside transactions in   // NUMBERS-8: a fund's card and its dialog, one function
  waitingToPost: require("./waitingToPost"),   // LEDGER-3: the waiting gifts, by deposit
  topDonors: require("./topDonors"),   // TRUTH-4
  atRisk: require("./atRisk"),   // TRUTH-4
  periodAmounts: require("./periodAmounts"),   // TRUTH-5
  scheduled: require("./scheduled"),   // TRUTH-6
  giftFacts: require("./giftFacts"),   // TRUTH-6
  financeBasis: require("./financeBasis"),   // TRUTH-6
  softThrough: require("./softThrough"),   // TRUTH-5
  pickable: require("./pickable"),   // FLOWS-12: erased means erased
  neverGave: require("./neverGave"),   // FLOWS-12: who in an audience never gave
  pledgeSchedule: require("./pledgeSchedule"),   // TRUTH-5
  lapseWords: require("./lapseWords"),   // TRUTH-5
  nextSteps: require("./nextSteps"),   // ACCESS-3
  broughtIn: require("./broughtIn"),   // CONNECT-1
  served: require("./served"),   // VOL-3: hours count on or before today
  volunteerStatus: require("./volunteerStatus"),   // VOL-3: Active, Paused, Former
};
