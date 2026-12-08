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
  /^what is (?:still )?(?:left|remaining|to go)(?: to (?:raise|go|bring in))?\b/,   // ATLAS-21 item 6: "what is left to raise for X"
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
// ATLAS-21 item 6 (Jarvis: "'What is left to raise for the Annual Fund?' refused while 'How much is remaining on the
// Annual Fund?' answers"): the name first, "Year-end 2026 remaining", "Annual Fund left to raise", is the same question.
const NAME_FIRST = /^(?:the |our )?(.+?)(?:'s)?(?: goal| target)? (?:remaining|left(?: to (?:raise|go))?|still (?:left|to raise|to go)|to go)$/;
function readLeft(text) {
  const t = norm(text);
  if (!t || t.length > 140) return null;
  const nf = !/^(?:how|what|where|who|which|when|why|is|are|do|does|did)\b/.test(t) && t.match(NAME_FIRST);
  if (nf && nf[1].split(" ").length <= 6 && !THE_GOAL.test(nf[1])) return { canonical: `how much is left for ${nf[1]}`, left: true, name: nf[1], saidGoal: /\b(?:goal|target)\b/.test(t) };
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

// ATLAS-16 item 4 (Jarvis: "'How much is left on the year-end goal?' fails ... while the Dashboard shows Year-end 2026
// at $29,636 of $60,000 (49.4 percent, $30,364 remaining)"): the percent and "how close" forms are the same question,
// and the one goal-card line answers all of them (raised, the goal, the share, what is left).
const PERCENT = [
  /^what (?:percent(?:age)?|share|portion|fraction) (?:of )?(?:(?:the|our) )?(.*?)(?:'s)? ?(?:goal|target)? (?:have we|has been|is|are we|did we|we have|we've)(?: (?:raised|reached|hit|made|got(?:ten)?|met|done|at|there))?(?: so far)?$/,
  /^what (?:percent(?:age)?|share) (?:are we|is it|have we got) (?:to|of|toward|towards|at|on) (?:(?:the|our) )?(.*?)(?:'s)? ?(?:goal|target)?$/,
  /^how far (?:along )?(?:are we|is it|is) (?:on|with|toward|towards|to) (?:(?:the|our) )?(.*?)(?:'s)? ?(?:goal|target)?$/,
  /^(?:what is |what's )?(?:the |our )?(.*?)(?:'s)? ?(?:goal|target)? ?(?:percent(?:age)?|percent raised|percent done)$/,
];
function readPercent(text) {
  const t = norm(text);
  if (!t || t.length > 140) return null;
  for (const re of PERCENT) {
    const m = t.match(re);
    if (!m) continue;
    const name = String(m[1] || "").replace(/^(?:the|our)\s+/, "").trim();
    if (!name || THE_GOAL.test(name) || /^(?:annual|overall|big|main|this year's)$/.test(name)) return { canonical: "how much is left", left: true, name: null };
    return { canonical: `how much is left for ${name}`, left: true, name, saidGoal: true };
  }
  return null;
}
// Her words as the shape the goal and campaign readers know (unchanged when it isn't a "left" question).
const canon = text => { const r = readLeft(text) || readPercent(text); return r ? r.canonical : text; };
const leftAsked = text => !!(readLeft(text) || readPercent(text));

module.exports = { readLeft, readPercent, canon, leftAsked, norm };
