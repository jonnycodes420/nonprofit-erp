// GATE-1 items 2 and 3 · STEWARD'S SENTENCES, READ FROM docs/INVARIANTS.md.
//
// Pure functions over text, so the CI check (scripts/ci/invariants-check.js), its suite
// (tests/gate1.test.js) and /ops's "Invariant changes" (invariantRoutes.js, which reads the file
// from GitHub at a PR's base and head) all read one answer.
//
//   parseDoc(text)          → [{ id: "INV-3", n: 3, text, guards: ["tests/x.test.js"], retest: "Monday" }]
//   tonight(text, weekday)  → the sentences the fleet retests tonight (their Retest: night, HOW-WE-BUILD rule 7)
//   guardsIn(source)        → the INV ids a test's `// guards: INV-3, INV-7` header names
//   check({ doc, tests })   → the problems: a sentence with no guard, a guard naming a sentence
//                             that doesn't exist, a listed test that is missing or doesn't name
//                             the sentence back, a test naming one it isn't listed under
//   diffDocs(before, after) → the sentences changed, added and removed, old and new words
"use strict";

const HEAD_RE = /^###\s+(INV-(\d+))\s+·\s+(.+?)\s*$/;
const GUARDED_RE = /^Guarded by:\s*(.*)$/i;
const ID_RE = /^INV-\d+$/;
const RETEST_RE = /^Retest:\s*(\S+)\s*$/i;
const NIGHTS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function parseDoc(text) {
  const out = [];
  let cur = null;
  for (const raw of String(text || "").split(/\r?\n/)) {
    const h = HEAD_RE.exec(raw);
    if (h) { cur = { id: h[1], n: Number(h[2]), text: h[3], guards: [], retest: null }; out.push(cur); continue; }
    if (/^#{1,3}\s/.test(raw)) { cur = null; continue; }
    const g = cur && GUARDED_RE.exec(raw.trim());
    const r = cur && RETEST_RE.exec(raw.trim());
    if (r) cur.retest = r[1];
    if (g) cur.guards.push(...[...g[1].matchAll(/`([^`]+)`/g)].map(m => m[1].trim()).filter(Boolean));
  }
  return out;
}

// The header: one line, `// guards: INV-3, INV-7`, in the file's opening comment block.
function guardsIn(source) {
  const ids = [];
  for (const line of String(source || "").split(/\r?\n/).slice(0, 40)) {
    const m = /^\s*\/\/\s*guards:\s*(.+)$/i.exec(line);
    if (m) ids.push(...m[1].replace(/\([^)]*\)\s*$/, "").split(/[\s,;]+/).map(s => s.trim()).filter(Boolean));
  }
  return [...new Set(ids)];
}

// tests: { "tests/x.test.js": "<source>" } for every test file that could carry a header.
function check({ doc, tests }) {
  const problems = [];
  const sentences = parseDoc(doc);
  if (!sentences.length) return ["docs/INVARIANTS.md has no sentences (### INV-<n> · <sentence>)."];
  const ids = new Set();
  for (const s of sentences) {
    if (ids.has(s.id)) problems.push(`${s.id} appears twice in docs/INVARIANTS.md.`);
    ids.add(s.id);
    if (!NIGHTS.includes(s.retest)) problems.push(`${s.id} has no Retest: night (one of ${NIGHTS.join(", ")}), so the fleet's rotation never retests it.`);
  }
  const headers = new Map();
  for (const [file, src] of Object.entries(tests)) {
    const named = guardsIn(src);
    if (named.length) headers.set(file, named);
    for (const id of named) {
      if (!ID_RE.test(id)) problems.push(`${file} has a guards: header naming "${id}", which is not an INV id.`);
      else if (!ids.has(id)) problems.push(`${file} guards ${id}, which is not a sentence in docs/INVARIANTS.md.`);
    }
  }
  for (const s of sentences) {
    const byHeader = [...headers].filter(([, named]) => named.includes(s.id)).map(([f]) => f);
    if (!s.guards.length && !byHeader.length) { problems.push(`${s.id} has no guard: no test lists it, and it lists no test.`); continue; }
    for (const f of s.guards) {
      if (!(f in tests)) problems.push(`${s.id} lists ${f}, which does not exist.`);
      else if (!(headers.get(f) || []).includes(s.id)) problems.push(`${s.id} lists ${f}, but that file's guards: header does not name ${s.id}.`);
    }
    for (const f of byHeader) if (!s.guards.includes(f)) problems.push(`${f} says it guards ${s.id}, but docs/INVARIANTS.md does not list it under ${s.id}.`);
  }
  return problems;
}

// What a PR does to the list: the sentence's words before and after.
function diffDocs(beforeText, afterText) {
  const before = new Map(parseDoc(beforeText).map(s => [s.id, s]));
  const after = new Map(parseDoc(afterText).map(s => [s.id, s]));
  const rows = [];
  for (const [id, a] of after) {
    const b = before.get(id);
    if (!b) rows.push({ id, change: "added", old: null, new: a.text });
    else if (b.text !== a.text) rows.push({ id, change: "changed", old: b.text, new: a.text });
    else if (b.guards.join("|") !== a.guards.join("|")) rows.push({ id, change: "guards", old: b.guards.join(", "), new: a.guards.join(", ") });
  }
  for (const [id, b] of before) if (!after.has(id)) rows.push({ id, change: "removed", old: b.text, new: null });
  return rows.sort((x, y) => Number(x.id.slice(4)) - Number(y.id.slice(4)));
}

const tonight = (text, weekday) => parseDoc(text).filter(s => s.retest === weekday);

module.exports = { NIGHTS, parseDoc, guardsIn, check, diffDocs, tonight };
