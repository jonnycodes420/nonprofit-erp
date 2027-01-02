// shared/sheetRead/oneEmail.js · FIX-152. TWO NAMES AT ONE EMAIL: ONE PERSON, OR TWO?
//
// Couples share an address. Every import used to take the first person with a row's email and never look at the name, so Dmitri's
// row became Cora's: his gift, his "do not contact" and his phone on her record, and no Dmitri. A wrong join can't be taken apart, a
// wrong split is one merge in Data health, so when in doubt it's two. This is the one place that decides, for the everyday reader
// (./plan.js), the people already in Steward and in the Trash (server/imports/sameEmail.js), and the workbook screen.
//   "same"       a nickname, an initial, "Lane, Cora", a joined surname, a one-letter slip, a couple's or a family's form
//   "ask"        close: one person unless she says two (another surname, "Mrs." or "Jr." on one side, two middle initials)
//   "different"  anything else: two people
// A name is text, or { name, title, middle, suffix } when the title, middle name or suffix sits in a column of its own. A title in a
// column on one side only contradicts nothing (FIX-144's rule); one written in the name counts.
// Pure: no database.
import { isNickname, editDistance, hisAndHers } from "../nearNames.js";
import { isOrgName } from "./names.js";
import { fold, titleOf } from "./deaths.js";

const TITLES = new Set(["mr", "mrs", "ms", "miss", "mx", "dr", "prof", "rev", "revd", "fr", "sr", "hon", "rabbi", "pastor"]), SHE = ["mrs", "ms", "miss"];
const GEN = { jr: "jr", sr: "sr", junior: "jr", senior: "sr", ii: "ii", "2nd": "ii", iii: "iii", "3rd": "iii", iv: "iv", "4th": "iv" };
const LETTERS_AFTER = /[\s,]+(?:md|phd|esq|cpa|rn|dds|dvm|jd|edd)$/i, LEGAL = /\b(?:inc|incorporated|llc|ltd|limited|co|corp|corporation|company|lp|llp|pllc|the)\b/g;
// "Unknown" and "-" name nobody: such a row goes where it always did
const PLACEHOLDER = /^(?:\S+@\S+|[-?.\s]+|n\/?a|none|unknown|no name|anon|anonymous)$/i;
const AND_FAMILY = /\s*(?:\band|[&+])\s+family$/i;   // "John Shore and family" is John Shore
const JOIN = /\s*[&+/]\s*|\s+(?:and|or)\s+/i, FAMILY = /^(?:the\s+)?(.+?)\s+(?:family|household)$/, words = t => t.split(" ").filter(Boolean);
const text = x => String((x && typeof x === "object" ? x.name : x) || "").replace(/\s+/g, " ").trim();
const col = (x, k) => String((x && typeof x === "object" && x[k]) || "").trim();
const bare = t => fold(t).toLowerCase().replace(/\./g, "").replace(/\s+/g, " ").trim();

