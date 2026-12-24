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
const { storedCentsOr0 } = require("../money/cents");
const SAME = require("./sameName");   // ATLAS-19 item 2
const TH = require("../../shared/numbers/threshold");
const usd = c => require("../money/cents").formatCentsPlain(Math.round(c || 0));
const tidy = s => String(s || "").toLowerCase().replace(/[’']/g, "'").replace(/[?.!]+\s*$/, "").replace(/\s+/g, " ").trim();

const WHO = "(?:which|what|who|list|show(?: me)?|find|give me|how many)\\s+(?:of\\s+)?(?:our\\s+|the\\s+|my\\s+|all\\s+)?(?:donors?|people|supporters|givers|funders|folks|everyone|everybody|anyone)?";
const AMT = "\\$?\\s?([\\d,]+(?:\\.\\d{1,2})?|a|one)\\s?(k|thousand|grand)?(?:\\s+dollars)?";   // ATLAS-19 item 5: "a grand", "5k"
const MORE = "(more than|over|above|greater than|in excess of|upwards of|at least|no less than)";
const GAVE = "(?:(?:have|has|had)\\s+)?(?:ever\\s+)?(?:gave|given|give|donated|contributed)(?:\\s+us)?";
const THRESHOLD = [
  new RegExp(`^${WHO}\\s*(?:who\\s+|that\\s+)?${GAVE}\\s+${MORE}\\s+${AMT}(.*)$`),
  new RegExp(`^${WHO}\\s*(?:who\\s+|that\\s+)?${GAVE}\\s+${AMT}\\s+(or more|or above|and up|plus)(.*)$`),
  new RegExp(`^${WHO}\\s*(?:with|whose|having)\\s+(?:a\\s+)?(?:lifetime|total)(?:\\s+giving)?\\s+(?:is\\s+|of\\s+)?${MORE}\\s+${AMT}(.*)$`),
  // ATLAS-19 item 5: no lead word, "donors over a grand", "supporters who've given more than $500"
  new RegExp(`^(?:our\\s+|the\\s+|all\\s+|any\\s+)?(?:donors?|people|supporters|givers|funders|anyone|everyone)\\s+(?:(?:who|that)\\s*(?:'ve|'s)?\\s+)?(?:${GAVE}\\s+)?${MORE}\\s+${AMT}(.*)$`),
];
// What may follow the figure and still mean lifetime giving.
const LIFETIME_TAIL = /^(?:,?\s*(?:in (?:their|his|her|the) lifetime|lifetime|in total|total|ever|of all time|all[- ]time|in all|overall|so far|to date|to us|altogether|combined))*$/;
const ONE_GIFT = /\b(?:single|one|a|any|each|individual|largest|biggest) gifts?\b|\bin one go\b|\bat once\b|\bper gift\b/;

function amountOf(n, k) {
  if (/^(?:a|one)$/.test(String(n))) { if (!k) return null; n = "1"; }   // "a grand", "one thousand"; never "a" alone
  const v = Number(String(n).replace(/,/g, ""));
  if (!Number.isFinite(v)) return null;
  return Math.round(v * (k ? 1000 : 1) * 100);
}

// FIX-89 item 6: "in one gift" after the amount is the other question, and it is answered (the Donors list's largest gift).
const IN_ONE = /\s*,?\s*\bin (?:a|one)(?: single)? (?:gift|donation)$/;
function readThreshold(t) {
  if (IN_ONE.test(t)) { const st = readThreshold(t.replace(IN_ONE, "")); return st && { ...st, measure: "one_gift", words: t }; }
  if (ONE_GIFT.test(t)) return null;
  for (const [i, re] of THRESHOLD.entries()) {
    const m = re.exec(t);
    if (!m) continue;
    const [cmp, n, k, tail] = i === 1 ? ["at least", m[1], m[2], m[4]] : [m[1], m[2], m[3], m[4]];
    if (!LIFETIME_TAIL.test(String(tail || "").trim().replace(/^(?:dollars)\b\s*/, ""))) return null;   // a period or anything else: other readers
    const cents = amountOf(n, k);
    if (!cents || cents <= 0) return null;
    return { kind: "donor_rank", mode: "threshold", cents, inclusive: /at least|no less than/.test(cmp), count: /^how many\b/.test(t), words: t };
  }
  return null;
}

// ATLAS-22 item 3: the longest ranking one answer names (askCatalog.js TOP_CAP is the same number).
const CAP = 50;
const capRefusal = t => ({ kind: "cant_know", line: `I list up to ${CAP} people in one ranking. Ask for the top ${CAP}, or sort the Donors page by Lifetime to see everyone.`, words: t });
function periodRank(t, n) {
  if (n > CAP) return capRefusal(t);
  return n >= 1 ? { kind: "question", target: t, words: t } : null;
}
// "show me the donors who gave the most this year, five of them": a ranking by its own words, for Ask's plan.
const MOST = /^(?:(?:and|so|ok(?:ay)?)[,\s]+)?(?:who are |list |show(?: me)? |give me |name )?(?:the |our )?(?:donors?|givers?|supporters|people) who gave the most\b(.*)$/;
const OF_THEM = /(?:,\s*|\s)(?:just |only |the )?(?:top )?(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|twenty|fifty) of them$/;
function readMost(t) {
  const m = MOST.exec(t);
  if (!m) return null;
  const k = OF_THEM.exec(m[1] || "");
  return periodRank(t, k ? (NUMW[k[1]] || Number(k[1])) : 10);
}
const NUMW = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twenty: 20, fifty: 50 };
const RANK = /^(?:(?:and|so|ok(?:ay)?)[,\s]+)?(?:who(?:'s| is| are| were)?|which (?:donors|people) (?:are|were)|list|show(?: me)?|give me|name|rank|what are|tell me)\s+(?:our|my|the)\s+(?:donors\s+by\s+(?:lifetime\s+)?giving,?\s+)?top\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|twenty|fifty)?\s*(?:donors?|givers?|supporters|funders)\b(.*)$|^rank\s+(?:our|my|the)\s+(?:donors|givers|supporters)\s+by\s+(?:lifetime\s+)?giving(?:,?\s+(?:the\s+)?top\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|twenty|fifty))?(.*)$/;
const RANK_TAIL = /^(?:,?\s*(?:by lifetime giving|by lifetime|by (?:total )?giving|lifetime|of all time|all[- ]time|ever|overall|in total|so far|to date|right now|now))*$/;

// ATLAS-19 item 5: "our five biggest supporters", "who are our 5 largest donors", "biggest five givers", "top five givers".
const NW = "(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|twenty|fifty)";
const BIG = "(?:biggest|largest|top|best|most generous|leading|major)";
const WHO_K = "(?:donors?|givers?|supporters|funders|contributors)";
const RANK2 = new RegExp(`^(?:(?:and|so|ok(?:ay)?)[,\\s]+)?(?:(?:who(?:'s| is| are| were)|what are|list|show(?: me)?|give me|name|tell me|rank)\\s+)?(?:our|my|the)?\\s*(?:${NW}\\s+${BIG}|${BIG}\\s+${NW})\\s+${WHO_K}\\b(.*)$`);
function readRank2(t) {
  const m = RANK2.exec(t);
  if (!m) return readMost(t);
  const raw = m[1] || m[2], n = NUMW[raw] || Number(raw);
  if (!RANK_TAIL.test(String(m[3] || "").trim())) return periodRank(t, n);
  if (n > CAP) return capRefusal(t);
  return n >= 1 ? { kind: "donor_rank", mode: "rank", top: n, words: t } : null;
}

function readRank(t) {
  const m = RANK.exec(t);
  if (!m) return readRank2(t);
  const nRaw = m[1] || m[3], tail = String((m[1] !== undefined || m[2] !== undefined ? m[2] : m[4]) || "").trim();
  const n = nRaw ? (NUMW[nRaw] || Number(nRaw)) : 10;
  // ATLAS-22 item 3: a period named is the period's ranking, Ask's top-N plan (askCatalog.js reads "list our top 5
  // donors this year" and "top five"), asked as a question; past the cap it is refused with the reason.
  if (!RANK_TAIL.test(tail)) return periodRank(t, n);
  if (n > CAP) return capRefusal(t);
  if (!n || n < 1) return null;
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

// Who gave that much in one gift: the Donors list's Largest gift filter, each person's largest gift and its date.
async function oneGift(st, { get, query, orgId }) {
  const th = { cents: st.cents, strict: !st.inclusive }, meant = TH.meant(th, "one_gift");
  const w = encodeURIComponent(JSON.stringify({ conditions: [{ field: "largest_gift", op: "gte", value: (st.inclusive ? st.cents : st.cents + 1) / 100 }] }));
  const r = await get(`/donors?where=${w}&sort=lifetime&dir=desc&limit=500`);
  const list = r.status < 300 && r.body && Array.isArray(r.body.donors) ? r.body.donors : null;
  if (!list) return { line: "I couldn't read the Donors page just now, so I won't guess. Filter it by Largest gift to see them." };
  const said = `${st.inclusive ? "at least" : "more than"} ${usd(st.cents)} in one gift`;
  if (!list.length) return { line: `Nobody gave ${said}. ${meant.said}`, link: { tab: "people" }, answer: { type: "choices", options: [meant.other] } };
  const total = Number(r.body.total != null ? r.body.total : list.length), big = await require("../../shared/numbers/largestGift").largestGifts(query, orgId, list.map(d => d.id));
  const DD = await import("../../shared/displayDate.js");
  const g = await SAME.collapse(list.map(d => ({ donorId: d.id, name: d.name, cents: (big.get(d.id) || {}).cents || 0, day: (big.get(d.id) || {}).date || null })), get, { query, orgId });
  const whole = list.length >= total, n = whole ? g.rows.length : total;
  const people = g.rows.slice().sort((a, b) => b.cents - a.cents).map(x => ({ ...x, reason: [`Largest gift ${usd(x.cents)}${x.day ? ` on ${DD.displayDate(x.day)}` : ""}`, SAME.filedAs(x)].filter(Boolean).join(" · ") }));
  const shown = people.slice(0, SHOWN), head = `${n.toLocaleString("en-US")} ${n === 1 ? "person" : "people"} gave ${said}`;
  return { line: `${head}: ${shown.slice(0, 3).map(x => `${x.name} (${usd(x.cents)})`).join(", ")}${n > 3 ? `, and ${n - 3} more` : ""}. ${meant.said} ${TH.said(th)}`, link: { tab: "people" },
    answer: { type: "list", unit: "people", count: n, more: Math.max(0, n - shown.length), people: shown, ids: people.map(x => x.donorId), offset: 0, choices: [meant.other], filter: said, countSentence: `${head}.`,
      definition: `The Donors list's Largest gift filter: each person's largest single gift, not refunded in full. ${TH.said(th)}` } };
}

async function run(st, { get, query, orgId }) {
  const db = { query, orgId };   // ATLAS-24 item 3: one name and one email are one person (sameName.identical)
  if (st.mode === "threshold" && st.measure === "one_gift") return oneGift(st, { get, query, orgId });
  if (st.mode === "threshold") {
    const meant = TH.meant({ cents: st.cents, strict: !st.inclusive }, "gave_total");
    const w = encodeURIComponent(JSON.stringify(where(st.cents, st.inclusive)));
    const r = await get(`/donors?where=${w}&sort=lifetime&dir=desc&limit=500`);
    const list = r.status < 300 && r.body && Array.isArray(r.body.donors) ? r.body.donors : null;
    if (!list) return { line: "I couldn't read the Donors page just now, so I won't guess. Filter it by Lifetime to see them." };
    const total = Number(r.body.total != null ? r.body.total : list.length) || 0;
    const fw = filterWords(st.cents, st.inclusive);
    if (!total) return { line: `No one has ${fw}. That is the Donors page's Lifetime filter, one row per person. ${meant.said}`, link: { tab: "people" }, answer: { type: "choices", options: [meant.other] } };
    // ATLAS-19 item 2: Data Health's likely duplicates are one person here, said once, and the count says so.
    const g = await SAME.collapse(list.map(d => ({ donorId: d.id, name: d.name, cents: storedCentsOr0(d.total_giving) })), get, db);
    const people = g.rows.map(x => ({ ...x, reason: [`Lifetime ${usd(x.cents)}`, SAME.filedAs(x)].filter(Boolean).join(" · "), lifetime: `Lifetime ${usd(x.cents)}` }));
    const shown = people.slice(0, SHOWN);
    const name = x => `${x.name} (${usd(x.cents)}${x.records > 1 ? `, ${SAME.filedAs(x)}` : ""})`;
    const names = shown.slice(0, 3).map(name).join(", ");
    const doubled = people.some(x => x.records > 1), whole = list.length >= total;
    const n = doubled && whole ? people.length : total;
    const head = doubled && whole
      ? `${total.toLocaleString("en-US")} records have ${fw}, the Donors page's Lifetime filter. They are ${n.toLocaleString("en-US")} ${n === 1 ? "person" : "people"}: some of them look like the same person filed more than once (${SAME.filedSentence(people)}), so each is listed once`
      : `${total.toLocaleString("en-US")} ${total === 1 ? "person has" : "people have"} ${fw}, ${g.grouped && !doubled && whole ? "counted once each" : "one row per record"}, the Donors page's Lifetime filter`;
    return {
      line: `${head}: ${names}${n > 3 ? `, and ${n - 3} more` : ""}. ${meant.said} People and organizations are counted alike.`,
      link: { tab: "people" },
      answer: { type: "list", unit: "people", count: n, more: Math.max(0, n - shown.length), people: shown, ids: people.map(x => x.donorId), offset: 0, choices: [meant.other],
        filter: fw, countSentence: doubled && whole ? `${n.toLocaleString("en-US")} ${n === 1 ? "person has" : "people have"} ${fw}, filed as ${total.toLocaleString("en-US")} records.` : `${total.toLocaleString("en-US")} ${total === 1 ? "person has" : "people have"} ${fw}.`,
        definition: `People with ${fw}: the profile's Lifetime (imported totals plus every gift since, refunds taken off). Records that look like one person (one name and one email, or a pair in Data Health) are listed once, at the record's own Lifetime.` },
    };
  }
  // ATLAS-19 item 2: read past the top N, so N distinct people fill it when someone is filed twice.
  const r = await get(`/donors?sort=lifetime&dir=desc&limit=${Math.min(500, st.top * 4 + 20)}`);
  const list = r.status < 300 && r.body && Array.isArray(r.body.donors) ? r.body.donors : null;
  if (!list) return { line: "I couldn't read the Donors page just now, so I won't guess. Sort it by Lifetime for the ranking." };
  const given = list.map(d => ({ donorId: d.id, name: d.name, cents: storedCentsOr0(d.total_giving) })).filter(x => x.cents > 0);
  if (!given.length) return { line: "No one has given yet, so there is no ranking. The Donors page sorted by Lifetime will show it once gifts are recorded.", link: { tab: "people" } };
  const rows = (await SAME.collapse(given, get, db)).rows.slice(0, st.top);
  const people = rows.map((x, i) => ({ ...x, reason: [`#${i + 1} · Lifetime ${usd(x.cents)}`, SAME.filedAs(x)].filter(Boolean).join(" · "), lifetime: `Lifetime ${usd(x.cents)}` }));
  const doubled = rows.some(x => x.records > 1);
  return {
    line: `Your top ${rows.length} ${rows.length === 1 ? "donor" : "donors"} by lifetime giving, the Donors page sorted by Lifetime: ${rows.map((x, i) => `${i + 1}. ${x.name} (${usd(x.cents)}${x.records > 1 ? `, ${SAME.filedAs(x)}` : ""})`).join(", ")}.${rows.length < st.top ? ` Only ${rows.length} ${rows.length === 1 ? "person has" : "people have"} given.` : ""}${doubled ? " A person who looks filed more than once (one name and one email, or a pair in Data Health) is ranked once, at the record's own Lifetime: merge them in Data Health if they are one person." : ""} Lifetime is the ranking unless you name a period, like "this fiscal year".`,
    link: { tab: "people" },
    answer: { type: "list", unit: "people", count: rows.length, more: 0, people, ids: rows.map(x => x.donorId), offset: 0, filter: "lifetime giving, largest first",
      countSentence: `Top ${rows.length} by lifetime giving, largest first.`,
      definition: "Ranked by lifetime giving (imported totals plus every gift since, refunds taken off), the Donors page's Lifetime sort: people and organizations alike. Records that look like one person (one name and one email, or a pair in Data Health) are ranked once." },
  };
}

module.exports = { read, run, filterWords };
