// server/atlas/firstReaders.js · ATLAS-27. WHAT CODE ANSWERS BEFORE ANY MODEL IS ASKED.
//
// POST /atlas asks the agent first (AGENT-6) when it is on. These questions are answered in code before it, whether it is on
// or off, because a model must not be the one to get them right:
//   typed_sums    arithmetic on amounts she typed (typedSums.js)              item 1
//   ground truth  the questions directors ask most (groundTruth.js): lifetime, erased, a threshold, a goal, a month, the thank-you
//                 queue, who to thank first. ATLAS-28: read here and by the Ask box (homeAsk.js), so neither refuses the other's.
//   which_one     "what about the other one?" is a question back (otherOne.js) item 4
//   budget_ask    a budget question, with or without a budget (budgetAsk.js)  item 5
//   briefing      FIX-77 item 2: "Brief me on planned giving", a briefing on an area (briefing.js TOPICS), before a person.
//   about         "Brief me on …", "a briefing on …", "prep me for …": the person brief, every part of it (briefAsk.js,
//                 answers.personAnswer), item 5. "Tell me about …" stays with the agent, which reads the same brief facts.
//   list follow   FIX-77 item 3: a place on the list just given, its head, or its people in one city (listFollow.js).
//   risk, today   FIX-88 item 5: "What is our biggest risk?" (riskAsk.js) and "Who should I call today?" (todayAsk.js). With
//                 AI on the model had no measure for the first, and for the second named three people whose gifts waited for
//                 a thank-you and said no gift did.
//   a briefing    FIX-88 item 5: one whose every listed part is known here (briefing.listed), each part answered. One with a
//                 part no reader knows goes to the model when it is on, and says so when it is off.
//   drafts        FIX-76 item 6: "how many thank-you drafts are waiting" is the drafts count Acknowledgments shows, said as
//                 drafts (screenCount.js, which "drafts"). Staging's agent answered it with the 269 gifts in the queue.
//   campaigns     FIX-121-F2: how many are active, and which raised the most (campaignCount.js), as the Campaigns page counts them.
//                 Staging's agent has no tool for either and said "Steward has no setting for whether a campaign is active".
// Each answers one step, run by rowsSteps.js (the brief by its own "about" step).
"use strict";
const BRIEF_WORDS = /^\s*(?:(?:hey|ok|okay|so)\s+)?(?:atlas[,]?\s+)?(?:(?:please|can you|could you|would you)\s+)?(?:brief me (?:on|about)|give me (?:a )?brief(?:ing)? (?:on|about)|(?:a )?brief(?:ing)? (?:on|about)|prep me (?:for|on))\b/i;

function read(text, { prior = null, all = [], orgName = null } = {}) {
  const t = String(text || "");
  const whole = require("./briefing").listed(t);
  if (whole) return whole.unknown ? null : whole;
  const now = require("./riskAsk").read(t) || require("./todayAsk").read(t, { beforeModel: true });
  if (now) return now;
  // FIX-77 item 3: "name the sixth", "the first three", "just the ones in Lexington" work on the list Atlas just gave.
  const lf = require("./listFollow").read(t, prior);
  if (lf) return lf;
  const one = require("./otherOne").read(t, prior) || require("./groundTruth").read(t, { orgName }) || require("./budgetAsk").read(t);
  if (one) return one;
  const camp = require("./campaignCount").read(t);
  if (camp) return camp;
  const sc = require("./screenCount").read(t);
  if (sc && sc.family === "unthanked" && sc.which === "drafts") return sc;
  if (BRIEF_WORDS.test(t)) {
    // FIX-77 item 2: a briefing on planned giving is read in code before the model, which has no tool for it and asked what
    // it meant. Other topics (retention, lapsed) go the usual way, so a spent budget still says its sentence first.
    const topic = require("./briefing").read(t);
    if (topic && topic.topic && (topic.facets || []).includes("planned")) return topic;
    const b = require("./briefAsk").read(t, all);
    if (b && b.length === 1 && b[0].exactId) return b[0];
    if (b && b.length === 1) { const p = (all || []).find(x => x && x.name === b[0].who); if (p) return { ...b[0], exactId: p.id }; }
  }
  return null;
}

const KINDS = ["typed_sums", "erased_ask", "which_one", "budget_ask", "list_pick", "list_where", "risk"];
const RUN = { typed_sums: () => require("./typedSums").run, erased_ask: () => require("./erasedAsk").run, which_one: () => require("./otherOne").run, budget_ask: () => require("./budgetAsk").run,
  list_pick: () => require("./listFollow").run, list_where: () => require("./listFollow").run, risk: () => require("./riskAsk").run };   // FIX-77 item 3
async function run(st, deps) {
  return RUN[st.kind](st)(st, deps);
}

module.exports = { read, run, KINDS, BRIEF_WORDS };
