// shared/reportPanel.js · REPORTS-9. THE FILTER PANEL, AS DATA.
//
// Which group each filter sits in, what control fits it, and how a check, a from and to or a pair of dates reads
// and writes the ONE saved definition (shared/reportBuilder.js). There is no second format: a checked box is a
// rule in def.filter, and a rule the panel has no control for stays where it is and shows as a tag that opens the
// rule editor. Read by the panel (client), by the choice numbers (server/reports/choices.js) and by the phrases
// (shared/reportWords.js), so a box, a number and a sentence are the same rule.
//
// Pure: no JSX, no SQL, no clock. `fields` are the catalogue's (GET /report-builder/catalogue).

// ── WHERE EACH FILTER SITS ──────────────────────────────────────────────────────────────────────────
// `fields` in the order they show. A field in no group lands in "More" (groupsFor), never nowhere.
const OWN = { key: "own", label: "Your own fields", hint: "fields you added", fields: [] };
export const FILTER_GROUPS = {
  people: [
    { key: "giving", label: "Giving", hint: "this year, last year, amounts", fields: ["gave_this_year", "gave_last_year", "gives_monthly", "gave_ever", "gives_on_schedule", "gave_between", "gave_total", "gave_to_fund", "gave_by_method"] },
    { key: "history", label: "Gift history", hint: "dates, count, largest", fields: ["last_gift_date", "first_gift_date", "lifetime", "gift_count", "largest_gift", "last_gift_amount"] },
    { key: "who", label: "Who they are", hint: "type, stage, tags", fields: ["person_type", "tags", "stage", "kind", "wealth_score", "name", "deceased"] },
    { key: "where", label: "Where they live", hint: "city, state, ZIP", fields: ["city", "state", "zip", "address", "address2", "mailing_address"] },
    { key: "team", label: "Your team", hint: "assigned to", fields: ["owner"] },
    { key: "reach", label: "Can we reach them", hint: "email, phone, address", fields: ["email", "phone", "has_mailing_address", "do_not_contact"] },
    { key: "volunteering", label: "Volunteering", hint: "hours", fields: ["volunteer_hours"] },
    OWN],
  gifts: [
    { key: "gift", label: "Gift", hint: "date, amount, how they paid", fields: ["date", "amount", "payment_method", "type", "tribute"] },
    { key: "fund", label: "Fund", hint: "which fund", fields: ["fund"] },
    { key: "appeal", label: "Appeal", hint: "which appeal", fields: ["campaign"] },
    { key: "thanks", label: "Thank-you", hint: "thanked or not", fields: ["acknowledged", "acknowledged_via"] },
    { key: "form", label: "Donation form", hint: "which form", fields: ["form"] },
    { key: "source", label: "Where it came from", hint: "email or ad links", fields: ["utm_source", "utm_medium", "utm_campaign"] },
    { key: "donor", label: "The donor", hint: "name, stage", fields: ["donor", "donor_stage", "donor_kind"] },
    OWN],
  pledges: [
    { key: "pledge", label: "Pledge", hint: "status, due date, amounts", fields: ["status", "due_date", "amount", "paid", "remaining", "is_match"] },
    { key: "donor", label: "The donor", hint: "name", fields: ["donor"] }, OWN],
  recurring: [
    { key: "plan", label: "Plan", hint: "running, how often, amount", fields: ["running", "interval", "standing", "source", "monthly", "amount", "started"] },
    { key: "card", label: "Card", hint: "failed cards", fields: ["failure_count", "status"] },
    { key: "donor", label: "The donor", hint: "name", fields: ["donor"] }, OWN],
  grants: [
    { key: "grant", label: "Grant", hint: "status, funder, fund", fields: ["status", "funder", "program", "fund", "restriction", "cycle", "decline_reason"] },
    { key: "money", label: "Money", hint: "asked, awarded, received", fields: ["requested", "awarded", "received", "spent"] },
    { key: "dates", label: "Dates", hint: "deadline, report due", fields: ["deadline", "report_due", "released_on"] },
    { key: "team", label: "Your team", hint: "officer", fields: ["officer"] }, OWN],
  proposals: [
    { key: "proposal", label: "Proposal", hint: "stage, ask, fund", fields: ["stage", "ask", "committed", "probability", "fund", "purpose", "commit_kind", "decline_reason", "notes"] },
    { key: "dates", label: "Dates", hint: "expected, opened, closed", fields: ["expected", "opened", "closed", "declined_on"] },
    { key: "team", label: "Your team", hint: "officer", fields: ["officer", "opened_by"] },
    { key: "donor", label: "The person", hint: "name", fields: ["donor"] }, OWN],
  interactions: [
    { key: "talk", label: "Conversation", hint: "kind, date, words", fields: ["type", "date", "note"] },
    { key: "team", label: "Your team", hint: "logged by", fields: ["by"] },
    { key: "donor", label: "The donor", hint: "name", fields: ["donor"] }, OWN],
};
// The Columns tab's headings. Same rule: a column in none of them lands in "More".
export const COLUMN_GROUPS = {
  people: [
    { key: "contact", label: "Contact", fields: ["name", "email", "phone", "address", "address2", "mailing_address", "city", "state", "zip", "do_not_contact"] },
    { key: "giving", label: "Giving", fields: ["lifetime", "given_this_year", "given_last_year", "gift_count", "first_gift_date", "last_gift_date", "last_gift_amount", "largest_gift"] },
    { key: "about", label: "About them", fields: ["person_type", "stage", "kind", "tags", "owner", "wealth_score", "volunteer_hours", "deceased"] }, OWN],
  gifts: [
    { key: "gift", label: "The gift", fields: ["donor", "amount", "date", "fund", "campaign", "type", "payment_method", "tribute"] },
    { key: "thanks", label: "Thank-you", fields: ["acknowledged", "acknowledged_via"] },
    { key: "source", label: "Where it came from", fields: ["form", "utm_source", "utm_medium", "utm_campaign"] },
    { key: "donor", label: "The donor", fields: ["donor_stage", "donor_kind"] }, OWN],
};

