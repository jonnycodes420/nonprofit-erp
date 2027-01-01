// server/atlas/waitingPost.js · ATLAS-21 item 4. "WAITING TO POST" IS FINANCE'S POST TO THE BOOKS, "NONE" INCLUDED.
//
// Jarvis (7 to 8 Dec): "Waiting to post unanswerable in 4 shapes (truth none)". Reproduced on staging (16700305, the
// walker): "What is waiting to post?", "Which gifts are waiting to post to QuickBooks?", "How many gifts are waiting to
// post?" and "Anything waiting to post?" were each refused ("I can't see that in your data", "I can't answer that from
// what Steward keeps", AI off). No reader in code knew the words, and the model had no tool for the list.
//
// Read in code before any model, and answered from the screen's own read, as her: GET /finance/ledger-post (Finance >
// Post to the books, shared/numbers/waitingToPost.js groupsFor). Nothing waiting is an answer, said as the screen says
// it. An org that posts through its accounting system says so. When QuickBooks is on, its own Pending list (GET
// /qbo/pending) is said beside it, as its own figure: the two lists are different things (Steward's books vs QuickBooks).
"use strict";
const MO = require("../money/cents");
const { groupLabel } = require("../../shared/numbers/waitingToPost");
const day = d => groupLabel(`day:${d}`).replace("Deposited ", "");   // "Jul 1, 2026", as Finance writes a day
const usd = c => MO.formatCentsPlain(Math.round(c || 0));
const n = x => Number(x || 0).toLocaleString("en-US");

const WAIT = /\b(?:waiting|left|ready|still|yet|pending|queued) to (?:be )?post(?:ed)?\b|\bunposted\b|\b(?:not|n't) (?:yet )?(?:been )?posted\b|\bpost to the books\b|\b(?:waiting|unposted) (?:bucket|column|pile|list)\b/;
const norm = t => String(t || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/[?!.]+\s*$/, "").replace(/\s+/g, " ").trim();

function read(text) {
  const t = norm(text);
  if (!t || t.length > 120 || !WAIT.test(t)) return null;
  // A person named in it ("Fenwick's gifts waiting to post") is another question.
  if (/\b(?:from|by)\s+(?!the\b|our\b|us\b|stripe\b|paypal\b|square\b|quickbooks\b)[a-z]+\s+[a-z]+/.test(t)) return null;
  // ATLAS-29: "…, and how much did we raise?" is another question; "…, and how much are they worth?" is this one.
  if (t.split(/,? (?:and|also|plus) (?=how|who|what|when|where)/).slice(1).some(p => !/\b(?:they|it|those|these|that|post|posted)\b/.test(p))) return null;
  return { kind: "waiting_post", qbo: /\bquick ?books\b|\bqbo\b/.test(t), words: String(text || "").trim() };
}

const COUNTED = "Counted: every gift recorded in Steward and not on the books yet, the list Finance > Post to the books shows, by the deposit it came in with. A gift recorded by hand on a gift form posts at once; imported gifts wait until someone posts them, and gifts from before this fiscal year are history and never post.";

async function run(st, { get }) {
  const r = await get("/finance/ledger-post");
  const b = r.status < 300 && r.body && r.body.waiting ? r.body : null;
  if (!b) return null;   // groundTruth.js refuses in one plain line
  const w = b.waiting, deps = (b.groups || []).length;
  let line = b.postingOff
    ? `${b.sentence} So nothing waits to post in Steward. ${COUNTED}`
    : w.n
      ? `${n(w.n)} ${w.n === 1 ? "gift is" : "gifts are"} waiting to post (${usd(w.cents)}), in ${n(deps)} ${deps === 1 ? "deposit" : "deposits"}. The oldest is dated ${day(w.oldest)}.${b.undatedSentence ? ` ${b.undatedSentence}` : ""} ${COUNTED}`
      : `Nothing is waiting to post: every gift recorded this fiscal year is on the books.${b.undatedSentence ? ` ${b.undatedSentence}` : ""} ${COUNTED}`;
  // QuickBooks' own Pending list, when it is on: a different list, said as its own figure.
  const q = await get("/qbo/pending");
  const qb = q.status < 300 && q.body && q.body.total ? q.body : null;
  // FIX-296 item 6: the panel's own two totals (server/qbo/standing.js), so Steward never says a number the screen doesn't.
  const of = k => (qb && qb.standing && qb.standing.figures.find(f => f.key === k)) || { count: 0, cents: 0 }, wait = of("waiting"), need = of("needs");
  if (qb) line += ` QuickBooks is a separate list: ${n(wait.count)} ${wait.count === 1 ? "gift is" : "gifts are"} waiting to go to QuickBooks (${usd(wait.cents)})${need.count ? ` and ${n(need.count)} (${usd(need.cents)}) ${need.count === 1 ? "needs" : "need"} you` : ""}, from ${require("../../shared/numbers/orgTime").formatCivil(qb.since)}, as Settings > QuickBooks shows.`;
  else if (st.qbo) line += " QuickBooks isn't connected, so no gift waits to go there.";
  // The figure's one source is the screen's read (GET /finance/ledger-post); its rows are the list on that screen.
  return { line, link: { tab: "finance", subtab: "overview" },
    answer: { type: "figure", topic: "waiting_post", parts: [{ label: "Waiting to post", cents: w.cents, count: w.n }] } };
}

module.exports = { read, run };
