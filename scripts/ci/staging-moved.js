#!/usr/bin/env node
// scripts/ci/staging-moved.js · A STAGING WALK COUNTS ONLY FOR THE VERSION IT WALKED.
//
// A walk opens whatever staging serves, and it can wait an hour for a machine. On 29 Dec, 6d02da62's walk began at 10:47 AM ET,
// 17 minutes after staging had gone on to eaca61d3: it walked the newer version and wrote its green on the older one.
//
//   staging-moved.js before   ci.yml's staging-walk, first: if staging serves a newer version, this walk steps out. Writes
//                             moved=true to $GITHUB_OUTPUT and "Not walked" to walk.json.
//   staging-moved.js after    before the result is written: a green walk that staging moved on from while it ran is not judged.
//                             A red one stays red.
//
// Neither is ever green: walk.json's `state` is "error", and Ship takes only "success". Newer means GitHub says the version staging
// serves contains this one. Inside the overnight window a frontend goes out over an older server, and that is walked. Any doubt
// (no answer, not staging, not newer) and the walk goes on as before. But a green one isn't kept when staging plainly serves another
// version and GitHub can't say which is newer.
//
// Needs gh, GH_TOKEN, GITHUB_REPOSITORY, GITHUB_SHA and STAGING_API_URL.
"use strict";
const { execFileSync } = require("child_process");
const fs = require("fs");
const FILE = "walk.json", SHA = /^[0-9a-f]{40}$/;

async function newer({ sha, api, repo }) {
  try {
    const h = await (await fetch(`${api.replace(/\/+$/, "")}/health`, { signal: AbortSignal.timeout(15000) })).json();
    if (h.env !== "staging" || !SHA.test(h.buildSha || "") || h.buildSha === sha) return null;
    let status = null;
    try { status = JSON.parse(execFileSync("gh", ["api", `repos/${repo}/compare/${sha}...${h.buildSha}`], { encoding: "utf8", maxBuffer: 64 << 20 })).status || null; } catch { /* GitHub didn't say */ }
    return !status ? { on: h.buildSha, unsure: true } : status === "ahead" ? { on: h.buildSha } : null;
  } catch { return null; }
}

async function main(when) {
  const { GITHUB_SHA: sha, STAGING_API_URL: api = "", GITHUB_REPOSITORY: repo } = process.env;
  const walk = when === "after" ? JSON.parse(fs.readFileSync(FILE, "utf8")) : null;
  if (walk && walk.ok !== true) return;
  const { on, unsure } = await newer({ sha, api, repo }) || {};
  if (!on || (unsure && !walk)) { console.log(`Staging has not moved on from ${sha.slice(0, 7)}, as far as can be told.`); return; }
  const line = unsure ? `Not judged: staging serves ${on.slice(0, 7)} now, and GitHub couldn't say which is newer` : walk ? `Not judged: staging moved on to ${on.slice(0, 7)} during this walk` : `Not walked: staging had moved on to ${on.slice(0, 7)}`;
  fs.writeFileSync(FILE, JSON.stringify({ ...walk, ok: false, state: "error", line }));
  if (!walk && process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, "moved=true\n");
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}. That version has its own walk.\n`);
  console.log(line);
}
main(process.argv[2]).catch(e => console.log(`staging-moved: ${e.message}. The walk goes on as before.`));
