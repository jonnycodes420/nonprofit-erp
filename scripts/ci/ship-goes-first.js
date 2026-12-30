#!/usr/bin/env node
// FIX-263 · deploy-staging, after its turn and before the overnight hold: a Ship already pressed goes first.
//
// ship.yml sends only what staging serves, and it reads that when a machine takes it, which can be long after the press.
// If staging moved in between, the ship was refused. So staging stays where it is until that check is done, passed or not.
// Merges and tests never wait. It stops waiting 25 minutes after the press, and never lets the job run past 65 of its 80
// minutes, so a deploy always has time to finish. A roll back is never waited for. When GitHub doesn't answer three times
// in a row, staging goes on as before. It only reads, and it never fails the deploy.
//
// usage: node scripts/ci/ship-goes-first.js
// env:   GH_TOKEN, GITHUB_REPOSITORY, JOB_BEGAN (when this job began, in seconds)
"use strict";
const { execFileSync } = require("child_process");
const REPO = process.env.GITHUB_REPOSITORY;
const MIN = 60000, SINCE_PRESS = 25 * MIN, JOB = 65 * MIN, POLL = 30000;
const CHECK = "Check the commit may go out";   // ship.yml's step
const began = Number(process.env.JOB_BEGAN) * 1000 || Date.now();
const gh = p => JSON.parse(execFileSync("gh", ["api", p], { encoding: "utf8", maxBuffer: 64 << 20, timeout: 30000, stdio: ["ignore", "pipe", "ignore"] }));
const sleep = ms => new Promise(r => setTimeout(r, ms));

// The pressed Ship that has not finished its first check, or null.
function pressed(now) {
  for (const r of gh(`repos/${REPO}/actions/workflows/ship.yml/runs?per_page=10`).workflow_runs || []) {
    if (r.status === "completed" || !/^Ship /.test(r.display_title || "") || !(now - Date.parse(r.run_started_at) < SINCE_PRESS)) continue;
    const job = (gh(`repos/${REPO}/actions/runs/${r.id}/jobs?filter=latest&per_page=100`).jobs || []).find(j => j.name === "ship");
    const step = job && (job.steps || []).find(s => s.name === CHECK);
    if (!(step && step.status === "completed") && !(job && job.status === "completed")) return r;
  }
  return null;
}

async function main() {
  for (let missed = 0; ;) {
    if (Date.now() - began >= JOB) return console.log("This job is running out of time to deploy. Staging moves on.");
    let ship = null;
    try { ship = pressed(Date.now()); missed = 0; }
    catch {
      if (++missed >= 3) return console.log("GitHub didn't say whether a Ship was pressed. Staging moves on.");
      await sleep(POLL); continue;
    }
    if (!ship) return console.log("No Ship is waiting for its first check. Staging can move.");
    console.log(`${String(ship.display_title).slice(0, 12)} is waiting for its first check. Staging stays where it is until then.`);
    await sleep(POLL);
  }
}
main().catch(e => console.log(`ship-goes-first: ${e.message}. Staging moves on.`));
