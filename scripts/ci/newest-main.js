#!/usr/bin/env node
// scripts/ci/newest-main.js · HOLD-1 part 2. MAIN TESTS THE NEWEST WAITING VERSION, NOT EVERY ONE IN BETWEEN.
//
// Every merge starts a run on main, and staging waits for the older ones to end. On 28 Dec half of main's test time went to
// commits a newer one had already replaced (Jonathan's yes: 28 Dec, 10:23 PM ET). ci.yml's plan job asks this just before a
// main run would take eight machines. The run steps aside, by cancelling ITSELF, only when all of these hold:
//   · a newer push run on main is still waiting or testing, and its commit contains this one;
//   · another main run is testing right now, with no failed shard. Otherwise this one tests, so however fast merges come, main is always testing
//     something and staging always moves;
//   · staging is on and this merge is not a hotfix (a hotfix deploys from its own run).
// Asked by the plan job, it never touches another run. A run that is testing, deploying or walking staging is past this point and is never stopped.
// A run that stepped aside ends as cancelled: never green, so no later push trusts it (tree-already-passed.js), and nothing
// deploys from it. Any doubt, an error or a cancel GitHub did not carry out: this run tests everything, as before.
//
// THE LINE (`clear`, main-line.yml). GitHub serves one workflow's jobs on one branch in the order they came, so every waiting
// version of main stands in the same single file: on 29 Dec a deploy to staging stood 60 to 80 minutes behind the first jobs of
// versions nobody would test, while pull requests waited 2 to 14. So each merge clears that line: of the versions still waiting
// it keeps the oldest (next to be tested) and the newest, and stops the ones between, which the newest contains. A run that has
// begun its plan is testing, deploying or walking, or about to: never stopped. Nor is a hotfix, or any run it can't read.
// A job can hang in GitHub's line for a day (three did on 28 Dec). If the oldest were such a one, each merge would stop the only
// version about to be tested, so one that has waited over HUNG_H hours is left alone but isn't the one kept: the next is kept too.
// If the newest has already failed a job, nothing is stopped: one of those under it may still pass.
//
// Needs gh, GH_TOKEN (actions: write), GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_SHA, STAGING_ENABLED.
"use strict";
const { execFileSync } = require("child_process");
const fs = require("fs");
const { laneFor } = require("./deploy-lane");

const isShard = j => /^shard \(\d+\)$/.test(j.name || "");
// A shard is still to finish, and none has failed. Its last steps (`test`, the deploy, the walk) need one machine each and wait
// in line for it, and a run with a failed shard is red already: waiting for either leaves main testing nothing for that time.
const testing = jobs => { const s = (jobs || []).filter(isShard); return s.some(j => j.status !== "completed") && !s.some(j => j.status === "completed" && j.conclusion !== "success"); };

// Pure. runs: main's push runs, unfinished or not, each with `jobs` when unfinished and `contains` (its commit contains mine).
function decide({ me, runs, lane, staging }) {
  if (!staging) return { aside: false, why: "every merge deploys from its own run (staging is off)" };
  if (lane === "hotfix") return { aside: false, why: "it is a hotfix, which deploys from its own run" };
  const live = (runs || []).filter(r => r.id !== me.id && r.status !== "completed");
  const newer = live.filter(r => r.run_number > me.run_number && r.contains === true).sort((a, b) => b.run_number - a.run_number)[0];
  if (!newer) return { aside: false, why: "no newer version of main is waiting" };
  const busy = live.find(r => testing(r.jobs));
  if (!busy) return { aside: false, why: "no other version of main is being tested now, so this one is" };
  return { aside: true, why: `${newer.head_sha.slice(0, 7)} is newer and contains it, and ${busy.head_sha.slice(0, 7)} is being tested now` };
}

