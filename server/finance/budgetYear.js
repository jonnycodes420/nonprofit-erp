// server/finance/budgetYear.js · WHAT A BUDGET'S YEAR IS CALLED (FIX-60; its own file since FIX-264, which names one too).
"use strict";
const orgTime = require("../../shared/numbers/orgTime");

async function budgetYearName(year, basis, org) {
  if (basis !== "fiscal") return String(year);
  const FPm = await import("../../shared/fiscalPeriod.js");
  return FPm.fyLabelFromEnd(year, orgTime.orgFiscalStartMonth(org || {}));
}
module.exports = { budgetYearName };
