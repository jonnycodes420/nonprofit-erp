// server/reports/weekFor.js · FIX-232. WEEK IN REVIEW, FOR ONE PERSON.
//
// The Monday email (runDigestsForOrg) and Reports' "Week in review" (GET /digests/preview) ask here, so they can't disagree
// about what one person reads:
//   an admin                   the whole organization's week
//   anybody else               their own section, and one line with the team's totals (the whole week on a plan with no team)
//   only their own people      their own section and nothing of anybody else's, whatever the plan
//   no Major gifts permission  no open asks, neither the list nor the count (asksReport.js, FIX-253)
"use strict";
const MAIL = require("../auth/portfolioMail");

const withoutAsks = sec => { const { asks, ...rest } = sec, { askCount, askTotal, ...totals } = sec.totals; return { ...rest, totals }; };

// compose(orgId, win, officerId, { mail }) is composeWeekInReview; orgWide() the organization's own week, read once a run.
async function weekFor({ compose, orgId, win, userId, admin, team, orgWide }) {
  const mail = await MAIL.mailFor(orgId, userId), own = mail.limited || (team && !admin);
  const asks = await require("./asksReport").mayAsks(userId, orgId);
  const keep = sec => (asks ? sec : withoutAsks(sec));
  const sections = keep(own ? await compose(orgId, win, userId, { mail }) : await orgWide());
  return { own, scope: own ? "officer" : "org", sections, teamRollup: own && !mail.limited ? keep(await orgWide()).totals : null };
}
module.exports = { weekFor };
