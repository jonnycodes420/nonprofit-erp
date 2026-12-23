// client/src/lib/reportSentence.js · REPORTS-7. A REPORT, READ AS A SENTENCE.
//
// "Show me people who gave last year but not this year, largest gift first." The sentence is a VIEW of
// the definition the engine already saves (shared/reportBuilder.js): there is no second format and no
// translation step. Each gold word points at one place in the definition, and changing a word writes
// that one place and leaves every other key exactly as it was, so a saved report opened and saved here
// keeps every rule it had (tests/reports7-same-count.test.js §4 holds it).
//
// What a sentence can say: the top-level "all of these" rules that are one condition each. A definition
// deeper than that (an "any of these" group, a group inside a group) shows its plain part as words, then
// "and N more rules", which opens the rule editor that has always edited the whole definition.
//
// Pure: no JSX, no network. `cat` is GET /report-builder/catalogue.

export const ENTITY_WORDS = {
  people: { one: "person", many: "people" },
  gifts: { one: "gift", many: "gifts" },
  pledges: { one: "pledge", many: "pledges" },
  recurring: { one: "recurring plan", many: "recurring plans" },
  grants: { one: "grant", many: "grants" },
  proposals: { one: "proposal", many: "proposals" },
  interactions: { one: "conversation", many: "conversations" },
};
// The seven choices for Blank ("What is this report about?"), each with its line.
export const ENTITY_LINES = {
  people: "Donors, volunteers, anyone you know",
  gifts: "Every gift, by date, fund or amount",
  pledges: "What's promised and what's left",
  recurring: "Who gives on a schedule",
  grants: "Asked, awarded and due",
  proposals: "Large gifts you're working on",
  interactions: "Calls, notes and visits",
};
const ENTITY_TITLE = { people: "People", gifts: "Gifts", pledges: "Pledges", recurring: "Recurring gifts", grants: "Grants", proposals: "Proposals", interactions: "Conversations" };
export const entityTitle = k => ENTITY_TITLE[k] || k;

// A label in a sentence is lower case, but a word in capitals stays (ZIP).
const lc = s => String(s || "").split(" ").map(w => /^[A-Z]{2,}$/.test(w) ? w : w.toLowerCase()).join(" ");
const isGroup = r => !!(r && Array.isArray(r.rules));
const fieldOf = (cat, entity, key) => {
  const E = (cat && cat.entities || []).find(e => e.key === entity);
  return E ? E.fields.find(f => f.key === key) || null : null;
};
export const entityOf = (cat, entity) => (cat && cat.entities || []).find(e => e.key === entity) || null;

// The plain part: indexes into def.filter.rules that the sentence can say, and how many rules it cannot.
function countLeaves(r) { return isGroup(r) ? r.rules.reduce((n, x) => n + countLeaves(x), 0) : 1; }
export function plainPart(def) {
  const f = def && def.filter;
  if (!f || !Array.isArray(f.rules) || !f.rules.length) return { idx: [], more: 0 };
  // "Any of these" with two or more rules is not one sentence of "and"s: all of it is "more".
  if (f.op === "or" && f.rules.length > 1) return { idx: [], more: countLeaves(f) };
  const idx = [], more = f.rules.reduce((n, r, i) => { if (isGroup(r)) return n + countLeaves(r); idx.push(i); return n; }, 0);
  return { idx, more };
}

// How a value reads. `names` maps fund and event ids to their names when they are known.
const usd = n => "$" + Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const TOKEN_WORDS = { "{{fyStart}}": "the start of this year", "{{fyNext}}": "the start of next year", "{{fyEnd}}": "the end of this year",
  "{{today}}": "today", "{{twoYearsAgo}}": "two years ago" };
export function valueWords(field, rule, names = {}) {
  const v = rule.value;
  if (field && field.type === "when") {
    if (field.takes === "money") return v === "" || v == null ? "an amount" : usd(v);
    if (field.takes === "fund") return v ? (names.funds && names.funds[v]) || "a fund" : "a fund";
    if (field.takes === "event") return v ? (names.events && names.events[v]) || "an event" : "any event";
    return null;
  }
  if (rule.cmp === "empty" || rule.cmp === "not_empty") return null;
  const one = x => {
    if (typeof x === "string" && TOKEN_WORDS[x]) return TOKEN_WORDS[x];
    if (field && field.type === "money") return usd(x);
    if (field && field.type === "bool") return x === true || x === "true" ? "yes" : "no";
    return x === "" || x == null ? "…" : String(x);
  };
  if (Array.isArray(v)) return rule.cmp === "between" ? `${one(v[0])} and ${one(v[1])}` : v.map(one).join(", ");
  return one(v);
}
export const periodWords = (cat, key) => ((cat && cat.periods || []).find(p => p.key === key) || {}).words || key;

