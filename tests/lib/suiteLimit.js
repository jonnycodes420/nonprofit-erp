// tests/lib/suiteLimit.js · EVERY SUITE HAS ITS OWN TIME LIMIT, WELL UNDER THE SHARD JOB'S.
//
// PR #891, shard 5: give3-pages (about a minute) went silent and held the shard until GitHub
// cancelled the job at 70 minutes. A cancelled shard writes no result, so the gate said DEAD and
// named nothing. tests/lib/run-suite.sh now runs every suite through this file: a suite past its
// limit is stopped with everything it started, its log ends with a STALLED line, and it is red.
// The shard then runs its other suites and reports as usual.
//
// THE LIMIT is three times the suite's recorded seconds (this run's plan.json), at least 5 minutes
// and at most 45. Over 167 shard runs in December 2026 no suite took more than 2.2 times its
// median, and import-systems, the longest, peaked at 39 minutes. A suite never timed gets 20; with
// no plan (the Repeat workflow) every suite gets 45. SUITE_LIMIT_SECS overrides all of it.
//
//   node tests/lib/suiteLimit.js <name> <file> [seconds already used] [log]
//     exits as the suite did, or 124 when it was stopped (even if the suite then exits 0)
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const { envOf } = require("./suites");
const { clearLeftoverJobs } = require("./leftoverJobs");
const { report } = require("./stallReport");
const TIMES = 3, MIN_S = 300, MAX_S = 2700, NEW_S = 1200, STALLED_RC = 124;

function limitFor(name, plan, override) {
  if (Number(override) > 0) return Number(override);
  if (!plan) return MAX_S;
  const row = (plan.shards || []).flat().find(s => s.name === name);
  if (!row || !Number.isFinite(row.secs) || (plan.untimed || []).includes(name)) return NEW_S;
  return Math.min(MAX_S, Math.max(MIN_S, Math.round(TIMES * row.secs)));
}

function readPlan() {
  try { return JSON.parse(fs.readFileSync(path.join(process.env.SHARD_OUT || "/tmp/steward-shards", "plan.json"), "utf8")); }
  catch { return null; }
}

// The last thing the suite said, one plain line.
function lastLine(log) {
  try {
    const lines = fs.readFileSync(log, "utf8").replace(/\x1b\[[0-9;]*m/g, "").split("\n").map(l => l.replace(/[\x00-\x1f]/g, " ").replace(/ +/g, " ").trim()).filter(Boolean);
    return (lines.pop() || "").slice(0, 140);
  } catch { return ""; }
}

function main([name, file, used, log]) {
  const limit = limitFor(name, readPlan(), process.env.SUITE_LIMIT_SECS);
  const left = Math.max(1, limit - (Number(used) || 0));   // the retry shares its suite's limit
  // Its own process group, so what the suite started (a mock server, a child server) stops with it.
  // CI-SPEED-2: `import-systems@neon` runs with SYSTEMS=neon.
  const child = spawn(process.execPath, [file], { stdio: "inherit", detached: true, env: { ...process.env, ...envOf(name) } });
  const group = sig => { try { process.kill(-child.pid, sig); } catch { /* already gone */ } };

  // How long it had been silent: the log's size, looked at once a second.
  const size = () => { try { return fs.fstatSync(1).size; } catch { return 0; } };
  let seen = size(), spoke = performance.now(), stalled = false, quiet = 0;
  const watch = setInterval(() => { const n = size(); if (n !== seen) { seen = n; spoke = performance.now(); } }, 1000);

  const timer = setTimeout(() => {
    stalled = true;
    quiet = Math.round((performance.now() - spoke) / 1000);
    clearInterval(watch);
    const stop = () => {
      group("SIGTERM");                                    // Playwright closes its browser on this
      setTimeout(() => group("SIGKILL"), 5000).unref();
    };
    // CI-SPEED-2: first, what the server and the database were doing (tests/lib/stallReport.js), while it is still true.
    // Ten seconds at most; the suite is stopped whatever becomes of it.
    if (!log) return stop();
    Promise.race([report(name).then(t => fs.writeFileSync(`${log.replace(/\.log$/, "")}.stall.txt`, t)), new Promise(r => setTimeout(r, 10000))]).catch(() => {}).then(stop);
  }, left * 1000);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"])
    process.on(sig, () => { group("SIGKILL"); process.exit(128 + os.constants.signals[sig]); });

  child.on("error", e => { console.log(`could not start ${file}: ${e.message}`); process.exit(1); });
  child.on("exit", async (code, sig) => {
    clearInterval(watch); clearTimeout(timer);
    if (stalled) group("SIGKILL");
    await clearLeftoverJobs();   // CI-SPEED-2: a job its own server left mid-run would hold up every suite after it
    if (!stalled) process.exit(code === null ? 128 + (os.constants.signals[sig] || 1) : code);
    const last = log ? lastLine(log) : "";
    fs.writeSync(1, `\nSTALLED: ${name} was still running at its ${limit}s limit and was stopped, ${quiet}s after its last output.${last ? ` Last line: ${last}` : ""}\n`);
    process.exit(STALLED_RC);
  });
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { limitFor, STALLED_RC };
