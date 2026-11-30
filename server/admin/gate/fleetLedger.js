// GATE-1 item 5 · EVERY FLEET FAIL ID, AND WHAT BECAME OF IT: docs/fleet/ids.json.
//
// The ledger is one entry per fleet FAIL ID (W-1128-Finance-03):
//   { id, status, build, test, words, why }
//   status  "fixed"       a build fixed it: `build` names it, and tests/fleet/<id>.test.js holds it
//           "unreachable" a build fixed it, but no test can reach it (`why`: needs Calendly,
//                         Harborlight only, a real bank…); `build` names the fix
//           "untested"    a build fixed it before fleet IDs became tests (GUARD-1, 29 Nov) and no test was
//                         backfilled; `build` and `why` say so. Only IDs from before the ledger may be
//                         untested (W-1101 to W-1128): from GATE-1 on, a fixed ID has its test or is unreachable
//           "wontfix"     not a code defect, or not Steward's to fix; `why` says which
//           "open"        not fixed yet
//           "unknown"     the repo does not record what became of it (before GATE-1 kept a ledger)
//   test    "tests/fleet/<id>.test.js" when fixed
//   words   the fleet's own words, when a brief or report quoted them
//
// check() is what CI holds it to (tests/gate1.test.js, scripts/ci/invariants-check.js):
//   · an ID marked fixed has its test file, and that file names the same build (`// fixed by:`),
//     quotes the fleet (`// fleet: "…"`) and its inputs (`// inputs: …`);
//   · an unreachable ID says why;
//   · every file in tests/fleet/ is an ID in the ledger, marked fixed.
"use strict";

const STATUSES = ["fixed", "unreachable", "untested", "wontfix", "open", "unknown"];
// The IDs the fleet reported before GATE-1 kept this ledger (1 to 28 Nov 2026), the only ones that may be untested.
const BEFORE_LEDGER = /^W-11(0[1-9]|1\d|2[0-8])-/;
const ID_RE = /^W-\d{4}-[A-Z][A-Za-z]+-[A-Z]?\d+[a-z]?$/;

// files: { "W-1128-Finance-01.test.js": "<source>" }, the tests/fleet/ folder.
function check(ledger, files) {
  const problems = [];
  if (!ledger || !Array.isArray(ledger.ids)) return ["docs/fleet/ids.json needs an ids[] list."];
  const seen = new Map();
  for (const e of ledger.ids) {
    const id = e && e.id;
    if (!id || !ID_RE.test(id)) { problems.push(`"${id}" in docs/fleet/ids.json is not a fleet ID (W-<MMDD>-<Area>-<n>).`); continue; }
    if (seen.has(id)) problems.push(`${id} is in docs/fleet/ids.json twice.`);
    seen.set(id, e);
    if (!STATUSES.includes(e.status)) { problems.push(`${id}: status "${e.status}" is not one of ${STATUSES.join(", ")}.`); continue; }
    if (e.status === "fixed") {
      const file = `${id}.test.js`;
      if (e.test !== `tests/fleet/${file}`) problems.push(`${id} is marked fixed, so its test is tests/fleet/${file} (the ledger says ${JSON.stringify(e.test || null)}).`);
      if (!e.build) problems.push(`${id} is marked fixed but names no build.`);
      const src = files[file];
      if (src == null) { problems.push(`${id} is marked fixed but has no test: tests/fleet/${file} does not exist.`); continue; }
      const by = /^\/\/ fixed by: ([A-Z][A-Z0-9-]+)/m.exec(src);
      if (!by) problems.push(`tests/fleet/${file} does not name the build that fixed it (// fixed by: <BRIEF>).`);
      else if (e.build && by[1] !== e.build) problems.push(`${id}: the ledger says ${e.build} fixed it, its test says ${by[1]}.`);
      if (!/^\/\/ fleet: .{12,}/m.test(src)) problems.push(`tests/fleet/${file} does not quote the fleet's words (// fleet: "…").`);
      if (!/^\/\/ inputs: .{8,}/m.test(src)) problems.push(`tests/fleet/${file} does not quote the fleet's inputs (// inputs: the file, the clicks or the Atlas prompt).`);
    }
    if (e.status === "untested") {
      if (!BEFORE_LEDGER.test(id)) problems.push(`${id} is marked untested, but only an ID from before the ledger (W-1101 to W-1128) may be: a fixed ID has its test in tests/fleet/, or is unreachable with why.`);
      if (!e.build || !e.why) problems.push(`${id} is marked untested but does not name the build that fixed it and why it has no test.`);
    }
    if (e.status === "wontfix" && (!e.why || String(e.why).trim().length < 8)) problems.push(`${id} is marked wontfix but does not say why.`);
    if (e.status === "unreachable") {
      if (!e.why || String(e.why).trim().length < 8) problems.push(`${id} is marked unreachable but does not say why no test can reach it.`);
      if (!e.build) problems.push(`${id} is marked unreachable but names no build that fixed it.`);
    }
  }
  for (const file of Object.keys(files)) {
    const id = file.replace(/\.test\.js$/, "");
    const e = seen.get(id);
    if (!e) problems.push(`tests/fleet/${file} is not in docs/fleet/ids.json.`);
    else if (e.status !== "fixed") problems.push(`tests/fleet/${file} exists, but docs/fleet/ids.json marks ${id} "${e.status}", not fixed.`);
  }
  return problems;
}

function counts(ledger) {
  const c = Object.fromEntries(STATUSES.map(s => [s, 0]));
  for (const e of (ledger && ledger.ids) || []) if (c[e.status] != null) c[e.status]++;
  return c;
}

module.exports = { STATUSES, ID_RE, BEFORE_LEDGER, check, counts };
