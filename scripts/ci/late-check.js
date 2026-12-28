#!/usr/bin/env node
// scripts/ci/late-check.js · FIX-129. WHEN MAIN MOVED DURING A RUN, THE LIMITS ARE CHECKED AGAIN BEFORE THE MERGE.
//
// A pull request's run tests it on top of main as main was when the run began, and it merges on top of main as it is then.
// On 27 Dec two PRs each kept Donors under its 520 KB; together they were 520.4. The only file they shared was a document,
// so nothing that compares files could have stopped them. This is the last thing the `test` job does on a pull request:
//
//   late-check.js start     has main moved since the commit this run tested? No: say so, and nothing else runs. Yes: put
//                           today's main under the PR in this folder (a clash is red, in plain words), and say moved=true.
//   late-check.js check     on that mix: (a) the guards job's own scans, read from ci.yml; page-budget; Home's first look;
//                           (b) the suites that BOTH changes reach (affected.js: own file, import or route), shortest first,
//                           up to BOTH_S seconds, naming the ones left for main's own full run.
//                           Then main is asked once more. If it moved again, (a) runs once more on the newer mix, and
//                           that is the end of it: main's own run is the net after that, as it always was.
//
// It only adds. Nothing here is written down as a pass: main's run after such a merge is a tree nobody has tested whole, and
// tree-already-passed.js, which knows only trees and finished runs, runs everything on it.
//
// Reads git, ci.yml and the suites; `check` needs what a shard needs (Postgres on SHARD_PGPORT, Playwright, both
// node_modules). Writes the report to $GITHUB_STEP_SUMMARY and $LATE_DIR/report.md, and nothing to GitHub.
// Exit 0 when nothing broke, 1 when something did.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawn } = require("child_process");

const ROOT = process.cwd();
const DIR = process.env.LATE_DIR || path.join(os.tmpdir(), "late-check");
const STATE = path.join(DIR, "state.json");
const BOTH_S = 300;                                             // the suites both changes reach get this long, by their recorded times
const REACH = new Set(["own", "import", "route"]);              // affected.js's strong reasons; a shared name or folder is not one
const WHOLE = ["page-budget", "perf-app"];                      // the suites that hold a limit on the whole product

const git = (...a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 }).trim();
const isSha = v => /^[0-9a-f]{40}$/.test(v || "");
const short = s => s.slice(0, 7);
const names = range => git("diff", "--name-only", range).split("\n").filter(Boolean);
const sleep = s => execFileSync("sleep", [String(s)]);

// main as GitHub has it now. Asked five times before giving up: a PR is not red for one lost connection.
function mainNow() {
  for (let i = 1; ; i++) {
    try { const sha = git("ls-remote", "origin", "refs/heads/main").split(/\s/)[0]; if (isSha(sha)) return sha; throw new Error("no main there"); }
    catch (e) { if (i === 5) throw new Error(`could not ask GitHub where main is (${String(e.message).split("\n")[0]})`); sleep(i * (process.env.LATE_NO_WAIT ? 0 : 3)); }
  }
}

// What this run tested: GitHub's own merge of the PR (HEAD^2) into main as it was (HEAD^1). Read from the commit itself,
// because a shallow checkout says it has no parents.
function tested() {
  const p = git("cat-file", "-p", "HEAD").split("\n\n")[0].split("\n").filter(l => l.startsWith("parent ")).map(l => l.slice(7));
  if (p.length !== 2) throw new Error("this checkout is not a pull request's merge commit, so there is no main to compare");
  return { main: p[0], pr: p[1] };
}

// Put `main` under the PR, here. { clash: [files] } when git cannot.
function mix(pr, main) {
  const shallow = git("rev-parse", "--is-shallow-repository") === "true";
  git("fetch", "-q", "--no-tags", ...(shallow ? ["--unshallow"] : []), "origin", main, pr);
  git("checkout", "-q", "-f", "--detach", pr);
  try { git("-c", "user.name=late-check", "-c", "user.email=late-check@localhost", "merge", "-q", "--no-edit", main); return { clash: null }; }
  catch (e) {
    const clash = git("diff", "--name-only", "--diff-filter=U").split("\n").filter(Boolean);
    if (!clash.length) throw e;
    git("merge", "--abort");
    return { clash };
  }
}

