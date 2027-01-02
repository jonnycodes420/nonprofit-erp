// shared/numberCensus.js — BUILD-97 Part 2. EVERY NUMBER ON SCREEN HAS A
// SENTENCE UNDER IT A DIRECTOR CAN REPEAT.
//
// BUILD-86 C.3 made this true of the four dashboards and stopped there:
// `shared/dashboards.js` refuses to let a metric reach a board screen without a
// one-sentence definition, and `tests/dashboards.test.js` walks the registry.
// Everywhere else a figure could appear with nothing under it — which is how
// "Score 77/99" sat beside somebody's name for months, and how "Weighted
// forecast · by stage" reached a screen where "by stage" was the whole
// explanation of a number built from six invented probabilities.
//
// ── THE THREE RULES A NUMBER HAS TO PASS ───────────────────────────────────
//   1. It is computed from the ORGANISATION'S OWN ROWS. Nothing here looks
//      outside the customer's own file — no screening, no sector model, no
//      estimate of what somebody could afford.
//   2. It can be stated in ONE PLAIN SENTENCE. If the honest explanation needs
//      a paragraph, the number is doing more than one job and should be two
//      numbers or none.
//   3. THAT SENTENCE IS ON THE SCREEN — inline, or on a hover that is reachable
//      by keyboard and readable by a screen reader. A definition in a source
//      comment is a definition that does not exist.
//
// A number that fails any of the three comes off. The full survey, including
// everything that was counted and everything that was removed, is in
// audit/BUILD-97-NUMBER-CENSUS.md; this file is the part the suite walks.
//
// Pure: no DB, no network, no clock, no JSX.

export const HOVER = "hover";     // reachable by keyboard, exposed to a reader
export const INLINE = "inline";   // rendered under the figure, always visible

