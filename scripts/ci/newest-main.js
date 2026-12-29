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
// It never touches another run. A run that is testing, deploying or walking staging is past this point and is never stopped.
// A run that stepped aside ends as cancelled: never green, so no later push trusts it (tree-already-passed.js), and nothing
// deploys from it. Any doubt, an error or a cancel GitHub did not carry out: this run tests everything, as before.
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

const gh = (...a) => execFileSync("gh", ["api", ...a], { encoding: "utf8", maxBuffer: 64 << 20 });
const json = p => JSON.parse(gh(p));
const say = line => { console.log(line); if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + "\n"); };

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
if (require.main === module) main().catch(e => { say(`This version of main is tested: could not tell whether a newer one covers it (${String(e.message).split("\n")[0]}).`); });
module.exports = { decide, testing };
