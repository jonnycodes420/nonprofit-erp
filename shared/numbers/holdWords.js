// shared/numbers/holdWords.js · FIX-290. THE WORDS FOR WHY NOBODY IS ASKING, IN ONE PLACE.
//
// mayAsk.js gives one reason, and the thank-you, a gift on its way and an amount to confirm come before the mark, because
// they are the next step. The mark was lost with that: somebody marked do not ask for money read "No ask yet", which says an
// ask comes next. So the mark travels beside the reason (`markOf`), never as another reason, and every sentence about a held
// person is made here: hold is mayAsk.js's reason; mark is "marked" (they are), "marked_home" (somebody at home is) or null.
"use strict";
const SECOND_ASK_DAYS = 90;

const NO_ASK = {
  marked: "No ask: they are marked do not ask for money.",
  marked_home: "No ask: someone in their household is marked do not ask for money.",
};
// Why nobody is asking, in one sentence, for the places that would have shown an amount.
const HOLD_WORDS = {
  check: "No ask yet: one of their gifts is far larger than usual, and nobody has confirmed the amount. Confirm it on the Giving tab first.",
  thank: "No ask yet: they have a gift that isn't thanked. A thank-you comes before any new ask.",
  coming: "No ask yet: a gift of theirs is on its way. Let it arrive, and thank them for it, before asking for more.",
  ...NO_ASK,
  quiet: "No ask is suggested for them right now.",   // FIX-232
  wait: `No ask yet: their first gift is under ${SECOND_ASK_DAYS} days old. Show them what it did first.`,
  asked: `No new ask yet: an ask is already on record in the last ${SECOND_ASK_DAYS} days. Follow up on that one before suggesting another.`,
};
// The reasons that come before the mark, each as [the fact, the step]. No other reason stands beside a mark.
const BEFORE = {
  check: ["One of their gifts is far larger than usual, and nobody has confirmed the amount.", "Confirm it on the Giving tab."],
  thank: ["They have a gift that isn't thanked.", "Thank them."],
  coming: ["A gift of theirs is on its way.", "Thank them when it arrives."],
};
const both = (hold, mark) => !!(BEFORE[hold] && NO_ASK[mark]);

const holdWords = (hold, mark = null) => (both(hold, mark) ? `${BEFORE[hold].join(" ")} ${NO_ASK[mark]}` : HOLD_WORDS[hold] || null);
// A sentence of a screen's own about somebody held: as it is for anybody, or for somebody marked `first`, then the mark.
const orMarked = (mark, anybody, first) => (NO_ASK[mark] ? `${first} ${NO_ASK[mark]}` : anybody);

// The line on a card or a proposal (nextMove.js).
const LINES = {
  check: ["Confirm the amount first: a gift of theirs is far larger than usual and nobody has confirmed it. No ask until then.", "Confirm the amount first: a gift of theirs is far larger than usual and nobody has confirmed it."],
  thank: ["Thank them first: a gift of theirs isn't thanked yet. No ask until the thank-you is sent.", "Thank them first: a gift of theirs isn't thanked."],
  coming: ["A gift of theirs is on its way. Let it arrive, and thank them for it, before asking for more.", BEFORE.coming.join(" ")],
};
const lineOf = (hold, mark = null) => (LINES[hold] ? orMarked(mark, ...LINES[hold]) : null);

// The brief's sentences: whole ones, naming the person (server/atlas/briefOpen.js).
function briefWords(hold, mark, first) {
  if (!NO_ASK[mark] || !(BEFORE[hold] || NO_ASK[hold])) return null;
  const who = mark === "marked" ? `${first} is marked do not ask for money.` : "Someone in their household is marked do not ask for money.";
  const lead = hold === "thank" ? "Thank them first, and don't ask for money." : "Don't ask for money.";
  return { line: [lead, ...(hold === "thank" ? BEFORE.thank.slice(0, 1) : BEFORE[hold] || []), who].join(" "), fallback: lead };
}

// The mark beside a held person, off the map mayAsk.js heldFor gives (null for somebody not marked, or not held).
const markOf = (holds, id) => (holds && holds.marks && holds.marks.get(id)) || null;

// The mark for a sentence that names whoever gave, when it is read on somebody else's page: a thank-you to a housemate who
// isn't marked says it of the household, never of them. `mark` is that somebody's; `self`: they gave it themselves.
const markOfGiver = (mark, self, giverMarked) => (!mark || self ? mark : giverMarked ? "marked" : "marked_home");

module.exports = { NO_ASK, SECOND_ASK_DAYS, HOLD_WORDS, holdWords, orMarked, lineOf, briefWords, markOf, markOfGiver };
