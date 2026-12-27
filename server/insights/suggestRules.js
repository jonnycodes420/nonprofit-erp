// server/insights/suggestRules.js · FIX-85 item 1. WHAT A GOOD DEVELOPMENT DIRECTOR WOULD CALL WRONG, AS ONE LIST.
//
// Eight rules a suggestion must pass before anybody sees it. Each says itself in one plain sentence, and `wrong` answers
// why a suggestion breaks it (or null). The rules decide nothing: who may be asked is shared/numbers/mayAsk.js, the ask
// is shared/numbers/ask.js with nextMove.js's floor, what the move is is insights.js. This is the check on all of them,
// read over every person in a file by suggestCheck.js (a script) and by tests/suggest-rules.test.js.
//
// A suggestion: { surface, kind, ids, lead, asks, askCents, channel, text, typed }
//   surface  where it is said: "home", "profile", "line" (the profile's Next line), "ask" (the suggested ask), "tasks"
//   kind     the engine's move kind, or null for a line; asks: it asks for money; typed: a person wrote it
//   text     every sentence it says (what, why, the words to send)
// facts(id): one person's rows, read apart from the engine (suggestCheck.js factsFor).
"use strict";

const ASK_DAYS = 90;
// Pledges are collected as promised (HONEST-15), so the ninety days don't hold one; a gift owed thanks does.
const COLLECTS = new Set(["pledges"]);
const some = (s, facts, f) => (s.ids || []).map(facts).filter(Boolean).find(f) || null;
const every = (s, facts, f) => { const ps = (s.ids || []).map(facts).filter(Boolean); return ps.length > 0 && ps.every(f); };

const QUIET_KINDS = new Set(["lapsing", "major_slipping", "drift"]);
const QUIET_WORDS = /\b(ask them back|gone quiet|lapsed|lapsing|drifting|slipping|nothing since|past their (own|usual))\b/i;
// "their first gift is thanked", "First gift of $50 on Jan 3, 2026, thanked." and "They are thanked", never "isn't thanked yet".
const SAYS_THANKED = /(?<!None of these \d+ gifts )\b(?:is|are) thanked\b|, thanked\.|\bfinished the first-gift move, and it is thanked\b/i;
const SAYS_TALKED = /\b(?:you|we) (?:called|met with|spoke with|talked with|met)\b/i;

const RULES = [
  { key: "thank_first", sentence: "Nobody is asked while a gift of theirs still waits for a thank-you.",
    wrong: (s, facts) => (s.asks && !s.typed && some(s, facts, p => p.waiting > 0) ? "asks while a gift waits for its thank-you" : null) },
  // FIX-92 item 3: a gift of theirs is on its way (saved with a day that hasn't come)
  { key: "on_its_way", sentence: "Nobody is asked for more while a gift of theirs is on its way.",
    wrong: (s, facts) => (s.asks && !s.typed && some(s, facts, p => p.coming) ? "asks while a gift is on its way" : null) },
  { key: "ninety_days", sentence: `A first-time giver isn't asked again for ${ASK_DAYS} days, and nobody is suggested another ask within ${ASK_DAYS} days of one on record, unless it is a pledge or a step a person wrote.`,
    wrong: (s, facts) => {
      if (!s.asks || s.typed || COLLECTS.has(s.kind)) return null;
      if (some(s, facts, p => p.newGiver)) return `asks a first-time giver inside ${ASK_DAYS} days`;
      return s.kind !== "planned" && some(s, facts, p => p.askedOn) ? `asks again inside ${ASK_DAYS} days of an ask on record` : null;
    } },
  { key: "amount", sentence: "A suggested amount comes from what they have given, after refunds, by the one rule for asks. No other amount is suggested unless a person typed it.",
    wrong: (s, facts) => {
      if (s.askCents == null || s.typed) return null;
      const p = facts((s.ids || [])[0]);
      if (!p) return null;
      if (COLLECTS.has(s.kind)) return s.askCents > p.pledgeCents ? "collects more than the pledge has left" : null;
      if (s.kind === "lapsing") return s.askCents !== p.lastDayCents ? "is not what they gave last" : null;
      if (s.kind === "sponsors") return p.giftCents.has(s.askCents) ? null : "is not a level they gave at";
      if (s.kind === "year_end") return p.ruleCents == null || s.askCents > p.ruleCents ? "is more than the rule's ask" : null;
      // Drift and the profile's own ask are over the person's gifts, a card's move over the household's (NUMBERS-4)
      return s.askCents !== (s.kind === "drift" || s.kind === "ask" ? p.ownCents : p.ruleCents) ? "is not the rule's ask" : null;
    } },
  { key: "reach", sentence: "Nobody deceased, erased or marked do not contact is suggested for anything. A call needs a phone number that may be called, and a note needs an email or postal address that may be written to.",
    wrong: (s, facts) => {
      const lead = facts(s.lead);
      if (s.kind && lead && (lead.deceased || lead.erased || lead.noContact)) return "suggests contacting someone who must not be contacted";
      if (s.contacts && every(s, facts, p => p.deceased || p.erased || p.noContact)) return "suggests contacting someone who must not be contacted";
      if (s.channel === "Call" && !some(s, facts, p => p.canCall)) return "a call with no number to call";
      if (/^(Note|Letter|Email)$/.test(s.channel || "") && !some(s, facts, p => p.canWrite)) return "a note with no address to send it to";
      return null;
    } },
  { key: "monthly", sentence: "A monthly giver is never called lapsed, drifting or slipping while their gift still goes through.",
    wrong: (s, facts) => (some(s, facts, p => p.monthly) && (QUIET_KINDS.has(s.kind) || QUIET_WORDS.test(s.text || "")) ? "calls a running monthly giver quiet" : null) },
  { key: "on_record", sentence: "Steward says somebody was thanked, called or met only when that is on record.",
    wrong: (s, facts) => {
      if (SAYS_THANKED.test(s.text || "") && !some(s, facts, p => p.lastThanked)) return "says they were thanked, and no thank-you is on record";
      return SAYS_TALKED.test(s.text || "") && !some(s, facts, p => p.talked) ? "says you talked, and no conversation is on record" : null;
    } },
];
// The last is about two suggestions, not one: suggestCheck.js reads it over all of a person's surfaces at once.
const ONE_STEP = { key: "one_step", sentence: "One person has one next step, and Home, their profile, Tasks, Atlas and the morning email all say the same one." };

const check = (s, facts) => RULES.map(r => ({ rule: r.key, why: r.wrong(s, facts) })).filter(x => x.why);

// The step a suggestion names, for the last rule: the same person's surfaces must answer the same one, and where two of them
// name an amount, the same amount.
const stepOf = s => (s.typed ? "typed" : s.kind || "none");
// surfaces: that person's suggestions. Returns why they disagree, or null. A step a person wrote leads (EDIT-2, FIX-81)
// unless a thank-you is owed, so it is never compared with the engine's.
function disagree(surfaces) {
  const said = surfaces.filter(s => !s.typed), by = new Map();
  for (const s of said) by.set(stepOf(s), [...(by.get(stepOf(s)) || []), s.surface]);
  if (by.size > 1) return [...by].map(([k, at]) => `${at.join("+")} ${k}`).sort().join(" / ");
  return new Set(said.filter(s => s.askCents != null).map(s => s.askCents)).size > 1 ? `${stepOf(said[0])}: two amounts` : null;
}

module.exports = { RULES, ONE_STEP, ALL: [...RULES, ONE_STEP], ASK_DAYS, check, disagree, stepOf };
