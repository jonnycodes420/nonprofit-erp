#!/usr/bin/env node
// scripts/ci/merge-report.js · SIGNAL-1. THE MERGE REPORT, AND THE `test` GATE'S LAST WORD.
//
// Reads what every run of every shard said and what each shard's JOB did, asks
// scripts/ci/gate-verdict.js, prints the report, writes it as markdown (the
// step summary and the PR comment) and JSON, and exits 1 unless it is green.
// Green means every suite in every shard passed on its first run.
//
//   --in <dir>          the latest shard results (shard-<n>.json), as the gate downloads them
//   --shards <n>        how many shards (8 in CI)
//   --history <dir>     every attempt's shard jobs and artifacts (see `collect` below);
//                       without it only --in is read, as on a laptop
//   --collect           first fill --history from the GitHub API (needs gh, GH_TOKEN,
//                       GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT)
//   --shard-result <r>  the matrix's own result (needs.shard.result), a backstop
//   --quarantine <file> default tests/quarantine.json
//   --md <file> --json <file>
//
// The history folder: jobs.json = [{ attempt, name, conclusion, failedStep, started_at, completed_at }]
// and artifacts/<id>/shard-<n>.json, listed in artifacts.json = [{ id, name, created_at }].
// "Re-run failed jobs" copies a passed job into the new attempt with its old
// times, so a run of a shard is keyed by its start time and counted once.
// "Re-run all jobs" makes GitHub delete the earlier attempts' artifacts. Such an attempt was judged when it
// ended: `testWas` is its own `test` job's conclusion, and only "success" excuses the missing files (CI-SPEED-2).
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { verdict, markdown } = require("./gate-verdict");
const quarantine = require("../../tests/lib/quarantine");
const laneSuites = require("./lane-suites");   // LANES-1: the battery's suites, or this product lane's

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf("--" + n); return i === -1 ? d : argv[i + 1]; };
const has = n => argv.includes("--" + n);
const R = "\x1b[31m", G = "\x1b[32m", Y = "\x1b[33m", Z = "\x1b[0m";

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
// A result file that exists but cannot be parsed is not "no result": it is a shard that said nothing readable.
const readResult = f => {
  if (!fs.existsSync(f)) return null;
  const j = readJson(f);
  return j || { error: `its result file is unreadable (${path.basename(f)})`, suites: [] };
};

// ── collect: the GitHub API → the history folder ───────────────────────────
function gh(args) { return execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 << 20 }); }
function collect(dir, env = process.env) {
  const repo = env.GITHUB_REPOSITORY, run = env.GITHUB_RUN_ID, upto = Number(env.GITHUB_RUN_ATTEMPT || 1);
  if (!repo || !run) throw new Error("GITHUB_REPOSITORY and GITHUB_RUN_ID are needed to collect");
  fs.mkdirSync(path.join(dir, "artifacts"), { recursive: true });
  const jobs = [];
  for (let a = 1; a <= upto; a++) {
    const pages = gh(["api", "--paginate", `repos/${repo}/actions/runs/${run}/attempts/${a}/jobs?per_page=100`, "--jq", ".jobs[]"]);
    for (const line of pages.split("\n").filter(Boolean)) {
      const j = JSON.parse(line);
      if (!/^(shard \(\d+\)|test)$/.test(j.name)) continue;   // `test`: what this report said of that attempt
      const bad = (j.steps || []).find(s => s.conclusion === "failure" || s.conclusion === "cancelled");
      jobs.push({ attempt: a, name: j.name, conclusion: j.conclusion, failedStep: bad ? bad.name : "", started_at: j.started_at, completed_at: j.completed_at });
    }
  }
  const arts = JSON.parse(gh(["api", "--paginate", `repos/${repo}/actions/runs/${run}/artifacts?per_page=100`, "--jq", "[.artifacts[] | select(.name | test(\"^shard-[0-9]+$\")) | {id, name, created_at, expired}]"])
    .replace(/\]\s*\[/g, ","));
  const kept = [];
  for (const a of arts) {
    if (a.expired) continue;
    const d = path.join(dir, "artifacts", String(a.id));
    fs.mkdirSync(d, { recursive: true });
    const zip = path.join(d, "a.zip");
    fs.writeFileSync(zip, execFileSync("gh", ["api", `repos/${repo}/actions/artifacts/${a.id}/zip`], { maxBuffer: 512 << 20 }));
    try { execFileSync("unzip", ["-o", "-j", "-q", zip, "shard-*.json", "-d", d]); } catch { /* an artifact with no result file: the shard said nothing */ }
    fs.rmSync(zip, { force: true });
    kept.push({ id: a.id, name: a.name, created_at: a.created_at });
  }
  fs.writeFileSync(path.join(dir, "jobs.json"), JSON.stringify(jobs, null, 1));
  fs.writeFileSync(path.join(dir, "artifacts.json"), JSON.stringify(kept, null, 1));
}

