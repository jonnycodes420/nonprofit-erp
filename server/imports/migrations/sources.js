// server/imports/migrations/sources.js · MIGRATE-1. EVERY NUMBER ON THE VERIFICATION SHEET OPENS.
// Registered through server/reports/sourceModules.js. The rows are model.js partRows: the cells the number was summed
// from, so the drawer foots to the sheet. Amounts may be negative (a refund, a row only Steward holds).
"use strict";
const M = require("./model");
const { GROUPS } = require("../../../shared/numbers/migrationSheet");
const PART = p => (p.part === "old" ? "what your old system's side counts" : p.part === "steward" ? "what Steward counts" : `the difference called "${GROUPS[p.part] || p.part}"`);

module.exports = function migrationSources({ query }) {
  const make = (label, amountKind, noun) => ({
    label, measure: () => "sum", ...(amountKind ? { amountKind } : {}),
    params: { migration: "id:required", line: "id:required", part: "word:required" },
    sentence: p => (p.part === "later" ? "Every gift this move brought over that was edited, refunded or deleted in Steward afterwards. Each amount is what that did to the gift: nothing on the sheet moves." : p.part === "changed_since" ? "Every gift in this move that was edited, removed or added after the sheet was signed." : p.part === "unexplained" ? "What your old system's number holds that no row in your files accounts for." : `Every ${noun} behind ${PART(p)} on this line of the verification sheet.`),
    js: async (orgId, p) => { const L = await M.loadMigration(query, orgId, p.migration); return L ? (p.part === "changed_since" ? M.changedRows(L, p.line) : M.partRows(L, p.line, p.part)) : []; },
  });
  return {
    "migration-money": make("Verification sheet", null, "row"),
    "migration-gifts": make("Verification sheet, gifts", "gifts", "gift"),
    "migration-donors": make("Verification sheet, donors", "donors", "donor"),
  };
};
