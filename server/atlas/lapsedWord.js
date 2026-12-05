// server/atlas/lapsedWord.js · ATLAS-16 item 3. "LAPSED" IS THE ORG'S FISCAL YEAR, AND THE OTHER LIST IS NAMED.
//
// Jarvis (3 to 4 Dec): "Harborlight lapsed: Atlas 155 against 465, where Harborlight's own Fundraising page
// prints 'LYBUNT: 465 people not yet in FY 2026-27'." Atlas read "lapsed" as the Donors list's rolling filter
// (no gift in the last 12 months), a list no fiscal-year screen shows. Now "lapsed" is the Fundraising page's
// list, LYBUNT (populations.js through Reports > LYBUNT, its period in words), and the rolling list is said as
// a second, named figure, so neither number stands for the other.
"use strict";

// `line`: the LYBUNT answer's line. Returns the line Atlas says.
async function lapsedLine(line, { get, query, orgId }) {
  const P = require("./populations");
  const rolling = await P.populationAnswer("lapsed", { get, query, orgId }).catch(() => null);
  const n = rolling && rolling.answer ? rolling.answer.count : rolling && /^Nobody is /.test(rolling.line || "") ? 0 : null;
  const other = n == null ? "" : ` The Donors list's Lapsed filter is a different list, counted over the rolling 12 months instead of your fiscal year: ${n.toLocaleString("en-US")} ${n === 1 ? "person has" : "people have"} given nothing in the last 12 months. Ask for "lapsed 12 months" to see them.`;
  return `Lapsed, the way the Fundraising page and Reports count it, is LYBUNT. ${line}${other}`;
}

module.exports = { lapsedLine };