// A field whose values are worth listing as checkboxes. Everything else of type text is words she types.
const LISTED = {
  people: ["city", "state", "zip", "stage", "kind", "owner", "tags", "person_type"],
  gifts: ["fund", "campaign", "type", "payment_method", "acknowledged_via", "form", "donor_stage", "donor_kind", "utm_source", "utm_medium", "utm_campaign"],
  pledges: ["status"], recurring: ["interval", "standing", "source", "status"],
  grants: ["status", "funder", "program", "fund", "restriction", "officer", "cycle"],
  proposals: ["stage", "fund", "officer", "commit_kind", "opened_by"], interactions: ["type", "by"],
};
// A field that is one or two plain checkboxes, each its own rule.
const CHECKS = {
  gave_this_year: [["Gave this year", "yes"], ["Has not given this year", "no"]],
  gave_last_year: [["Gave last year", "yes"]],
  gives_monthly: [["Gives every month", "yes"]],
  gave_ever: [["Has never given", "no"]],
  gives_on_schedule: [["Has a recurring plan", "yes"]],
  has_mailing_address: [["Has a mailing address", "yes"]],
  email: [["Has an email", "not_empty"]],
  phone: [["Has a phone", "not_empty"]],
};
const LABELS = { payment_method: "How they paid", gave_by_method: "How they gave", gave_between: "Gave between", gave_to_fund: "Gave to a fund" };

export const filterable = f => !!f && !f.groupOnly && !f.columnOnly;
export const pickable = f => !!f && !f.groupOnly && f.type !== "when";

// "check" boxes of their own · "list" · "range" · "dates" · "yesno" · "words" (typed) · "between" · "funds" ·
// "methods" · "tag" (no control: a saved rule on it is a tag that opens the rule editor)
export function controlOf(entity, f) {
  if (entity === "people" && CHECKS[f.key]) return "check";
  if (f.type === "when") return { range: "between", fund: "funds", methods: "methods" }[f.takes] || "tag";
  if (f.type === "bool") return "yesno";
  if (f.type === "date") return "dates";
  if (f.type === "money" || f.type === "number") return "range";
  if (f.type === "tags" || f.type === "types") return "list";
  if (f.custom) return f.long ? "words" : "list";
  return (LISTED[entity] || []).includes(f.key) ? "list" : "words";
}