// One rule, as words. Each part: { text, slot } where slot names what a click on it changes
// ("field" the rule's word, "op", "value", "period"), or no slot for joining words.
export function ruleWords(cat, entity, rule, names) {
  const f = fieldOf(cat, entity, rule.field);
  if (!f) return [{ text: `a rule on "${rule.field}"`, slot: "field" }];
  if (f.type === "when") {
    const parts = [{ text: (f.words || {})[rule.cmp === "no" ? "no" : "yes"] || lc(f.label), slot: "field" }];
    if (f.takes) parts.push({ text: valueWords(f, rule, names), slot: "value" });
    if (f.period) parts.push({ text: periodWords(cat, rule.period || "ever"), slot: "period" });
    return parts;
  }
  const op = ((cat && cat.ops) || []).find(o => o.key === rule.cmp);
  const opText = !op ? "…" : /^(is|contains)\b/.test(op.label) ? op.label : `is ${op.label}`;
  const parts = [{ text: lc(f.label), slot: "field" }, { text: opText, slot: "op" }];
  const vw = valueWords(f, rule, names);
  if (vw != null) parts.push({ text: vw, slot: "value" });
  return parts;
}

// The joining word before a rule: "who" (or "whose" / "where") first, then "and" or "but".
export function joiner(cat, entity, rule, i) {
  const f = fieldOf(cat, entity, rule.field);
  const when = f && f.type === "when";
  if (i === 0) return when ? "who" : entity === "people" ? "whose" : "where";
  return when && rule.cmp === "no" ? "but" : "and";
}

// The sort, as words ("largest gift first"), or the grouping ("totalled by Fund").
const SORT_WORDS = { "largest_gift:desc": "largest gift first", "lifetime:desc": "most given first", "last_gift_date:desc": "most recent gift first",
  "name:asc": "A to Z", "first_gift_date:desc": "newest donors first", "amount:desc": "largest first", "date:desc": "newest first", "date:asc": "oldest first" };
export function sortWords(cat, def) {
  if (def.groupBy) { const g = fieldOf(cat, def.entity, def.groupBy); return `totalled by ${lc(g ? g.label : def.groupBy)}`; }
  const s = def.sort;
  if (!s || !s.field) return "in any order";
  const dir = s.dir === "asc" ? "asc" : "desc";
  if (SORT_WORDS[`${s.field}:${dir}`]) return SORT_WORDS[`${s.field}:${dir}`];
  const f = fieldOf(cat, def.entity, s.field);
  const label = lc(f ? f.label : s.field);
  const t = f && f.type;
  if (t === "date") return `by ${label}, ${dir === "desc" ? "newest" : "oldest"} first`;
  if (t === "text") return `by ${label}, ${dir === "asc" ? "A to Z" : "Z to A"}`;
  return `by ${label}, ${dir === "desc" ? "highest" : "lowest"} first`;
}
// Every way this kind of report can be sorted, for the sort word's list.
export function sortChoices(cat, entity) {
  const E = entityOf(cat, entity);
  if (!E) return [];
  const out = [{ key: "", words: "in any order", sort: null }];
  for (const f of E.fields) {
    if (f.groupOnly || f.type === "when" || f.type === "tags" || f.type === "types" || f.type === "bool") continue;
    for (const dir of f.type === "text" ? ["asc", "desc"] : ["desc", "asc"]) {
      const sort = { field: f.key, dir };
      out.push({ key: `${f.key}:${dir}`, words: sortWords(cat, { entity, sort }), sort });
    }
  }
  // The orders with a word of their own ("largest gift first") come first; the field-by-field list follows.
  const named = out.filter(c => c.sort && SORT_WORDS[c.key]);
  return [...named, out[0], ...out.filter(c => c.sort && !SORT_WORDS[c.key])];
}

// The whole sentence: { entity, rules: [{ i, join, parts }], more, sort }.
export function sentenceOf(cat, def, names) {
  const { idx, more } = plainPart(def);
  const rules = idx.map((i, n) => ({ i, join: joiner(cat, def.entity, def.filter.rules[i], n), parts: ruleWords(cat, def.entity, def.filter.rules[i], names) }));
  return { entity: def.entity, entityWord: (ENTITY_WORDS[def.entity] || { many: def.entity }).many, rules, more, sort: sortWords(cat, def) };
}
// The sentence as one line of text (a saved report's subtitle, a test's comparison).
export function sentenceText(cat, def, names) {
  const s = sentenceOf(cat, def, names);
  const rules = s.rules.map(r => `${r.join} ${r.parts.map(p => p.text).join(" ")}`).join(" ");
  return `Show me ${s.entityWord}${rules ? " " + rules : ""}${s.more ? ` and ${s.more} more ${s.more === 1 ? "rule" : "rules"}` : ""}, ${s.sort}`;
}

