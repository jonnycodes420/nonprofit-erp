// GATE-1 item 4 · A BUILD IS DONE WHEN THE FLEET VERIFIES IT LIVE.
//
// Every check in docs/fleet/<BRIEF>.md carries an ID, <BRIEF>-F1, <BRIEF>-F2, …, written at the
// start of its line ("- **GATE-1-F1** · Open /ops …"). The fleet's walk reports, imported on /ops
// (ops_imports, the "Import a walk report" card), give each ID a verdict on a line of its own
// ("| GATE-1-F1 | PASS | … |", "- GATE-1-F2 FAIL: …").
//
// From 30 Nov the verdict can come at any hour, not only from the nightly walk: Jarvis tests each
// build as soon as it lands on staging and issues one GATE-1 verdict for the build, PASS, PARTLY or
// FAIL, on a line that says "verdict" ("GATE-1 verdict: PARTLY — F3 still fails"). Uploaded on
// /ops like any report, it shows against the build at once. Pure functions, so /ops
// (shipRoutes.js, fleetVerdictRoutes.js) and the suite read one answer:
//
//   checksIn(md, brief)        → [{ id, n, text }] the build's checks, in order
//   verdictsIn(reports)        → Map id → { verdict, date, words }: the latest report's word wins
//   buildVerdictsIn(reports)   → Map brief → { verdict, date, words }: the build's own verdict
//   stateOf(checks, verdicts, buildVerdict)
//        → { checks: [{ id, text, state }], state, done, unverified, verdict }
//        a check is "verified" (PASS), "partly" (PARTLY), "failed" (FAIL) or "not walked yet",
//        from its own latest line; the build's verdict fills a check with no line of its own, and a
//        PARTLY or FAIL for the build, newer than every check's line, holds the build back too.
//        A build is done only when every check is verified. A build with no IDs is done only on its
//        own PASS verdict; with no verdict either, it is not done (nothing the fleet can verify).
"use strict";

