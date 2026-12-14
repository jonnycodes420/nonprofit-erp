// shared/askDrawable.js · ATLAS-23 item 1. AN ASK REPLY WITH NO SENTENCE IS NEVER "ANSWER READY".
//
// Jarvis (9 to 10 Dec, five times in the night and 3 of 3 the next day): Reports' Ask box said "Answer ready" over an
// empty answer with a bare "Counted:" for "What is our lifetime total giving, all time?", while the Atlas panel
// answered the same words. ATLAS-22 sent those words to Atlas's code readers (server/atlas/homeAsk.js codeAnswer),
// which replied with a `sentence` only; the panel (client/src/components/AskPanel.jsx) drew `sentenceParts` and
// `counted`, so it drew nothing and called it ready.
//
// One rule, read by the panel and by the tests: the words a reply puts on screen. A reply whose words are empty
// didn't come through, and the panel says so with Try again.
const flat = s => String(s == null ? "" : s).replace(/\s+/g, " ").trim();

// The sentence a reply shows, as text ("" when it shows none). A figure in the sentence counts as words.
export function sentenceText(a) {
  if (!a || typeof a !== "object") return "";
  if (Array.isArray(a.sentenceParts) && a.sentenceParts.length) {
    const figs = a.figures || {};
    return flat(a.sentenceParts.map(p => (typeof p === "string" ? p : p && figs[p.fig] ? String(figs[p.fig].value ?? "") || "#" : "")).join(""));
  }
  return flat(a.sentence);
}

// True when the reply has a sentence to put on screen.
export function drawable(a) {
  return sentenceText(a).length > 0;
}

// The line said in place of an answer that didn't come through.
export const NOT_THROUGH = "The answer didn't come through. Nothing was changed.";
