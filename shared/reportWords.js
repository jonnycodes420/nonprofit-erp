// shared/reportWords.js · REPORTS-9. A SENTENCE, READ BY ORDINARY CODE.
//
// "People who gave over $500 last year but not this year" becomes checked boxes. No model reads it: these are
// fixed patterns over the catalogue's own words plus the org's own lists (its cities, tags, funds, ways of
// paying), so it works with AI off. It returns a definition made only of catalogue fields, and `unread`: the
// parts it could not read, in her words. Nothing is guessed quietly. A part it half understands ("not in
// Lexington", "Lexington or anyone tagged Gala") is unread, never read as its opposite.
//
// Pure: no network, no clock (`today` is the org's civil day).
import { newReport, toggleCheck, toggleValue, isChecked, setRange, setDateWindow, MAX_RULES, ruleTotal } from "./reportPanel.js";

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH = MONTHS.map(m => `${m}|${m.slice(0, 3)}`).join("|").replace("may|may", "may") + "|sept";
const monthNo = w => MONTHS.findIndex(m => m.slice(0, 3) === w.slice(0, 3).toLowerCase()) + 1;
const pad = n => String(n).padStart(2, "0");
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Words that carry nothing by themselves. Anything left over that is not one of these is unread.
export const QUIET = new Set(("show me list find see get give all every everyone everybody anyone anybody the a an any of our us we i want to please who whose that which those them they their are is was were be been "
  + "have has had having people person persons donor donors supporter supporters giver givers folks gave given gives giving donated donate donates made make makes from in for by with and but also then than at on "
  + "gift gifts donation donations money dollars live lives living based tagged tag tags labeled fund funds city town total altogether yet far so only just ever us report reports "
  + "came come paid pay one some").split(" "));
