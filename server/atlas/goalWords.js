// server/atlas/goalWords.js · ATLAS-13 item 6. EVERY WAY OF ASKING WHAT IS LEFT ON A GOAL.
//
// The lead (28 Nov): "'How much is left' for the year-end goal and for Annual
// Fund both answered 'I couldn't answer that' though Home goal bars exist."
// goalAsk.js and campaignAsk.js each knew a few whole-sentence shapes ("how
// much is left on the goal", "how much is left for X"). "What's left for
// Annual Fund", "how much do we have left for the year-end goal", "how much is
// left to raise for X", "how much more do we need for year-end" and "how much
// is still needed for X" matched neither, and with AI off fell to the refusal.
//
// canon(text) says each of those as the one shape both readers know:
//   "how much is left for <name>"   when she names something
//   "how much is left"              when she means the goal (Home's goal bar)
// leftAsked(text) is true for any of them, so a reader can prefer the goal
// that is running (there is nothing left on one that ended).
"use strict";

const norm = t => String(t || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/\b(how|what|where)'s\b/g, "$1 is")
  .replace(/^(?:hey |ok |okay |so )?(?:atlas,? )?(?:can you tell me |tell me |please tell me |do you know )?/, "")
  .replace(/[?!.]+\s*$/, "").replace(/\s+/g, " ").trim();

// The head of a "what is left" question, and the preposition that leads into a name.
const HEADS = [
  /^what is (?:still )?(?:left|remaining|to go)\b/,
  /^how much (?:is |'s )?(?:still )?(?:left|remaining|to go)(?: to (?:raise|go|bring in))?\b/,
  /^how much (?:money )?(?:do|have|did) we (?:still )?(?:have )?(?:left|remaining|to go)(?: to (?:raise|go|bring in))?\b/,
  /^how much (?:more )?(?:money )?(?:do we|we|does it|is) (?:still )?(?:need|needed|have) (?:to raise|to bring in|to go)?\b/,
  /^how much (?:more )?(?:is )?(?:still )?(?:needed|required)\b/,
  /^what (?:do|does) (?:we|it) (?:still )?(?:need|have left)(?: to raise)?\b/,
];
const INTO = /^(?:to (?:reach|hit|make|meet|finish|close)|on|for|in|toward|towards|until|till|before)\s+(?:reaching |hitting |making |meeting )?/;
// The words that mean "the goal", not a name: Home's goal bar.
const THE_GOAL = /^(?:the |our |this year's |this |that )?(?:annual |overall |big |main )?(?:goal|target)$/;

// { canonical, left: true, name } or null.
function readLeft(text) {
  const t = norm(text);
  if (!t || t.length > 140) return null;
  for (const re of HEADS) {
    const m = t.match(re);
    if (!m) continue;
    let rest = t.slice(m[0].length).trim();
    if (!rest) return { canonical: "how much is left", left: true, name: null };
    const into = rest.match(INTO);
    if (!into) {
      // "how much do we need to reach the goal" reads the same as "… left on the goal".
      if (/^to (?:reach|hit|make|meet)\b/.test(rest)) rest = rest.replace(/^to (?:reach|hit|make|meet)\s+/, "");
      else return null;
    } else rest = rest.slice(into[0].length).trim();
    rest = rest.replace(/^(?:the |our )/, "").trim();
    if (!rest) return { canonical: "how much is left", left: true, name: null };
    if (THE_GOAL.test(rest) || THE_GOAL.test("the " + rest)) return { canonical: "how much is left", left: true, name: null };
    const name = rest.replace(/(?:'s)?\s+(?:goal|target)$/, "").trim();
    return { canonical: `how much is left for ${name}`, left: true, name, saidGoal: /\b(?:goal|target)$/.test(rest) };
  }
  return null;
}

// Her words as the shape the goal and campaign readers know (unchanged when it isn't a "left" question).
const canon = text => { const r = readLeft(text); return r ? r.canonical : text; };
const leftAsked = text => !!readLeft(text);

module.exports = { readLeft, canon, leftAsked, norm };