// ── CHANGING A WORD. Each writes one place and copies everything else as it was. ──────────────────
const withRules = (def, rules) => ({ ...def, filter: { ...(def.filter || { op: "and" }), op: (def.filter && def.filter.op) || "and", rules } });
export function setRule(def, i, rule) {
  const rules = [...((def.filter && def.filter.rules) || [])];
  rules[i] = rule;
  return withRules(def, rules);
}
export function removeRule(def, i) {
  const rules = ((def.filter && def.filter.rules) || []).filter((_, j) => j !== i);
  if (rules.length) return withRules(def, rules);
  const { filter, ...rest } = def;   // eslint-disable-line no-unused-vars
  return rest;
}
export function addRule(def, rule) {
  // A filter of "any of these" gets the new rule beside it as "all of": the old group is kept whole inside.
  const f = def.filter;
  if (f && f.op === "or" && f.rules && f.rules.length > 1) return { ...def, filter: { op: "and", rules: [f, rule] } };
  return withRules(def, [...((f && f.rules) || []), rule]);
}
// A new rule on a field, with the values it needs to read as a sentence.
export function newRule(cat, entity, fieldKey, old) {
  const f = fieldOf(cat, entity, fieldKey);
  if (!f) return { field: fieldKey, cmp: "", value: "" };
  if (f.type === "when") {
    const r = { field: f.key, cmp: old && old.cmp === "no" ? "no" : "yes" };
    if (f.takes === "money") r.value = 1000;
    if (f.takes === "fund" || f.takes === "event") r.value = "";
    if (f.period) r.period = "this_year";
    return r;
  }
  const op = ((cat && cat.ops) || []).find(o => o.types.includes(f.type));
  return { field: f.key, cmp: op ? op.key : "", value: f.type === "bool" ? true : "" };
}
// A different kind of report starts plain: its first fields as columns, no rules.
export function newDefinition(cat, entity) {
  const E = entityOf(cat, entity);
  const cols = E ? E.fields.filter(f => !f.groupOnly && f.type !== "when").slice(0, 4).map(f => f.key) : [];
  return { entity, columns: cols };
}
export function setSort(def, sort) {
  const { sort: _old, groupBy: _g, ...rest } = def;   // eslint-disable-line no-unused-vars
  return sort ? { ...rest, sort } : rest;
}

// The rule a word still needs before it can run (a fund not chosen yet): its index, or -1.
export function unfinishedRule(cat, def) {
  const rules = (def.filter && def.filter.rules) || [];
  return rules.findIndex(r => {
    if (isGroup(r)) return false;
    const f = fieldOf(cat, def.entity, r.field);
    if (!f) return false;
    if (f.type === "when") return f.takes === "fund" && !r.value;
    if (r.cmp === "empty" || r.cmp === "not_empty") return false;
    return !r.cmp || r.value === "" || r.value == null;
  });
}

// What the answer says ("61 people", "112 gifts, $48,200"). `totals` from GET /report-builder/run.
const n0 = n => Number(n || 0).toLocaleString("en-US");
const sumOf = (totals, key) => { const s = (totals && totals.sums || []).find(x => x.key === key); return s ? s.cents / 100 : null; };
export function answerWords(entity, totals) {
  if (!totals) return null;
  const w = ENTITY_WORDS[entity] || { one: "row", many: "rows" };
  const count = entity === "gifts" && totals.counted != null ? totals.counted : totals.count;
  const head = `${n0(count)} ${count === 1 ? w.one : w.many}`;
  const money = entity === "gifts" ? sumOf(totals, "amount") : entity === "pledges" ? sumOf(totals, "remaining")
    : entity === "recurring" ? sumOf(totals, "monthly") : entity === "grants" ? sumOf(totals, "awarded") : entity === "proposals" ? sumOf(totals, "ask") : null;
  // Nothing counted has no money beside it: "0 pledges", not "0 pledges, $0 still to come".
  const tail = money == null || !count ? null
    : entity === "pledges" ? `${usd(money)} still to come` : entity === "recurring" ? `${usd(money)} a month`
    : entity === "grants" ? `${usd(money)} awarded` : entity === "proposals" ? `${usd(money)} asked` : usd(money);
  return { head, tail, count };
}

// REPORTS-7 item 5: what a row's answer says, from GET /reports/answers (server/reports/rowAnswers.js). A report
// built from a definition reads exactly as the box does; the rest say what they count. No answer, no words.
const NOUNS = { person: ["person", "people"], gift: ["gift", "gifts"], member: ["member", "members"], fundraiser: ["fundraiser", "fundraisers"], due: ["due", "due"] };
export function rowAnswerWords(a) {
  if (!a) return null;
  if (a.kind === "builder") return answerWords(a.entity, a.totals);
  if (a.kind === "money") return { head: usd(Math.round(a.value)), tail: null, count: null };
  if (a.kind === "count") { const w = NOUNS[a.noun] || ["", ""]; return { head: `${n0(a.value)} ${a.value === 1 ? w[0] : w[1]}`.trim(), tail: null, count: a.value }; }
  return null;
}

// Opening a saved report in the builder, and saving it back. The builder holds the definition itself
// (a copy), never a sentence-shaped translation, so what is saved is what was opened plus the words changed.
export const fromSaved = def => ({ def: JSON.parse(JSON.stringify(def || {})) });
export const toSaved = state => state.def;