// Two fields called the same thing: Steward's keeps the name, the org's own says whose it is.
export function labelsOf(fields) {
  const mine = new Set(fields.filter(f => !f.custom).map(f => f.label.trim().toLowerCase()));
  return Object.fromEntries(fields.map(f => [f.key, f.custom && mine.has(f.label.trim().toLowerCase()) ? `${f.label} (your field)` : f.label]));
}
const place = (groups, fields) => {
  const left = new Map(fields.map(f => [f.key, f])), out = [];
  for (const g of groups) {
    const own = g.fields.map(k => left.get(k)).filter(Boolean);
    own.forEach(f => left.delete(f.key));
    out.push({ key: g.key, label: g.label, hint: g.hint, fields: own });
  }
  const mine = out.find(g => g.key === "own"), rest = [];
  for (const f of left.values()) (f.custom && mine ? mine.fields : rest).push(f);
  if (rest.length) out.push({ key: "more", label: "More", hint: rest.slice(0, 3).map(f => f.label.toLowerCase()).join(", "), fields: rest });
  return out.filter(g => g.fields.length);
};
export const groupsFor = (entity, fields) => place(FILTER_GROUPS[entity] || [OWN], fields.filter(filterable));
export const columnGroupsFor = (entity, fields) => place(COLUMN_GROUPS[entity] || [{ key: "all", label: "On this report", fields: fields.filter(f => pickable(f) && !f.custom).map(f => f.key) }, OWN], fields.filter(pickable));

// The boxes a group's checks are: [{ field, cmp, label }].
export const checksOf = f => (CHECKS[f.key] || []).map(([label, cmp]) => ({ field: f.key, cmp, label }));
// "Has not given this year" reads after both years, as the picture has it.
export const inOrder = checks => { const yes = checks.findIndex(c => c.field === "gave_last_year" && c.cmp === "yes"), no = checks.findIndex(c => c.field === "gave_this_year" && c.cmp === "no"); if (no < 0 || yes < no) return checks; const out = [...checks], [c] = out.splice(no, 1); out.splice(yes, 0, c); return out; };
export const controlLabel = (f, labels) => LABELS[f.key] || (labels && labels[f.key]) || f.label;

// ── READING THE DEFINITION ──────────────────────────────────────────────────────────────────────────
export const MAX_RULES = 40;
export const TOO_MANY = "This report has 40 filters, the most one report can have. Take one off to add another.";
const isGroup = r => !!(r && Array.isArray(r.rules));
const blank = v => v === "" || v === null || v === undefined;
export const rulesOf = def => (def && def.filter && Array.isArray(def.filter.rules) ? def.filter.rules : []);
export const matchOf = def => (def && def.filter && def.filter.op === "or" ? "or" : "and");
export function countRules(r) {
  if (!isGroup(r)) return 1;
  let n = 0;
  for (const x of r.rules) n += countRules(x);
  return n;
}
export const ruleTotal = def => countRules({ rules: rulesOf(def) });

const withRules = (def, rules) => {
  if (rules.length) return { ...def, filter: { ...(def.filter || {}), op: matchOf(def), rules } };
  const { filter, ...rest } = def;
  // Match Any is kept while she has nothing checked, so the switch does not move under her.
  return filter && filter.op === "or" ? { ...rest, filter: { op: "or", rules: [] } } : rest;
};
export const setMatch = (def, op) => ({ ...def, filter: { ...(def.filter || {}), op, rules: rulesOf(def) } });
export const dropRules = (def, idx) => withRules(def, rulesOf(def).filter((_, i) => !idx.includes(i)));
export const clearAll = def => { const { filter, ...rest } = def; void filter; return rest; };
const put = (def, i, rule) => {
  const rules = [...rulesOf(def)];
  if (rule === null) return i < 0 ? def : dropRules(def, [i]);
  if (i < 0) rules.push(rule); else rules[i] = rule;
  return withRules(def, rules);
};