// Only the jobs that come before the tests, and its plan not begun. Any other job, known or not, means it has gone further.
const BEFORE = /^(tree-check|lane|playwright-cache|guards|semgrep|drift\b.*|plan \(.*\))$/;
const HUNG_H = 3;
const failed = jobs => !Array.isArray(jobs) || jobs.some(j => j.status === "completed" && !["success", "skipped"].includes(j.conclusion));
// Once tree-check ends, GitHub also lists the two jobs this version will not run, as skipped. They count as waiting only beside a
// plan that is still queued: a version whose tree had passed skips its plan and more, and is about to deploy.
const NOT_FOR_IT = /^(marketing|timings)$/;
const waiting = jobs => {
  if (!Array.isArray(jobs)) return false;
  const plan = j => /^plan /.test(j.name || ""), queued = jobs.some(j => plan(j) && j.status === "queued");
  return jobs.every(j => (plan(j) ? j.status === "queued" : BEFORE.test(j.name || "")) || (queued && NOT_FOR_IT.test(j.name || "") && j.conclusion === "skipped"));
};
// Pure. runs: main's unfinished push runs, each with `jobs`, `lane` and `contained` (the newest one's commit contains its commit).
function between({ runs, staging, now = Date.now() }) {
  if (!staging) return [];
  const live = [...(runs || [])].sort((a, b) => a.run_number - b.run_number), newest = live[live.length - 1];
  if (!newest || failed(newest.jobs)) return [];
  const line = live.filter(r => r !== newest && waiting(r.jobs) && !(now - Date.parse(r.created_at) > HUNG_H * 3600e3));
  return line.slice(1).filter(r => r.contained === true && r.lane === "staging" && !(r.run_attempt > 1));
}

const gh = (...a) => execFileSync("gh", ["api", ...a], { encoding: "utf8", maxBuffer: 64 << 20 });
const json = p => JSON.parse(gh(p));
const say = line => { console.log(line); if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + "\n"); };

const jobsOf = (api, id) => json(`${api}/actions/runs/${id}/jobs?filter=latest&per_page=100`).jobs;
function clear() {
  const api = `repos/${process.env.GITHUB_REPOSITORY}`;
  const runs = json(`${api}/actions/workflows/ci.yml/runs?branch=main&event=push&per_page=100`).workflow_runs.filter(r => r.status !== "completed").sort((a, b) => a.run_number - b.run_number);
  const newest = runs[runs.length - 1];
  for (const r of runs) {
    r.jobs = jobsOf(api, r.id);
    if (r === newest || !waiting(r.jobs)) continue;
    r.contained = json(`${api}/compare/${r.head_sha}...${newest.head_sha}`).status === "ahead";
    const prs = json(`${api}/commits/${r.head_sha}/pulls`);
    if (prs.length) r.lane = laneFor(prs).lane;   // none found: it may be a hotfix GitHub hasn't linked yet, so it is one we can't read
  }
  const out = between({ runs, staging: process.env.STAGING_ENABLED === "true" });
  for (const r of out) {
    if (failed(jobsOf(api, newest.id))) { say(`${newest.head_sha.slice(0, 7)} has just failed a job: nothing more is stopped.`); break; }
    if (!waiting(jobsOf(api, r.id))) { say(`${r.head_sha.slice(0, 7)} has just begun: left alone.`); continue; }
    gh("-X", "POST", `${api}/actions/runs/${r.id}/force-cancel`);
    say(`${r.head_sha.slice(0, 7)} steps out of main's line: ${newest.head_sha.slice(0, 7)} is newer and contains it. The newer run tests everything in it.`);
  }
  if (!out.length) say("Nothing to clear from main's line.");
}

async function main() {
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: id, GITHUB_SHA: sha } = process.env, api = `repos/${repo}`;
  const me = json(`${api}/actions/runs/${id}`);
  const runs = json(`${api}/actions/workflows/${me.workflow_id}/runs?branch=main&event=push&per_page=100`).workflow_runs;
  for (const r of runs) {
    if (r.id === me.id || r.status === "completed") continue;
    r.jobs = json(`${api}/actions/runs/${r.id}/jobs?filter=latest&per_page=100`).jobs;
    if (r.run_number > me.run_number) r.contains = json(`${api}/compare/${sha}...${r.head_sha}`).status === "ahead";
  }
  const d = decide({ me, runs, lane: laneFor(json(`${api}/commits/${sha}/pulls`)).lane, staging: process.env.STAGING_ENABLED === "true" });
  if (!d.aside) { say(`This version of main is tested: ${d.why}.`); return; }
  say(`This version of main steps aside: ${d.why}. The newer run tests everything in it.`);
  // Forced: a plain cancel would leave `test` waiting for a machine, and staging waits for this run to end.
  gh("-X", "POST", `${api}/actions/runs/${id}/force-cancel`);
  await new Promise(r => setTimeout(r, Number(process.env.ASIDE_WAIT_S || 120) * 1000));
  say("GitHub did not stop this run, so it tests everything.");
}
if (require.main === module && process.argv[2] === "clear") { try { clear(); } catch (e) { say(`Main's line is left as it is: ${String(e.message).split("\n")[0]}.`); } }
else if (require.main === module) main().catch(e => { say(`This version of main is tested: could not tell whether a newer one covers it (${String(e.message).split("\n")[0]}).`); });
module.exports = { decide, testing, waiting, between };
