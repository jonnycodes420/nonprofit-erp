// client/src/lib/reportSuggest.js · REPORTS-9 part 2. WHAT THE BOX OFFERS AS SHE TYPES.
//
// Three kinds, best first: a ready-made start, a report someone saved, and a filter. A start or a saved report opens;
// a filter finishes her sentence, in words the ordinary reader (shared/reportWords.js) is known to read, so what is
// offered works the same with AI off (tests/reports7-same-count.test.js §11 reads every one). No number is shown here.
//
// Pure: no JSX, no network.
import { aboutWhat } from "../../../shared/reportWords.js";

export const MOST = 7;
// names: what she might be typing. who: the words after "who". but: said after what they did give.
const PEOPLE = [
  { label: "Gave last year", names: ["gave last year", "last year"], who: "gave last year" },
  { label: "Has not given this year", names: ["not this year", "has not given this year", "have not given this year", "haven't given this year", "lapsed this year"], who: "have not given this year", but: "not this year" },
  { label: "Gave this year", names: ["gave this year", "this year"], who: "gave this year" },
  { label: "Gives every month", names: ["gives every month", "give every month", "monthly", "gives monthly"], who: "give every month" },
  { label: "Has never given", names: ["never given", "never gave", "has never given", "have never given"], who: "have never given" },
  { label: "Gave $500 or more", names: ["over $500", "gave over $500", "more than $500", "$500"], who: "gave over $500" },
  { label: "Gave $1,000 or more", names: ["over $1,000", "gave over $1,000", "more than $1,000", "$1,000", "$1000"], who: "gave over $1,000" },
  { label: "Gave by check", names: ["by check", "paid by check", "gave by check"], who: "paid by check" },
  { label: "Has an email", names: ["has an email", "have an email", "with an email", "email"], who: "have an email" },
  { label: "Has a phone", names: ["has a phone", "have a phone", "with a phone", "phone"], who: "have a phone" },
  { label: "Has a mailing address", names: ["has a mailing address", "have a mailing address", "mailing address", "address"], who: "have a mailing address" },
];
const GIFTS = [
  { label: "Gifts this year", names: ["this year"], tail: "this year" }, { label: "Gifts last year", names: ["last year"], tail: "last year" },
  { label: "$500 or more", names: ["over $500", "$500"], tail: "over $500" }, { label: "Paid by check", names: ["by check", "check"], tail: "by check" },
  { label: "Not thanked yet", names: ["not thanked", "not yet thanked", "unthanked"], tail: "not yet thanked" },
];
const low = s => String(s || "").toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ").trim();
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
// Does a name hold what she typed, from the start of one of its words?
const starts = (name, typed) => { const n = low(name), at = n.indexOf(typed); return at === 0 ? 2 : at > 0 && new RegExp(`(^|[^\\w$'])${typed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(n) ? 1 : 0; };

function joinWho(before, f) {
  const b = before.replace(/\s+(?:who|that|and|but|who (?:have|has|gave|give)|(?:and|but) (?:have|has|gave|give|with)|with|have|has|gave|give|gives)$/i, "").replace(/[,\s]+$/, "");
  if (!b || /^(?:who|that|with|have|has|gave|give|gives)$/i.test(b)) return `People who ${f.who}`;
  if (f.but && /\b(?:gave|given|give)\b/i.test(b)) return `${b} but ${f.but}`;
  return /\bwho\b/i.test(b) ? `${b} and ${f.who}` : `${b} who ${f.who}`;
}
const joinTail = (before, tail, lead, noun) => { const b = before.replace(lead, "").replace(/[,\s]+$/, ""); return `${b || noun} ${tail}`; };

// lists: { city, tags, fund }, each [{ value, label }], as far as they are read. → [{ kind, label, id | def | text }]
export function suggest(raw, { starters = [], saved = [], lists = {} } = {}) {
  const typed = low(raw).slice(0, 300), out = [];
  if (typed.length < 2) return out;
  const push = s => { if (!out.some(o => o.kind === s.kind && low(o.label) === low(s.label))) out.push(s); };
  // "People who gave last" is looking for "Gave last year, not this year": the words before the point are looked past.
  const point = typed.replace(/^(?:please )?(?:show me |show |list |find |see |give me |get )?(?:all |the |my |our )*(?:(?:people|donors|supporters|everyone|everybody|anyone) (?:who |that )?)?/, "");
  const ranked = (items, names) => items.map((x, i) => [Math.max(0, ...names(x).map(n => Math.max(starts(n, typed), point.length > 1 ? starts(n, point) : 0))), i, x]).filter(r => r[0]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(r => r[2]);
  ranked(starters, s => [s.label, ...(s.also || [])]).slice(0, 3).forEach(s => push({ kind: "start", id: s.key, label: s.label, def: s.def }));
  ranked(saved, r => [r.name]).slice(0, 3).forEach(r => push({ kind: "saved", id: r.id, label: r.name }));

  const entity = aboutWhat(typed);
  if (entity !== "people" && entity !== "gifts") return out;
  // What she is in the middle of: the longest run of last words that starts a filter's name.
  const said = String(raw).replace(/\s+/g, " ").replace(/^ /, "").trimEnd(), ws = said.split(" "), filters = [];
  for (let k = Math.min(5, ws.length); k > 0; k--) {
    const frag = low(ws.slice(-k).join(" ")), before = ws.slice(0, -k).join(" ");
    if (frag.length < 2 || /^(?:in|to|by|for|the|and|but|who|that|with|from|of|an|has|have|people|gifts?|donors?|everyone|show|me|or)$/.test(frag)) continue;
    // "Not", "or" and the like just before belong to what she is writing: finishing after one would turn it round.
    if (/\b(?:not|never|no|without|except|or|nor|n't|\w+n't)$/i.test(before)) continue;
    const cue = /\b(?:tagged|tag)$/i.test(before) ? "tags" : /\b(?:in|from)$/i.test(before) ? "city" : /\b(?:gave|give|given|gifts?) (?:to|for)(?: the)?$/i.test(before) ? "fund" : null;
    const add = (score, label, text) => { if (score && low(text) !== low(said) && !filters.some(f => f.label === label)) filters.push({ kind: "filter", id: label, label, text: cap(text.trim()), score: score + k * 10 }); };
    for (const f of entity === "people" ? PEOPLE : GIFTS) {
      const score = !cue && f.names.some(n => n.startsWith(frag)) ? 2 : 0;
      add(score, f.label, f.who ? joinWho(before, f) : joinTail(before, f.tail, /\s*\b(?:in|from|paid|that are|are|given)$/i, "Gifts"));
    }
    const near = (key, one) => { if (!cue || cue === key) for (const i of lists[key] || []) one(starts(i.label || i.value, frag), i.label || i.value); };
    // A name typed whole needs no finishing.
    if (entity === "people") {
      near("city", (n, name) => add(n, `Lives in ${name}`, joinTail(before, `in ${name}`, /\s*\b(?:who )?(?:(?:live|lives|living) )?(?:in|from)$/i, "People")));
      near("tags", (n, name) => add(n, `Tagged ${name}`, joinTail(before, `tagged ${name}`, /\s*\b(?:who are )?(?:tagged|with the tag|tag)$/i, "People")));
      near("fund", (n, name) => add(n, `Gave to ${name}`, joinWho(before.replace(/\s*\b(?:gave )?to(?: the)?$/i, ""), { who: `gave to the ${name}${/\bfund$/i.test(name) ? "" : " fund"}` })));
    } else near("fund", (n, name) => add(n, `To ${name}`, joinTail(before, `to the ${name}${/\bfund$/i.test(name) ? "" : " fund"}`, /\s*\b(?:to|for)(?: the)?$/i, "Gifts")));
  }
  filters.sort((a, b) => b.score - a.score);
  return [...out, ...filters.map(({ score, ...f }) => { void score; return f; })].slice(0, MOST);
}