// The windows a pair of dates can be without typing them; the org's own years, resolved each time a report runs.
export const DATE_WINDOWS = [
  { key: "this_year", label: "This year", value: ["{{fyStart}}", "{{fyEnd}}"] },
  { key: "last_year", label: "Last year", value: ["{{lyStart}}", "{{lyEnd}}"] },
  { key: "last_12_months", label: "Last 12 months", value: ["{{last12Start}}", "{{today}}"] },
];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const windowNamed = v => (Array.isArray(v) ? DATE_WINDOWS.find(w => w.value[0] === v[0] && w.value[1] === v[1]) || null : null);

// The rule a control shows, by index into the top-level rules, or -1. A control shows a rule only when it can show
// all of it; anything else is left to its tag.
const SHOWS = {
  list: r => (r.cmp === "in" && Array.isArray(r.value)) || ((r.cmp === "eq" || r.cmp === "contains") && !blank(r.value)),
  range: r => ["between", "gte", "lte"].includes(r.cmp),
  dates: r => (r.cmp === "between" && Array.isArray(r.value) && (!!windowNamed(r.value) || r.value.every(x => DAY.test(x))))
    || (["on_or_after", "on_or_before"].includes(r.cmp) && DAY.test(r.value)),
  yesno: r => r.cmp === "eq",
  words: r => r.cmp === "contains",
  between: r => r.cmp === "yes" && Array.isArray(r.value),
  funds: r => r.cmp === "yes" && !blank(r.value),
  methods: r => r.cmp === "yes" && Array.isArray(r.value),
};
export function shownIn(def, entity, f) {
  const control = controlOf(entity, f), test = SHOWS[control];
  if (!test) return -1;
  // "contains" is a list's rule for tags (one tag), but words typed into a city are not a checked city.
  const okay = r => !isGroup(r) && r.field === f.key && test(r) && !(control === "list" && r.cmp === "contains" && (f.type === "text" || f.custom));
  const rules = rulesOf(def), any = rules.findIndex(r => okay(r) && r.cmp === "in");
  return any >= 0 ? any : rules.findIndex(okay);
}
const valuesOf = r => (r ? (Array.isArray(r.value) ? r.value : [r.value]).filter(v => !blank(v)) : []);
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

export const listValues = (def, entity, f) => valuesOf(rulesOf(def)[shownIn(def, entity, f)]);
export const isChecked = (def, entity, f, value) => listValues(def, entity, f).some(v => same(v, value));
export const hasCheck = (def, c) => rulesOf(def).some(r => !isGroup(r) && r.field === c.field && r.cmp === c.cmp);

