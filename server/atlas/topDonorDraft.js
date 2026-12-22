// server/atlas/topDonorDraft.js · FIX-81 item 4. "DRAFT A THANK-YOU TO OUR LARGEST DONOR" IS A DRAFT TO A PERSON.
//
// Fleet (21 Dec): the words failed on every try, AI on or off, and naming the person worked. biggestDonor.js read them only
// as a question. Here an action on "our largest donor" is that person: found by biggestDonor's own ranking, read as her
// (lifetime unless she names a period, and the answer says which), then handed to the same draft every named person gets.
// It drafts; a person reviews and sends. A thank-you is about the newest gift of theirs still waiting for one, or their
// newest gift when none waits.
"use strict";
const BD = require("./biggestDonor");
const DG = require("./draftGift");
const P = require("../donors/peopleByIds");

const ACTS = /\b(?:draft|write|compose|prepare|email|e-mail|thank|send)\b/i;
const ASKS = /^\s*(?:(?:and|so|ok(?:ay)?|hey|atlas)[,\s]+)*(?:who|whom|whose|which|what|when|where|why|how|did|do|does|have|has|had|is|are|was|were|should)\b/i;
const WHO = /\b(?:our|my|the)\s+(?:single\s+|very\s+)?(?:biggest|largest|top|best|most generous|number one|#1)\s+(?:donor|giver|supporter|funder|contributor)\b(?!['’]s)/i;
const PERIOD = /^\s+((?:(?:in|for|of|from)\s+)?(?:(?:this|last|the last)\s+(?:(?:fiscal|calendar)\s+)?(?:year|month|quarter)|(?:19|20)\d\d)|ever|of all time|by lifetime(?: giving)?)\b/i;
const MORE = /\b(?:and|then|also)\b|[;,]\s*\w|\.\s+\w/i;

// { who, period, rest } when the words ask for something to be written to the largest donor, or null.
function read(text) {
  const t = String(text || "");
  if (!ACTS.test(t) || ASKS.test(t)) return null;
  const m = WHO.exec(t);
  if (!m) return null;
  const after = t.slice(m.index + m[0].length), p = PERIOD.exec(after);
  const period = p ? BD.periodOf(p[1].toLowerCase().replace(/^(?:of|from) (?!all)/, "in ")) : null;
  if (period === undefined) return null;
  return { period, before: t.slice(0, m.index), after: p ? after.slice(p[0].length) : after };
}

// { text, line, step } : her words with the name in them, the sentence saying who that is and by what, and the one draft
// step (null when she asked for more than the draft: her words with the name are then read as usual). { line } alone when
// nobody can be named. null when the words are not this.
async function resolve(text, { get, query, orgId }) {
  const w = read(text);
  if (!w) return null;
  const r = await BD.run({ period: w.period }, { get, query, orgId });
  const ranked = (r.answer && r.answer.people) || [];
  if (!ranked.length) return { line: r.line };
  const ok = await P.namedByIds(query, orgId, ranked.map(p => p.donorId)), top = ranked.find(p => ok.has(p.donorId));
  if (!top) return { line: r.line };
  const line = `Your largest donor${w.period ? "" : " by lifetime giving"} is ${top.name}: ${w.period ? top.reason : top.reason.replace(/ lifetime$/, "")}.`;
  if (((await P.marksByIds(query, orgId, [top.donorId])).get(top.donorId) || []).includes("deceased")) return { line: `${line} They are marked as deceased, so I didn't draft anything.` };
  const named = `${w.before}${top.name}${w.after}`;
  if (MORE.test(`${w.before} ${w.after}`)) return { text: named, line, step: null };
  const g = /\bthank/i.test(text) ? await P.giftToThank(query, orgId, top.donorId) : null, gift = g && DG.shape(g.cents, g.date);
  return { text: named, line, step: { kind: "draft_email", who: top.name, exactId: top.donorId, whenWords: "", words: named, gift } };
}

module.exports = { read, resolve };