// ── the runs of each shard ─────────────────────────────────────────────────
// Each distinct run of `shard (n)` (keyed by its start time), oldest first,
// with the artifact it uploaded: the one named shard-<n> created while it ran.
function runsFrom({ inDir, shards, history, attempt = 1 }) {
  const runs = {};
  const jobs = history ? readJson(path.join(history, "jobs.json")) : null;
  const arts = history ? (readJson(path.join(history, "artifacts.json")) || []) : [];
  for (let n = 1; n <= shards; n++) {
    const latestFile = path.join(inDir, `shard-${n}.json`);
    if (!jobs || !jobs.length) { runs[n] = [{ attempt, result: readResult(latestFile), job: null }]; continue; }
    // One entry per distinct run, from the earliest attempt that ran it (a
    // copy in a later attempt has the same start time and the same outcome).
    const byStart = new Map();
    for (const j of jobs.filter(x => x.name === `shard (${n})`).sort((a, b) => a.attempt - b.attempt)) {
      const k = j.started_at || `attempt-${j.attempt}`;
      if (!byStart.has(k)) byStart.set(k, j);
    }
    const distinct = [...byStart.values()].sort((a, b) => String(a.started_at).localeCompare(String(b.started_at)));
    const list = distinct.map((j, i) => {
      const t0 = Date.parse(j.started_at || ""), t1 = Date.parse(j.completed_at || "") + 120e3;
      const art = arts.filter(a => a.name === `shard-${n}` && Date.parse(a.created_at) >= t0 && Date.parse(a.created_at) <= t1)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      const latest = i === distinct.length - 1;
      let result = art ? readResult(path.join(history, "artifacts", String(art.id), `shard-${n}.json`)) : null;
      if (!result && latest) result = readResult(latestFile);
      const judged = jobs.find(x => x.name === "test" && x.attempt === j.attempt);
      return { attempt: j.attempt, result, testWas: judged ? judged.conclusion : "", job: { conclusion: j.conclusion, failedStep: j.failedStep } };
    });
    runs[n] = list.length ? list : [{ attempt, result: readResult(latestFile), job: null }];
  }
  return runs;
}

function main() {
  const inDir = flag("in", "/tmp/steward-shards");
  const shards = Number(flag("shards", "8"));
  const history = flag("history", "");
  if (has("collect")) {
    if (!history) { console.error("--collect needs --history <dir>"); process.exit(2); }
    try { collect(history); }
    catch (e) { console.log(`${Y}could not read the run's attempts from GitHub (${e.message.split("\n")[0]}); judging the latest results and the matrix's result only${Z}`); fs.rmSync(path.join(history, "jobs.json"), { force: true }); }
  }
  const today = quarantine.todayUTC();
  const q = quarantine.load(flag("quarantine", quarantine.FILE));
  const runs = runsFrom({ inDir, shards, history, attempt: Number(process.env.GITHUB_RUN_ATTEMPT || 1) });
  // LANES-1: the plan must be this lane's and hold every suite the lane requires; anything else is red.
  let want = [], planProblem = [];
  try { want = laneSuites.want(); } catch (e) { planProblem = [e.message]; }
  const v = verdict({
    want, shards, runs, lane: laneSuites.lane(), planProblems: planProblem,
    quarantine: quarantine.active(q.entries, today), quarantineProblems: q.problems,
    shardJobsResult: flag("shard-result", ""),
  });
  const runUrl = process.env.GITHUB_RUN_ID && process.env.GITHUB_REPOSITORY
    ? `https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : "";
  const md = markdown(v, { runUrl });
  for (const r of v.reds) console.log(`  ${R}${r.kind.padEnd(10)}${Z} ${r.shard ? `[${r.shard}] ` : ""}${r.line}`);
  for (const x of v.quarantined) console.log(`  ${Y}QUARANTINED${Z} [${x.shard}] ${x.line} · ${x.cause} · gates again ${x.until}`);
  for (const n of v.notes) console.log(`  note: ${n}`);
  const mdOut = flag("md", ""), jsonOut = flag("json", "");
  if (mdOut) { fs.mkdirSync(path.dirname(path.resolve(mdOut)), { recursive: true }); fs.writeFileSync(mdOut, md); }
  if (jsonOut) { fs.mkdirSync(path.dirname(path.resolve(jsonOut)), { recursive: true }); fs.writeFileSync(jsonOut, JSON.stringify({ today, ...v }, null, 1) + "\n"); }
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, "\n" + md);
  if (v.green) {
    // Never "all passed first time" when a quarantined suite needed its retry or failed.
    console.log(`${G}GREEN: ${v.quarantined.length ? `${v.firstTime} of ${v.suites} suites passed on their first run; ${v.quarantined.length} quarantined did not gate.` : `all ${v.suites} suites passed on their first run, in every shard.`}${Z}`);
    return 0;
  }
  console.log(`${R}NOT GREEN: ${v.reds.length} red (${[...new Set(v.reds.map(r => r.kind))].join(", ")}). ${v.firstTime} of ${v.suites} suites passed on their first run.${Z}`);
  return 1;
}

if (require.main === module) process.exit(main());
module.exports = { runsFrom, collect };