// ── WRITING IT. Each returns a new definition. ──────────────────────────────────────────────────────
export function toggleCheck(def, c) {
  const i = rulesOf(def).findIndex(r => !isGroup(r) && r.field === c.field && r.cmp === c.cmp);
  return put(def, i, i >= 0 ? null : { field: c.field, cmp: c.cmp });
}
// One choice of a list: on or off. A list is one rule, "any of these".
export function toggleValue(def, entity, f, value) {
  const i = shownIn(def, entity, f), now = listValues(def, entity, f);
  const next = now.some(v => same(v, value)) ? now.filter(v => !same(v, value)) : [...now, value];
  const old = rulesOf(def)[i];
  const rule = f.type === "when" ? { field: f.key, cmp: "yes", value: next, period: (old && old.period) || "ever" } : { field: f.key, cmp: "in", value: next };
  return put(def, i, next.length ? rule : null);
}
export function rangeOf(def, entity, f) {
  const r = rulesOf(def)[shownIn(def, entity, f)];
  if (!r) return ["", ""];
  if (Array.isArray(r.value)) return [r.value[0] ?? "", r.value[1] ?? ""];
  return ["gte", "on_or_after"].includes(r.cmp) ? [r.value, ""] : ["", r.value];
}
export function setRange(def, entity, f, low, high) {
  const i = shownIn(def, entity, f), control = controlOf(entity, f), old = rulesOf(def)[i];
  if (blank(low) && blank(high)) return put(def, i, null);
  if (control === "between") return put(def, i, { field: f.key, cmp: "yes", value: [low, high], period: (old && old.period) || "this_year" });
  const [from, to] = control === "dates" ? ["on_or_after", "on_or_before"] : ["gte", "lte"];
  return put(def, i, !blank(low) && !blank(high) ? { field: f.key, cmp: "between", value: [low, high] } : blank(high) ? { field: f.key, cmp: from, value: low } : { field: f.key, cmp: to, value: high });
}
export const dateWindow = (def, entity, f) => (windowNamed((rulesOf(def)[shownIn(def, entity, f)] || {}).value) || {}).key || null;
export function setDateWindow(def, entity, f, key) {
  const w = DATE_WINDOWS.find(x => x.key === key);
  return put(def, shownIn(def, entity, f), w ? { field: f.key, cmp: "between", value: [...w.value] } : null);
}
export const periodOf = (def, entity, f, otherwise) => (rulesOf(def)[shownIn(def, entity, f)] || {}).period || otherwise;
export function setPeriod(def, entity, f, period) {
  const i = shownIn(def, entity, f);
  return i < 0 ? def : put(def, i, { ...rulesOf(def)[i], period });
}
export const yesNoOf = (def, entity, f) => { const r = rulesOf(def)[shownIn(def, entity, f)]; return r ? r.value === true || r.value === "true" : null; };
export const setYesNo = (def, entity, f, v) => put(def, shownIn(def, entity, f), v === null ? null : { field: f.key, cmp: "eq", value: v });
export const wordsOf = (def, entity, f) => { const r = rulesOf(def)[shownIn(def, entity, f)]; return r ? String(r.value ?? "") : ""; };
export const setWords = (def, entity, f, v) => put(def, shownIn(def, entity, f), String(v).trim() === "" ? null : { field: f.key, cmp: "contains", value: v });

// ── THE TAGS ABOVE THE TABLE ────────────────────────────────────────────────────────────────────────
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const TOKENS = { "{{fyStart}}": "the start of this year", "{{fyNext}}": "the start of next year", "{{fyEnd}}": "the end of this year", "{{lyStart}}": "the start of last year",
  "{{lyEnd}}": "the end of last year", "{{today}}": "today", "{{twoYearsAgo}}": "two years ago", "{{last12Start}}": "a year ago" };
export const dayWords = v => TOKENS[v] || (DAY.test(v) ? `${MONTHS[Number(v.slice(5, 7)) - 1]} ${Number(v.slice(8))}, ${v.slice(0, 4)}` : String(v ?? "…"));
const usd = n => "$" + Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const PERIODS = { this_year: "this year", last_year: "last year", last_12_months: "in the last 12 months", ever: "in all" };
const TYPES = { donor: "Donor", volunteer: "Volunteer", staff_board: "Staff and board", guest: "Guest", other: "Other" };
export const cap = s => { const t = String(s ?? ""); return t.charAt(0).toUpperCase() + t.slice(1); };
// A choice as it reads. A code the product stores in small letters (check, prospect) starts with a capital.
export const choiceWords = (f, v) => (f && f.type === "types" ? TYPES[v] || cap(v) : /^ach$/i.test(String(v)) ? "ACH" : /^[a-z]/.test(String(v)) && !/[@.]/.test(String(v)) ? cap(String(v).replace(/_/g, " ")) : String(v));
// A cell that holds a list (tags, the kinds of person someone is) reads as words, on screen and in every file.
export const listCell = (v, type) => {
  let a = v;
  if (typeof a === "string") { try { a = JSON.parse(a); } catch { return v; } }
  return Array.isArray(a) ? a.map(x => (type === "types" ? choiceWords({ type }, x) : String(x))).join(", ") : v;
};
const BARE = new Set(["city", "fund", "gave_to_fund"]);   // a tag that needs no "City:" in front
const span = (lo, hi, w) => (!blank(lo) && !blank(hi) ? (Number(lo) === Number(hi) ? `Exactly ${w(lo)}` : `${w(lo)} to ${w(hi)}`) : blank(hi) ? `${w(lo)} or more` : `Up to ${w(hi)}`);