const escapeRe = s => String(s).replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");
const CHECK_ID = brief => new RegExp(`(?:^|[^A-Za-z0-9-])(${escapeRe(brief)}-F(\\d+))\\b`);
const ANY_ID = /\b([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-F(\d+))\b/g;
const VERDICT = /\b(PASS|PARTLY|FAIL|SKIP)(?:ED|PED)?\b/;
const BUILD_VERDICT = /\b([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-\d+[A-Z]?)\b(?!-F\d)[^|\n]*?\bverdict\b[^A-Za-z]*?(?:is\s+)?\b(PASS|PARTLY|FAIL)\b/i;
const clean = s => String(s).replace(/[*_`]/g, "").replace(/\s+/g, " ").trim();

function checksIn(md, brief) {
  const re = CHECK_ID(brief);
  const seen = new Set(), out = [];
  for (const raw of String(md || "").split(/\r?\n/)) {
    const line = clean(raw);
    const m = re.exec(line);
    // An ID counts where it opens its line (a list item or a table's first cell), not where a
    // sentence mentions another check in passing.
    if (!m || line.replace(/^[-*+>|\d.)\s]+/, "").indexOf(m[1]) !== 0 || seen.has(m[1])) continue;
    seen.add(m[1]);
    out.push({ id: m[1], n: Number(m[2]), text: line.replace(/^[-*+>|\d.)\s]+/, "").slice(m[1].length).replace(/^[\s:·—–|-]+/, "").replace(/\s*\|\s*$/, "") });
  }
  return out.sort((a, b) => a.n - b.n);
}

// reports: [{ body, report_date, seq }] (ops_imports rows, any shape). Later date, then later
// upload, wins; inside one report a later line wins (a re-check in the same walk).
function verdictsIn(reports) {
  const out = new Map();
  const ordered = [...(reports || [])].sort((a, b) => String(a.report_date).localeCompare(String(b.report_date)) || (Number(a.seq) || 0) - (Number(b.seq) || 0));
  for (const r of ordered) {
    for (const raw of String(r.body || "").split(/\r?\n/)) {
      const line = clean(raw);
      const v = VERDICT.exec(line);
      if (!v) continue;
      for (const m of line.matchAll(ANY_ID)) {
        const words = line.replace(m[1], "").replace(VERDICT, "").replace(/^[\s|:·—–-]+|[\s|:·—–-]+$/g, "").replace(/\s*\|\s*/g, " · ");
        out.set(m[1], { verdict: v[1], date: r.report_date || null, seq: Number(r.seq) || 0, words: words.slice(0, 300) });
      }
    }
  }
  return out;
}

// A build's own verdict: "GATE-1 verdict: PARTLY — …", "| GATE-1 | verdict | PASS |". Later wins.
function buildVerdictsIn(reports) {
  const out = new Map();
  const ordered = [...(reports || [])].sort((a, b) => String(a.report_date).localeCompare(String(b.report_date)) || (Number(a.seq) || 0) - (Number(b.seq) || 0));
  for (const r of ordered) {
    for (const raw of String(r.body || "").split(/\r?\n/)) {
      const line = clean(raw.replace(/\|/g, " "));
      const m = BUILD_VERDICT.exec(line);
      if (!m) continue;
      const words = line.slice(m.index + m[0].length).replace(/^[\s:·—–-]+/, "");
      out.set(m[1].toUpperCase(), { verdict: m[2].toUpperCase(), date: r.report_date || null, seq: Number(r.seq) || 0, words: words.slice(0, 300) });
    }
  }
  return out;
}

const STATE = { PASS: "verified", PARTLY: "partly", FAIL: "failed" };
const later = (a, b) => String(a.date || "").localeCompare(String(b.date || "")) || (a.seq || 0) - (b.seq || 0);
function stateOf(checks, verdicts, buildVerdict = null) {
  // A build whose fleet file has no IDs has only its own verdict to go by.
  if (!(checks || []).length && buildVerdict) {
    const st = STATE[buildVerdict.verdict] || "not walked yet";
    return { checks: [], state: st, done: st === "verified", verdict: buildVerdict, unverified: st === "verified" ? [] : [{ id: null, state: st, text: buildVerdict.words || "" }] };
  }
  // A check's own line is the more exact word and always wins; the build's verdict fills the checks
  // that have no line of their own.
  const rows = (checks || []).map(c => {
    const own = verdicts.get(c.id);
    const v = own || buildVerdict;
    return { id: c.id, text: c.text, state: (v && STATE[v.verdict]) || "not walked yet", date: v ? v.date : null, words: v ? v.words : null, by: v ? (v === own ? "check" : "build") : null };
  });
  const unverified = rows.filter(r => r.state !== "verified");
  // A PARTLY or FAIL for the whole build, newer than every check's own line, holds the build back too.
  const owns = (checks || []).map(c => verdicts.get(c.id)).filter(Boolean);
  const heldByBuild = !!buildVerdict && buildVerdict.verdict !== "PASS" && owns.every(o => later(buildVerdict, o) > 0);
  const state = !rows.length ? "no checks" : rows.some(r => r.state === "failed") || (heldByBuild && buildVerdict.verdict === "FAIL") ? "failed"
    : rows.some(r => r.state === "partly") || heldByBuild ? "partly" : unverified.length ? "not walked yet" : "verified";
  return { checks: rows, state, done: rows.length > 0 && !unverified.length && !heldByBuild, verdict: buildVerdict || null,
    unverified: unverified.map(r => ({ id: r.id, state: r.state, text: r.text }))
      .concat(heldByBuild && !unverified.length ? [{ id: null, state: STATE[buildVerdict.verdict], text: `The build's verdict is ${buildVerdict.verdict}${buildVerdict.words ? `: ${buildVerdict.words}` : "."}` }] : []) };
}

module.exports = { checksIn, verdictsIn, buildVerdictsIn, stateOf };
