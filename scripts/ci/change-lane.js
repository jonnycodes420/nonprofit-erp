#!/usr/bin/env node
// scripts/ci/change-lane.js · FASTLANE-1. WHICH LANE DOES THIS CHANGE TAKE?
//
// One answer, from the changed paths, for a pull request, a merge-queue run and
// a push to main. docs/decisions/tests-and-ci.md ("The marketing lane") is the rule:
//
//   docs        every path is under docs/ or ends in .md: the guards run, the battery
//               does not (ARCH-1's docs-only PR, unchanged)
//   marketing   every path is docs (above) or the marketing site: client/src/marketing/**,
//               client/public/front|team|fonts/**, assets/stock/**. The guards and the
//               marketing job run; plan, shard and the battery do not
//   full        anything else, or nothing at all, or a path list it could not read.
//               The whole battery, exactly as before
//
// /login is NOT in the lane (client/src/pages/LoginPage.jsx signs customers in), and nor
// are shared/**, server files, workflows, package.json or a lockfile. Every doubt falls to
// `full`: a wrong `marketing` is untested code on staging, a wrong `full` is ten minutes.
//
// usage (CI):
//   node scripts/ci/change-lane.js
//        reads GITHUB_EVENT_NAME: pull_request / merge_group diff BASE_SHA...HEAD; a push
//        diffs BEFORE..HEAD. Writes class, lane and docs_only to $GITHUB_OUTPUT and one
//        line to $GITHUB_STEP_SUMMARY saying which lane and why.
//   node scripts/ci/change-lane.js --since-health <url>
//        deploy-staging: what changed between the commit staging's web serves (/health's
//        buildSha) and HEAD. Writes class and frontend_only (true for docs or marketing).
//   node scripts/ci/change-lane.js --paths <path> [<path> …]
//        classify a list and print the lane (tests/change-lane.test.js).
//
// On a push, a docs-only change still runs the battery when its tree was not already
// tested (that is what main did before), so `lane` is `full` there and `class` is `docs`;
// tree-already-passed.js reads `class`.
"use strict";
const fs = require("fs");
const { execFileSync } = require("child_process");