// One rule as words, for its tag. `names` maps fund ids to names.
export function ruleTag(cat, entity, r, names = {}) {
  if (isGroup(r)) { const n = countRules(r); return `A group of ${n} ${n === 1 ? "filter" : "filters"}`; }
  const E = ((cat && cat.entities) || []).find(e => e.key === entity), f = E && E.fields.find(x => x.key === r.field);
  if (!f) return `A filter on "${r.field}"`;
  const box = checksOf(f).find(c => entity === "people" && c.cmp === r.cmp);
  if (box) return r.field === "gave_this_year" && r.cmp === "no" ? "Not this year" : box.label;
  const label = labelsOf(E.fields)[f.key], w = f.type === "money" || f.takes === "range" || f.takes === "money" ? usd : f.type === "date" ? dayWords : v => Number(v).toLocaleString("en-US");
  if (f.type === "when") {
    const when = PERIODS[r.period] || "", no = r.cmp === "no" ? "Not " : "";
    if (f.takes === "range") return `${no}${span((r.value || [])[0], (r.value || [])[1], usd)} ${when}`.trim();
    if (f.takes === "money") return `${no ? "Not more" : "More"} than ${usd(r.value)} ${when}`.trim();
    if (f.takes === "fund") return `${no}${valuesOf(r).map(v => (names.funds && names.funds[v]) || "a fund").join(" or ")}${r.period && r.period !== "ever" ? ` ${when}` : ""}`;
    if (f.takes === "methods") return `${no}${no ? "p" : "P"}aid by ${valuesOf(r).map(v => String(v).toLowerCase()).join(" or ")}${r.period && r.period !== "ever" ? ` ${when}` : ""}`;
    return cap((f.words || {})[r.cmp === "no" ? "no" : "yes"] || label);
  }
  if (r.cmp === "empty") return `No ${label.toLowerCase()}`;
  if (r.cmp === "not_empty") return `Has ${label.toLowerCase()}`;
  if (f.type === "bool") return (r.cmp === "ne") !== (r.value === true || r.value === "true") ? label : `${label}: no`;
  if (f.type === "date") {
    const named = r.cmp === "between" && windowNamed(r.value);
    if (named) return `${label}: ${named.label.toLowerCase()}`;
    const lead = label === "Date" ? "" : label + " ";
    if (r.cmp === "between") return `${lead}${dayWords((r.value || [])[0])} to ${dayWords((r.value || [])[1])}`;
    return cap(`${lead}${{ on_or_after: "since", on_or_before: "up to", before: "before", eq: "on", ne: "not on" }[r.cmp] || r.cmp} ${dayWords(r.value)}`);
  }
  if (f.type === "money" || f.type === "number") {
    if (["between", "gte", "lte"].includes(r.cmp)) { const [lo, hi] = r.cmp === "between" ? r.value || [] : r.cmp === "gte" ? [r.value, ""] : ["", r.value]; return `${label}: ${span(lo, hi, w).toLowerCase()}`; }
    return `${label}: ${{ gt: "more than ", lt: "less than ", ne: "not " }[r.cmp] || ""}${w(r.value)}`;
  }
  const vals = valuesOf(r).map(v => choiceWords(f, v)).join(" or ");
  if (r.cmp === "ne") return `${label}: not ${vals}`;
  if (r.cmp === "contains" && f.type === "text") return `${label} has "${valuesOf(r).join("")}"`;
  if (f.key === "payment_method") return `Paid by ${vals.toLowerCase()}`;
  return BARE.has(f.key) ? vals : `${f.key === "tags" ? "Tag" : label}: ${vals}`;
}

