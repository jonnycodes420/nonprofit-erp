// scripts/ci/countsRule.js · FIX-66 item 1. A TOTAL THAT SUMS GIFTS READS THE ONE COUNTS RULE.
//
// A gift counts in a total only when it is confirmed, received and not undone, and its person counts
// (shared/numbers/countsInTotals.js). shared/numbers/money.js MONEY, GIFT and LIVE are built from it, and every
// door onto them (allGifts ALL/ON_FILE, givingBetween IN_SPAN, the COUNTS_ROW itself) carries it. This measures,
// per file of server and shared code, the SQL statements that sum or rank a gift amount FROM gifts and name none of
// them: each is a total that can count a gift nobody confirmed, one dated next week, or an erased person's.
// arch-check's "counts-rule" ratchet keeps today's in docs/architecture/baseline/counts-rule.json and fails
// when a file's count goes up, so a new total is written through the rule or goes red.
//
// A statement is one template literal (`...`). Its ${...} parts are read as written, so `${MONEY("g")}` and
// `${NUM.money.GIFT("g")}` both say the rule is read. A statement that names UNCONFIRMED or ERASED on purpose
// (the "Waiting to confirm" line, the erased line) is the named line outside every total, and is not a total.
"use strict";

const SUM_AMOUNT = /SUM\s*\(\s*(ROUND\s*\()?\s*(\w+\.)?amount\b/i;
// FIX-70 item 5: ranking is using. A $9,999,999 gift nobody confirmed was in no total and still led Highlights, the
// wealth suggestion and Next step, because those took a MAX, an average, a middle value or the top of an
// ORDER BY amount, or collected the amounts into an array for the code to add.
const RANKS_AMOUNT = /\b(MAX|MIN|AVG|PERCENTILE_CONT|PERCENTILE_DISC|ARRAY_AGG)\s*\([^)]*\bamount\b|WITHIN\s+GROUP\s*\(\s*ORDER\s+BY\s[^)]*\bamount\b/i;
// The top of a list by a gift's amount: the gifts row's own alias, so one gift's fund lines in size order are not it.
const TOP_BY_AMOUNT = s => [...s.matchAll(/\b(?:FROM|JOIN)\s+gifts(?:\s+(?:AS\s+)?(\w+))?/gi)]
  .some(([, a]) => new RegExp(`ORDER\\s+BY\\s+${a && !/^(WHERE|ORDER|JOIN|LEFT|ON)$/i.test(a) ? `${a}\\.` : ""}amount\\b`, "i").test(s));
const FROM_GIFTS = /\b(FROM|JOIN)\s+gifts\b/i;
const READS_RULE = /\b(MONEY|GIFT|COUNTS_ROW|COUNTS|countsInTotals|ALL|ON_FILE|IN_SPAN|UNCONFIRMED|CONFIRMED|ERASED|ERASED_ROWS|LEDGER_LIVE|COUNTS_ALONE|KEPT|CAMPAIGN_GIFT_MATCH|EVENT_GIFT_MATCH|PAGE_GIFT_MATCH|UNPOSTED|WAITING)\s*\(|countsInTotals/;
// The files it reads: server and shared code, not the client, tests, scripts or docs.
const inScope = f => /\.(js|cjs|mjs)$/.test(f) && /^(server|shared|routes)\//.test(f) && !/(^|\/)node_modules\//.test(f)
  || f === "server.js" || f === "db.js";

// The template literals of a file's source, ${...} parts included as written (nested braces followed).
function statements(src) {
  const out = [];
  for (let i = 0; i < src.length; i++) {
    if (src[i] !== "`") continue;
    let j = i + 1, depth = 0;
    for (; j < src.length; j++) {
      const c = src[j];
      if (c === "\\") { j++; continue; }
      if (depth === 0 && c === "`") break;
      if (c === "$" && src[j + 1] === "{") { depth++; j++; continue; }
      if (depth > 0 && c === "{") depth++;
      else if (depth > 0 && c === "}") depth--;
    }
    out.push(src.slice(i + 1, j));
    i = j;
  }
  return out;
}

// A rule on another column's aggregate is not the sum's: "MAX(g.date) FILTER (WHERE KEPT)" and "BOOL_OR(KEPT ...)" beside a
// bare SUM(g.amount) tagged a person Major off a gift nobody had confirmed (server/donors/donorStatus.js, FIX-70).
const BESIDE = /\bBOOL_OR\(\s*\$\{[^}]*\}|\b(?:MIN|MAX)\((?:(?!amount)[^;]){0,60}?\)\s*FILTER\s*\(\s*WHERE\s*\$\{[^}]*\}/gi;

// How many statements in `src` sum or rank a gift amount FROM gifts without reading the rule.
function unruled(src) {
  return statements(src).filter(s => FROM_GIFTS.test(s) && (SUM_AMOUNT.test(s) || RANKS_AMOUNT.test(s) || TOP_BY_AMOUNT(s)) && !READS_RULE.test(s.replace(BESIDE, ""))).length;
}

module.exports = { inScope, statements, unruled, READS_RULE };
