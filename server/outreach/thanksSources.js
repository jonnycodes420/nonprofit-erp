// server/outreach/thanksSources.js · NUMBERS-10 item 2 (W-1125-Finance-T7). THE GIFTS OLDER THAN THE THANK-YOU WINDOW.
//
// The fleet read Reports' Acknowledgment backlog at 846 gifts back to Oct 2024 beside Home's 118 since
// Apr 22, 2025. The backlog is one window (Home's, reportHooks.thanksSince) and one rule
// (shared/numbers/thankBacklog.js WAITING). What still waits from before the window is a separate,
// labelled figure, "Older than the window", that opens its own rows, and never part of the backlog.
"use strict";
const TB = require("../../shared/numbers/thankBacklog");

// The gifts behind every READY draft (or, "before", every BEFORE one): the rows behind "N drafts, $X".
const DRAFT_ROWS = (which, orgId, since, donorId) => TB.GIFT_ROWS(orgId,
  // FIX-70: the gifts each letter names: the ones still waiting, never one refunded or thanked another way
  `SELECT n.id FROM thank_you_drafts t ${TB.OF_DRAFT("t", "g", "d")}
     ${TB.NAMED("t", "n", "d")}
    WHERE t.org_id = ? AND ${(which === "before" ? TB.BEFORE : TB.READY)("t", "g", "d")} AND (?::text IS NULL OR t.donor_id = ?)`, [orgId, since, donorId, donorId]);

module.exports = ({ query }) => ({
  // FIX-63 item 5: the dollars in "Thank-yous waiting to send": every gift each ready draft thanks for, after refunds.
  "thanks-ready": {
    label: "Gifts the waiting thank-yous are for",
    measure: () => "sum",
    params: { donor: "id" },
    sentence: () => "Each gift a thank-you draft is waiting to thank for, after refunds. Only drafts ready to send count: one for a gift from before you used Steward is kept apart and is not here.",
    sql: async (orgId, p) => DRAFT_ROWS("ready", orgId, await require("../../routes/crm").reportHooks.thanksSince(orgId), p.donor || null),
  },
  "thanks-before": {
    label: "Thank-yous from before you used Steward",
    measure: () => "sum",
    params: { donor: "id" },
    sentence: () => "Each gift behind a thank-you draft dated before your first day with Steward, after refunds. These drafts are kept apart from the ones ready to send.",
    sql: async (orgId, p) => DRAFT_ROWS("before", orgId, await require("../../routes/crm").reportHooks.thanksSince(orgId), p.donor || null),
  },
  // FIX-94: the total and the thanked count in Acknowledgments' line (shared/numbers/thankLine.js); the waiting ones open `unthanked`.
  "gifts-to-thank": {
    label: "Gifts, thanked or waiting",
    measure: () => "count",
    params: { from: "date:required", to: "date:required", thanked: "bool" },
    sentence: (p, dd) => `Every gift dated ${dd(p.from)} to ${dd(p.to)}${p.thanked ? " that has been thanked, by a thank-you sent, a call or a note" : ", each one thanked or waiting"}, at what is left of it after refunds. A receipt is not a thank-you. A gift refunded in full, sample data and a deleted person's gifts are left out.`,
    sql: (orgId, p) => require("../../shared/numbers/thankLine").GIFT_ROWS(orgId, p),
  },
  // FIX-108: the numbers on Home's finished-gifts card (shared/numbers/finishedGifts.js). A gift still to finish says why.
  "finished-gifts": {
    label: "Gifts finished, and the ones still to finish",
    measure: () => "count",
    params: { part: "word:required", from: "date:required", to: "date:required" },
    sentence: (p, dd) => {
      const which = { finished: ", finished", "same-day": ", finished the day it came in", "to-finish": ", not finished yet, and what it still needs" }[p.part] || ", finished or not";
      return `Every gift dated ${dd(p.from)} to ${dd(p.to)}${which}. Finished means thanked and, where you use them, on your books in Steward and with a tax receipt made when it is $250 or more. A foundation or a donor-advised fund needs no receipt. Refunded gifts, sample gifts and gifts from before you started with Steward are left out.`;
    },
    js: (orgId, p) => require("../../shared/numbers/finishedGifts").rowsFor(query, orgId, p),
  },
  "unthanked-before": {
    label: "Older than the window, not yet thanked",
    measure: p => (p.measure === "sum" ? "sum" : "count"),
    params: { before: "date:required", measure: "measure" },
    sentence: (p, dd) => `Every gift dated before ${dd(p.before)}, the day the thank-you window opens, with no thank-you logged. They are older than the window Home and the Acknowledgment backlog count, so neither counts them. A refund, a gift refunded in full, and sample data wait for no thanks.`,
    sql: (orgId, p) => TB.OLDER_ROWS(orgId, p.before),
  },
});