// ── what runs ──────────────────────────────────────────────────────────────
// The guards job's own steps, from the ci.yml that is here after the merge, less the installs: a scan added there is run here.
function guardSteps(text = fs.readFileSync(path.join(ROOT, ".github", "workflows", "ci.yml"), "utf8")) {
  const yaml = (() => { try { return require("js-yaml"); } catch { return require(path.join(ROOT, "client", "node_modules", "js-yaml")); } })();
  const steps = yaml.load(text).jobs.guards.steps.filter(s => s.run && !/^npm ci\b/.test(s.run.trim()));
  if (steps.length < 10) throw new Error(`ci.yml's guards job has only ${steps.length} scans to run again`);
  return steps.map(s => ({ name: s.name || s.run.split("\n")[0], run: s.run }));
}
const bash = (cmd, env = process.env) => new Promise(res => {
  let out = "";
  const p = spawn("bash", ["-eo", "pipefail", "-c", cmd], { cwd: ROOT, env });
  p.stdout.on("data", d => { out += d; }); p.stderr.on("data", d => { out += d; });
  p.on("close", rc => res({ rc: rc ?? 1, out }));
});
async function runGuards() {
  const todo = guardSteps(), rows = [];
  await Promise.all([0, 1, 2, 3].map(async () => { for (let s; (s = todo.shift());) { const r = await bash(s.run); rows.push({ name: s.name, ok: r.rc === 0, why: lastLine(r.out), out: r.out }); } }));
  return rows;
}
const lastLine = out => (out.trim().split("\n").filter(l => /FAIL|error|::error|✗/i.test(l)).pop() || out.trim().split("\n").pop() || "").replace(/\x1b\[\d+m/g, "").trim().slice(0, 300);

// The suites that both the PR's change and main's reach, shortest first, up to `budget` seconds; and the ones left over.
// A suite with no time on record (secsOf says null) is left over: nothing says it would fit.
function pickBoth(a, b, secsOf, { budget = BOTH_S, not = [] } = {}) {
  const both = [...a.keys()].filter(s => REACH.has(a.get(s).tier) && b.has(s) && REACH.has(b.get(s).tier) && !not.includes(s))
    .map(s => ({ suite: s, secs: secsOf(s), pr: a.get(s).reason, main: b.get(s).reason }))
    .sort((x, y) => (x.secs ?? Infinity) - (y.secs ?? Infinity) || x.suite.localeCompare(y.suite));
  const run = [], left = [];
  let spent = 0;
  for (const s of both) { if (s.secs !== null && !left.length && spent + s.secs <= budget) { run.push(s); spent += s.secs; } else left.push(s); }
  return { run, left };
}
function timings() {
  try { const j = JSON.parse(fs.readFileSync(path.join(ROOT, process.env.SHARD_TIMINGS || ".generated/suite-timings.json"), "utf8")); return j.suites || j; } catch { return {}; }
}
function both({ tested: was, now, pr }) {
  const A = require(path.join(ROOT, "scripts", "ci", "affected.js"));
  const { discover } = require(path.join(ROOT, "tests", "lib", "suites.js"));
  const Q = require(path.join(ROOT, "tests", "lib", "quarantine.js"));
  const suites = discover().run, t = timings();
  // A split suite is timed by its parts.
  const secsOf = s => (Number.isFinite(t[s]) ? t[s] : Object.keys(t).filter(k => k.startsWith(`${s}@`)).reduce((n, k) => n + t[k], 0) || null);
  const reach = range => A.relevance(names(range), range, suites);
  const fork = git("merge-base", pr, now);
  return pickBoth(reach(`${fork}..${pr}`), reach(`${was}..${now}`), secsOf, { not: [...WHOLE, ...Q.active(Q.load().entries, Q.todayUTC()).keys()] });
}

// page-budget, Home's first look and `extra`, on a server and client built from what is here now. As `npm run affected` runs them:
// one shard, in this order, no second chance.
async function runSuites(extra) {
  const A = require(path.join(ROOT, "scripts", "ci", "affected.js"));
  const run = [{ suite: "page-budget" }, { suite: "perf-app", leg: "first-look" }, ...extra];
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "late-suites-"));
  const env = { ...A.runEnv({ run }, run.map(r => r.suite), null, out), SHARD_BROWSER_SUITES: "", SUITE_LOG_DIR: path.join(DIR, "logs") };
  const rc = await new Promise(res => spawn("bash", ["tests/run-all.sh"], { cwd: ROOT, env, stdio: "inherit" }).on("close", c => res(c ?? 1)));
  const got = A.readResults(out), said = new Map(got.map(r => [r.name, r]));
  const rows = run.map(r => { const g = said.get(r.suite); return { name: r.leg ? "Home's first look" : r.suite, ok: !!g && g.rc === 0 && !g.flaky && !g.missing, why: g ? [g.last, g.err].filter(Boolean).join(" · ").slice(0, 300) : "it never ran" }; });
  for (const g of got) if (g.rc !== 0 && !run.some(r => r.suite === g.name)) rows.push({ name: g.name, ok: false, why: g.last || "" });
  if (rc !== 0 && rows.every(r => r.ok)) rows.push({ name: "the run itself", ok: false, why: `it ended with ${rc}` });
  return rows;
}