// "Lane, Cora" is Cora Lane; "Cora Lane, Jr." and "Cora Lane, MD" are not "Last, First"; "Tom Shore, Mary Shore" is two people
function inOrder(raw) {
  let s = bare(raw).replace(LETTERS_AFTER, "").replace(AND_FAMILY, ""), gen = "";
  const g = s.match(/^(.*?)[\s,]+(jr|sr|junior|senior|ii|iii|iv|2nd|3rd|4th)$/); if (g) { s = g[1]; gen = GEN[g[2]]; }
  const c = s.match(/^([^,]+),\s*([^,]+)$/);
  if (c) { const [a, b] = [words(c[1]), words(c[2])]; s = a.length > 1 && b.length > 1 && a.at(-1) === b.at(-1) ? `${c[1]} and ${c[2]}` : `${c[2]} ${c[1]}`; }
  return { s: s.replace(/,/g, " ").replace(/\s+/g, " ").trim(), gen };
}
function person(s, gen, x, other) {
  let w = words(s.replace(/[^\p{L}\p{N} ]/gu, "")); const titles = new Set();
  while (w.length > 1 && TITLES.has(w[0])) titles.add(w.shift());
  while (w.length > 1 && GEN[w.at(-1)]) gen = GEN[w.pop()];
  // a title in a column counts only when the other side has one too
  const t = titleOf(col(x, "title")); if (t && !titles.size && (titleOf(col(other, "title")) || titleOf(text(other)))) titles.add(bare(t));
  const mid = w.slice(1, -1).join(" ") || bare(col(x, "middle"));
  if (w.length > 2) w = w.filter((p, i) => !(p.length === 1 && i > 0 && i < w.length - 1));
  return { w, titles, gen: gen || GEN[bare(col(x, "suffix"))] || "", mid, first: w.length > 1 ? w[0] : "", last: w.at(-1) || "", key: w.join(" ") };
}
// a couple's or a family's form: { last, firsts }, or null for one person
function couple(s) {
  const f = s.match(FAMILY) || (/^the\s+\S+s$/.test(s) && [s, s.slice(4)]);
  if (f) return { last: words(f[1]).at(-1), firsts: [], plural: !/family|household/.test(s) };
  if (!JOIN.test(s)) return null;
  const bits = s.split(JOIN).map(b => person(b, "", null, null)).filter(b => b.w.length), end = bits.at(-1), last = end && (end.w.length > 1 || end.titles.size) ? end.last : "";
  return { last, firsts: bits.map(b => (b.w.length > 1 ? { first: b.first, last: b.last } : TITLES.has(b.w[0]) || (last && b === end) ? null : { first: b.w[0], last })).filter(Boolean) };
}
const firstFits = (a, b) => a === b || isNickname(a, b) || (a.length === 1 || b.length === 1) && a[0] === b[0];
const lastFits = (c, l) => !c.last || c.last === l || (!!c.plural && (l + "s" === c.last || l + "es" === c.last));
function inCouple(c, p) {
  if (!p.first) return (!c.firsts.length && lastFits(c, p.last)) || c.last === p.last || c.firsts.some(f => firstFits(f.first, p.last));
  return c.firsts.length ? c.firsts.some(f => (!f.last || f.last === p.last) && firstFits(f.first, p.first)) : lastFits(c, p.last);
}
// one letter wrong, missing, extra, or two swapped
function slip(a, b) {
  if (editDistance(a, b) <= 1) return true;
  if (a.length !== b.length) return false;
  const i = [...a].findIndex((ch, k) => ch !== b[k]);
  return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
}

