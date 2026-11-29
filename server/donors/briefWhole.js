// server/donors/briefWhole.js · ATLAS-13 item 2. A BRIEF IS WHOLE SENTENCES.
//
// The walk (27 Nov) read person briefs that ended on fragments: a
// conversation quoted to its 160th character with no end ("Call, Nov 3:
// "Talked about the boat program and her daughter's"), an About note with no
// full stop, a list reason "Each of them: today." The pieces were each
// checked somewhere (briefComplete.js drops a line that ends on a colon or a
// preposition) but nothing asked of every section: is this a sentence?
//
// sentenceProblem(line) is that question. A line is a sentence when it
//   · starts as a sentence does (a capital, a digit, a $ or an opening quote),
//   · names what it refers to (it does not open on a bare "It", "This", "They"…),
//   · has at least three words,
//   · closes every quote it opens,
//   · ends with a full stop, a question mark or an exclamation mark (a closing
//     quote or bracket may follow it), and
//   · does not end on a colon or a word that leads into more (briefComplete).
//
// wholeFacts (Atlas's brief, server/atlas/answers.js personAnswer) and
// wholeBrief (Brief me, server/donors/interactions.js) run it on every line.
// A line that fails is replaced by the template sentence for its section, the
// one Steward writes from the record with AI off; a section whose template
// fails too is left out. Nothing ships as a fragment.
"use strict";

const BC = require("./briefComplete");

