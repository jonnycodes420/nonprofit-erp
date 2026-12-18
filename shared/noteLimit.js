// shared/noteLimit.js · FIX-65 item 5. HOW LONG A NOTE ABOUT A PERSON CAN BE, SAID BEFORE SHE SAVES.
//
// Fleet (F7): a long note was cut without a word. Each door had its own cap (the touch batch 4,000, the conversation
// 8,000, an edit 20,000, a logged touch none), and each cut the end off in silence. Now one limit, here: a note of up
// to 5,000 characters saves whole, every character; a longer one is refused with how many to cut. The composer says it
// as she types, and holds Save; the server says the same sentence if anything sends more. Nothing is ever cut.
// ESM, so the browser bundles it; the server reads it with import().

export const NOTE_MAX = 5000;

// How many characters are over the limit (0 when it fits). Counted as she sees them: one emoji is one character.
export function noteOver(text) {
  const n = [...String(text == null ? "" : text)].length;
  return Math.max(0, n - NOTE_MAX);
}

// The one sentence, the composer's and the server's.
export function cutSentence(over) {
  return `A note can be up to ${NOTE_MAX.toLocaleString("en-US")} characters. Cut ${over.toLocaleString("en-US")} ${over === 1 ? "character" : "characters"} to save it.`;
}