export const TURNS = new Set(["not", "no", "never", "without", "except", "excluding", "or", "nor", "didn't", "haven't", "hasn't", "don't", "aren't", "isn't", "wasn't", "weren't", "outside"]);
const NEG = "(?:not|never|no longer|haven'?t|hasn'?t|hadn'?t|have not|has not|had not|didn'?t|did not|don'?t|doesn'?t|do not|does not)";
const GAVE = "(?:given|gives|gave|giving|give|donated|donate)";
const NEAR_NO = /(?:^|\s)(?:not|no|never|without|except(?: for)?|excluding|outside(?: of)?|isn't|aren't|wasn't|weren't|don't|doesn't|didn't|haven't|hasn't)(?:\s+(?:in|from|the|a|an|to|by|tagged|tag|live|living|based|given|give|gave|paid|pay|city|of|with|any|been)){0,4}\s*$/;

const AMOUNT = "\\$?\\s?(\\d[\\d,]*(?:\\.\\d{1,2})?)\\s?(k\\b)?";
const dollars = (n, k) => Number(n.replace(/,/g, "")) * (k ? 1000 : 1);
// "over 5 gifts" is a count, not dollars.
const NOT_MONEY = "(?!\\s*(?:%|gifts?|times|years?|months?|days?|hours?|people|donors|donations))(?![\\d.,]*\\d)";

// Parts of a sentence read after the amounts are: they say when or how, not what the amount is of.
const TIMES = new RegExp(`\\b(?:this|last|past) year\\b|\\b(?:last|past) (?:12|twelve) months\\b|\\b(?:since|after) (?:\\d{1,2}/\\d{1,2}/\\d{4}|\\d{4}|[a-z]+\\.?(?: \\d{1,2})?(?:,? \\d{4})?)|\\bby (?:check|cheque|card|credit card|cash)\\b|\\b(?:exactly|over|above|under|below|between|more|less|than|least|most|up|to|minimum|both)\\b`, "g");
// "Over $500 in one gift" and "$50 a month" are not what they gave in all.
const EACH = /^\s*(?:(?:in|as|at|for) )?(?:one\b|a single\b|single\b|each\b|every\b|per\b|apiece\b|once\b|(?:a|an) (?:time|day|week|month|quarter|year)\b|\/\s?\w+)(?: (?:gift|donation|payment|check|cheque|time|day|week|month|quarter|year)s?\b)?/;

const START_OF = { people: /\b(people|persons?|donors?|supporters?|givers?|volunteers?|everyone|everybody|anyone|anybody|folks|who|whose|households?|members?)\b/, pledges: /\bpledges?\b/,
  grants: /\bgrants?\b/, proposals: /\bproposals?\b/, interactions: /\b(conversations?|notes|calls|visits)\b/, gifts: /\b(gifts?|donations?|che(?:ck|que)s)\b/ };

// Which kind of report a sentence is about: the people words win ("people with pledges" is people), then the thing named first.
export function aboutWhat(raw) {
  const plain = String(raw || "").toLowerCase(), who = START_OF.people.test(plain);
  if (who) return "people";
  if (/\b(?:monthly|recurring) (?:gifts?|donations?|plans?)\b/.test(plain)) return "recurring";
  const others = Object.entries(START_OF).filter(([k]) => k !== "people").map(([k, re]) => [k, plain.search(re)]).filter(([, i]) => i >= 0).sort((a, b) => a[1] - b[1]);
  return others.length ? others[0][0] : "people";
}

// ctx: { lists: { people: { city: [{ value, label }] …, gave_to_fund, gave_by_method }, gifts: { fund, payment_method, … } }, fields: { people: [...], … }, today, starters }
// → { definition, read, unread: ["loves dogs"], none: true when nothing was read }
export function readPhrase(raw, ctx) {
  const said = String(raw || "").replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d"]/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
  const plain = said.toLowerCase().replace(/[.!?]+$/, "").trim();
  if (!plain) return { definition: newReport("people"), read: 0, unread: [], none: true };
  const bare = plain.replace(/^(?:please )?(?:show me|show|list|find|see|give me|i want to see|get)\s+(?:all |the |my |our )*/, "");
  const starter = (ctx.starters || []).find(s => s.def && [s.label, s.name, ...(s.also || [])].some(n => n && n.toLowerCase() === bare));
  if (starter) return { definition: JSON.parse(JSON.stringify(starter.def)), read: 1, unread: [], none: false };

  const entity = aboutWhat(plain);
  const fields = Object.fromEntries((ctx.fields[entity] || []).map(f => [f.key, f]));
  const lists = (ctx.lists && ctx.lists[entity]) || {};

  let def = newReport(entity), read = 0;
  // `left` is the sentence with every part that was read blanked out, each letter in its place.
  let left = plain;
  const blankOut = (i, n) => { left = left.slice(0, i) + "\u0001".repeat(n) + left.slice(i + n); };
  const take = (re, fn) => {
    const g = new RegExp(re, "g");
    for (let m; (m = g.exec(left));) {
      if (!m[0]) { g.lastIndex++; continue; }
      if (fn(m) === false) continue;
      blankOut(m.index, m[0].length); read++;
    }
  };
  const check = (field, cmp, value) => {
    if (!fields[field]) return false;
    if (def.filter && def.filter.rules.some(r => r.field === field && r.cmp === cmp)) return true;
    def = value === undefined ? toggleCheck(def, { field, cmp }) : { ...def, filter: { op: "and", rules: [...((def.filter || {}).rules || []), { field, cmp, value }] } };
    return true;
  };
  const on = (field, value) => { if (!isChecked(def, entity, fields[field], value)) def = toggleValue(def, entity, fields[field], value); };
  const noBefore = i => NEAR_NO.test(left.slice(0, i).replace(/\u0001+/g, " \u0001 "));

  // An amount or a date belongs to the words in front of it. "Biggest gift topped $2,500" is not what they gave in all, and
  // "first gift after 2020" is not their last one: with a word there this can't read, the whole of it is said back.
  const belongs = i => {
    const clause = left.slice(0, i).split(/\u0001|[,;:]|\b(?:and|but|who|that|people|persons?|donors?|supporters?|givers?|everyone|everybody|anyone|anybody|folks)\b/).pop();
    return clause.replace(TIMES, " ").split(/\s+/).some(w => w && !QUIET.has(w));
  };

  // ── The org's own words, longest first: "Gala 2025" is a tag before "2025" is a year. ────────────
  const own = [];
  for (const [key, items] of Object.entries(lists)) {
    if (!fields[key]) continue;
    for (const it of items || []) {
      const name = String(it.label || it.value).toLowerCase().trim();
      if (name.length < 2 || /^\d+$/.test(name) && key !== "zip") continue;
      own.push({ key, value: it.value, name });
      const short = name.replace(/\s+fund$/, "");
      if (["fund", "gave_to_fund"].includes(key)) { if (short !== name) own.push({ key, value: it.value, name: short, needs: "fund" }); else own.push({ key, value: it.value, name: `${name} fund` }); }
    }
  }
  const RANK = { gave_to_fund: 1, fund: 1, city: 2, tags: 3, campaign: 4, form: 5, owner: 6, stage: 7, state: 8, zip: 9 };
  own.sort((a, b) => b.name.length - a.name.length || (RANK[a.key] || 20) - (RANK[b.key] || 20));

  // ── What they did NOT do comes first, a whole clause at a time. A "not" is either one of the few this reads in
  // full, or its whole clause is said back: "did not give over $500 last year" is never read as "gave last year".
  const unread = [], people = entity === "people", yr = w => (w === "this year" ? "gave_this_year" : "gave_last_year");
  const NOS = [
    ...(people ? [
      [`(?:${NEG}|never)(?: yet)?(?: ${GAVE})?(?: anything| a gift| yet| again| to us)*(?: in| for| so far)? (this year|last year) (?:or|and|nor) (?:in )?(this year|last year)\\b`, m => check(yr(m[1]), "no") && check(yr(m[2]), "no")],
      [`(?:${NEG}|never)(?: yet)?(?: ${GAVE})?(?: anything| a gift| yet| again| to us)*(?: in| for| so far)? (this year|last year)\\b(?: yet| so far)?`, m => check(yr(m[1]), "no")],
      [`never (?:${GAVE}|made a gift)(?: anything| a gift| to us)?(?=\\s*(?:$|,|\\bbut\\b|\\band\\b|\\bwho\\b|\\b(?:in|from|tagged|with)\\b(?! (?:this|last|the (?:last|past)))))`, () => check("gave_ever", "no")],
      ["(?:without|no|(?:don't|doesn't|do not|does not) have)(?: an?| any)? (email|phone|mailing address|address)(?: address| number)?\\b", m => check({ email: "email", phone: "phone" }[m[1]] || "has_mailing_address", m[1] === "email" || m[1] === "phone" ? "empty" : "no")],
    ] : []),
    ...(entity === "gifts" ? [["not (?:yet )?(?:been )?(?:thanked|acknowledged)\\b", () => check("acknowledged", "eq", false)]] : []),
  ];
  const noes = new RegExp(`\\b(?:${NEG}|no|without|except|excluding|outside|isn'?t|aren'?t|wasn'?t|weren'?t)\\b`, "g");
  for (let m; (m = noes.exec(left));) {
    const at = m.index, rest = left.slice(at);
    // A tag of hers with a "not" in its name ("Do not call") is that tag.
    if (own.some(o => o.name.length > m[0].length && [...left.matchAll(new RegExp(esc(o.name), "g"))].some(x => x.index <= at && x.index + o.name.length >= at + m[0].length))) continue;
    const hit = NOS.map(([re, fn]) => [new RegExp(`^(?:${re})`).exec(rest), fn]).find(([x]) => x);
    if (hit && hit[1](hit[0]) !== false) { blankOut(at, hit[0][0].length); read++; continue; }
    const end = rest.search(/,(?!\d{3}(?!\d))|\s(?:but|who)\s|\sand\s(?!\$?\d)/), n = end < 0 ? rest.length : end;
    unread.push(said.slice(at, at + n).trim()); blankOut(at, n);
  }

  const picks = [];   // { key, value, at, end }
  for (const o of own) {
    if (["gave_by_method", "payment_method"].includes(o.key)) continue;   // "by check", below: "cash" alone is not a payment
    const g = new RegExp(`(^|[^\\w'])(${esc(o.name)})${o.name.length > 3 ? "s?" : ""}(?![\\w'])`, "g");
    for (let m; (m = g.exec(left));) {
      const at = m.index + m[1].length, before = left.slice(0, at), cued = /\b(?:tagged|tag|labeled)\s+(?:as |with )?$/.test(before);
      // Everyday words, short names and state codes ("in", "or", "me") count only where the sentence points at them.
      const everyday = o.name.split(" ").every(w => QUIET.has(w) || TURNS.has(w)) || o.name.length < 4 || START_OF.people.test(o.name) || /^(?:monthly|check|cash|card|new|year|last|first|this)$/.test(o.name);
      if (cued && o.key !== "tags" && own.some(x => x.key === "tags" && x.name === o.name)) continue;
      if (everyday && !(o.key === "tags" ? cued : o.key === "city" || o.key === "state" ? /(?:\b(?:in|from)\s+|\u0001,?\s*)$/.test(before) && !QUIET.has(o.name) && !TURNS.has(o.name) : false)) continue;
      if (o.needs && !new RegExp("^\\s+fund\\b").test(left.slice(at + o.name.length)) && !/\b(?:to|for)\s+(?:the\s+)?$/.test(before)) continue;
      if (noBefore(at)) continue;
      const n = m[0].length - m[1].length;   // "prospects" is the stage Prospect
      picks.push({ ...o, at, end: at + n }); blankOut(at, n); read++;
    }
  }

  // ── Giving, in a person's words. ─────────────────────────────────────────────────────────────────
  const key = w => (w === "this year" ? "gave_this_year" : "gave_last_year");
  const yearsGiven = [];   // the years the sentence says they DID give, and where
  if (entity === "people") {
    take("\\b(?:(?:gave|given|give|made) (?:their|a|the) first (?:gift|time)|first[- ]time (?:donors?|givers?)|first gift|new donors?)(?: (?:in|for))? ?(this year|last year)?\\b", m => {
      if (!fields.first_gift_date) return false;
      if (!m[1] && new RegExp(`^\\s*(?:was |is |came )?(?:since|after|before|between|on|of|over|under|above|below|more|less|at|\\$|\\d|(?:in|during) (?:${MONTH}|\\d))`).test(left.slice(m.index + m[0].length))) return false;   // "first gift over $50", "first gift before May"
      const w = m[1] === "last year" ? ["{{lyStart}}", "{{lyEnd}}"] : ["{{fyStart}}", "{{fyEnd}}"];
      def = setRange(def, entity, fields.first_gift_date, w[0], w[1]);
    });
    take("\\b(?:gives? |giving |gave |donate |donates )?(?:every month|monthly)(?: (?:givers?|donors?))?\\b", m => noBefore(m.index) ? false : check("gives_monthly", "yes"));
    take("\\b(?:with|has|have) (?:an? )?(email|phone|mailing address|address)(?: address| number)?\\b", m => check({ email: "email", phone: "phone" }[m[1]] || "has_mailing_address", m[1] === "email" || m[1] === "phone" ? "not_empty" : "yes"));
    take("\\bvolunteers?\\b", m => { if (noBefore(m.index)) return false; on("person_type", "volunteer"); });
    take("\\bboard members?\\b", m => { if (noBefore(m.index)) return false; on("person_type", "staff_board"); });
  }
  if (entity === "recurring") take("\\b(?:monthly|recurring)\\b", m => { on("interval", "month"); if (m[0] === "recurring") def = newReport(entity); });

  // ── Amounts. The ends are in it: "over $500" checks "$500 or more", and its tag says so. ─────────
  const amounts = [];
  const amount = (lo, hi, m) => { if (noBefore(m.index) || (people && belongs(m.index))) return false;
    const end = m.index + m[0].length, each = people && EACH.exec(left.slice(end));
    if (each) { unread.push(said.slice(m.index, end + each[0].length).trim()); blankOut(end, each[0].length); read--; return true; }   // take counts what it is handed back; this was not read
    amounts.push({ lo, hi, at: m.index }); return true; };
  const years = m => /\bbetween (?:19|20)\d\d and (?:19|20)\d\d$/.test(m[0].trim());   // "between 2020 and 2022" is years, not dollars
  take(`\\bbetween ${AMOUNT} and ${AMOUNT}${NOT_MONEY}`, m => years(m) ? false : amount(dollars(m[1], m[2]), dollars(m[3], m[4]), m));
  take(`(?:${GAVE} )?\\$\\s?(\\d[\\d,]*(?:\\.\\d{1,2})?)\\s?(k\\b)?\\s?(?:to|-)\\s?${AMOUNT}${NOT_MONEY}`, m => amount(dollars(m[1], m[2]), dollars(m[3], m[4]), m));
  take(`${AMOUNT}(?: ?\\+| or more| or over| and up| and over)`, m => amount(dollars(m[1], m[2]), "", m));
  take(`${AMOUNT} or less`, m => amount("", dollars(m[1], m[2]), m));
  take(`\\b(?:over|more than|at least|above|greater than|minimum of) ${AMOUNT}${NOT_MONEY}`, m => amount(dollars(m[1], m[2]), "", m));
  take(`\\b(?:under|less than|at most|up to|below) ${AMOUNT}${NOT_MONEY}`, m => amount("", dollars(m[1], m[2]), m));
  take(`(?:\\bexactly )?\\$\\s?(\\d[\\d,]*(?:\\.\\d{1,2})?)\\s?(k\\b)?(?![\\d.,]*\\d)`, m => { const n = dollars(m[1], m[2]); return amount(n, n, m); });

  // ── Dates. ───────────────────────────────────────────────────────────────────────────────────────
  const [ty, tm] = ctx.today.split("-").map(Number);
  const dateField = { people: "last_gift_date", gifts: "date", interactions: "date", recurring: "started", pledges: "due_date" }[entity];
  const setDates = (lo, hi) => { if (!fields[dateField]) return false; def = setRange(def, entity, fields[dateField], lo, hi); return true; };
  take(`\\b(?:since|after|starting(?: in)?) (?:(${MONTH})\\b\\.?(?: (\\d{1,2})(?:st|nd|rd|th)?\\b(?!\\d))?,?(?: (\\d{4}))?|(\\d{1,2})/(\\d{1,2})/(\\d{4})|(\\d{4})\\b)`, m => {
    if (entity === "pledges" || noBefore(m.index) || (people && belongs(m.index)) || new RegExp(`${NEG}(?: ${GAVE})?(?: anything| a gift)*\\s*$`).test(left.slice(0, m.index))) return false;
    if (m[7]) return setDates(`${m[7]}-01-01`, "");
    const mo = m[1] ? monthNo(m[1]) : Number(m[4]), day = Number(m[1] ? m[2] || 1 : m[5]);
    const y = Number(m[3] || m[6]) || (mo > tm || (mo === tm && day > Number(ctx.today.slice(8))) ? ty - 1 : ty);
    if (mo < 1 || mo > 12 || day < 1 || day > lastDay(y, mo)) return false;
    return setDates(`${y}-${pad(mo)}-${pad(day)}`, "");
  });
  if (entity === "gifts" || entity === "interactions") {
    take(`\\b(?:in|during|from) (?:(${MONTH})\\b\\.?(?: (\\d{4}))?|(\\d{4})\\b)`, m => {
      if (noBefore(m.index)) return false;
      if (m[3]) return setDates(`${m[3]}-01-01`, `${m[3]}-12-31`);
      const mo = monthNo(m[1]), y = Number(m[2]) || (mo > tm ? ty - 1 : ty);
      return setDates(`${y}-${pad(mo)}-01`, `${y}-${pad(mo)}-${pad(lastDay(y, mo))}`);
    });
    const W = { "this year": ["{{fyStart}}", "{{fyEnd}}"], "last year": ["{{lyStart}}", "{{lyEnd}}"], "last 12 months": ["{{last12Start}}", "{{today}}"], "past year": ["{{last12Start}}", "{{today}}"] };
    let had = false;
    take("\\b(?:in |from |during |for )?(?:the )?(this year|last year|last 12 months|past year)\\b", m => { if (had || noBefore(m.index)) return false; had = true; return setDates(...W[m[1]]); });
  }
  if (entity === "gifts") {
    take("\\b(?:unthanked|waiting for a thank[- ]you)\\b", () => check("acknowledged", "eq", false));
  }
  if (entity === "people") {
    take(`(?:\\b${GAVE} )?(?:\\b(?:in|for|both) )?\\b(this year|last year)\\b`, m => { if (noBefore(m.index)) return false; yearsGiven.push({ w: m[1] === "this year" ? "this_year" : "last_year", at: m.index }); return check(key(m[1]), "yes"); });
    take("\\b(?:in )?(?:the )?(?:last 12 months|past year|last twelve months)\\b", m => {
      if (amounts.length) { yearsGiven.push({ w: "last_12_months", at: m.index }); return true; }
      def = setDateWindow(def, entity, fields.last_gift_date, "last_12_months"); return true;
    });
  }

  // Which time an amount, a fund or a way of paying is about: the year said next, else the one said before, else ever.
  const windowNear = at => { const next = yearsGiven.filter(y => y.at >= at).sort((a, b) => a.at - b.at)[0], prev = yearsGiven.filter(y => y.at < at).sort((a, b) => b.at - a.at)[0]; return (next || prev || { w: "ever" }).w; };
  const inWindow = (field, at) => { def = { ...def, filter: { ...def.filter, rules: def.filter.rules.map(r => (r.field === field ? { ...r, period: windowNear(at) } : r)) } }; };

  // ── By check, by card. ───────────────────────────────────────────────────────────────────────────
  const payKey = entity === "people" ? "gave_by_method" : entity === "gifts" ? "payment_method" : null;
  if (payKey && fields[payKey]) {
    const KINDS = [["che(?:ck|que)s?", /che(ck|que)/, "check"], ["(?:credit |debit )?cards?", /card|credit/, "card"], ["cash", /cash/, "cash"], ["(?:ach|bank transfers?|wires?|bank)", /ach|bank|wire|eft/, "ach"], ["(?:stocks?|shares|securities)", /stock|securit/, "stock"], ["paypal", /paypal/, "paypal"], ["venmo", /venmo/, "venmo"]];
    for (const [w, has, code] of KINDS) {
      const lead = entity === "gifts" ? `(?:\\b(?:paid |given |made )?(?:by|with|in|via) (?:a )?)?\\b${w}\\b` : `\\b(?:paid |gave |give |given )?(?:by|with|in|via) (?:a )?${w}\\b`;
      take(lead, m => {
        if (noBefore(m.index)) return false;
        const mine = (lists[payKey] || []).filter(x => has.test(String(x.value).toLowerCase())).map(x => x.value);
        for (const v of mine.length ? mine : [code]) on(payKey, v);
        if (entity === "people") inWindow(payKey, m.index);
      });
    }
  }

  for (const p of picks) {
    on(p.key, p.value);
    if (p.key === "gave_to_fund") inWindow(p.key, p.at);
  }
  // One amount goes to one filter; a second one is said back, never dropped.
  const spare = [];
  amounts.forEach((a, i) => {
    const f = entity === "people" ? fields.gave_between : fields[{ gifts: "amount", pledges: "amount", recurring: "monthly", grants: "awarded", proposals: "ask" }[entity]];
    if (i > 0 || !f) { spare.push(a.lo === "" ? `up to $${a.hi}` : `$${a.lo}`); read--; return; }
    def = setRange(def, entity, f, a.lo, a.hi);
    if (entity === "people") inWindow("gave_between", a.at);
  });

  // ── What is left. ────────────────────────────────────────────────────────────────────────────────
  // "Lexington or Wilmore" is one list, so its "or" is read; an "or" between two different things is not.
  left = left.replace(/(^|[^\w'])or(?![\w'])/g, (s, b, i) => {
    const at = i + b.length, prev = picks.filter(p => p.end <= at).sort((a, z) => z.end - a.end)[0], next = picks.filter(p => p.at >= at).sort((a, z) => a.at - z.at)[0];
    const near = (a, z) => /^[\s,]*(?:in|from|the|tagged|to|\s)*$/.test(plain.slice(a, z));
    return prev && next && prev.key === next.key && near(prev.end, at) && near(at + 2, next.at) ? b + "  " : s;
  });
  if (entity === "pledges") left = left.replace(/\bpledges?\b/g, m => " ".repeat(m.length)).replace(/\b(open|still owed|outstanding|unpaid)\b/g, m => { on("status", "open"); read++; return "\u0001".repeat(m.length); });
  else if (entity !== "people" && entity !== "gifts") left = left.replace(START_OF[entity], m => " ".repeat(m.length)).replace(/\b(gifts?|plans?|donations?)\b/g, m => " ".repeat(m.length));
  for (const part of left.split(/\u0001+|[;:]|,(?!\d{3}(?!\d))/)) {
    const words = part.trim().split(/\s+/).map(w => w.replace(/^[^\w$'-]+|[^\w$%'-]+$/g, "")).filter(Boolean);
    if (!words.some(w => (!QUIET.has(w) && !/^['-]+$/.test(w)) || TURNS.has(w))) continue;
    while (words.length && QUIET.has(words[0]) && !TURNS.has(words[0])) words.shift();
    while (words.length && QUIET.has(words[words.length - 1]) && !TURNS.has(words[words.length - 1])) words.pop();
    if (!words.length) continue;
    // In her own letters, not ours.
    const text = words.join(" "), at = plain.indexOf(text);
    unread.push(at >= 0 ? said.slice(at, at + text.length) : text);
  }
  unread.push(...spare);
  // Tags read in the order she would say them: what they gave, what they did not, then the rest.
  if (entity === "people" && def.filter) {
    const rank = r => (r.field === "gave_last_year" || r.field === "gave_this_year" ? (r.cmp === "yes" ? 0 : 1) : 2);
    def = { ...def, filter: { ...def.filter, rules: def.filter.rules.map((r, i) => [r, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(x => x[0]) } };
  }
  if (ruleTotal(def) > MAX_RULES) def = { ...def, filter: { ...def.filter, rules: def.filter.rules.slice(0, MAX_RULES) } };

  // A sentence about last year shows what they gave last year, largest first (the approved picture).
  const said1 = [...new Set(yearsGiven.map(y => y.w))];
  if (entity === "people" && said1.length === 1 && said1[0] !== "last_12_months") {
    const given = said1[0] === "last_year" ? "given_last_year" : "given_this_year";
    def = { ...def, columns: ["name", given, "last_gift_date", "city"], sort: { field: given, dir: "desc" } };
  }
  return { definition: def, read, unread, none: read <= 0 };
}

// What to say about it, or null when every part was read.
export function unreadWords(r) {
  if (!r || !r.unread.length) return r && r.none ? "I couldn't read that. Check off what you want to see." : null;
  const parts = r.unread.map(u => `'${u}'`), list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} or ${parts[parts.length - 1]}`;
  return `I couldn't read ${list}. ${r.none ? "Check off what you want to see." : "Everything else is on."}`;
}
