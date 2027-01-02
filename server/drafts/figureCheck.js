// server/drafts/figureCheck.js · TRUTH-2. A DRAFT'S MONEY, CHECKED AGAINST TODAY.
//
// A drafted message is checked once when it is made (draftCheck.js). Its
// words are then stored, and a gift that lands before anyone presses Send
// makes a figure in them wrong: Walk A (5 Nov) read "your giving has now
// reached $12,500" for a person whose lifetime was $21,000. This asks two
// questions again at Send, of the person as they stand now:
//   · every money figure in a sentence about giving is one of their own
//     amounts (suggestionGuard through draftCheck.js, live figures)
//   · a figure that claims a TOTAL ("you've now given", "has reached",
//     "lifetime", "in total") is their lifetime or this year's giving
//     (shared/numbers/draftFigures.js). The first rule alone let "$3,200"
//     stand as a total because one of their gifts was $3,200.
//     FIX-279: a gift may stand beside it ("Your gift of $150 brought your
//     total giving to $361"), so one figure in the sentence must be a total,
//     and a figure said to be the gift never counts as that one.
//     A figure plainly for another time ("last year you gave $150 in total") claims no total of today.
"use strict";
const DRAFT_CHECK = require("../mail/draftCheck");
const { draftFigures, dollars } = require("../../shared/numbers/draftFigures");
const { fiscalYearToDate } = require("../../shared/numbers/fiscalYear");
const { query } = require("../../db");
const R = require("../../shared/numbers/draftRender");   // FIX-279: one rule for which figure claims a total

const NOT_THEIRS = / is not one of their amounts$/;
// Pure: the "$N" figures that claim a total in a sentence where none of them
// is the lifetime or this year's giving (cents). A sentence with only a gift's
// amount in it is judged by that amount.
function wrongTotals(text, { lifetimeCents = 0, thisYearCents = 0 } = {}) {
  const out = [];
  for (const s of String(text || "").split(/(?<=[.!?])\s+|\n+/)) {
    if (!R.claimsTotal(s)) continue;
    const said = [...s.matchAll(R.MONEY)].map(m => ({ words: m[0].replace(/\s/g, ""), cents: Math.round(Number(m[0].replace(/[$,\s]/g, "")) * 100), gift: R.isGift(s, m.index, m[0].length), other: R.isAnotherTimes(s, m.index, m[0].length) }))
      .filter(f => !f.other);
    const claims = said.some(f => !f.gift) ? said.filter(f => !f.gift) : said;
    if (claims.length && !claims.some(f => f.cents === lifetimeCents || f.cents === thisYearCents)) out.push(...claims.map(f => f.words));
  }
  return out;
}

// The figures in the draft that are not the person's amounts today: ["$3,200"].
async function staleFigures(orgId, draft) {
  if (!draft || !draft.donor_id) return [];
  const [org] = await query("SELECT * FROM orgs WHERE id = ?", [orgId]);
  const F = await draftFigures(query, orgId, draft.donor_id, fiscalYearToDate(org || {}));
  // FIX-301: "$20 in money and 1 gift of property" is Steward's own words for the total as it is now, so it isn't checked as a figure.
  const now = F && F.said ? [F.said.life, F.said.thisYear].filter(w => / of property$/.test(w)) : [];
  const text = now.reduce((t, w) => t.split(w).join("your gifts"), `${draft.subject || ""}\n${draft.body || ""}`);
  const rec = await DRAFT_CHECK.draftRecord(orgId, draft.donor_id);
  const chk = await DRAFT_CHECK.checkDraft(text, rec);
  const notTheirs = chk.reasons.filter(r => NOT_THEIRS.test(r)).map(r => r.replace(NOT_THEIRS, ""));
  return [...new Set([...notTheirs, ...(F ? wrongTotals(text, F) : [])])];
}

module.exports = { staleFigures, wrongTotals, dollars };
