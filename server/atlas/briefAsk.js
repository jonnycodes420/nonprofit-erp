// server/atlas/briefAsk.js · ATLAS-12 item 6. A BRIEF READS AS A BRIEF, ON ANYONE ON FILE.
//
// Jarvis (21 Nov, a repeat): "Atlas briefs still read as labeled chips, not a
// brief, the staging [donor] brief returns a can't-answer line, and a brief
// does not say 'No conversation logged' when none exists." On staging (26 Nov)
// "Brief me on Fenwick Holdings, Inc." said "I couldn't find Fenwick Holdings"
// (the reader stopped at the comma), "Brief on …" was a can't-read, and
// "Prep me for my call with Hester Vanderpool" looked for a person called "my
// call with Hester Vanderpool".
//
//   read      the brief's words in any of their shapes, and the name matched
//             against every name on file, longest first, punctuation and case
//             aside: the whole name, commas and all. No name on file: null,
//             and the usual read says it couldn't find them.
//   summary   the two or three plain sentences a brief opens with: who they are
//             to the org and their giving shape, the last conversation (or "No
//             conversation logged yet."), and the next move. Every fact in them
//             is one the brief's own lines carry.
"use strict";

const LEAD = /^(?:(?:hey|ok|okay|so)\s+)?(?:atlas[,]?\s+)?(?:(?:please|can you|could you|would you|will you)\s+)?(?:brief me (?:on|about)|give me (?:a )?brief(?:ing)? (?:on|about)|(?:a )?brief(?:ing)? (?:on|about)|prep me (?:for|on)|get me ready for|tell me about|what do (?:we|i) know about|who is)\s+(.+?)\s*[?.!]*$/i;
const EVENT = /^(?:my |the |our |a |this )?(?:call|meeting|lunch|coffee|visit|chat|conversation|breakfast|dinner|ask)\s+(?:with\s+)?/i;
const TAIL = /\s+(?:before|ahead of|for)\s+(?:my|the|our|a|this)\s+.*$|\s+(?:today|tomorrow|this (?:morning|afternoon|week)|please)$/i;
const flat = s => String(s || "").toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();

// [{ kind: "about", who }] when her words ask for a brief on a name on file; null otherwise.
function read(text, all) {
  const m = String(text || "").replace(/\s+/g, " ").trim().match(LEAD);
  if (!m) return null;
  const said = m[1].replace(EVENT, "").replace(/^(?:(?:dr|mr|mrs|ms|mx)\.?\s+)/i, "").replace(TAIL, "").trim();
  const f = flat(said);
  if (f.length < 3) return null;
  let best = null;
  for (const p of all || []) {
    const n = flat(p && p.name);
    if (n.length < 3) continue;
    if ((f === n || f.startsWith(n + " ")) && (!best || n.length > flat(best.name).length)) best = p;
  }
  // ATLAS-16 item 6: the short form of an organisation's name ("Fenwick Holdings" for "Fenwick Holdings, Inc.").
  if (!best) {
    const ks = require("./orgNames").matches(said, all);
    if (ks.length === 1) return [{ kind: "about", who: ks[0].name, exactId: ks[0].id, target: "", amountWords: "", whenWords: "", how: "", words: text }];
    if (ks.length > 1) return [{ kind: "about", who: said, target: "", amountWords: "", whenWords: "", how: "", words: text }];   // resolvePerson offers each
    // ATLAS-20 item 4: the leading words of one name on file, whole words ("W1 Giving Test" for "W1 Giving Test Dec6";
    // Jarvis: "'Tell me about W1 Giving Test' refuses a near exact donor name"). Two words at least; several names → which one.
    if (f.split(" ").length >= 2) {
      const lead = (all || []).filter(p => flat(p && p.name).startsWith(f + " "));
      if (lead.length === 1) return [{ kind: "about", who: lead[0].name, exactId: lead[0].id, target: "", amountWords: "", whenWords: "", how: "", words: text }];
      if (lead.length > 1) return [{ kind: "about", who: said, target: "", amountWords: "", whenWords: "", how: "", words: text }];
    }
    // ATLAS-25 item 1: one word with a number in it ("W402" for "W402 Permutation Probe") is a name nothing else reads:
    // no reader in code takes a digit for a name, so with AI off it was a can't-read. One record starts with it: that one;
    // several, or none, and resolvePerson asks which or says it couldn't find them.
    if (/^(?=.*[a-z])(?=.*\d)[a-z0-9]+$/.test(f)) {
      const hit = require("./shortName").leadWord(said, all);
      return [{ kind: "about", who: hit.length === 1 ? hit[0].name : said, ...(hit.length === 1 ? { exactId: hit[0].id } : {}), target: "", amountWords: "", whenWords: "", how: "", words: text }];
    }
    return null;
  }
  // The record her words name, whole: one record with that name is that person (no second reading of the name).
  const same = (all || []).filter(p => flat(p && p.name) === flat(best.name));
  return [{ kind: "about", who: best.name, ...(same.length === 1 ? { exactId: same[0].id } : {}), target: "", amountWords: "", whenWords: "", how: "", words: text }];
}

// The opening sentences. `p`: what personAnswer read.
const CONTACT = new Set(["call", "meeting", "email", "visit", "ask", "text", "letter", "stewardship", "event", "volunteer"]);
const KIND = { call: "a call", meeting: "a meeting", email: "an email", visit: "a visit", ask: "an ask", text: "a text", letter: "a letter",
  stewardship: "a thank-you", event: "an event they came to", volunteer: "a volunteer shift" };
function summary({ name, first, isOrg, giftCount, lifetime, lastAmount, lastDay, since, rhythm, convs, next, day, yearWords = "" }) {
  const who = isOrg ? `${name} is an organization on file` : `${name} is ${giftCount ? `a donor${since ? ` since ${day(since)}` : ""}` : "on file as a contact"}`;
  const shape = giftCount
    ? `${who}, and has given ${lifetime} across ${giftCount} ${giftCount === 1 ? "gift" : "gifts"}${rhythm ? `, ${rhythm}` : ""}, most recently ${lastAmount} on ${day(lastDay)}${yearWords ? `, ${yearWords}` : ""}.`
    : `${who} and has not given yet.`;
  const talk = (convs || []).find(c => CONTACT.has(c.type));
  const contact = talk ? `The last conversation was ${KIND[talk.type] || "a conversation"} on ${day(talk.date)}.` : "No conversation logged yet.";
  const move = next ? `Next: ${next.replace(/^(?:Next move|Next step|Next):\s*/i, "").replace(/^(\w)/, c => c.toLowerCase()).replace(/\.$/, "")}.` : `There is no next step planned for ${first}.`;
  return `${shape} ${contact} ${move}`;
}

module.exports = { read, summary, CONTACT, LEAD, EVENT, TAIL };
