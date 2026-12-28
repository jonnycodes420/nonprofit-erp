#!/usr/bin/env node
// scripts/ci/tree-already-passed.js — CHORE-2. HAS THIS EXACT TREE ALREADY PASSED?
//
// A push to main is nearly always the merge of a PR whose head already ran the
// full battery on the same files. Running it again buys nothing and costs the
// whole of the path between "merged" and "deployed".
//
// The key is the TREE hash (`git rev-parse HEAD^{tree}`), not the commit: it
// ignores the message, the author and the parents. A squash, a rebase, or a
// merge commit that resolved no conflicts all hash to the tree that was
// tested. A merge that DID resolve a conflict produces a tree that has never
// existed anywhere, so it is tested in full — which is exactly the case where
// re-testing earns its keep.
//
// Trust is narrow on purpose:
//   · only on a push to main (a PR always runs);
//   · only a SUCCESSFUL run of this same workflow;
//   · only a run whose head commit has the identical tree;
//   · only when the API answers — any error, any doubt, and it runs the
//     battery. A skip that is wrong is a deploy of untested code, so every
//     failure mode here falls the safe way.
//
//   · FASTLANE-1: only a run whose LANE covers this push. A run that took the
//     marketing lane (guards + the marketing job, no battery) vouches for a push
//     that changed only the marketing site or docs; a docs-only run vouches for
//     docs; only a run whose battery shards passed vouches for anything else.
//     PUSH_CLASS (change-lane.js's `class` for this push) says what changed; it
//     is `full` when unset. The lane marker is read from the run's own jobs.
//     A narrower lane is trusted only when main's run for the push's BEFORE commit
//     passed its tests (beforeGreen): it tested the change, not the commit under it.
//     FIX-129: its tests, not its staging deploy and walk, which can still be going.
//
// It writes `tree`, `skip` and `trusted` to $GITHUB_OUTPUT, and one line to
// $GITHUB_STEP_SUMMARY saying which run it trusted or why it did not.
const { execFileSync } = require("child_process");
const fs = require("fs");
const { covers, productLane } = require("./change-lane");

// FASTLANE-1 · a run that took a lane narrower than the battery tested only what the
// PR changed, on top of the commit it sat on. That commit must itself have passed on
// main, or its untested code would ride to staging inside the marketing merge (two
// merges close together: the first still running its battery, the second trusted).
// `runs`: main's push runs of this workflow for the push's BEFORE commit; `jobs`: the newest one's jobs. Green means the
// newest run completed with success, or (FIX-129) is still going and its tests are already answered: its `test` job
// passed, or the tree check skipped `test` because that tree had passed before. What is left of such a run is the staging
// deploy and walk, which say nothing about the tests: a docs-only merge ran all eight shards at 8:09 PM on 27 Dec because
// the commit under it, green since 8:06, was being walked until 8:20. A run that ended any other way is not trusted.
const newestRun = runs => (runs || []).slice().sort((a, b) => (b.run_number || 0) - (a.run_number || 0) || (b.run_attempt || 0) - (a.run_attempt || 0))[0];
function beforeGreen(runs, jobs) {
  const newest = newestRun(runs);
  if (!newest) return false;
  if (newest.status === "completed") return newest.conclusion === "success";
  const ended = (name, conclusion) => (jobs || []).some(j => j.name === name && j.status === "completed" && j.conclusion === conclusion);
  return ended("test", "success") || (ended("tree-check", "success") && ended("test", "skipped"));
}

// The lane a successful run took, from its jobs: the battery's shards passed → full,
// unless the plan job's name says the shards ran a product lane (LANES-1: ci.yml names it
// "plan (full)" or "plan (product:programs)"; a run from before that has a bare "plan", and only
// ever ran the battery). Shards under any other plan name vouch for nothing but docs. Else the marketing job passed → marketing; else only the guards ran → docs.
function runLane(jobs) {
  const passed = name => (jobs || []).some(j => name(j.name || "") && j.conclusion === "success");
  if (passed(n => /^shard\b/.test(n))) {
    const plan = ((jobs || []).find(j => /^plan\b/.test(j.name || "") && j.conclusion === "success") || {}).name;
    const lane = plan === "plan" ? "full" : (/^plan \((.+)\)$/.exec(plan || "") || [])[1];
    return lane === "full" || productLane(lane) ? lane : "docs";
  }
  if (passed(n => n === "marketing")) return "marketing";
  return "docs";
}

