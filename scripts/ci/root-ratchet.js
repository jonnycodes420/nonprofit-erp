#!/usr/bin/env node
// scripts/ci/root-ratchet.js · HOUSE-1 item 2. THE ROOT STOPS GROWING.
//
// New code goes in server/<domain>/, shared/ or client/, never the repo root
// (docs/architecture/ARCHITECTURE.md, "Where the rest goes"). A loose .js at
// the root is how a new build guesses where code lives, and a guess is how one
// fact ends up computed twice.
//
// docs/architecture/baseline/root-js.json holds:
//   allow  the files that stay at the root on purpose, each with its reason
//   files  the root .js files still waiting to move; this list only shrinks
// It fails when:
//   - a tracked .js at the root is in neither list (a new root file);
//   - a file in `files` is gone (the baseline must shrink with it: --update);
// --update rewrites `files` to what is there, and refuses to add a name.
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..", "..");
const BASELINE = path.join(ROOT, "docs", "architecture", "baseline", "root-js.json");
const base = JSON.parse(fs.readFileSync(BASELINE, "utf8"));
const allow = new Set(Object.keys(base.allow || {}));
const listed = new Set(base.files || []);
const here = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" }).split("\n")
  .filter(f => /^[^/]+\.(js|cjs|mjs)$/.test(f) && fs.existsSync(path.join(ROOT, f))).sort();

const added = here.filter(f => !allow.has(f) && !listed.has(f));
const gone = [...listed].filter(f => !here.includes(f));
const waiting = here.filter(f => listed.has(f));

if (process.argv.includes("--update")) {
  if (added.length) {
    console.error(`root-ratchet: REFUSED. --update never adds a root file: ${added.join(", ")}. Put it in server/<domain>/, shared/ or client/.`);
    process.exit(1);
  }
  base.files = waiting;
  fs.writeFileSync(BASELINE, JSON.stringify(base, null, 1) + "\n");
  console.log(`root-ratchet: baseline now ${waiting.length} file(s) waiting to move, ${allow.size} allowed`);
  process.exit(0);
}
let bad = false;
for (const f of added) { bad = true; console.error(`root-ratchet: ${f} is a new .js file at the repo root. New code goes in server/<domain>/, shared/ or client/ (ARCHITECTURE.md).`); }
if (gone.length) { bad = true; console.error(`root-ratchet: ${gone.join(", ")} left the root; shrink the baseline in the same commit: node scripts/ci/root-ratchet.js --update`); }
if (bad) process.exit(1);
console.log(`root-ratchet: ${here.length} root .js file(s): ${allow.size} allowed, ${waiting.length} waiting to move, none new`);
