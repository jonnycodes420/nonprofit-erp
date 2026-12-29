// server/atlas/followSubject.js · ATLAS-22 item 4. A FOLLOW-UP KEEPS ITS SUBJECT: THE LIST'S HEAD, THE ANSWER'S DAYS.
//
// Jarvis (8 to 9 Dec, 34a6d949): "'And how much of that was refunded?' after a correct December answer is refused as
// a date phrase", and "'five of them' [is] refused ('Steward can't filter by that yet')". Reproduced on staging (the
// walker): refundsAsk read "and that" as a period it could not read; "Show me five of them" went to the model, whose
// plan called a count of rows a filter.
//
//   head     "show me five of them", "just the top 5", "only the first three" after an answer with a list: the first N
//            of that list as it was ranked (the list in the conversation, listBack.js), never a new reading.
//   refunds  "how much of that was refunded?", "were any of those refunded?" after an answer about a span of days: the
//            refunds in the same days (refundsAsk.js with the answer's own from/to, said in its words).
"use strict";
const norm = t => String(t || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/[?!.]+\s*$/, "").replace(/\s+/g, " ").trim();
const NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twenty: 20 };
const N = "(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|twenty)";
const HEAD = new RegExp(`^(?:(?:and|so|ok|okay|now)[, ]+)?(?:(?:show|give|list|name|tell)(?: me)? |just |only )?(?:just |only )?(?:the )?(?:first |top )?${N}(?: (?:of them|of those|of that list|on that list|from that list|people|names|donors))?(?: please)?$`);
const BACK = /\b(?:that|those|them|it|then|this period|that period|in there)\b/;

function listOf(prior) {
  const c = prior && prior.context;
  return (c && (c.list || c.lastList)) || [];
}

// The step her words make, or null.
function read(text, prior) {
  if (!prior || !prior.id) return null;
  const t = norm(text);
  const h = HEAD.exec(t);
  if (h && listOf(prior).length && (/\bof (?:them|those|that list)\b|\bfirst\b|\btop\b|^(?:just|only)\b/.test(t) || /^(?:show|give|list|name|tell)/.test(t))) {
    const n = NUM[h[1]] || Number(h[1]);
    if (n >= 1) return { kind: "list_head", n, follows: prior.id, words: String(text || "").trim() };
  }
  const rf = require("./refundsAsk").read(text);
  if (rf && prior.period && BACK.test(t)) return { ...rf, said: null, span: prior.period };
  return null;
}

// "The first 5 of that list" from the list answer it follows (or the newest list in the conversation).
async function runHead(st, { query, orgId, parse, viewer }) {
  const LB = require("./listBack");
  const found = await LB.latestWithPeople(query, orgId, st.follows, parse, viewer);
  const ans = found && found.answer;
  if (!ans || !Array.isArray(ans.people) || !ans.people.length) return { line: "My last answer had no list of people, so there is nothing to take the first of. Ask for the ranking, like \"Who are our top 5 donors this year?\"" };
  const total = Number(ans.count) || (ans.ids || []).length || ans.people.length;
  const n = Math.min(st.n, total);
  const people = ans.people.slice(0, n);
  const ids = (ans.ids && ans.ids.length ? ans.ids : ans.people.map(p => p.donorId)).slice(0, n);
  const each = people.map((p, i) => `${i + 1}. ${p.name}${p.amount ? ` (${p.amount})` : ""}`).join(", ");
  const short = st.n > total ? ` That list has only ${total}.` : "";
  const notNamed = n > people.length ? ` The first ${people.length} are named here; Open list has all ${n}.` : "";
  return {
    line: LB.earlierLine(found, `The first ${n} of that list, in its order: ${each}.${short}${notNamed}`),
    answer: { ...ans, people, ids, count: n, more: Math.max(0, n - people.length), countSentence: `The first ${n} of that list.` },
  };
}

module.exports = { read, runHead };
