#!/usr/bin/env node
// scripts/ci/hold.js · HOLD-1. A PULL REQUEST ON HOLD RUNS ITS QUICK CHECKS ONLY, AND THE WHOLE RUN WHEN THE HOLD COMES OFF.
//
//   hold.js check             ci.yml's tree-check: is `no-automerge` on PR_NUMBER now? Writes held=true|false to $GITHUB_OUTPUT.
//                             Any doubt is false: everything runs.
//   hold.js release --pr <n>  hold-off.yml, when the label comes off: if the latest run of the PR's head commit was a quick
//                             one, or ended before it read the label, run it again, whole. A run that tested everything is never run again, whatever it said:
//                             a red one stays red (SIGNAL-1), so taking a label off and on is not a second try.
//
// Needs gh, GH_TOKEN and GITHUB_REPOSITORY; `release` needs actions: write. It never merges, labels or comments.
"use strict";
const { execFileSync } = require("child_process");
const fs = require("fs");

const LABEL = "no-automerge", READ_STEP = "Is it on hold?", QUICK_STEP = "On hold: quick checks only";
const labelled = pr => (pr.labels || []).some(l => l.name === LABEL);

// What the newest run needs, from GitHub's own words for it: run whole | wait | stop, then run whole | nothing.
function next(run, jobs) {
  if (!run) return { do: "nothing", why: "this commit has no run yet; the one that comes reads the label itself" };
  const tree = (jobs || []).find(j => j.name === "tree-check");
  const quick = !!tree && (tree.steps || []).some(s => s.name === QUICK_STEP && s.conclusion === "success");
  if (quick) return run.status === "completed" ? { do: "rerun", why: "its last run was the quick checks only" } : { do: "stop", why: "the quick run is still going" };
  // tree-check ended before it read the label (29 Dec: its checkout hung until the job's ten-minute limit), so nothing was tested.
  const unread = !!tree && tree.status === "completed" && !(tree.steps || []).some(s => s.name === READ_STEP && s.conclusion === "success") && !(jobs || []).some(j => /^shard \(\d+\)$/.test(j.name || ""));
  if (unread) return run.status === "completed" ? { do: "rerun", why: "its last run ended before it read the label, and tested nothing" } : { do: "stop", why: "the run ended before it read the label" };
  if (run.status !== "completed" && tree && tree.status === "in_progress") return { do: "wait", why: "its run is reading the label now" };
  return { do: "nothing", why: run.status === "completed" || (tree && tree.status === "completed") ? "its run was not a quick one" : "its run hasn't started, and will read the label itself" };
}

const gh = (...a) => execFileSync("gh", ["api", ...a], { encoding: "utf8", maxBuffer: 32 << 20 });
const json = p => JSON.parse(gh(p));
const sleep = s => new Promise(r => setTimeout(r, s * 1000));

async function release(n, repo) {
  for (let i = 0; i < 75; i++) {   // past tree-check's own ten minutes, inside the job's twenty
    const pr = json(`repos/${repo}/pulls/${n}`);
    if (pr.state !== "open") return "it is not open";
    if (labelled(pr)) return `${LABEL} is back on`;
    const run = json(`repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${pr.head.sha}&event=pull_request&per_page=20`).workflow_runs
      .sort((a, b) => b.run_number - a.run_number)[0];
    const d = next(run, run && json(`repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`).jobs);
    if (d.do === "nothing") return d.why;
    if (d.do === "rerun") { gh("-X", "POST", `repos/${repo}/actions/runs/${run.id}/rerun`); return `the whole run has started (run ${run.id}): ${d.why}`; }
    // Forced: a plain cancel leaves the quick run's `test` waiting in line for a machine, and a run can't start again until it ends.
    if (d.do === "stop") try { gh("-X", "POST", `repos/${repo}/actions/runs/${run.id}/force-cancel`); } catch { /* it ended by itself, or is ending */ }
    await sleep(Number(process.env.HOLD_WAIT_S || 10));
  }
  throw new Error("the quick run did not end in twelve minutes; push again, or re-run all its jobs by hand");
}

async function main() {
  const [mode, ...a] = process.argv.slice(2), repo = process.env.GITHUB_REPOSITORY;
  if (mode === "check") {
    let held = false, why = "";
    try { held = labelled(json(`repos/${repo}/pulls/${Number(process.env.PR_NUMBER)}`)); } catch (e) { why = ` (GitHub didn't say: ${String(e.message).split("\n")[0]})`; }
    console.log(held ? "on hold: quick checks only" : `not on hold: everything runs${why}`);
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `held=${held}\n`);
    return;
  }
  const n = Number(a[a.indexOf("--pr") + 1]);
  if (mode !== "release" || !a.includes("--pr") || !Number.isInteger(n) || !repo) { console.error("hold.js check | release --pr <n>, with GITHUB_REPOSITORY"); process.exit(2); }
  console.log(`#${n}: ${await release(n, repo)}`);
}
if (require.main === module) main().catch(e => { console.error(`::error::hold: ${e.message}`); process.exit(1); });
module.exports = { next, READ_STEP, QUICK_STEP, LABEL };