const out = (k, v) => { if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`); };
const summary = line => { if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + "\n"); };
// NEVER a shell string. The only variable that reaches git here is a commit
// sha the GitHub API handed us, and interpolating it into a command line is
// an injection shape whatever the values look like in practice (CodeQL
// js/command-line-injection). So: an argument ARRAY, no shell, and the sha
// is checked against the only thing it may be before it is used at all.
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const isSha = v => typeof v === "string" && /^[0-9a-f]{7,40}$/.test(v);

if (require.main !== module) { module.exports = { runLane, beforeGreen }; return; }

const tree = git("rev-parse", "HEAD^{tree}");
// LANES-1: a push that changed one product reads as `full` here, so only a run of the whole battery
// vouches for it: main runs everything after a product-lane merge.
const PUSH_CLASS = ["docs", "marketing", "full"].includes(process.env.PUSH_CLASS) ? process.env.PUSH_CLASS : "full";
out("tree", tree);

const runFull = why => {
  out("skip", "false"); out("trusted", "");
  console.log(`Running the full battery: ${why}`);
  summary(`Full battery: ${why}`);
  process.exit(0);
};

if (process.env.GITHUB_EVENT_NAME !== "push") runFull("this is not a push (a pull request always runs)");
if (process.env.GITHUB_REF !== "refs/heads/main") runFull("this is not main");

const repo = process.env.GITHUB_REPOSITORY;
const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
const wf = (process.env.GITHUB_WORKFLOW_REF || "").split("@")[0].split("/").pop() || "ci.yml";
if (!repo || !token) runFull("no API credentials to check previous runs with");

(async () => {
  const api = async path => {
    const r = await fetch(`https://api.github.com/repos/${repo}${path}`, {
      headers: { Authorization: `token ${token}`, Accept: "application/vnd.github+json" },
    });
    if (!r.ok) throw new Error(`${r.status} ${path}`);
    return r.json();
  };

  let runs;
  try { runs = await api(`/actions/workflows/${wf}/runs?status=success&per_page=40`); }
  catch (e) { runFull(`could not list previous runs (${e.message})`); return; }

  const mine = Number(process.env.GITHUB_RUN_ID || 0);
  const lanesSeen = [];
  for (const run of runs.workflow_runs || []) {
    if (run.id === mine) continue;
    const sha = run.head_sha;
    if (!sha) continue;
    // The run's head commit, and the tree it pointed at. A commit we do not
    // have locally is fetched from the API rather than guessed at.
    if (!isSha(sha)) continue;              // not a commit id: not something to run git on
    let theirTree = null;
    try { theirTree = git("rev-parse", `${sha}^{tree}`); }
    catch {
      try { theirTree = (await api(`/git/commits/${sha}`)).tree.sha; } catch { continue; }
    }
    if (theirTree !== tree) continue;
    let lane;
    try { lane = runLane((await api(`/actions/runs/${run.id}/jobs?filter=latest&per_page=100`)).jobs); }
    catch { continue; }
    if (!covers(lane, PUSH_CLASS)) { lanesSeen.push(`${run.id} (${lane} lane)`); continue; }
    if (lane !== "full") {
      const before = process.env.BEFORE;
      let green = false;
      if (isSha(before) && !/^0+$/.test(before)) {
        try {
          const under = (await api(`/actions/workflows/${wf}/runs?head_sha=${before}&event=push&branch=main&per_page=20`)).workflow_runs;
          const n = newestRun(under);
          green = beforeGreen(under, n && n.status !== "completed" ? (await api(`/actions/runs/${n.id}/jobs?filter=latest&per_page=100`)).jobs : null);
        }
        catch { green = false; }
      }
      if (!green) { lanesSeen.push(`${run.id} (${lane} lane, but main's run for the commit before this push, ${String(before || "none").slice(0, 7)}, has not passed its tests)`); continue; }
    }
    out("skip", "true"); out("trusted", String(run.id));
    console.log(`Tree ${tree} already passed in run ${run.id} (${sha.slice(0, 12)}, ${run.head_branch}, ${lane} lane; this push is ${PUSH_CLASS}).`);
    summary(`Battery skipped: tree \`${tree.slice(0, 12)}\` already passed in run ${run.id} (commit \`${sha.slice(0, 12)}\` on \`${run.head_branch}\`, ${lane} lane, which covers this ${PUSH_CLASS} push).`);
    return;
  }
  runFull(lanesSeen.length ? `tree ${tree.slice(0, 12)} passed only in a lane that does not cover this ${PUSH_CLASS} push: run ${lanesSeen.join(", ")}`
    : `no successful run has tested tree ${tree.slice(0, 12)}`);
})().catch(e => runFull(`the check itself failed (${e.message})`));