// `testid` is the element the suite finds; `sentence` is the exact string that
// must be on the screen — ONE string, from here to the render, never two copies
// that drift. `computation` is for the census document and the next person.
export const NUMBER_CENSUS = [
  // ── HOME (the rail) ──────────────────────────────────────────────────────
  // These three already rendered their definitions inline before this build;
  // they are in the registry so they cannot quietly lose them.
  {
    id: "home.open",
    surface: "Home",
    label: "Open follow-ups",
    computation: "COUNT(threads WHERE closed_at IS NULL), org-scoped, the caller's own by default",
    sentence: "Every donor with a next step planned and not yet done.",
    where: INLINE,
    testid: "rail-def-open",
  },
  {
    id: "home.today",
    surface: "Home",
    label: "Due today",
    computation: "the same open threads, filtered to due_date == the org's civil today",
    sentence: "Next steps whose date is today, in your organization's timezone.",
    where: INLINE,
    testid: "rail-def-today",
  },
  {
    id: "home.failed",
    surface: "Home",
    label: "Cards that failed this week",
    computation: "recurring_subscriptions with first_failed_at inside seven days and no payment since",
    sentence: "A recurring card that declined in the last seven days and has not gone through since.",
    where: INLINE,
    testid: "rail-def-failed",
  },

  // ── THE DONOR PROFILE ────────────────────────────────────────────────────
  // The three tiles that survive. The fourth — "Giving strength 77/99" — does
  // not; see the census document, and `tests/build97-numbers.test.js` asserts
  // it no longer renders here.
  {
    id: "profile.lifetime",
    surface: "Donor profile",
    label: "Lifetime",
    computation: "figureSources donor-lifetime: SUM of every gifts row for this donor, to the cent; a refund is a negative gift and comes off it",
    sentence: "Every gift on this record added up. Their own giving only: a household total is shown separately, and soft credit never moves this figure. Click it for the gifts behind it.",
    where: HOVER,
    testid: "dp-tile-def-Lifetime",
  },
  {
    id: "profile.lastGift",
    surface: "Donor profile",
    label: "Last gift",
    computation: "figureSources donor-last-gift: the most recent gifts row for this donor, LIMIT 1",
    sentence: "The most recent gift on this record, and the day it arrived. Click it for the gift itself: its fund, and how it was paid.",
    where: HOVER,
    testid: "dp-tile-def-Last gift",
  },
  {
    id: "profile.contact",
    surface: "Donor profile",
    label: "Last contact",
    computation: "figureSources donor-contact-gap: whole days between the org's civil today and the most recent conversation (meetings.js conversationsWith, COUNTS-1: a held meeting, a call, a handwritten note, an email sent or received, a text, a gift sent, an event invite or any touch logged through Log a touch (TOUCH-1), an ask, a stewardship touch, a note marked as a conversation, or an event they came to; a plain note, a newsletter or a gift on its own is not one)",
    sentence: "How long since the last contact with them: a call, a meeting, an email sent or received, a note marked as a conversation, or an event they came to. A gift on its own does not count. Click it for every contact on the record, most recent first.",
    where: HOVER,
    testid: "dp-tile-def-Last contact",
  },
  // PROFILE-1 — the fourth figure. An open ask is what an officer came to the
  // record to check, and until now it was only readable by counting the
  // proposal rows by eye.
  {
    id: "profile.openAsk",
    surface: "Donor profile",
    label: "Open ask",
    computation: "figureSources donor-open-ask: SUM of target_amount over this donor's opportunities whose proposal_stage is one of proposalShape.OPEN_STAGE_KEYS",
    sentence: "What this person is being asked for right now: every proposal still in flight, at the amount it asks for. A proposal they have said yes or no to is no longer open and is not in it.",
    where: HOVER,
    testid: "dp-tile-def-Open ask",
  },

  // PROFILE-1 (header) — the second of the header's seven numbers.
  {
    id: "profile.thisYear",
    surface: "Donor profile",
    label: "This fiscal year",
    computation: "figureSources donor-gifts-between: SUM of this donor's gifts rows dated from the start of the org's fiscal year (NUMBERS-2) to the org's civil today, soft and matching credit rows left out (FIX-51); a refund comes off it",
    sentence: "Every gift on this record since the start of your fiscal year, added up. A refund comes off it. Soft and matching credits are not in it. A gift with no date is not in it, because its year is not known. Click it for the gifts behind it.",

    where: HOVER,
    testid: "dp-tile-def-This fiscal year",
  },

  // IMPORT-4: gifts with no date, said under This year.
  {
    id: "profile.undated",
    surface: "Donor profile",
    label: "Gifts with no date",
    computation: "figureSources donor-undated-gifts: COUNT of this donor's gifts rows whose date IS NULL (an import that gave no day); they are in Lifetime, the count and the average, and in no figure for a span of time",
    sentence: "Gifts that came in with no date. They count in Lifetime, the gift count and the average, and in no figure for a span of time, because their year is not known. One that came in the same file as an old total is already inside that total, so Lifetime doesn't add it again.",
    where: HOVER,
    testid: "dp-fig-undated",
  },

  // FIX-49: soft and matching credits, their own figure under Lifetime.
  {
    id: "profile.softCredit",
    surface: "Donor profile",
    label: "Soft credit",
    computation: "figureSources donor-soft-credit: SUM of what each soft credit crediting this donor is worth now (shared/numbers/creditKept.js: less anything given back) plus this donor's own soft or matching credit rows (creditTypes.js); never added to Lifetime",
    sentence: "Gifts this person is credited with but did not give themselves: someone else's gift credited to them, less anything given back, and soft or matching credits. It is never added to Lifetime, a campaign, a goal or an average. Click it for the gifts behind it.",
    where: HOVER,
    testid: "dp-tile-def-Soft credit",
  },

  // INT-BUILD-1 — the two figures a calendar and an inbox make possible.
  {
    id: "profile.lastMet",
    surface: "Donor profile",
    label: "Last met",
    computation: "figureSources donor-last-met: whole days between the org's civil today and the most recent meeting: a calendar meeting with them that has started, or a meeting interaction (a logged calendar meeting counts once, as its interaction)",
    sentence: "How long since anyone here last met them, from a connected calendar or a meeting logged by hand. Click it for every meeting, most recent first.",
    where: HOVER,
    testid: "dp-tile-def-Last met",
  },
  {
    id: "profile.lastEmail",
    surface: "Donor profile",
    label: "Last email",
    computation: "figureSources donor-last-email: whole days between the org's civil today and the most recent email interaction with them",
    sentence: "How long since the last email with them, either direction, from a connected inbox, the BCC address or logged by hand. Click it for every email, most recent first.",
    where: HOVER,
    testid: "dp-tile-def-Last email",
  },

  // BUILD-98 Part 1 — soft credit. Shown only on a record somebody else's gift
  // credits, and always as TWO figures: their own money first, then the same
  // with soft credit added, so the second can never be read as the first.
  {
    id: "profile.creditHard",
    surface: "Donor profile",
    label: "Their own giving",
    computation: "server.js donorCreditTotals hardCents: figureSources donor-lifetime, the same figure as Lifetime (no soft or matching credit rows), repeated beside the soft-credit total it is compared with",
    sentence: "Money this person gave themselves. Gifts that only credit them are not in it.",
    where: HOVER,
    testid: "credit-hard",
  },
  {
    id: "profile.creditWithSoft",
    surface: "Donor profile",
    label: "With soft credit",
    computation: "server.js donorCreditTotals hardPlusSoftCents: figureSources donor-lifetime + donor-soft-credit (gift_soft_credits crediting this person, plus their own soft and matching credit rows)",
    sentence: "Their own giving plus their soft credit: gifts other people made that credit them, such as a grant they recommended from a donor-advised fund, and soft or matching credits. No report or total adds this in.",
    where: HOVER,
    testid: "credit-hard-soft",
  },

  // ── THE DONOR LISTS ──────────────────────────────────────────────────────
  // Giving strength SURVIVES as a list column and does NOT survive as a tile
  // on the profile — the census document has the reasoning, and it is not a
  // contradiction: a column is a sort order across a list, and a tile beside
  // one person's name is a verdict on that person.
  {
    id: "list.givingStrength",
    surface: "Donor directory · Re-engage",
    label: "Giving strength",
    // LIST-6: the stored score the profile and the sort read (donor_scores.generosity), not a second formula.
    computation: "donor_scores.generosity (engagement.js): lifetime, last 24 months, years given, a monthly gift, giving more; each a percentile among your donors",
    sentence: "How strong this donor's giving has been with you, from 1 to 100, against your own donors: lifetime giving, the last 24 months, how many of the last five years they gave, a monthly gift running now, and giving more than the year before. The same number as on their profile. It is NOT an estimate of what they could afford to give: nothing here looks outside your own records.",
    where: HOVER,
    testid: "dir-def-giving-strength",
  },

  // ── PIPELINE ─────────────────────────────────────────────────────────────
  {
    id: "pipeline.open",
    surface: "Pipeline",
    label: "Open asks",
    computation: "SUM(opportunities.target_amount WHERE status='open')",
    sentence: "What you have actually asked for and not yet heard back on, added up.",
    where: HOVER,
    testid: "pipe-def-open",
  },
  {
    // THE ONE THAT NEARLY DID NOT SURVIVE. Its sub-label was the two words "by
    // stage", which is not an explanation of anything: the figure multiplies
    // each open ask by a fixed probability attached to the donor's pipeline
    // stage, and those six probabilities are a judgement somebody made once.
    // It survives because the probabilities ARE stateable and they ARE in a
    // constants table (STAGE_WEIGHT, server.js) — but only with them said out
    // loud, and only with the warning that they are not measured.
    id: "pipeline.weighted",
    surface: "Pipeline",
    label: "Weighted forecast",
    computation: "SUM(open ask × STAGE_WEIGHT[donor.stage]) with prospect .1 / qualify .2 / cultivate .4 / solicit .7 / steward .9 / lapsed .05",
    sentence: "Each open ask multiplied by a fixed likelihood for the stage that donor is in, 10% at Prospect, 20% Qualify, 40% Cultivate, 70% Solicit, 90% Ongoing care. Those percentages are a working assumption, not anything measured from your file.",
    where: HOVER,
    testid: "pipe-def-weighted",
  },
  {
    id: "pipeline.closed",
    surface: "Pipeline",
    label: "Closed this FY",
    computation: "SUM(opportunities.gift_amount WHERE status='won' AND closed_at inside the org's fiscal year)",
    sentence: "Asks marked won since the start of your fiscal year, at the amount that actually came in.",
    where: HOVER,
    testid: "pipe-def-closed",
  },

  // ── RECURRING ────────────────────────────────────────────────────────────
  {
    id: "recurring.mrr",
    surface: "Recurring giving",
    label: "Monthly recurring revenue",
    computation: "SUM of each live card subscription's and each active offline plan's monthly-equivalent amount (a yearly gift counted as a twelfth, a weekly one as 52 twelfths)",
    sentence: "What your live recurring gifts come to in a month, card plans and the offline plans staff recorded. A yearly gift counts as a twelfth of itself. A cancelled one counts as nothing the moment it stops.",
    where: HOVER,
    testid: "rec-def-mrr",
  },
];