const DOCS = [/^docs\//, /\.md$/];
const MARKETING = [/^client\/src\/marketing\//, /^client\/public\/front\//, /^client\/public\/team\//,
  /^client\/public\/fonts\//, /^assets\/stock\//];
const RANK = { docs: 0, marketing: 1, full: 2 };

// classify(paths) → { lane, why }. The one rule.
function classify(paths) {
  const list = (paths || []).map(p => String(p).trim()).filter(Boolean);
  if (!list.length) return { lane: "full", why: "no changed paths could be read, so the whole battery runs" };
  const isDocs = p => DOCS.some(r => r.test(p));
  const isMarketing = p => MARKETING.some(r => r.test(p));
  const other = list.find(p => !isDocs(p) && !isMarketing(p));
  if (other) return { lane: "full", why: `${other} is outside the marketing site${list.length > 1 ? ` (1 of ${list.length} paths)` : ""}` };
  if (list.every(isDocs)) return { lane: "docs", why: `all ${list.length} changed path${list.length === 1 ? " is" : "s are"} docs` };
  return { lane: "marketing", why: `all ${list.length} changed path${list.length === 1 ? " is" : "s are"} the marketing site or docs` };
}

// Does a run that passed in lane `tested` vouch for a change of class `change`?
// The battery covers everything; the marketing lane covers marketing and docs; docs covers docs.
const covers = (tested, change) => (RANK[tested] ?? -1) >= (RANK[change] ?? RANK.full);

// ── CI ───────────────────────────────────────────────────────────────────────────────
const isSha = v => typeof v === "string" && /^[0-9a-f]{40}$/.test(v);
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const out = (k, v) => { if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`); };
const say = line => { console.log(line); if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + "\n"); };

// Every path that differs, both sides of a rename (--no-renames: a server file moved
// into client/src/marketing/ shows as its deletion too, and that is `full`).
function changedPaths(range) {
  return git("diff", "--name-only", "--no-renames", range).split("\n").filter(Boolean);
}
const reachable = sha => { try { git("cat-file", "-e", `${sha}^{commit}`); return true; } catch { return false; } };
const ancestor = (a, b) => { try { execFileSync("git", ["merge-base", "--is-ancestor", a, b], { stdio: "ignore" }); return true; } catch { return false; } };

function fromEvent() {
  const ev = process.env.GITHUB_EVENT_NAME || "";
  let paths = null, cannot = null;
  if (ev === "pull_request" || ev === "merge_group") {
    const base = process.env.BASE_SHA;
    if (!isSha(base) || !reachable(base)) cannot = `the base commit ${base ? String(base).slice(0, 12) : "(none)"} is not here`;
    else paths = changedPaths(`${base}...HEAD`);
  } else if (ev === "push") {
    const before = process.env.BEFORE;
    if (!isSha(before) || /^0+$/.test(before) || !reachable(before) || !ancestor(before, "HEAD")) cannot = "this push's previous commit is not an ancestor here";
    else paths = changedPaths(`${before}..HEAD`);
  } else cannot = `event ${ev || "(none)"} is not a pull request, a queue run or a push`;
  const c = cannot ? { lane: "full", why: `${cannot}, so the whole battery runs` } : classify(paths);
  // A push that changed only docs and whose tree was not tested runs the battery, as before.
  const lane = ev === "push" && c.lane === "docs" ? "full" : c.lane;
  out("class", c.lane); out("lane", lane);
  out("docs_only", lane === "docs" ? "true" : "false");
  const word = { docs: "Docs-only: the battery is skipped; the guards still run.",
    marketing: "Marketing lane: the guards and the marketing job run; the battery is skipped.",
    full: "Full battery." }[lane];
  say(`${word} ${c.why[0].toUpperCase()}${c.why.slice(1)}.${lane !== c.lane ? " (A push to main runs the battery for docs when the tree check finds no run that tested this tree.)" : ""}`);
}

async function sinceHealth(url) {
  let live = null, cannot = null;
  try { live = (await (await fetch(url, { signal: AbortSignal.timeout(10000) })).json()).buildSha || null; }
  catch (e) { cannot = `staging's /health did not answer (${String(e.message).slice(0, 80)})`; }
  if (!cannot && !isSha(live)) cannot = "staging's /health named no commit";
  if (!cannot && !reachable(live)) cannot = `staging's commit ${live.slice(0, 7)} is not in this checkout`;
  if (!cannot && !ancestor(live, "HEAD")) cannot = `staging's commit ${live.slice(0, 7)} is not behind this one`;
  const c = cannot ? { lane: "full", why: cannot } : live === git("rev-parse", "HEAD") ? { lane: "docs", why: "staging's web already serves this commit" } : classify(changedPaths(`${live}..HEAD`));
  out("class", c.lane);
  out("frontend_only", c.lane === "full" ? "false" : "true");
  say(c.lane === "full" ? `Since staging's web: a full change (${c.why}).`
    : `Since staging's web (${live.slice(0, 7)}): only the marketing site or docs changed (${c.why}).`);
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  if (argv[0] === "--paths") { const c = classify(argv.slice(1)); console.log(c.lane); console.error(c.why); }
  else if (argv[0] === "--since-health") sinceHealth(argv[1]).catch(e => { console.error(`change-lane: ${e.message}`); out("class", "full"); out("frontend_only", "false"); });
  else {
    try { fromEvent(); }
    catch (e) { out("class", "full"); out("lane", "full"); out("docs_only", "false"); say(`Full battery: the lane check itself failed (${String(e.message).split("\n")[0]}).`); }
  }
}

module.exports = { classify, covers, RANK, DOCS, MARKETING };