export const namesNobody = x => !text(x) || PLACEHOLDER.test(text(x));
export function atOneEmail(a, b) {
  const x = inOrder(text(a)), y = inOrder(text(b)), ca = couple(x.s), cb = couple(y.s), A = person(x.s, x.gen, a, b), B = person(y.s, y.gen, b, a);
  const isOrg = z => isOrgName(text(z).replace(AND_FAMILY, "")), oa = !ca && isOrg(a), ob = !cb && isOrg(b);
  if (oa !== ob) { const [p, q] = [x.s, y.s].map(t => t.replace(LEGAL, " ").replace(/\s+/g, " ").trim()); return p === q && words(p).length === 1 ? "same" : "different"; }   // Acme, Acme Inc
  if (oa) { const [s, l] = [x.s, y.s].map(t => words(t.replace(LEGAL, " "))).sort((p, q) => p.length - q.length); if (s.length && s.every(w => l.includes(w))) return "same"; }
  const one = people(ca, cb, A, B);
  return oa && one !== "same" ? "different" : one;
}
function people(ca, cb, A, B) {
  if (ca && cb) return (!ca.last || !cb.last || lastFits(ca, cb.last) || lastFits(cb, ca.last)) && (!ca.firsts.length || !cb.firsts.length || ca.firsts.some(f => cb.firsts.some(g => firstFits(f.first, g.first)))) ? "same" : "different";
  if (ca || cb) return inCouple(ca || cb, ca ? B : A) ? "same" : "different";
  const he = p => p.titles.has("mr"), she = p => SHE.some(t => p.titles.has(t)), wife = (p, q) => p.titles.has("mrs") && !she(q);
  if ((A.gen && B.gen && A.gen !== B.gen) || (he(A) && she(B)) || (she(A) && he(B))) return "different";
  if (hisAndHers(A.first, B.first)) return "different";   // FIX-307
  const same = A.gen !== B.gen || (A.mid && B.mid && A.mid !== B.mid && (A.mid[0] !== B.mid[0] || (A.mid.length > 1 && B.mid.length > 1))) || wife(A, B) || wife(B, A) ? "ask" : "same";
  if (A.key === B.key || (A.w.length > 1 && B.w.length > 1 && A.last === B.last && A.key.replace(/ /g, "") === B.key.replace(/ /g, ""))) return same;   // Ann-Marie, Annmarie
  if (A.w.length === 1 || B.w.length === 1) {   // one word: "Cora" fits Cora Lane, and so does "Lane"
    const [o, l] = A.w.length === 1 ? [A.w[0], B] : [B.w[0], A];
    if (l.w.includes(o) || isNickname(o, l.w[0])) return same;
    return l.w.length === 1 && o.length > 3 && slip(o, l.w[0]) ? "ask" : "different";
  }
  if (A.first === B.last && A.last === B.first) return same;
  const first = firstFits(A.first, B.first), lastIn = A.last === B.last || A.w.slice(1).includes(B.last) || B.w.slice(1).includes(A.last);
  if (first && lastIn) return same;
  if (first && A.first.length > 1 && B.first.length > 1) return A.last.length > 2 && B.last.length > 2 && slip(A.last, B.last) ? same : "ask";
  if (A.last !== B.last) return "different";
  if (A.w.slice(0, -1).includes(B.first) || B.w.slice(0, -1).includes(A.first)) return "ask";   // Mary Beth, Beth
  const [short, long] = [A.first, B.first].sort((p, q) => p.length - q.length);
  if (short.length === 3 && long.length === 4 && long.startsWith(short)) return "ask";   // Ann, Anne. Two three-letter names a letter apart are Jan and Jon
  return short.length > 3 && A.first[0] === B.first[0] && slip(A.first, B.first) ? "ask" : "different";
}

