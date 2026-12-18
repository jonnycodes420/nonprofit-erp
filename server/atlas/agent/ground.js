// server/atlas/agent/ground.js · AGENT-6. ATLAS STATES ONLY WHAT IT READ, AND CODE CHECKS.
//
// The model reads rows through tools (tools.js) and writes a sentence. Before anyone sees the sentence, every dollar
// amount, count, percentage, date, phone number and name in it is looked for in the tool results of that same turn.
// One that isn't there is a violation: the model is told which one, once (loop.js); the second time the rows go out
// under a template sentence. An ungrounded sentence is never shown.
//
// Three rules beyond "is it in there somewhere":
//   WHOSE IT IS   an amount, date or phone read on one person's row is that person's. A sentence that names people may
//                 use only their own values, or a figure that belongs to nobody (a total).
//   A LIMIT       the numbers of a filter she asked for ("over $5,000", "last 12 months") come back in the result as
//                 words, and may be said only as a limit. "Wren gave $5,000" is not grounded by "over $5,000".
//   HER NOTES     text people typed or imported ({ untrusted: … }) grounds a value only in a sentence about the person
//                 whose record it is on, so a note can't hand Atlas a total.
// Pure: no database, no clock, no model.
"use strict";

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MON = { ...Object.fromEntries(MONTHS.map((m, i) => [m, i + 1])), ...Object.fromEntries(MONTHS.map((m, i) => [m.slice(0, 3), i + 1])), sept: 9 };
const MON_RE = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const pad = n => String(n).padStart(2, "0");
const fold = s => String(s == null ? "" : s).normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[  ]/g, " ").replace(/[‐-―]/g, "-");

