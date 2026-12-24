// server/atlas/groundTruth.js · ATLAS-28. THE QUESTIONS DIRECTORS ASK MOST HAVE ONE ANSWER, AND IT IS THE APP'S.
//
// Jarvis (18 to 19 Dec): the same question got different answers in one night, and some asks refused what others answered.
// Two causes. A model chose the tool and the words each time; and the readers that answer in code stood behind one door:
// POST /atlas had them, Home's and Reports' Ask box (POST /ask) did not, so "how much of that is erased?" and "how much is
// left to raise?" were refused in Ask and answered in Atlas. One module now, read first by both doors and by the agent:
//
//   lifetime      what the organization has raised, all time        allGifts.js      (lifetimeTotal.js)
//   erased        the erased line                                   allGifts.js      (erasedAsk.js)
//   over          how many gave more than, or at least, an amount   the Donors list  (gaveOver.js, donorRank.js)
//   goal          what is left: two typed amounts, or a goal's card compute.js, goalCard (typedSums.js, campaignAsk.js)
//   month         one month's total                                 the gifts figure (monthTotal.js, orgTotal.js)
//   thanks        the thank-you queue, in gifts and dollars         thankBacklog.js  (thanksCount.js)
//   thank_first   who to thank first                                thankBacklog.js  (thankFirst.js)
//   balance       a fund's balance, every fund's, what was spent     fundCard.js      (fundBalance.js)      ATLAS-29
//   post          the gifts waiting to post, with the oldest        waitingToPost.js (waitingPost.js)      ATLAS-29
//   lybunt        LYBUNT and the period it covers                   Reports > LYBUNT (lybuntAsk.js)        ATLAS-29
//
// Every answer is the app's figure and the app's sentence. A read that fails is refused in one plain line, never estimated.
"use strict";
const WHY = /\b(?:why|how come|compare[ds]?|versus|vs|than (?:last|we|it|in|a)|change[ds]?|difference|predict|forecast|will we|should we|if we)\b/i;
const ASKS = /^\s*(?:(?:hey|ok|okay|so|and|atlas),? )*(?:(?:can|could|would) you )?(?:please )?(?:what|how much|how many|tell me|give me|show me|lifetime|all[- ]time|total|our)\b/i;
const QUEUE = /\b(?:thank[- ]?you (?:queue|backlog)|waiting (?:to be thanked|for (?:a |their |its )?thank[- ]?yous?)|un-?thanked|(?:not|\w+n't) (?:yet )?(?:been )?thanked|still (?:need|owe)(?:ed)? (?:a )?thank[- ]?yous?|(?:need|left) to be thanked)\b/i;
const NOT_QUEUE = /\b(?:who|whom|which|list|oldest|newest|longest|since|last|this|by|from|fund|campaign|each|per|average)\b/i;
const DO_POST = /^\s*(?:(?:please|atlas|can you|could you|go ahead and)[, ]+)*post\b/i;   // asked to post them, which a person does in Finance
const GOALISH = /\b(?:goal|target|left to raise)\b/i;

// The step her words make, or null. `orgName`: the organization's own name, read as "we" (monthTotal.asWe).
function read(text, { orgName = null } = {}) {
  const raw = String(text || "").replace(/\s+/g, " ").trim();
  if (!raw || raw.length > 400 || require("./briefing").listed(raw)) return null;   // FIX-88: a briefing's parts are answered together
  const tag = (topic, st) => (st ? { ...st, truth: topic, words: raw } : null);
  const t = require("./monthTotal").asWe(raw, orgName);
  const erased = require("./erasedAsk").read(raw);
  if (erased) return tag("erased", erased);
  const sum = require("./typedSums").read(raw);
  if (sum) return tag("goal", sum);
  const first = require("./thankFirst").read(raw);
  if (first) return tag("thank_first", first);
  const over = require("./gaveOver").read(raw);
  if (over) return tag("over", over);
  if (WHY.test(t)) return null;
  const lyb = require("./lybuntAsk").read(raw);
  if (lyb) return tag("lybunt", lyb);
  const owed = require("./thanksCount").read(raw);
  if (owed && owed.owed && !owed.period) return tag("thanks", owed);
  if (raw.length <= 120 && ASKS.test(raw) && QUEUE.test(raw) && !NOT_QUEUE.test(raw.replace(QUEUE, " "))) return tag("thanks", { kind: "thanks_sent", owed: true });
  const month = require("./monthTotal").read(t), total = month || require("./orgTotal").read(t);
  if (total && total.kind === "period_total" && !total.countOnly && (month || isMonth(total.period))) return tag("month", total);
  const life = total && total.kind === "lifetime_total" ? total : ASKS.test(t) ? require("./lifetimeTotal").read(t) : null;
  return life ? tag("lifetime", life) : null;
}
const isMonth = p => !!p && p.kind === "dates" && require("./monthTotal").ONE_MONTH.test(p.said);   // a month and nothing after it ("for the Scholarship Fund" is a fund's question)

// The same, and a goal she names or Home's own, which need the organization's campaigns.
async function readAll(text, { query, orgId, orgName = null }) {
  const st = read(text, { orgName });
  if (st) return st;
  if (require("./briefing").listed(text)) return null;   // FIX-88: never a fund's balance or a goal for the whole of it
  // ATLAS-29: a fund's balance, then the gifts waiting to post ("why haven't they posted?" is answered by the same line).
  const words = String(text || "").trim();
  const fund = await require("./fundBalance").read(words, { query, orgId });
  if (fund) return { ...fund, truth: "balance" };
  const post = DO_POST.test(words) ? null : require("./waitingPost").read(words);
  if (post) return { ...post, truth: "post" };
  if (WHY.test(words) || !(GOALISH.test(words) || (require("./goalWords").readLeft(words) || {}).name)) return null;
  if (require("./whyRows").homeAsked(text) === "goal_left") return { kind: "home_figure", which: "goal_left", words: text, truth: "goal" };
  const c = await require("./campaignAsk").read(text, { query, orgId }), one = Array.isArray(c) ? (c.length === 1 ? c[0] : null) : c;
  return one && one.kind === "campaign_ask" && one.id ? { ...one, truth: "goal" } : null;
}

const SAYS = { lifetime: ["your lifetime total", "Finance shows it as All gifts on file", { tab: "finance" }], erased: ["the erased line", "Finance prints it under All gifts on file", { tab: "finance" }],
  over: ["who gave that much", "the Donors list can filter by it", { tab: "people" }], goal: ["that goal", "Home's goal bar shows it", { tab: "dashboard" }],
  month: ["that month's total", "Reports shows it", { tab: "reports" }], thanks: ["the thank-you queue", "Acknowledgments shows it", { tab: "fundraising", section: "acknowledgments" }],
  balance: ["your fund balances", "Finance > Funds shows them", { tab: "finance", subtab: "funds" }], post: ["the gifts waiting to post", "Finance shows them under Post to the books", { tab: "finance" }],
  lybunt: ["the LYBUNT list", "Reports has it", { tab: "reports", report: "lybunt" }],
  thank_first: ["who is waiting for a thank-you", "Acknowledgments lists them", { tab: "fundraising", section: "acknowledgments" }] };
const refusal = topic => { const [what, where, link] = SAYS[topic] || SAYS.lifetime; return { line: `I couldn't read ${what} just now, so I won't guess. Ask me again in a minute; ${where}.`, link, failed: true }; };

const RUN = { erased_ask: () => require("./erasedAsk").run, typed_sums: () => require("./typedSums").run, gave_over: () => require("./gaveOver").run, donor_rank: () => require("./donorRank").run,
  period_total: () => require("./orgTotal").run, lifetime_total: () => require("./lifetimeTotal").run, thanks_sent: () => require("./thanksCount").run, thank_first: () => require("./thankFirst").run,
  campaign_ask: () => require("./campaignAsk").run, fund_balance: () => require("./fundBalance").run, waiting_post: () => require("./waitingPost").run, population: () => require("./lybuntAsk").run };
const answers = st => !!(st && st.truth && RUN[st.kind]);
// { line, link?, answer? }, or the plain refusal when the app's figure couldn't be read.
async function run(st, deps) {
  try { const out = await RUN[st.kind]()(st, deps); if (out && out.line) return out; }
  catch (e) { console.error(`[ground truth] ${st.truth}:`, e.message); }
  return refusal(st.truth);
}

// The sentence of an answer that must be quoted: the app's own printed one, else its first.
const printed = line => { const s = String(line || ""), e = /\$[\d,.]+ is on file outside every total: the gifts of [\d,]+ erased (?:person|people)\./.exec(s); return e ? e[0] : (/^.*?[.?!](?=\s+[A-Z$"]|\s*$)/.exec(s) || [s])[0]; };

const KINDS = ["gave_over", "thank_first", "fund_balance"];
const ERASED_WORD = /\berased\b|\berasure\b/i;

module.exports = { read, readAll, run, answers, printed, refusal, KINDS, ERASED_WORD };