// The very same name, its title and suffix included
const exact = (a, b) => { const x = bare(text(a)); return x === bare(text(b)) && ((typeof a === "string" && typeof b === "string") || atOneEmail(a, b) === "same"); };
// an initial, one word or a family's form fits many: it never outweighs a whole name that doesn't fit
const weak = x => { const { s } = inOrder(text(x)), p = person(s, "", null, null); return !!couple(s) || p.w.length < 2 || p.first.length === 1; };
// "Pat and Sam Shore" says who the two are, so a whole name of either of them doesn't outweigh it
const saysWho = x => { const c = couple(inOrder(text(x)).s); return !!c && c.firsts.length > 0; };
const isCouple = x => !!couple(inOrder(text(x)).s);
const best = v => ["same", "ask"].find(k => v.includes(k)) || "different";
// Which of these people a row at their email names. `list`: [{ names: [...], ... }] in the order they were added, a person's own name
// first and the names merged into them after it: a merged name counts only when nobody there has that name themselves. `is` is "nobody" when
// the row has no name and more than one person is there.
export function whoAtEmail(list, name) {
  if (!list.length) return { is: "different", who: null };
  if (namesNobody(name)) return list.length === 1 || text(name) ? { is: "same", who: list[0] } : { is: "nobody", who: null };
  const hit = list.find(p => exact(p.names[0], name)) || list.find(p => p.names.some(n => exact(n, name)));
  if (hit) return { is: "same", who: hit };
  const said = list.map(p => { const whole = p.names.some(n => !weak(n)); return [best((whole ? p.names.filter(n => !weak(n) || saysWho(n)) : p.names).map(n => (namesNobody(n) ? "same" : atOneEmail(n, name)))), p]; });
  let same = said.filter(x => x[0] === "same").map(x => x[1]);
  const own = same.filter(p => !weak(p.names[0]) && !namesNobody(p.names[0]) && atOneEmail(p.names[0], name) === "same");
  if (own.length === 1 && !isCouple(name)) same = own;
  if (same.length === 1 || (same.length && isCouple(name))) return { is: "same", who: same[0] };
  const who = same[0] || (said.find(x => x[0] === "ask") || [])[1] || null;   // "C. Lane" fits Cora and Carl: she says which
  return who ? { is: "ask", who } : { is: "different", who: null };
}
// Several rows' people against the records at their email, a record for one of them only: the surest first. -> one answer a row
export function placeAtEmail(rows, here, taken = new Set()) {
  const left = new Set(here.filter(p => !taken.has(p))), out = rows.map(() => null);
  const go = (ok, take = who => left.delete(who)) => rows.forEach((names, i) => { if (out[i]) return; const v = ok([...left], names); if (v) { out[i] = v; if (!namesNobody(names[0])) take(v.who); } });
  // everybody's own name first. A record somebody else was merged into is both of them: each of its names, once
  const used = new Map();
  for (const mine of [true, false]) go((l, names) => { for (const who of l) { const n = who.names.findIndex((x, k) => (k === 0) === mine && !(used.get(who) || []).includes(k) && names.some(m => exact(x, m))); if (n >= 0) { used.set(who, [...(used.get(who) || []), n]); return { is: "same", who }; } } return null; }, () => {});
  for (const who of used.keys()) left.delete(who);
  for (const is of ["same", "ask"]) go((l, names) => { const v = whoAtEmail(namesNobody(names[0]) ? here : l, names[0]); return v.who && v.is === is && v; });
  return out.map((v, i) => v || (whoAtEmail(here, rows[i][0]).is === "nobody" ? { is: "nobody", who: null } : { is: "different", who: null }));
}

// How a sentence names these people: as the file wrote them, with a column's title or suffix only where the names are the same without it
export function asWritten(list) {
  const plain = list.map(text), n = new Map(); for (const p of plain) n.set(p.toLowerCase(), (n.get(p.toLowerCase()) || 0) + 1);
  return list.map((x, i) => (n.get(plain[i].toLowerCase()) < 2 ? plain[i] : [titleOf(plain[i]) ? "" : titleOf(col(x, "title")), plain[i], col(x, "suffix")].filter(Boolean).join(" ")));
}

