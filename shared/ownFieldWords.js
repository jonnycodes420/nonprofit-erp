// shared/ownFieldWords.js · FIX-116. A FIELD SHE NAMED HERSELF, IN A SENTENCE.
//
// "Pledge visit" is "pledge visit" in the middle of a sentence, "Wedding
// Anniversary" is "wedding anniversary", "NTEE review" and "Met in Paris" keep
// their capitals. Pure.
export function inWords(label) {
  const words = String(label || "").trim().split(/\s+/).filter(Boolean);
  const titled = w => /^[A-Z][a-z'’-]*$/.test(w);
  const all = words.length > 1 && words.every(titled);
  return words.map((w, i) => (titled(w) && (i === 0 || all) ? w.toLowerCase() : w)).join(" ") || "date";
}
const aOrAn = w => (/^[aeiou]/i.test(w) ? "an " : "a ") + w;
export const oneOf = label => aOrAn(inWords(label));
const n0 = n => Number(n || 0).toLocaleString("en-US");
export const people = n => `${n0(n)} ${n === 1 ? "person" : "people"}`;
export const days = n => `${n} ${n === 1 ? "day" : "days"}`;

// The import's own summary: how many of the people it wrote start today.
export function importLine({ label, daysBefore, n }) {
  const one = n === 1;
  return `${people(n)} ${one ? "has" : "have"} ${oneOf(label)} ${daysBefore ? `in the next ${days(daysBefore)}` : "today"}, so their ${one ? "reminder starts" : "reminders start"} today.`;
}