// ── NUMBERS IN WORDS ────────────────────────────────────────────────────────
const UNIT = { zero: 0, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const ONES = { one: 1, ...UNIT };
const WORD_NUM = new RegExp(`\\b(?:(?:${Object.keys(ONES).join("|")}|hundred|thousand|million|dozen)(?:[\\s-]+(?:and\\s+)?)?)+\\b`, "gi");
function wordValue(words) {
  let total = 0, cur = 0;
  for (const w of words.toLowerCase().split(/[\s-]+/).filter(x => x && x !== "and")) {
    if (w in ONES) cur += ONES[w];
    else if (w === "dozen") cur = (cur || 1) * 12;
    else if (w === "hundred") cur = (cur || 1) * 100;
    else if (w === "thousand") { total += (cur || 1) * 1000; cur = 0; }
    else if (w === "million") { total += (cur || 1) * 1000000; cur = 0; }
  }
  return total + cur;
}
// A share or a multiple said in words is arithmetic the model did, whatever it was done on.
const ARITHMETIC = /\b(?:half|halves|a third|two[- ]thirds|a quarter of|three[- ]quarters|a fifth|twice|double[ds]?|triple[ds]?|tripling|doubling|\w+[- ]fold|dozens|hundreds|thousands|millions)\b/gi;

// ── WHAT A TEXT CLAIMS ──────────────────────────────────────────────────────
// Each claim: { type, said, at, ...value }. Found spans are blanked so a date's year is not also a count.
const LIMIT_BEFORE = /\b(?:over|above|under|below|least|most|than|up to|exactly|past|last|within|next|between|and|to|or|top|first|minimum|maximum|of|every|from|since|before|after|by|until|through|on or after|on or before)\s+(?:the\s+)?(?:last\s+|past\s+|next\s+)?$/i;
function claims(raw) {
  let text = fold(raw);
  const out = [];
  const take = (re, fn) => {
    text = text.replace(re, (...m) => {
      const said = m[0], at = m[m.length - 2];
      const c = fn(m, at);
      if (!c) return said;
      for (const x of [].concat(c)) out.push({ said: said.trim(), at, limit: LIMIT_BEFORE.test(text.slice(Math.max(0, at - 32), at)), ...x });
      return " ".repeat(said.length);
    });
  };
  take(/(?:\+?1[\s.-]?)?(?:\(\d{3}\)\s?|\b\d{3}[\s.-])\d{3}[\s.-]?\d{4}\b/g, m => ({ type: "phone", digits: m[0].replace(/\D/g, "").slice(-10) }));
  take(/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g, m => ({ type: "email", email: m[0].toLowerCase().replace(/\.$/, "") }));
  take(/(-)?\$\s?(\d[\d,]*)(\.\d+)?(?:\s?(k|m|thousand|million|grand)\b)?/gi, m => {
    const mult = { k: 1e3, thousand: 1e3, grand: 1e3, m: 1e6, million: 1e6 }[String(m[4] || "").toLowerCase()] || 1;
    return { type: "money", cents: Math.round(Number(m[2].replace(/,/g, "") + (m[3] || "")) * mult * 100) };
  });
  take(new RegExp(`\\b(\\d[\\d,]*(?:\\.\\d+)?|(?:(?:${Object.keys(ONES).join("|")}|hundred|thousand|million)[\\s-]+)+)\\s?(?:(thousand|million|grand)\\s+)?dollars\\b`, "gi"), m => {
    const n = /^\d/.test(m[1]) ? Number(m[1].replace(/,/g, "")) : wordValue(m[1]);
    return { type: "money", cents: Math.round(n * ({ thousand: 1e3, grand: 1e3, million: 1e6 }[String(m[2] || "").toLowerCase()] || 1) * 100) };
  });
  take(/(\d+(?:\.\d+)?)\s?(?:%|percent\b|per cent\b|(?:percentage )?points?\b)/gi, m => ({ type: "percent", n: Number(m[1]) }));
  take(new RegExp(`\\b((?:(?:${Object.keys(ONES).join("|")})[\\s-]+)+)(?:percent|per cent)\\b`, "gi"), m => ({ type: "percent", n: wordValue(m[1]) }));
  take(/\b(\d{4})-(\d{2})-(\d{2})\b/g, m => ({ type: "date", y: +m[1], m: +m[2], d: +m[3] }));
  take(/\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/g, m => ({ type: "date", y: m[3].length === 2 ? 2000 + +m[3] : +m[3], m: +m[1], d: +m[2] }));
  take(new RegExp(`\\b(${MON_RE})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?(?![\\d,]*\\d)`, "gi"), m => ({ type: "date", y: m[3] ? +m[3] : null, m: MON[m[1].toLowerCase()], d: +m[2] }));
  take(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MON_RE})\\.?(?:,?\\s+(\\d{4}))?\\b`, "gi"), m => ({ type: "date", y: m[3] ? +m[3] : null, m: MON[m[2].toLowerCase()], d: +m[1] }));
  take(new RegExp(`\\b(${MON_RE})\\.?,?\\s+(?:of\\s+)?(\\d{4})\\b`, "gi"), m => ({ type: "date", y: +m[2], m: MON[m[1].toLowerCase()], d: null }));
  take(new RegExp(`\\b(in|since|last|this|until|by|before|after|from|through|to|and|during|of)\\s+(${MON_RE})\\b(?!\\s+(?:be|not|have|want|need|also|help|give)\\b)`, "g"), m => (/^[A-Z]/.test(m[2]) ? { type: "date", y: null, m: MON[m[2].toLowerCase()], d: null } : null));
  take(/\b(?:FY\s?)?((?:19|20)\d{2})(?:\s?[-/]\s?(\d{2}|\d{4}))?\b(?!,\d)/g, m => [{ type: "date", y: +m[1], m: null, d: null },
    ...(m[2] ? [{ type: "date", y: m[2].length === 2 ? Math.floor(+m[1] / 100) * 100 + +m[2] : +m[2], m: null, d: null }] : [])]);
  take(ARITHMETIC, () => ({ type: "arithmetic" }));
  take(/\b\d+(?:st|nd|rd|th)\b/gi, m => ({ type: "number", n: parseInt(m[0], 10) }));
  take(/(?<![\w.])-?\d[\d,]*(?:\.\d+)?\b/g, m => ({ type: "number", n: Number(m[0].replace(/,/g, "")) }));
  take(WORD_NUM, m => {
    const w = m[0].trim();
    // "one" alone is a pronoun ("that one", "no one"), unless it counts something.
    if (/^one$/i.test(w)) {
      const after = text.slice(m[m.length - 2] + m[0].length, m[m.length - 2] + m[0].length + 24);
      if (!/^\s*(?:person|people|donor|gift|household|record|match|task|month|year|week|day)\b/i.test(after)) return null;
    }
    return { type: "number", n: wordValue(w) };
  });
  return { claims: out, rest: text };
}

// ── WHAT THE RESULTS HOLD ───────────────────────────────────────────────────
// Keys whose digits are not counts (an address' "12 Main Street" never grounds "12 people").
const NOT_COUNTS = new Set(["phone", "address", "zip", "email", "id", "ids", "ref", "source", "list", "key"]);
const LIMIT_KEYS = new Set(["filters", "threshold", "asked", "window", "compared_with", "without", "means", "what", "how_to_look", "limit"]);
const isEntity = o => typeof o.name === "string" && o.name && (o.id !== undefined || o.entity === true);

function collect(results) {
  const facts = [];                 // { claim, owner, untrusted, limit }
  const names = [];                 // { text, owner }
  const owners = new Map();         // owner key -> folded name
  const walk = (v, key, ctx) => {
    if (v == null || typeof v === "boolean") return;
    if (Array.isArray(v)) { for (const x of v) walk(x, key, ctx); return; }
    if (typeof v === "object") {
      let c = ctx;
      if (isEntity(v)) { const k = `${fold(v.name).toLowerCase().trim()}`; owners.set(k, k); c = { ...ctx, owner: k }; }
      for (const [k, x] of Object.entries(v)) walk(x, k, { ...c, untrusted: c.untrusted || k === "untrusted", limit: c.limit || LIMIT_KEYS.has(k) });
      return;
    }
    if (typeof v === "number") { if (Number.isFinite(v) && !NOT_COUNTS.has(key)) facts.push({ type: "number", n: v, ...ctx }, { type: "percent", n: v, ...ctx, loose: true }); return; }
    const s = fold(v);
    if (NOT_COUNTS.has(key) && !["phone", "email"].includes(key)) { if (key === "address") names.push(s.toLowerCase()); return; }
    names.push(s.toLowerCase());
    for (const c of claims(s).claims) {
      if (c.type === "arithmetic") continue;
      facts.push({ ...c, ...ctx, limit: ctx.limit });
      if (key === "phone") facts.push({ type: "phone", digits: s.replace(/\D/g, "").slice(-10), ...ctx });
    }
  };
  for (const r of results || []) walk(r, "", { owner: null, untrusted: false, limit: false });
  return { facts, owners: [...owners.keys()], hay: ` ${names.map(words).join(" | ")} ` };
}
const words = s => fold(s).toLowerCase().replace(/[^a-z0-9&'|]+/g, " ").replace(/(^|\s)'+|'+(\s|$)/g, "$1$2").replace(/'s\b/g, "").replace(/\s+/g, " ").trim();

const sameDate = (c, f) => f.type === "date" && (c.y == null || c.y === f.y) && (c.m == null || c.m === f.m) && (c.d == null || c.d === f.d);
const sameValue = (c, f) => (c.type === "date" ? sameDate(c, f) : c.type !== f.type ? false
  : c.type === "money" ? Math.abs(c.cents) === Math.abs(f.cents) : c.type === "phone" ? c.digits === f.digits : c.type === "email" ? c.email === f.email
    : Math.abs(c.n) === Math.abs(f.n));

// ── NAMES ───────────────────────────────────────────────────────────────────
// Words a sentence may start with, and Steward's own words, which name nobody.
const PLAIN = new Set(("a about above across add after again all also although an and another any anyone are as ask asking at back based because been before below beside besides best beyond both but by call calling calls can check come could count did do does done down draft dropping during each either email end even every everyone everybody everything except few find first five for four from fund funds gave get gifts gift give given giving go good great had half has have having he her here hers him his hold how however i i'd i'll i'm i've if in instead into is it it's its just keep largest last lapsed later least leaving left less let let's list listing loosen loosening look looking losing many matching maybe me mine monthly more most much my near nearly neither never next no nobody none nor not note nothing now of off on once one only open or other others otherwise our out over overall pick please plus press put raised reach retention right same save saved say see send she should show showing since so some someone start started starting still such sure take taken taking task tasks than thank thanks that that's the their them then there there's these they they're they've this those though three through to today together tomorrow total try two under unless until up use want was we we're well were what what's when where which while who who's whoever why will with within without worth would write yes yesterday yet you you'd you'll you're you've your yours " +
  "six seven eight nine ten eleven twelve people person donors donor women men gifts household households members volunteers organization organizations couples new old big biggest small smallest recent recently currently altogether meanwhile unfortunately fortunately notably separately additionally finally second third widening removing including excluding combined compared top total totals average highest lowest revenue income events event campaign campaigns pledges pledge grants grant stewardship major annual answer choose tell sorry hi hello ok okay " +
  "steward atlas home reports report donors communications calendar settings save discard edit fundraising finance lybunt sybunt lapsed lapsing upgrade fy q1 q2 q3 q4 ytd usd ai crm po am pm mr mrs ms dr st rev jr sr county state city zip us usa u.s thread insights journeys journey group groups data health major gifts general mid deceased do-not-call").split(/\s+/));
for (const m of Object.keys(MON)) PLAIN.add(m);
for (const d of ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "mon", "tue", "wed", "thu", "fri", "sat", "sun"]) PLAIN.add(d);
for (const w of Object.keys(ONES)) PLAIN.add(w);

// The capitalised runs of a text that could be a name, each [words]. `rest` has its numbers blanked.
function nameRuns(rest) {
  const out = [];
  const re = /[A-Z][\w'&.-]*(?:\s+(?:(?:de|la|le|van|von|der|den|del|da|di|du|bin|al|of|the|and|&)\s+){0,2}[A-Z][\w'&.-]*)*/g;
  for (const m of fold(rest).matchAll(re)) {
    const before = fold(rest).slice(0, m.index);
    const starts = /(?:^|[.!?:;\n•*-])\s*["'(]*$/.test(before);
    // "Wren and Marlowe" is two names; "Friends of the River and Rail" is looked for whole first.
    out.push({ run: m[0].replace(/[.'-]+$/, ""), starts });
  }
  return out;
}
const inHay = (hay, run) => { const w = words(run); return !w || hay.includes(` ${w} `); };
function missingNames(rest, hay) {
  const bad = [];
  const check = (run, starts) => {
    if (inHay(hay, run)) return;
    let toks = run.split(/\s+/);
    // Plain words on either end are the sentence's ("The Whitcombes", "Only Wren", "Call Marlowe").
    while (toks.length && PLAIN.has(words(toks[0]))) toks = toks.slice(1);
    while (toks.length && PLAIN.has(words(toks[toks.length - 1]))) toks = toks.slice(0, -1);
    if (!toks.length) return;
    const whole = toks.join(" ");
    if (inHay(hay, whole)) return;
    const join = /\s+(?:and|&)\s+/.exec(whole);
    if (join) { check(whole.slice(0, join.index), false); check(whole.slice(join.index + join[0].length), false); return; }
    // "the Whitcombes" / "the Whitcombe family"
    if (toks.length === 1 && /s$/i.test(whole) && (inHay(hay, whole.slice(0, -1)) || inHay(hay, whole.slice(0, -2)))) return;
    // One ordinary word that only a sentence's start made a capital ("Widening that…").
    if (toks.length === 1 && starts && toks[0] === run && /(?:ing|ly)$/.test(whole) && whole.length > 6) return;
    bad.push(whole);
  };
  for (const r of nameRuns(rest)) check(r.run, r.starts);
  return [...new Set(bad)];
}

// The people a sentence names: a whole name, or a first or last name only one owner has.
function ownersIn(sentence, owners) {
  const s = ` ${words(sentence)} `;
  const hit = new Set(owners.filter(o => s.includes(` ${words(o)} `)));
  const parts = new Map();
  for (const o of owners) for (const t of new Set(words(o).split(" "))) if (t.length > 2 && !PLAIN.has(t)) parts.set(t, [...(parts.get(t) || []), o]);
  const covered = [...hit].flatMap(o => words(o).split(" "));
  for (const [t, os] of parts) if (!covered.includes(t) && (s.includes(` ${t} `) || s.includes(` ${t}s `))) for (const o of os) hit.add(o);
  return hit;
}
// Sentence by sentence, without cutting at "Mr." or a decimal.
const sentencesOf = t => fold(t).split(/(?<=[^.\s][.!?]["')]?)\s+(?=["'(]?[A-Z0-9$])|\n+|;\s+/).filter(x => x && x.trim());

// The one check: { ok, bad: [what was said and isn't in the results], why: [a line for each, for the model] }.
function ground(text, results) {
  const { facts, owners, hay } = collect(results);
  const bad = [], why = [];
  const fail = (said, reason) => { if (!bad.includes(said)) { bad.push(said); why.push(`"${said}" ${reason}`); } };
  for (const sentence of sentencesOf(text)) {
    const { claims: cs, rest } = claims(sentence);
    const named = ownersIn(sentence, owners);
    for (const c of cs) {
      if (c.type === "arithmetic") { fail(c.said, "is arithmetic; state only a number a tool returned"); continue; }
      const same = facts.filter(f => sameValue(c, f));
      const usable = same.filter(f => {
        if (f.limit && !c.limit && ["money", "number", "percent"].includes(c.type)) return false;
        if (f.untrusted) return !!f.owner && named.has(f.owner);
        // A count isn't tied to a row; an amount, a date with a day, a phone and an email are.
        const tied = c.type === "money" || c.type === "phone" || c.type === "email" || (c.type === "date" && c.d != null);
        return !(tied && f.owner && named.size && !named.has(f.owner));
      });
      if (usable.length) continue;
      fail(c.said, !same.length ? "is not in any tool result from this turn" : same.some(f => f.owner) ? "belongs to someone else in the results" : "is only the limit that was asked for, not an amount in the results");
    }
    for (const n of missingNames(rest, hay)) fail(n, "is a name that is not in any tool result from this turn");
  }
  return { ok: bad.length === 0, bad, why };
}

module.exports = { ground, claims, collect, missingNames, sentencesOf, wordValue };