// [{ key, text, idx: [rule indexes], value?, field?, editor }]. A checked choice is a tag of its own; taking it off
// takes off that choice. `editor`: the panel has no control for it, so the tag opens the rule editor.
export function tagsOf(cat, def, names = {}) {
  const E = ((cat && cat.entities) || []).find(e => e.key === def.entity), out = [], rules = rulesOf(def), done = new Set();
  rules.forEach((r, i) => {
    if (done.has(i)) return;
    const f = !isGroup(r) && E ? E.fields.find(x => x.key === r.field) : null;
    const control = f ? controlOf(def.entity, f) : "tag";
    // "This year" as ready-made reports write it: since the start of this year, and before the start of next.
    if (f && f.type === "date" && matchOf(def) === "and" && r.cmp === "on_or_after" && r.value === "{{fyStart}}") {
      const j = rules.findIndex((x, k) => k > i && x.field === r.field && x.cmp === "before" && x.value === "{{fyNext}}");
      if (j > 0) { done.add(j); out.push({ key: `${i}+${j}`, text: `${labelsOf(E.fields)[f.key]}: this year`, idx: [i, j], editor: true }); return; }
    }
    // Beside "Gave last year" the amount need not say last year again (the approved picture).
    const said = f && f.takes === "range" && matchOf(def) === "and" && rules.some(x => !isGroup(x) && x.cmp === "yes" && x.field === `gave_${r.period}`);
    const held = !!f && (control === "check" ? checksOf(f).some(c => c.cmp === r.cmp) : shownIn(def, def.entity, f) === i);
    if (held && ["list", "funds", "methods"].includes(control)) {
      valuesOf(r).forEach(v => out.push({ key: `${i}:${v}`, text: ruleTag(cat, def.entity, { ...r, value: [v] }, names), idx: [i], field: f.key, value: v, editor: false }));
      return;
    }
    out.push({ key: String(i), text: ruleTag(cat, def.entity, said ? { ...r, period: null } : r, names), idx: [i], editor: !held });
  });
  return out;
}
export function dropTag(cat, def, tag) {
  if (tag.value === undefined) return dropRules(def, tag.idx);
  const E = cat.entities.find(e => e.key === def.entity);
  return toggleValue(def, def.entity, E.fields.find(f => f.key === tag.field), tag.value);
}
// How many picks each group holds, for its closed heading.
export function picksIn(def, group) {
  const keys = new Set(group.fields.map(f => f.key));
  let picks = 0;
  for (const r of rulesOf(def)) {
    if (isGroup(r) || !keys.has(r.field)) continue;
    const several = ["in", "yes"].includes(r.cmp) && r.field !== "gave_between" && Array.isArray(r.value);
    picks += several ? r.value.length : 1;
  }
  return picks;
}

// ── COLUMNS ─────────────────────────────────────────────────────────────────────────────────────────
export const MAX_COLUMNS = 20;
export const TOO_MANY_COLUMNS = "This report has 20 columns, the most one report can have. Take one off to add another.";
export const toggleColumn = (def, key) => {
  const now = def.columns || [];
  if (now.includes(key)) return now.length === 1 ? def : { ...def, columns: now.filter(k => k !== key) };
  return now.length >= MAX_COLUMNS ? def : { ...def, columns: [...now, key] };
};
export function moveColumn(def, from, to) {
  const c = [...(def.columns || [])];
  if (from === to || from < 0 || to < 0 || from >= c.length || to >= c.length) return def;
  c.splice(to, 0, c.splice(from, 1)[0]);
  return { ...def, columns: c };
}
// A new report starts with a few useful columns and an order, never empty.
const START = {
  people: { columns: ["name", "lifetime", "last_gift_date", "email"], sort: { field: "lifetime", dir: "desc" } },
  gifts: { columns: ["donor", "amount", "date", "fund"], sort: { field: "date", dir: "desc" } },
  pledges: { columns: ["donor", "amount", "paid", "remaining", "due_date"], sort: { field: "due_date", dir: "asc" } },
  recurring: { columns: ["donor", "monthly", "interval", "standing", "started"], sort: { field: "monthly", dir: "desc" } },
  grants: { columns: ["funder", "program", "status", "requested", "awarded", "deadline"], sort: { field: "deadline", dir: "asc" } },
  proposals: { columns: ["donor", "purpose", "ask", "stage", "expected"], sort: { field: "ask", dir: "desc" } },
  interactions: { columns: ["donor", "type", "date", "note", "by"], sort: { field: "date", dir: "desc" } },
};
export const newReport = entity => ({ entity, columns: [...START[entity].columns], sort: { ...START[entity].sort } });
