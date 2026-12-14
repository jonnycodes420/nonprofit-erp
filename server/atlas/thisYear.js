// server/atlas/thisYear.js · ATLAS-23 item 3. "THIS YEAR" MEANS ONE THING IN EVERY ANSWER.
//
// Jarvis (W38, retest A64): "'This year' means calendar 2026 in the threshold answer and fiscal Jul 2026 to Jun 2027
// in the top 5 answer in the same conversation." The top 5, the totals and Ask's catalog already read "this year" as
// the org's fiscal year through shared/askCatalog.js resolvePeriod; the list filters (shared/showMe.js) read it as the
// calendar year. Now every answer shape reads it here: the start month is the org's own setting
// (orgTime.orgFiscalStartMonth, Settings' "When does your year start?"), the span and its words are resolvePeriod's,
// from the first day of the year to the org's today, and each answer says the span in its words.
"use strict";
const orgTime = require("../../shared/numbers/orgTime");
const CAT = import("../../shared/askCatalog.js");

// The org's row as orgTime reads it.
async function orgRow(query, orgId) {
  return ((await query(`SELECT timezone, vocabulary_json FROM orgs WHERE id = ?`, [orgId]).catch(() => [])) || [])[0] || {};
}

// { today, fyStartMonth } for an org: what resolvePeriod and showMe's templates take as ctx.
async function yearCtx(query, orgId) {
  const o = await orgRow(query, orgId);
  return { today: orgTime.orgToday(o), fyStartMonth: orgTime.orgFiscalStartMonth(o) };
}

// "this year" (offset 0) or "last year" (-1): { from, to, label } as every answer says it.
async function yearSpan(query, orgId, offset = 0) {
  const [C, ctx] = await Promise.all([CAT, yearCtx(query, orgId)]);
  return { ...C.resolvePeriod({ kind: offset === -1 ? "last_year" : "this_year" }, ctx), today: ctx.today, fyStartMonth: ctx.fyStartMonth };
}

module.exports = { yearCtx, yearSpan };
