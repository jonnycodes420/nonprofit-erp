// server/atlas/donorRank.js · ATLAS-18 item 3. A THRESHOLD OR A RANKING SAYS ITS FILTER AND COUNTS PEOPLE.
//
// Jarvis (5 to 6 Dec, the walk org): "Which donors gave more than $1,000 in their lifetime?" (and at $100) answered
// "Nobody on file matches" while at least 7 people qualify (Ask read "in their lifetime" as an event's name); "at
// least $1,000" counted gift rows ("15 people" = 9 people in 15 rows, one record listed 4 times); "over $2,000"
// without "lifetime" became a single-gift filter; "List our top 5 donors by lifetime giving." and "Rank our donors
// by lifetime giving, top 5." answered the Everyone count (135); "Who are our top 5 donors?" ranked this fiscal year.
// Reproduced on staging (8785f1e, the walker), each one.
//
// Read in code before any model, AI on or off:
//   a threshold  "more than", "over", "above", "greater than", "at least", "$X or more" a dollar figure, with no
//                period and no single-gift words: the people whose LIFETIME giving passes it, the Donors page's own
//                Lifetime filter (GET /donors where lifetime, donorList.js), one row per person.
//   a ranking    "top N donors", "rank our donors by lifetime giving": the Donors page sorted by Lifetime (the read
//                biggestDonor.js makes), unless a period is named (then the period's readers answer).
// Each answer says its filter in words ("lifetime giving of $1,000 or more").
"use strict";
const { storedCentsOr0 } = require("../money/money");
const usd = c => require("../money/money").formatCentsPlain(Math.round(c || 0));
const tidy = s => String(s || "").toLowerCase().replace(/[’']/g, "'").replace(/[?.!]+\s*$/, "").replace(/\s+/g, " ").trim();

const WHO = "(?:which|what|who|list|show(?: me)?|find|give me|how many)\\s+(?:of\\s+)?(?:our\\s+|the\\s+|my\\s+|all\\s+)?(?:donors?|people|supporters|givers|funders|folks)?";
const AMT = "\\$?\\s?([\\d,]+(?:\\.\\d{1,2})?)\\s?(k|thousand)?";
const MORE = "(more than|over|above|greater than|in excess of|upwards of|at least|no less than)";
const GAVE = "(?:(?:have|has|had)\\s+)?(?:ever\\s+)?(?:gave|given|give|donated|contributed)(?:\\s+us)?";
const THRESHOLD = [
  new RegExp(`^${WHO}\\s*(?:who\\s+|that\\s+)?${GAVE}\\s+${MORE}\\s+${AMT}(.*)$`),
  new RegExp(`^${WHO}\\s*(?:who\\s+|that\\s+)?${GAVE}\\s+${AMT}\\s+(or more|or above|and up|plus)(.*)$`),
  new RegExp(`^${WHO}\\s*(?:with|whose|having)\\s+(?:a\\s+)?(?:lifetime|total)(?:\\s+giving)?\\s+(?:is\\s+|of\\s+)?${MORE}\\s+${AMT}(.*)$`),
];
// What may follow the figure and still mean lifetime giving.
const LIFETIME_TAIL = /^(?:,?\s*(?:in (?:their|his|her|the) lifetime|lifetime|in total|total|ever|of all time|all[- ]time|in all|overall|so far|to date|to us|altogether|combined))*$/;
const ONE_GIFT = /\b(?:single|one|a|any|each|individual|largest|biggest) gifts?\b|\bin one go\b|\bat once\b|\bper gift\b/;

function amountOf(n, k) {
  const v = Number(String(n).replace(/,/g, ""));
  if (!Number.isFinite(v)) return null;
  return Math.round(v * (k ? 1000 : 1) * 100);
}

function readThreshold(t) {
  if (ONE_GIFT.test(t)) return null;
  for (const [i, re] of THRESHOLD.entries()) {
    const m = re.exec(t);
    if (!m) continue;
    const [cmp, n, k, tail] = i === 1 ? ["at least", m[1], m[2], m[4]] : [m[1], m[2], m[3], m[4]];
    if (!LIFETIME_TAIL.test(String(tail || "").trim())) return null;   // a period or anything else: other readers
    const cents = amountOf(n, k);
    if (!cents || cents <= 0) return null;
    return { kind: "donor_rank", mode: "threshold", cents, inclusive: /at least|no less than/.test(cmp), count: /^how many\b/.test(t), words: t };
  }
  return null;
}

const NUMW = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twenty: 20, fifty: 50 };
const RANK = /^(?:(?:and|so|ok(?:ay)?)[,\s]+)?(?:who(?:'s| is| are| were)?|which (?:donors|people) (?:are|were)|list|show(?: me)?|give me|name|rank|what are|tell me)\s+(?:our|my|the)\s+(?:donors\s+by\s+(?:lifetime\s+)?giving,?\s+)?top\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|twenty|fifty)?\s*(?:donors?|givers?|supporters|funders)\b(.*)$|^rank\s+(?:our|my|the)\s+(?:donors|givers|supporters)\s+by\s+(?:lifetime\s+)?giving(?:,?\s+(?:the\s+)?top\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|twenty|fifty))?(.*)$/;
const RANK_TAIL = /^(?:,?\s*(?:by lifetime giving|by lifetime|by (?:total )?giving|lifetime|of all time|all[- ]time|ever|overall|in total|so far|to date|right now|now))*$/;

function readRank(t) {
  const m = RANK.exec(t);
  if (!m) return null;
  const nRaw = m[1] || m[3], tail = String((m[1] !== undefined || m[2] !== undefined ? m[2] : m[4]) || "").trim();
  if (!RANK_TAIL.test(tail)) return null;   // a period named: the period's readers answer
  const n = nRaw ? (NUMW[nRaw] || Number(nRaw)) : 10;
  if (!n || n < 1 || n > 50) return null;
  return { kind: "donor_rank", mode: "rank", top: n, words: t };
}

function read(text) {
  const t = tidy(text);
  if (!t || t.length > 200) return null;
  return readThreshold(t) || readRank(t);
}

const where = (cents, inclusive) => ({ conditions: [{ field: "lifetime", op: "gte", value: (inclusive ? cents : cents + 1) / 100 }] });
const filterWords = (cents, inclusive) => inclusive ? `lifetime giving of ${usd(cents)} or more` : `lifetime giving over ${usd(cents)}`;
const SHOWN = 10;

async function run(st, { get }) {
  if (st.mode === "threshold") {
    const w = encodeURIComponent(JSON.stringify(where(st.cents, st.inclusive)));
    const r = await get(`/donors?where=${w}&sort=lifetime&dir=desc&limit=100`);
    const list = r.status < 300 && r.body && Array.isArray(r.body.donors) ? r.body.donors : null;
    if (!list) return { line: "I couldn't read the Donors page just now, so I won't guess. Filter it by Lifetime to see them." };
    const total = Number(r.body.total != null ? r.body.total : list.length) || 0;
    const fw = filterWords(st.cents, st.inclusive);
    if (!total) return { line: `No one has ${fw}. That is the Donors page's Lifetime filter, one row per person; a single gift that size is a different question.`, link: { tab: "people" } };
    const people = list.map(d => ({ donorId: d.id, name: d.name, cents: storedCentsOr0(d.total_giving) }))
      .map(x => ({ ...x, reason: `Lifetime ${usd(x.cents)}`, lifetime: `Lifetime ${usd(x.cents)}` }));
    const shown = people.slice(0, SHOWN);
    const names = shown.slice(0, 3).map(x => `${x.name} (${usd(x.cents)})`).join(", ");
    return {
      line: `${total.toLocaleString("en-US")} ${total === 1 ? "person has" : "people have"} ${fw}, counted once each, the Donors page's Lifetime filter: ${names}${total > 3 ? `, and ${total - 3} more` : ""}. People and organizations are counted alike; a single gift that size is a different question.`,
      link: { tab: "people" },
      answer: { type: "list", unit: "people", count: total, more: Math.max(0, total - shown.length), people: shown, ids: people.map(x => x.donorId), offset: 0,
        filter: fw, countSentence: `${total.toLocaleString("en-US")} ${total === 1 ? "person has" : "people have"} ${fw}.`, definition: `People with ${fw}: the profile's Lifetime (imported totals plus every gift since, refunds taken off), one row per person.` },
    };
  }
  const r = await get(`/donors?sort=lifetime&dir=desc&limit=${st.top}`);
  const list = r.status < 300 && r.body && Array.isArray(r.body.donors) ? r.body.donors : null;
  if (!list) return { line: "I couldn't read the Donors page just now, so I won't guess. Sort it by Lifetime for the ranking." };
  const rows = list.map(d => ({ donorId: d.id, name: d.name, cents: storedCentsOr0(d.total_giving) })).filter(x => x.cents > 0);
  if (!rows.length) return { line: "No one has given yet, so there is no ranking. The Donors page sorted by Lifetime will show it once gifts are recorded.", link: { tab: "people" } };
  const people = rows.map((x, i) => ({ ...x, reason: `#${i + 1} · Lifetime ${usd(x.cents)}`, lifetime: `Lifetime ${usd(x.cents)}` }));
  return {
    line: `Your top ${rows.length} ${rows.length === 1 ? "donor" : "donors"} by lifetime giving, the Donors page sorted by Lifetime: ${rows.map((x, i) => `${i + 1}. ${x.name} (${usd(x.cents)})`).join(", ")}.${rows.length < st.top ? ` Only ${rows.length} ${rows.length === 1 ? "person has" : "people have"} given.` : ""} Lifetime is the ranking unless you name a period, like "this fiscal year".`,
    link: { tab: "people" },
    answer: { type: "list", unit: "people", count: rows.length, more: 0, people, ids: rows.map(x => x.donorId), offset: 0, filter: "lifetime giving, largest first",
      countSentence: `Top ${rows.length} by lifetime giving, largest first.`,
      definition: "Ranked by lifetime giving (imported totals plus every gift since, refunds taken off), the Donors page's Lifetime sort: people and organizations alike." },
  };
}

module.exports = { read, run, filterWords };
