// server/finance/financeToday.js — SPLIT-4: the one line routes/finance.js's
// families share for "today" in a window, moved verbatim from its module scope.
const orgTime = require("../../shared/numbers/orgTime");
// CLOCK-1: "today" in a window is the org's day, not the database's (UTC on prod).
const TODAY = orgIdSql => orgTime.orgTodaySql(orgTime.orgTzSql(orgIdSql));

module.exports = { TODAY };
