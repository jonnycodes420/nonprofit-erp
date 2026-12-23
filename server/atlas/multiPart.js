// server/atlas/multiPart.js · ATLAS-22 item 4. EACH PART OF A QUESTION IN PARTS GETS ITS OWN ANSWER.
//
// Jarvis (8 to 9 Dec): "Multi-part prompts still answer only the first part." Reproduced locally on the atlas16 walk
// org's shape (AI off): "How much did we raise in December, and who gave the most?" answered the December total only
// (orgTotal read the whole sentence); "How much did we raise in November and how many gifts are waiting to post?" answered
// waiting to post only; "How much did we raise last month? Also, who are our top 3 donors this year?" answered the
// Donors tab count for the second part (briefing.js read "donors" as a count).
//
// Read before the single readers (rowsSteps.read): her words split at "?" and at "and / also / plus" before a question
// word. Each part is read the way it would be read alone (rowsSteps.read: a screen's count, a period total, a ranking...),
// and a part no reader knows is a question for Ask. A later part that names no days keeps the days the part before it
// named ("…in December, and who gave the most?" is December's ranking). A question whose parts are all counts the
// briefing reads (briefing.js) stays the briefing's, as before.
"use strict";
const SPLIT = /\?\s*|[,;]?\s+(?:and|also|plus|but)\s+(?=(?:what|who|when|which|how|is|are|does|did|list|show|tell me|give me)\b)|,\s*(?=(?:what|who|which|how)\b)/i;
const Q = /^(?:what|who|when|which|how|is|are|does|did|list|show|tell me|give me|name|rank)\b/i;
const THEIRS = /^(?:how much|what)\b(?:(?!\bwe\b|\bus\b|\bour\b).)*\b(?:they|them|those|these|their|that list|that group)\b(?:(?!\bwe\b|\bus\b|\bour\b).)*\b(?:give|gave|given|donate|donated|total|worth)\b|^how much (?:in total|altogether|total)\b/i;
const LEAD = /^(?:and|also|plus|but|then)[,\s]+/i;
const MON = "(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)";
const PERIOD = new RegExp(`\\b(?:(?:in|during|for|over) ${MON}(?: \\d{4})?|(?:in |for |during )?(?:this|last|past) (?:week|month|quarter|year|fiscal year|calendar year)|(?:in|during|for) (?:19|20)\\d{2}|since ${MON} \\d{1,2}(?:,? \\d{4})?|today|yesterday|so far this (?:week|month|year))\\b`, "i");

function parts(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (t.length > 300) return null;
  const ps = t.split(SPLIT).map(x => x.trim().replace(LEAD, "").replace(/[?.!\s]+$/, "")).filter(x => x && !/^(?:and|also|plus|but|then|ok(?:ay)?|so)$/i.test(x));
  if (ps.length < 2 || ps.length > 4 || !ps.every(p => Q.test(p))) return null;
  // A later part that names no days keeps the days the part before it named.
  let last = null;
  return ps.map(p => {
    const m = PERIOD.exec(p);
    if (m) { last = m[0]; return p + "?"; }
    return (last ? `${p} ${last}` : p) + "?";
  });
}

// Steps, one or more per part, or null. `readOne(part)` is rowsSteps.read for one part.
function read(text, readOne) {
  const ps = parts(text);
  if (!ps) return null;
  // A total and its gift count for the same days is one line already (orgTotal.js, ATLAS-19 item 4): left to it.
  const T = require("./orgTotal").read(text);
  if (T && T.counted) return null;
  // Every part a count the briefing assembles, and no list asked for: the briefing's, unchanged (ATLAS-17 item 5).
  const B = require("./briefing").read(text);
  if (B && !ps.some(p => /^(?:who|which|list|show|name|rank)\b/i.test(p))) return null;
  const steps = [];
  let inCode = 0;
  for (const p of ps) {
    // FIX-84 item 3: "who gave last year but not this year, and how much did they give?" is one list. Its answer says what
    // they gave ("Together they gave $X last year"); read alone, the second part was everyone's giving last year.
    const prev = steps[steps.length - 1];
    if (prev && prev.kind === "population" && THEIRS.test(p)) continue;
    const s = readOne(p);
    if (s && s.length) { steps.push(...s); inCode++; }
    else steps.push({ kind: "question", target: p, words: p });
  }
  // No part read in code: the grounded split answers it as before (a person's favorite color, a forecast).
  return inCode ? steps : null;
}

module.exports = { read, parts };
