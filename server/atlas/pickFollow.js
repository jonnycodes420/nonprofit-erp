// server/atlas/pickFollow.js · ATLAS-20 item 4. A FOLLOW-UP KEEPS ITS SUBJECT.
//
// Jarvis (6 Dec): "After a correct top 5 answer, 'Tell me more about the second one' returns 'I couldn't find the
// second one' and 'And how much did they give in December?' parses December as a person." Reproduced on staging
// (88b65ae, the walker): the ordinal was read as a name, and "they" after a person's brief went to the org's
// December total.
//
//   read(text, prior)     "the second one", "number 2", "#2", "the last one" after an answer with a list: that person
//                         from the list as it was shown (AN.priorContext's context.list), briefed by record id, so a
//                         name filed twice is never asked "which one?".
//   pronoun(text, prior)  "they", "them", "he", "she" in a giving question after an answer about one person: her
//                         words with the person's name in place of the pronoun, and the record, so the question is
//                         read as that person's (givingTotal.js, with its period).
"use strict";
const RQ = require("./resume");

const ORD = { first: 1, "1st": 1, second: 2, "2nd": 2, third: 3, "3rd": 3, fourth: 4, "4th": 4, fifth: 5, "5th": 5, sixth: 6, "6th": 6,
  seventh: 7, "7th": 7, eighth: 8, "8th": 8, ninth: 9, "9th": 9, tenth: 10, "10th": 10 };
const LEAD = "(?:(?:and|so|ok|okay|now)[, ]+)?(?:(?:can you |could you |please )?(?:tell me (?:more |a bit more )?about|more (?:on|about)|who(?:'s| is| was)|brief me on|what about|how about|open|show me|look at|pull up|and)\\s+)?";
const PICK = new RegExp(`^${LEAD}(?:the\\s+)?(?:(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|sixth|6th|seventh|7th|eighth|8th|ninth|9th|tenth|10th|last)(?:\\s+(?:one|person|donor|giver|name|on the list|of them|of those))?|(?:number|no\\.?|#)\\s?(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten))(?:\\s+(?:one|on (?:the|that|this|your) list|in (?:the|that|this|your) list|of them|of those|there))?$`);
const NUM_WORD = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const norm = t => String(t || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/[?!.]+\s*$/, "").replace(/\s+/g, " ").trim();

function listOf(prior) {
  const c = prior && prior.context;
  return (c && (c.list || c.lastList || c.people) || []).map(p => ({ id: p.donorId || p.id, name: p.name })).filter(p => p.id && p.name);
}

function read(text, prior) {
  const m = PICK.exec(norm(text));
  if (!m || !prior) return null;
  const list = listOf(prior);
  if (!list.length) return null;
  const k = m[1] === "last" ? list.length : m[1] ? ORD[m[1]] : NUM_WORD[m[2]] || Number(m[2]);
  const p = list[k - 1];
  if (!p) return [{ kind: "cant_know", line: `My last answer listed ${list.length} ${list.length === 1 ? "person" : "people"}, so there is no number ${k} on it.`, words: text }];
  return [{ kind: "about", who: p.name, exactId: p.id, words: text }];
}

// A giving question with a pronoun, after an answer about one person.
const PRONOUN = /\b(they|them|he|she|him|her|their|his)\b/i;
const GIVING = /\b(?:how much|what|did|has|have|total|give|gave|given|donate|donated|giving)\b/i;
function pronoun(text, prior) {
  const t = String(text || "");
  if (!PRONOUN.test(t) || !GIVING.test(t) || !/\b(?:give|gave|given|donate|donated|giving)\b/i.test(t)) return null;
  const who = RQ.personInConversation(prior);
  if (!who || !who.name) return null;
  const said = t.replace(/\b(?:did|has|have)\s+(they|them|he|she|him|her)\b/i, (m0, p) => m0.replace(p, who.name))
    .replace(/\b(their|his|her)\s+(giving|gifts?|total)\b/i, (m0, p, w) => `${who.name}'s ${w}`);
  return said === t ? null : { text: said, person: { id: who.id, name: who.name } };
}

module.exports = { read, pronoun, PICK };
