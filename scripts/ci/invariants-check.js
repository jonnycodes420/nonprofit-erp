#!/usr/bin/env node
// GATE-1 items 2 and 5 · EVERY SENTENCE HAS A GUARD, AND EVERY FIXED FLEET ID HAS ITS TEST.
//
//   1. docs/INVARIANTS.md: each sentence (INV-<n>) is guarded by at least one test, the tests it
//      lists exist and name it back in a `// guards: INV-<n>` header, and no test names a
//      sentence that isn't there (server/admin/gate/invariants.js).
//   2. docs/fleet/ids.json: each fleet FAIL ID marked fixed has tests/fleet/<id>.test.js, which
//      quotes the fleet's words and inputs and names the same build; each file in tests/fleet/
//      is a fixed ID in the ledger (server/admin/gate/fleetLedger.js).
//
// Runs in CI's guards job and in tests/gate1.test.js, which plants each defect and sees it red.
// No server, no database. Exit 0 when clean, 1 with every problem listed.
//
// usage: node scripts/ci/invariants-check.js [--root <dir>]
"use strict";
const fs = require("fs");
const path = require("path");

const INV = require("../../server/admin/gate/invariants");
const LEDGER = require("../../server/admin/gate/fleetLedger");

const SKIP_DIRS = new Set(["node_modules", "fixtures", ".generated"]);

function testSources(root) {
  const out = {};
  const walk = rel => {
    for (const ent of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const r = path.posix.join(rel, ent.name);
      if (ent.isDirectory()) { if (!SKIP_DIRS.has(ent.name)) walk(r); }
      else if (ent.name.endsWith(".js")) out[r] = fs.readFileSync(path.join(root, r), "utf8");
    }
  };
  walk("tests");
  return out;
}

function run(root) {
  const read = rel => { try { return fs.readFileSync(path.join(root, rel), "utf8"); } catch { return null; } };
  const doc = read("docs/INVARIANTS.md");
  const tests = testSources(root);
  const invariants = doc == null ? ["docs/INVARIANTS.md does not exist."] : INV.check({ doc, tests });

  let ledger = null, ledgerProblems = [];
  const raw = read("docs/fleet/ids.json");
  if (raw == null) ledgerProblems = ["docs/fleet/ids.json does not exist."];
  else {
    try { ledger = JSON.parse(raw); } catch (e) { ledgerProblems = [`docs/fleet/ids.json is not JSON: ${e.message}`]; }
    if (ledger) {
      const files = {};
      for (const [rel, src] of Object.entries(tests)) {
        const m = /^tests\/fleet\/([^/]+\.test\.js)$/.exec(rel);
        if (m) files[m[1]] = src;
      }
      ledgerProblems = LEDGER.check(ledger, files);
    }
  }
  return { sentences: doc ? INV.parseDoc(doc).length : 0, invariants, ledger: ledgerProblems, counts: LEDGER.counts(ledger) };
}

if (require.main === module) {
  const i = process.argv.indexOf("--root");
  const root = i > 0 ? path.resolve(process.argv[i + 1]) : path.join(__dirname, "..", "..");
  const r = run(root);
  const all = [...r.invariants, ...r.ledger];
  for (const p of all) console.log(`FAIL  ${p}`);
  const c = r.counts;
  console.log(`\n${r.sentences} sentences in docs/INVARIANTS.md; fleet ledger: ${c.fixed} fixed with a test, ${c.unreachable} unreachable, ${c.untested} fixed before tests, ${c.wontfix} not a defect, ${c.open} open, ${c.unknown} unknown.`);
  console.log(all.length ? `invariants-check: ${all.length} problem(s).` : "invariants-check: every sentence is guarded and every fixed fleet ID has its test.");
  process.exit(all.length ? 1 : 0);
}

module.exports = { run, testSources };