export const censusById = (id) => NUMBER_CENSUS.find(n => n.id === id) || null;

// ── THE INDEX OF FIGURES (HOUSE-2 item 5) ──────────────────────────────────
// Every module that works out or decides a figure, with the one thing it answers. Look here before writing one: if
// the question is listed, call that module. A new module is added here in the same PR, and arch-check's
// `figure-census` fails a module missing from this list, or a line whose module is gone. No screen imports it.
export const FIGURE_MODULES = {
  "server/numbers/cameDue.js": "moves stored totals when a scheduled gift's day comes",
  "server/numbers/numberCheck.js": "the nightly check of every org's numbers",
  "server/numbers/screenTotals.js": "the totals a screen reads, each asked of the modules above",
  "shared/numbers/ago.js": "the words for how many days ago: today, yesterday, N days ago",
  "shared/numbers/allGifts.js": "every gift on file, dated or not",
  "shared/numbers/bellMoney.js": "the gifts of the org's big-gift size and the refunds that ring the bell lately (FIX-77)",
  "shared/numbers/unpostedGifts.js": "counted gifts the ledger does not carry yet, by month (Monthly Breakdown and revenue)",
  "shared/numbers/sentGift.js": "a gift as it was when it went to QuickBooks, in one line, and its amount today less refunds (FIX-296)",
  "shared/numbers/creditKept.js": "what a soft credit is worth now: never more than was kept of its gift (FIX-213)",
  "shared/numbers/campaignOpens.js": "how many of a campaign's emails were opened, per campaign",
  "shared/numbers/countsInTotals.js": "whether a gift counts in a total: confirmed, received, not undone, its person not erased; the Waiting to confirm line",
  "shared/numbers/pageProgress.js": "a giving page's goal, raised and givers: its campaign's, or its own",
  "shared/numbers/amount.js": "reads an amount from text, to the cent",
  "shared/numbers/typedAmount.js": "digits to cents, and an amount typed in a box",
  "shared/numbers/compute.js": "Atlas's calculator: add, subtract, difference, remaining and percent, in whole cents, with the working",
  "shared/numbers/migrationLedger.js": "an import's gifts as they stand now, for its verification sheet",
  "shared/numbers/migrationSheet.js": "a verification sheet's lines: the old system's number, Steward's, and the named parts between",
  "shared/numbers/givenByName.js": "who gave by name in a year, home by home, and what is left of it after refunds (the annual report's names)",
  "shared/numbers/anniversary.js": "the day a giving anniversary falls on",
  "shared/numbers/anonymousGifts.js": "which gifts are anonymous: marked so, or given with no name",
  "shared/numbers/answerUnit.js": "the unit an Atlas answer's figure carries",
  "shared/numbers/ask.js": "the suggested ask",
  "shared/numbers/askRows.js": "what the one rule for asks reads about some people, for a move made at the request",
  "shared/numbers/atRisk.js": "the money at risk when someone stops giving",
  "shared/numbers/attach.js": "how a figure's source is attached",
  "shared/numbers/audienceReasons.js": "who in an audience can't get it, and why",
  "shared/numbers/bankDay.js": "the day the deposits file puts a gift on, and why that file differs from the gift file",
  "shared/numbers/booksGifts.js": "the deposited gifts the QuickBooks morning check compares",
  "shared/numbers/broughtIn.js": "what the people someone brought in have given",
  "shared/numbers/bunt.js": "LYBUNT and SYBUNT",
  "shared/numbers/personWhen.js": "the report builder's words about a person's giving, each from the rule that already decides it",
  "shared/numbers/byYear.js": "giving by fiscal year, a person's and the org's",
  "shared/numbers/chosenSums.js": "the total of the rows a screen shows, as someone answers or hides one",
  "shared/numbers/connectionGifts.js": "the gifts that came through one connection",
  "shared/numbers/contacted.js": "what counts as being in touch with someone",
  "shared/numbers/deductible.js": "what is deductible across the gifts a receipt covers",
  "shared/numbers/deductibleElsewhere.js": "which gifts somebody else gives the tax receipt for, and the words that say so",
  "shared/numbers/priceDeductible.js": "what a ticket or a membership level states as deductible, by the same rule",
  "shared/numbers/defaultFund.js": "the org's one unrestricted fund",
  "shared/numbers/depositMatch.js": "the gifts a bank deposit holds",
  "shared/numbers/deposited.js": "which gifts are deposited",
  "shared/numbers/donorCount.js": "how many donors a span has",
  "shared/numbers/donorLabel.js": "whether a person is labelled a donor",
  "shared/numbers/donorTotals.js": "one person's figures on the portal, their account page and a merge field; writes the stored totals",
  "shared/numbers/donorType.js": "who has given, and so is a donor and not a contact",
  "shared/numbers/totalsSaid.js": "a total as a donor reads it: the money, and how many gifts of property, never their value (FIX-301)",
  "shared/numbers/draftFigures.js": "the figures a draft to a donor states",
  "shared/numbers/draftRender.js": "a stored draft's figures, read again when shown",
  "shared/numbers/unfilled.js": "which words in a letter or an email are a field nobody filled, like {first name} (FIX-277)",
  "shared/numbers/drift.js": "who is past their own giving pattern",
  "shared/numbers/driftFigures.js": "Drift's heading: its rows, added",
  "shared/numbers/endsOn.js": "days left on a page or a campaign",
  "shared/numbers/eventFirstGift.js": "an event's first-time givers",
  "shared/numbers/events.js": "an event's guests, parties and money",
  "shared/numbers/everyone.js": "who Everyone is",
  "shared/numbers/everyoneBreakdown.js": "where Everyone comes from",
  "shared/numbers/exportFooting.js": "an export's rows against its screen's count",
  "shared/numbers/financeBasis.js": "what each Finance total counts, and the line that reconciles them",
  "shared/numbers/firstGift.js": "a person's first gift, and first-time in a year",
  "shared/numbers/fiscalYear.js": "the org's fiscal year",
  "shared/numbers/fundBooks.js": "a fund's two numbers: gifts, and the books",
  "shared/numbers/monthlyTotal.js": "what an imported file says its monthly givers give each month, never money received (FIX-292)",
  "shared/numbers/moneyInMonths.js": "Finance's money in for each of the last twelve months",
  "shared/numbers/fundBridge.js": "why two Finance totals side by side differ, and the rows that make the difference",
  "shared/numbers/fundCard.js": "a fund card's figure and its dialog's",
  "shared/numbers/fundScope.js": "a fund figure's period words, and a fund's one display name",
  "shared/numbers/txnScope.js": "Finance Transactions' scope sentence and its step to Posted and lifetime",
  "shared/numbers/fundGap.js": "why gifts on the books and transactions in differ",
  "shared/numbers/fundLines.js": "one gift split across funds",
  "shared/numbers/fundSplit.js": "what a person supports, restricted and unrestricted",
  "shared/numbers/gaveOver.js": "who gave over an amount, in one of four windows",
  "shared/numbers/giftCount.js": "how many gifts, and the average gift",
  "shared/numbers/campaignGifts.js": "what a campaign's gifts come to, said when it is renamed, and whether it has any before it is removed",
  "shared/numbers/giftFacts.js": "a person's first, last and largest gift",
  "shared/numbers/giftHistoryHead.js": "the Gift history header: its rows, added",
  "shared/numbers/statementPeople.js": "who a year's statements are for (erased, in the Trash, deceased), and how many rows the Donors export has",
  "shared/numbers/memberRows.js": "whose memberships are counted: people on file, not in the Trash and not erased",
  "shared/numbers/giftCheck.js": "a gift whose amount nobody has confirmed, kept out of every ask",
  "shared/numbers/giftOutlier.js": "whether a gift is far outside a person's pattern",
  "shared/numbers/giftPerson.js": "who a row names when the person was erased",
  "shared/numbers/giftSource.js": "the word for where a gift came from",
  "shared/numbers/giftText.js": "a gift's amount, date and fund inside stored words",
  "shared/numbers/givesMonthly.js": "who gives monthly",
  "shared/numbers/givingBetween.js": "money given in a span of days",
  "shared/numbers/notGivers.js": "whose money is in a period's total and who gave nothing they kept in it",
  "shared/numbers/givingMoves.js": "why giving changed against last year, person by person",
  "shared/numbers/goalPledges.js": "whether a goal counts pledges",
  "shared/numbers/householdGiving.js": "a household's money as one row",
  "shared/numbers/households.js": "people and households, counted once",
  "shared/numbers/importLanded.js": "what one file brought each person",
  "shared/numbers/lateGifts.js": "the recent gifts an import could not save, or held to ask about, once their turn came (FIX-138)",
  "shared/numbers/isDonor.js": "who is a donor in a list or a filter",
  "shared/numbers/isOrganization.js": "who is an organization",
  "shared/numbers/journeyCounts.js": "who is in a journey, and where",
  "shared/numbers/ladderGifts.js": "the gifts a form's suggested amounts are built from",
  "shared/numbers/lapse.js": "lapsed, lapsing and pledge-held, in SQL",
  "shared/numbers/lapseRule.js": "the lapse rule itself",
  "shared/numbers/lapseWords.js": "the words LYBUNT, Lapsed and Lost, for the server",
  "shared/numbers/largestGift.js": "a person's largest gift",
  "shared/numbers/lastGift.js": "a person's last gift",
  "shared/numbers/atStake.js": "what is at stake on a move (the ask, the gifts waiting for thanks, the year, or a lapsed person's year to their last gift), and the order of This week's five",
  "shared/numbers/stakes.js": "what is at stake (atStake.js) read for everybody on the deck at once, so the five are picked by it (FIX-91)",
  "shared/numbers/onePerson.js": "which records are one person on a list of people (records sharing an email): This week's five and the Thread",
  "shared/numbers/threshold.js": "reads more than as strictly more, and at least or or more as the amount itself too",
  "shared/numbers/ledgerSpan.js": "the ledger's income and expense in a span",
  "shared/numbers/ledgerStatus.js": "where every gift stands with the books",
  "shared/numbers/ledgerTotals.js": "the transactions totals row: its rows, added",
  "shared/numbers/amountQuery.js": "a search typed as an amount or a range, in cents (Transactions)",
  "shared/numbers/dateQuery.js": "a search typed as a day, a month or a range of days (the top bar, Transactions)",
  "shared/numbers/giftSummarySql.js": "each person's gift summary (money, gift count, last kept gift) added up from their gifts, and read back while its day holds",
  "shared/numbers/driftKeptSql.js": "whether a kept Drift answer saw the person's last gift change, and the gifts that answer reads (it counts nothing)",
  "shared/numbers/lifetime.js": "a person's lifetime giving",
  "shared/numbers/money.js": "which rows count as money: MONEY, GIFT, LIVE and their parts, defined nowhere else",
  "shared/numbers/neverGave.js": "who in an audience has never given",
  "shared/numbers/nextShift.js": "a volunteer's next shift",
  "shared/numbers/nextSteps.js": "people with a next step overdue",
  "shared/numbers/notGiftGroups.js": "rows that may not be gifts, in groups",
  "shared/numbers/offlineMrr.js": "an offline plan's share of monthly recurring revenue",
  "shared/numbers/onboardTotals.js": "the rows that usually explain a year that differs from the old system",
  "shared/numbers/orderFigures.js": "the figures on an order",
  "shared/numbers/orgTime.js": "the org's today and its periods",
  "shared/numbers/pace.js": "whether a goal or a campaign is on pace",
  "shared/numbers/pageCard.js": "what a giving page's card counts",
  "shared/numbers/partnerPayout.js": "what a channel partner is owed, month by month",
  "shared/numbers/periodAmounts.js": "amounts inside the period a question named",
  "shared/numbers/pickable.js": "who a picker may offer: never an erased person",
  "shared/numbers/pipeline.js": "the major gifts pipeline, by stage",
  "shared/numbers/pledgeSchedule.js": "a pledge's installments, with each payment on the one it paid",
  "shared/numbers/pledges.js": "what a pledge has been paid",
  "shared/numbers/populations.js": "every named group of people a screen counts",
  "shared/numbers/portfolioValue.js": "a gift officer's portfolio value",
  "shared/numbers/reach.js": "who you can reach, and how",
  "shared/numbers/records.js": "the record count a price is set by",
  "shared/numbers/recordsGap.js": "why Billing's records and the Donors tab differ",
  "shared/numbers/recurringPlans.js": "how many recurring plans, and how much a month",
  "shared/numbers/refundUndoState.js": "whether a refund can be undone",
  "shared/numbers/disputeRows.js": "what a donor's bank took back on a dispute, and the words its row goes by",
  "shared/numbers/refundFacts.js": "every refund on file, with a key each, for QuickBooks",
  "shared/numbers/refunds.js": "what has been refunded on a gift",
  "shared/numbers/removedCharges.js": "what a recurring plan charged whose gifts were removed since",
  "shared/numbers/retained.js": "who gave in both of two fiscal years",
  "shared/numbers/retention.js": "retention this fiscal year so far: its window and its count (FIX-67)",
  "shared/numbers/retentionFigures.js": "the Retention report's figures",
  "shared/numbers/rhythm.js": "when a person's next gift is due, and whether it is late",
  "shared/numbers/sameGifts.js": "the same gift on two people being merged",
  "shared/numbers/scheduled.js": "a gift dated after today",
  "shared/numbers/served.js": "volunteer hours that have been served",
  "shared/numbers/softThrough.js": "what was given through a record",
  "shared/numbers/starterCounts.js": "the starter groups' counts",
  "shared/numbers/statedAsk.js": "an imported history as the ask's base",
  "shared/numbers/finishedGifts.js": "which of the last 30 days' gifts are finished (thanked, receipted, on the books), and what the rest still need",
  "shared/numbers/suggestFacts.js": "each person's facts for the check of what Steward suggests, read apart from the engine",
  "shared/numbers/statementYear.js": "a calendar year's gift rows for year-end statements",
  "shared/numbers/sumOf.js": "one cents column of a file's rows, added up, for what an import sets aside (FIX-152)",
  "shared/numbers/stewardStart.js": "the day the org started with Steward",
  "shared/numbers/tags.js": "major, and every giving-level tag",
  "shared/numbers/mayAsk.js": "who may be asked today, and who is thanked or told what a first gift did first",
  "shared/numbers/holdWords.js": "the words for why nobody is asking somebody today, with a do not ask mark said beside a thank-you",
  "shared/numbers/nextMove.js": "a person's one next move (thank first, ask held) and the twelve-month floor under any ask",
  "shared/numbers/taskDue.js": "which tasks are due or overdue",
  "shared/numbers/oneDraft.js": "which waiting milestone or hours draft may be shown: none naming $0 or 0 hours, one of each kind a person; it holds no figure",
  "shared/numbers/sameThanks.js": "which people look like the same person, and which second thank-you draft is held back for it",
  "shared/numbers/thankBacklog.js": "the gifts waiting to be thanked, as a list",
  "shared/numbers/thankDue.js": "when a thank-you is due",
  "shared/numbers/thankLine.js": "the last 30 days' gifts, thanked or waiting, and how long a thank-you took",
  "shared/numbers/thankWindow.js": "the words for which gifts a count of waiting thank-yous covers",
  "shared/numbers/thanks.js": "which gifts are thanked, and which wait",
  "shared/numbers/topDonors.js": "top donors by lifetime giving",
  "shared/numbers/trash.js": "who is in the Trash",
  "shared/numbers/volunteerAsk.js": "which volunteers can be asked to give",
  "shared/numbers/volunteerStatus.js": "whether a volunteer is active, paused or former",
  "shared/numbers/waitingToPost.js": "the gifts waiting to post, by deposit",
  "shared/numbers/wealthScore.js": "the Wealth Score a person set, and the suggested one",
  "shared/numbers/wholeDollars.js": "rounding money to the dollar",
};