const PRONOUN_START = /^(?:it|its|this|that|these|those|they|them|their|he|she|his|her|hers)\b/i;
const START = /^["“'‘($0-9A-Z]/;
const END = /[.!?](?:["”’')\]]+)?$/;
const norm = s => String(s == null ? "" : s).replace(/\s+/g, " ").trim();

// Why `line` is not a whole sentence, or null when it is.
function sentenceProblem(line) {
  const t = norm(line);
  if (!t) return "it is empty";
  if (!START.test(t)) return "it starts in the middle of a sentence";
  if (PRONOUN_START.test(t)) return `it opens on "${t.split(/\s+/)[0]}" without naming what it refers to`;
  if (t.split(/\s+/).length < 3) return "it is a fragment, not a sentence";
  const open = (t.match(/“/g) || []).length, close = (t.match(/”/g) || []).length, straight = (t.match(/"/g) || []).length;
  if (open !== close || straight % 2) return "it opens a quote and never closes it";
  if (BC.endsOnColon(t)) return "it ends on a colon with nothing after it";
  if (!END.test(t)) return "it does not end with a full stop";
  const why = BC.unfinishedWhy(t);
  return why ? `it ${why}` : null;
}
const isWhole = line => sentenceProblem(line) === null;

// A line that ends on its closing quote ("The note reads “Call after the gala”") is a whole
// sentence missing only its full stop: it is given one, never replaced.
const finish = line => { const t = norm(line); return /[”"]$/.test(t) && !/[.!?][”"]$/.test(t) ? `${t}.` : t; };

// Each sentence of a line that holds several (Atlas's opening: "X is a donor …. The last conversation …. Next: …").
// A quote is part of its sentence: "Meeting, Jun 11: “Coffee downtown. Asked about the mural.”" is one sentence, never
// split at the full stop inside the quote (atlas3-answers §4, CI on #589).
function sentencesOf(text) {
  const out = [];
  let depth = 0, straight = false, cur = "";
  for (const part of norm(text).split(/(\s+)/)) {
    cur += part;
    if (/^\s+$/.test(part)) continue;
    depth += (part.match(/“/g) || []).length - (part.match(/”/g) || []).length;
    if ((part.match(/"/g) || []).length % 2) straight = !straight;
    if (depth <= 0 && !straight && /[.!?](?:["”’')\]]+)?$/.test(part)) { out.push(cur.trim()); cur = ""; }
  }
  if (cur.trim()) out.push(cur.trim());
  // "Larkspur Supply Co., Inc. is an organization": a piece that doesn't start as a sentence belongs to the one before.
  return out.filter(Boolean).reduce((a, p) => { if (a.length && !/^["“'‘($0-9A-Z]/.test(p)) a[a.length - 1] += ` ${p}`; else a.push(p); return a; }, []);
}
const problemsIn = text => sentencesOf(text).map(s => ({ line: s, why: sentenceProblem(s) })).filter(x => x.why);

// Atlas's brief: each fact a whole sentence, or its template (`fact.fallback`), or left out.
// Returns { facts, replaced: [{ kind, line, why }] }.
function wholeFacts(facts) {
  const out = [], replaced = [];
  for (const f of facts || []) {
    const { fallback, ...f0 } = f;
    const fact = { ...f0, line: finish(f0.line) };
    const bad = problemsIn(fact.line);
    if (!bad.length) { out.push(fact); continue; }
    replaced.push({ kind: fact.kind, line: fact.line, why: bad[0].why });
    if (fallback && !problemsIn(fallback).length) out.push({ ...fact, line: fallback });
  }
  return { facts: out, replaced };
}
// A whole opening (several sentences), or `fallback`.
const wholeText = (text, fallback) => (problemsIn(text).length || !norm(text) ? fallback : text);

// Brief me: every section whole, or the template's section of the same key.
// `checked`: completeBrief's brief (AI words, checked). `template`: completeBrief(templateBrief(ctx)).
function wholeBrief(checked, template) {
  const tsec = new Map(((template && template.sections) || []).map(s => [s.key, s]));
  const dropped = [...((checked && checked.dropped) || [])];
  const fromTemplate = [];
  const done = sec => ({ ...sec, sentences: (sec.sentences || []).map(x => ({ ...x, text: finish(x.text) })) });
  const keepWhole = sec => { const d = done(sec); return { ...d, sentences: d.sentences.filter(x => isWhole(x.text)) }; };
  const sections = [];
  const seen = new Set();
  for (const sec0 of (checked && checked.sections) || []) {
    const sec = done(sec0);
    seen.add(sec.key);
    const bad = (sec.sentences || []).map(x => ({ text: x.text, why: sentenceProblem(x.text) })).filter(x => x.why);
    if (!bad.length && (sec.sentences || []).length) { sections.push(sec); continue; }
    for (const b of bad) dropped.push({ where: sec.key, text: b.text, why: b.why });
    const t = tsec.get(sec.key) && keepWhole(tsec.get(sec.key));
    if (t && t.sentences.length) { sections.push(t); fromTemplate.push(sec.key); }
  }
  // A section the checks emptied (every sentence dropped) comes back as the template's.
  const emptied = new Set(dropped.map(d => d.where).filter(k => k && !seen.has(k)));
  for (const key of emptied) {
    const t = tsec.get(key) && keepWhole(tsec.get(key));
    if (t && t.sentences.length) { sections.push(t); fromTemplate.push(key); }
  }
  // The headline is a title ("What Steward holds on Ada, for your visit"), not a sentence: completeBrief checks it.
  return { ...checked, sections, dropped, fromTemplate, sentenceCount: sections.reduce((n, x) => n + x.sentences.length, 0) };
}

// Every line a reader sees in a brief, each with its problem: the suite's check.
function briefFragments(lines) {
  return (lines || []).flatMap(l => problemsIn(l));
}

// ATLAS-13 item 2: a line kept to `max` characters is cut after its last whole sentence that fits, never mid-word
// (Atlas's activity log cut every line at 400 characters, so a long answer ended "Counted in fiscal years, one ro").
function cutWhole(text, max) {
  const t = String(text == null ? "" : text);
  if (t.length <= max) return t;
  const parts = sentencesOf(t);
  let out = "";
  for (const p of parts) { const next = out ? `${out} ${p}` : p; if (next.length > max) break; out = next; }
  return out || t.slice(0, max - 1).replace(/\s+\S*$/, "") + "…";
}

module.exports = { cutWhole, finish, sentenceProblem, isWhole, sentencesOf, problemsIn, wholeFacts, wholeText, wholeBrief, briefFragments };