// ── the order of it (the test hands in its own `is`) ───────────────────────
async function check(state, is) {
  const rounds = [];
  const limits = async (extra, over) => { const rows = [...await is.guards(), ...await is.suites(extra)]; rounds.push({ now: over, rows }); return rows.every(r => r.ok); };
  const pick = is.both(state);
  let ok = await limits(pick.run, state.now), clash = null;
  if (ok) {
    const again = is.mainNow();
    if (again !== state.now) {
      clash = is.mix(state.pr, again).clash;
      if (clash) { ok = false; rounds.push({ now: again, rows: [] }); }
      else { is.refresh(state.now, again); ok = await limits([], again); }
    }
  }
  return { ok, rounds, clash, pick };
}

const clashLine = (files, now) => `This change and main (${short(now)}) now edit the same lines, so they can't be put together: ${files.slice(0, 8).join(", ")}${files.length > 8 ? ` and ${files.length - 8} more` : ""}. Merge main into the branch, settle those files and push.`;
function report(state, r) {
  const out = [`**Late check: ${r.ok ? "green" : "RED"}.** Main moved while this ran: every suite above ran on top of ${short(state.tested)}, and main is now ${short(r.rounds.length ? r.rounds[r.rounds.length - 1].now : state.now)}.`];
  if (state.merged && state.merged.length) out.push(`Merged since: ${state.merged.slice(0, 5).join("; ")}${state.merged.length > 5 ? `; and ${state.merged.length - 5} more` : ""}.`);
  r.rounds.forEach((x, i) => {
    const red = x.rows.filter(y => !y.ok);
    out.push("", `${i ? "Main moved once more, so the limits ran again" : "Run again"} on top of ${short(x.now)}: ${x.rows.length - red.length} of ${x.rows.length} passed (${x.rows.map(y => y.name).join(", ") || "nothing ran"}).`);
    for (const y of red) out.push(`- RED **${y.name}**: ${y.why}`);
  });
  if (r.clash) out.push("", clashLine(r.clash, r.rounds.length ? r.rounds[r.rounds.length - 1].now : state.now));
  else if (!r.ok) out.push("", "This change passed on the main it started from, and fails on today's. Merge main into the branch, fix it there and push. If main is red for the same thing, main is what to fix.");
  if (r.pick) out.push("", r.pick.left.length ? `Both changes also reach ${r.pick.left.length} suite(s) there was no time for here, which main's own full run has: ${r.pick.left.map(s => s.suite).join(", ")}.` : "Every suite that both changes reach ran again here.");
  return out.join("\n") + "\n";
}
function say(md) {
  fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(path.join(DIR, "report.md"), md);
  console.log(md); if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, "\n" + md);
}
const output = (k, v) => { if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`); };

function start() {
  const { main, pr } = tested(), now = mainNow();
  if (now === main) { output("moved", "false"); console.log(`Main is still ${short(main)}, the commit this run tested on. Nothing to check again.`); return 0; }
  const { clash } = mix(pr, now), state = { tested: main, now, pr, merged: clash ? [] : git("log", "--format=%s", `${main}..${now}`).split("\n").filter(Boolean) };
  fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(STATE, JSON.stringify(state));
  output("moved", "true");
  if (clash) { say(report(state, { ok: false, rounds: [], clash })); return 1; }
  console.log(`Main moved from ${short(main)} to ${short(now)} while this ran. Today's main is now under this change, here.`);
  return 0;
}

async function main() {
  if (process.argv[2] === "start") return start();
  if (process.argv[2] !== "check") { console.error("usage: late-check.js start | check"); return 2; }
  const state = JSON.parse(fs.readFileSync(STATE, "utf8"));
  const r = await check(state, {
    both, mainNow, mix, suites: runSuites,
    guards: async () => { const rows = await runGuards(); for (const x of rows) if (!x.ok) console.log(`── ${x.name}\n${x.out.slice(-4000)}`); return rows; },
    refresh: (was, now) => { if (names(`${was}..${now}`).some(f => /(^|\/)package-lock\.json$/.test(f))) execFileSync("bash", ["-c", "npm ci && npm ci --prefix client"], { cwd: ROOT, stdio: "inherit" }); },
  });
  say(report(state, r));
  return r.ok ? 0 : 1;
}

if (require.main === module) main().then(c => process.exit(c), e => { console.error(`::error::the late check could not run: ${e.message}`); process.exit(1); });
module.exports = { check, pickBoth, guardSteps, report, tested, mix, BOTH_S };