// Which record at the email a row certainly names -> { rec, name (its place among the record's names), exact }, or null. A record's own
// name (its first) comes before a name merged into another one. A couple's row is on the first record it fits, whatever row comes first.
function certainly(recs, row) {
  if (!recs || namesNobody(row)) return null;
  const at = (ok, own) => recs.map(rec => ({ rec, name: rec.findIndex((n, k) => (!own || k === 0) && ok(n)) })).filter(x => x.name >= 0);
  const the = at(n => exact(n, row), true)[0] || at(n => exact(n, row))[0], fit = n => !namesNobody(n) && atOneEmail(n, row) === "same";
  if (the) return { ...the, exact: true };
  if (isCouple(row)) { const one = at(n => !weak(n) && fit(n))[0] || at(fit)[0]; return one ? { ...one, exact: false } : null; }
  if (weak(row)) return null;
  const own = at(n => !weak(n) && fit(n), true), fits = own.length ? own : at(n => !weak(n) && fit(n));
  return fits.length === 1 ? { ...fits[0], exact: false } : null;
}
// Somebody whose record is known, for a row that names no record for certain: a couple's row on it says who the record is, not who else is on it
const onRecord = p => (p.sure.length && p.names.some(isCouple) ? { names: [...p.sure[0].rec, ...p.names.filter(n => !isCouple(n))], who: p } : { names: p.names, who: p });
// The people at each email of one file, as its rows are read. `answers`: hers for the close names, by the pair's key. `here`: the
// names of each record already in Steward at each email. Two rows naming two different records are two people however close the names
// are, with nothing to ask, and two names of one record (somebody she merged) are one person.
export function emailsOfFile(answers = {}, here = new Map()) {
  const at = new Map(), asks = [], keys = new Set();
  return {
    asks, has: email => at.has(email), names: email => asWritten((at.get(email) || []).map(p => p.names[0])),
    // every name a person has at their email, whole names before an initial or a couple's form
    namesOf(email, key) { const p = (at.get(email) || []).find(x => x.key === key), l = p ? p.names : []; return [...l.filter(n => !weak(n)), ...l.filter(weak)]; },
    isAt: (email, key) => (at.get(email) || []).some(p => p.key === key),
    // the first person at an email is its key, as ever; the next has their name in it too
    newKey(email, nameKey) { if (!at.has(email)) return email; let k = `${email}|${nameKey}`; for (let n = 2; keys.has(k); n++) k = `${email}|${nameKey}#${n}`; return k; },
    asked(q) { if (!asks.some(x => x.key === q.key)) asks.push(q); },
    // -> { key } the person this row is, with { ask } when the names are only close · {} somebody not at this email
    find(email, row) {
      let list = at.get(email) || [];
      const sure = list.length ? certainly(here.get(email), row) : null;
      if (sure) {
        const own = list.find(p => p.sure.some(x => x.rec === sure.rec && (x.name !== sure.name || (x.exact && sure.exact))));
        if (own) return { key: own.key };
        if (isCouple(row)) { const on = list.find(p => p.sure.some(x => x.rec === sure.rec)); return on ? { key: on.key } : {}; }
        list = list.filter(p => !p.sure.length || p.sure.some(x => x.rec === sure.rec));
      }
      const said = whoAtEmail(list.map(onRecord), row), w = { is: said.is, who: said.who && said.who.who };
      if (w.is !== "ask") return w.is === "same" ? { key: w.who.key } : {};
      const [a, b] = asWritten([w.who.names[0], row]), key = `${email}|${a.toLowerCase()}|${b.toLowerCase()}`, hers = answers[key];
      const first = w.who.names[0], where = r => `${first.sheet === row.sheet ? "" : r.sheet + " "}row ${r.line}`;
      const ask = { key, a, b, aLine: first.line, bLine: row.line, email, answer: hers === "different" ? "different" : "same", chosen: hers === "same" || hers === "different",
        text: `${a} (${where(first)}) and ${b} (${where(row)})`, sentence: email };
      return hers === "different" ? { ask } : { key: w.who.key, ask };
    },
    add(email, key, row) {
      if (!at.has(email)) at.set(email, []);
      const list = at.get(email); let p = list.find(x => x.key === key);
      if (!p) { list.push(p = { key, names: [], sure: [] }); keys.add(key); }
      const sure = certainly(here.get(email), row); if (sure && (!p.sure.length || p.sure[0].rec === sure.rec)) p.sure.push(sure);
      if (!p.names.length || (!namesNobody(row) && !p.names.some(n => exact(n, row)))) p.names.push(row);
      if (p.names.length > 1 && namesNobody(p.names[0])) p.names.shift();
    },
  };
}
export function sameEmailQuestion(asks) {
  return { id: "sameEmail", kind: "sameEmail", optional: true, defaulted: true, default: "same", count: asks.length,
    text: asks.length === 1 ? `Are ${asks[0].a} and ${asks[0].b} the same person?` : `${asks.length.toLocaleString("en-US")} pairs of names share an email. Same people?`,
    hint: "They share an email and their names are close. Steward reads them as one person unless you say Two people.",
    pairs: asks, options: [{ key: "same", label: "Same person" }, { key: "different", label: "Two people" }] };
}
