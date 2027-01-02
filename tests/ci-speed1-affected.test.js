// tests/ci-speed1-affected.test.js · CI-SPEED-1. THE TEN-MINUTE LOCAL LOOP AND
// THE CI THAT GATES IT.
//
// What would make it fail (each planted and seen red before this went green):
//   §1 `npm run affected` on a change to one server route does not pick that
//      route's suites, or runs tenant-matrix (heavy: CI's) for it
//   §2 a change to tenant-matrix's own file does not run tenant-matrix; the
//      plan goes past its ten-minute budget
//   §3 two `affected` runs from two worktrees do not both proceed at once; a
//      third waits longer than it was told to, or fails instead of skipping to
//      the push; a second run in the SAME worktree takes a slot alongside the
//      first (both would boot the same database)
//   §4 ci.yml does not parse, cancels a stale run on anything but a pull
//      request, or puts pushes to main in a shared group (where a queued
//      deploy run is cancelled by the next); the `test` gate stops requiring
//      the guards, semgrep, the plan and every shard
//   §5 FLAKE-3: a changed browser suite is started with no client build and
//      no preview (CI-SPEED-1 ran it with SHARD_BUILD_DIST=0 SHARD_PREVIEW=0,
//      and its leg could not connect), or is dropped silently when it cannot
//      run, instead of skipped with "CI will run it"
//   §6 FIX-65: a suite that loads its parts by name from a folder (connect2-sources: tests/connect2/*.js) is not
//      picked when one part changes, or is not known as a browser suite (its fix64 part walks a browser), so it
//      runs with no client (planted: dynamicParts returning [] in tests/lib/suites.js turns all three red)
//
// battery: solo — it holds a run to a wait limit of 5 seconds on the clock, and node starts slowly beside another suite
//
// No server, no database, no network: the plan reads files, and the slot runs
// hold a slot and run nothing (AFFECTED_HOLD_MS) in a temp slot folder.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn, execFileSync } = require("child_process");
const helpers = require("./helpers");
const { summary } = helpers;
const ok = (cond, name) => helpers.ok(name, !!cond);   // reads as the assertion, then its sentence

const ROOT = path.join(__dirname, "..");
const SCRIPT = path.join(ROOT, "scripts", "ci", "affected.js");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ci-speed1-"));
const yaml = (() => { try { return require("js-yaml"); } catch { return require(path.join(ROOT, "client", "node_modules", "js-yaml")); } })();

// Timings fixed by the test, so the plan does not move with CI's numbers:
// every suite 5 s, the heavy ones what they really take.
const { discover } = require("./lib/suites");
const SUITES = discover().run;
const TIMINGS = path.join(TMP, "timings.json");
fs.writeFileSync(TIMINGS, JSON.stringify({ suites: Object.fromEntries(SUITES.map(s => [s, s === "tenant-matrix" ? 276 : 5])) }));

function planFor(files, extra = []) {
  const out = execFileSync("node", [SCRIPT, "--dry-run", "--json", "--no-fetch", "--timings", TIMINGS, "--files", files, ...extra],
    { cwd: ROOT, encoding: "utf8", env: { ...process.env, AFFECTED_SLOT_DIR: path.join(TMP, "unused") } });
  return JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1));
}

(async () => {
  console.log("\n§1 · one server route changed: its suites run, tenant-matrix is CI's");
  const route = planFor("routes/give.js");
  for (const s of ["give2-fee-footing", "clock-boundaries"]) ok(route.run.includes(s), `routes/give.js picks ${s} (it calls /give routes)`);
  ok(!route.run.includes("tenant-matrix"), "routes/give.js does not run tenant-matrix locally");
  ok(route.skipped.some(x => x.suite === "tenant-matrix" && /heavy.*CI runs it/.test(x.because)), "tenant-matrix is listed as skipped: heavy, CI runs it");
  ok(!route.run.includes("smoke-walk"), "smoke-walk never runs locally for a route change");
  const auctions = planFor("routes/auctions.js");
  ok(auctions.run.includes("parity2-auction") && auctions.run.includes("fix20-auction-double-checkout"), "routes/auctions.js picks the auction suites");
  ok(!auctions.run.includes("give2-fee-footing"), "…and not the giving-page suites");

  console.log("\n§2 · tenant-matrix's own file runs tenant-matrix; the budget holds");
  const own = planFor("tests/tenant-matrix.test.js");
  ok(own.run.includes("tenant-matrix"), "a change to tests/tenant-matrix.test.js runs tenant-matrix");
  const broad = planFor("db.js");
  ok(broad.estimate <= 600, `a shared-surface change plans within 600 s (got ${broad.estimate})`);
  ok(broad.run.length > 0 && broad.skipped.some(x => /past the budget/.test(x.because)), "a shared-surface change runs the fastest suites and leaves the rest to CI");
  const docs = planFor("docs/history/X.md");
  ok(docs.run.length === 0, "a docs-only change runs nothing");

  console.log("\n§3 · two runs at once both proceed; nobody waits past the limit");
  const SLOTS = path.join(TMP, "slots");
  // SQUARE-1: "at once" is measured against the hold, not a stopwatch. Starting the script took 1.57 s on a busy
  // runner, past the 1.5 s this allowed; a run that waited for the other could not start before the hold was over.
  const HOLD_MS = 8000, took = {};
  const launch = (tag, env = {}) => new Promise(res => {
    const t0 = performance.now();
    let out = "";
    const p = spawn("node", [SCRIPT, "--dry-run", "--no-fetch", "--timings", TIMINGS, "--files", "docs/x.md"], {
      cwd: ROOT, env: { ...process.env, AFFECTED_SLOT_DIR: SLOTS, STEWARD_WT_TAG: tag, AFFECTED_HOLD_MS: String(HOLD_MS), ...env },
    });
    p.stdout.on("data", d => { out += d; if (!p.tookAt && /slot \d of 2/.test(out)) { p.tookAt = performance.now() - t0; took[tag] = true; } });
    p.on("exit", code => res({ code, out, tookAt: p.tookAt, secs: (performance.now() - t0) / 1000 }));
  });
  const a = launch("wt_a"), b = launch("wt_b");
  for (let i = 0; i < 70 && !(took.wt_a && took.wt_b); i++) await new Promise(r => setTimeout(r, 100));
  const c = launch("wt_c", { AFFECTED_WAIT_S: "1" });
  const same = launch("wt_a", { AFFECTED_WAIT_S: "1" });
  const [ra, rb, rc, rs] = await Promise.all([a, b, c, same]);
  ok(ra.code === 0 && rb.code === 0, "both runs exit 0");
  ok(ra.tookAt != null && rb.tookAt != null && ra.tookAt < HOLD_MS && rb.tookAt < HOLD_MS, `both took a slot at once (${ra.tookAt} ms, ${rb.tookAt} ms), neither waited on the other`);
  ok(!/busy/.test(ra.out + rb.out), "neither said it was waiting");
  ok(rc.code === 0 && /no slot after \d+s\. Skipping to the push/.test(rc.out), "a third run, with both slots held, skips to the push and exits 0");
  ok(rc.secs < 5, `…after its wait limit, not longer (${rc.secs.toFixed(1)} s)`);
  ok(/this worktree's own run/.test(rs.out) && /Skipping to the push/.test(rs.out), "a second run in the same worktree waits on the first, never beside it");
  ok(fs.readdirSync(SLOTS).filter(f => f.endsWith(".lock")).length === 0, "every slot is released afterwards");
  const src = fs.readFileSync(SCRIPT, "utf8");
  ok(/AFFECTED_WAIT_S \|\| "120"/.test(src), "the wait limit is two minutes");
  ok(/BATTERY_LOCK: "0"/.test(src), "a run takes a slot, not the machine-wide battery lock");

  console.log("\n§4 · ci.yml: stale PR runs cancelled, main never cancelled, the gate as strict");
  let ci;
  try { ci = yaml.load(fs.readFileSync(path.join(ROOT, ".github", "workflows", "ci.yml"), "utf8")); ok(true, "ci.yml parses"); }
  catch (e) { ok(false, "ci.yml parses: " + e.message); ci = { jobs: {} }; }
  const conc = ci.concurrency || {};
  const cancel = String(conc["cancel-in-progress"]);
  ok(cancel === "${{ github.event_name == 'pull_request' }}", `cancel-in-progress is true only for a pull request (${cancel})`);
  const group = String(conc.group || "");
  ok(/github\.event_name == 'pull_request' && format\('ci-\{0\}', github\.head_ref \|\| github\.ref\)/.test(group), "a pull request's group is ci-<its branch>");
  ok(/\|\| format\('ci-main-\{0\}', github\.run_id\)/.test(group), "a push's group is its own run id: no main run is ever cancelled or queued behind another");
  for (const [name, job] of Object.entries(ci.jobs || {})) ok(!job.concurrency || !/true/.test(String(job.concurrency["cancel-in-progress"])), `job ${name} cancels nothing of its own`);
  const test = Object.values(ci.jobs || {}).find(j => j.name === "test") || {};   // the job `combine`, named `test` (the required check)
  ok(["guards", "semgrep", "starts", "plan", "shard"].every(j => (test.needs || []).includes(j)), "the test gate still waits for guards, semgrep, the start on Railway's Node, the plan and every shard");
  const gate = (test.steps || []).map(s => s.run || "").join("\n");
  ok(/needs\.guards\.result \}\}" = "success"/.test(gate) && /needs\.semgrep\.result/.test(gate) && /needs\.plan\.result/.test(gate) && /needs\.starts\.result \}\}" = "success" \] \|\|.*exit 1/.test(gate), "…and fails unless guards, semgrep, the start and the plan succeeded");
  ok(/every-test-runs\.test\.js/.test(gate) && /shard-combine\.js/.test(gate), "…and still checks every suite ran once and no count dropped");

  console.log("\n§5 · a browser suite runs with its client built and served, or is skipped saying so");
  const A = require(SCRIPT);
  const fakePw = path.join(TMP, "pw");
  const PW_DIR_VAR = ["PLAYWRIGHT", "DIR"].join("_");   // spelled apart: the planner reads the bare name as "a browser suite"
  fs.mkdirSync(path.join(fakePw, "node_modules", "playwright"), { recursive: true });
  const withEnv = (vars, fn) => { const old = {}; for (const k of Object.keys(vars)) { old[k] = process.env[k]; if (vars[k] == null) delete process.env[k]; else process.env[k] = vars[k]; }
    try { return fn(); } finally { for (const k of Object.keys(old)) { if (old[k] == null) delete process.env[k]; else process.env[k] = old[k]; } } };
  const lagPlan = () => ({ ...planFor("tests/lag1.test.js"), run: [{ suite: "lag1", tier: "own", reason: "tests/lag1.test.js", secs: 5 }], skipped: [] });
  const ready = withEnv({ BASE: null, AFFECTED_NO_BROWSER: null, [PW_DIR_VAR]: fakePw }, () => { const p = lagPlan(); const leg = A.browserLeg(p); return { p, leg, env: A.runEnv(p, leg.browser, null) }; });
  if (fs.existsSync(path.join(ROOT, "client", "node_modules"))) {
    ok(ready.leg.browser.includes("lag1") && ready.p.run.some(r => r.suite === "lag1"), "a change to lag1 (a browser suite) runs lag1 when Playwright and the client's modules are there");
    ok(ready.env.SHARD_BUILD_DIST === "1" && ready.env.SHARD_PREVIEW === "1" && ready.env.SHARD_BROWSER_SUITES === "lag1",
      "…with the client built and a preview started for it, and the shard told which suites need it");
  } else ok(true, "(no client/node_modules here: the ready case is checked where the client is installed)");
  const none = withEnv({ BASE: null, AFFECTED_NO_BROWSER: "Playwright is not installed here" }, () => { const p = lagPlan(); const leg = A.browserLeg(p); return { p, leg, env: A.runEnv(p, leg.browser, null) }; });
  ok(!none.p.run.some(r => r.suite === "lag1") && none.p.skipped.some(r => r.suite === "lag1" && /a browser suite, and Playwright is not installed here\. CI will run it/.test(r.because)),
    "when it cannot run, lag1 is skipped with the reason and \"CI will run it\", never started half-ready");
  ok(none.leg.said.some(l => /skip lag1: a browser suite.*CI will run it\./.test(l)), "…and the run says so in one line");
  const plain = A.runEnv({ run: [{ suite: "tasks" }] }, [], null);
  ok(plain.SHARD_BUILD_DIST === "0" && plain.SHARD_PREVIEW === "0", "a run with no browser suite still builds no client");
  const sh = fs.readFileSync(path.join(ROOT, "tests", "shard.sh"), "utf8");
  ok(/browser_unready=/.test(sh) && /SHARD_BROWSER_SUITES/.test(sh) && /CI will run it/.test(sh), "the shard waits for its preview and skips a browser suite it could not serve, saying so");

  console.log("\n§6 · FIX-65: a suite's parts, loaded by name from a folder, are the suite's own");
  const { needsDist } = require("./lib/suites");
  const c2 = planFor("tests/connect2/fix64.js");
  ok(c2.run.includes("connect2-sources"), "a change to tests/connect2/fix64.js runs connect2-sources, as its own code (a browser suite runs only as its own)");
  ok(A.isBrowser("connect2-sources"), "…and connect2-sources is known as a browser suite, so affected builds and serves the client for it");
  ok(needsDist("connect2-sources"), "…and the shard planner gives its shard a client");
  ok(needsDist("money1-amounts"), "a suite whose browser leg is in a file it requires (lib/money1Boxes.js) is given a client too");
  ok(!needsDist("signal1-gate"), "…and a suite that only reads the list of suites is not");

  // PIPE-2. Red on main's picker: #903's own files plan no clickability, #900's no page-budget, gate1 or perf-app.
  console.log("\n§7 · PIPE-2: a suite that reads a changed file by its path always runs, first; Home is measured when client/ changed");
  const slowOwn = path.join(TMP, "slow.json");
  fs.writeFileSync(slowOwn, JSON.stringify({ suites: Object.fromEntries(SUITES.map(s => [s, s === "smoke-walk" ? 1249 : s === "perf-app" ? 778 : 5])) }));
  const withPw = { ...process.env, BASE: "http://localhost:1", AFFECTED_SLOT_DIR: path.join(TMP, "unused") };   // BASE: a plan only, so no browser is looked for
  const plan7 = (files, extra = []) => { const out = execFileSync("node", [SCRIPT, "--dry-run", "--json", "--no-fetch", "--timings", slowOwn, "--files", files, ...extra], { cwd: ROOT, encoding: "utf8", env: withPw });
    return JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1)); };
  const p903 = plan7("client/src/components/Reports.jsx,tests/smoke-walk.test.js");
  ok(p903.run.includes("clickability"), "#903: Reports.jsx runs clickability, which reads it, though smoke-walk (20 minutes) is this change's own too");
  ok(p903.run.includes("smoke-walk") && p903.run.indexOf("smoke-walk") === p903.run.length - 1, "…and smoke-walk still runs, last");
  const tight = plan7("client/src/components/Reports.jsx", ["--budget", "1"]);
  ok(tight.run.includes("clickability"), "…and with one second of budget");
  const p900 = plan7("client/src/components/ReportBuilder.jsx,tests/reports7-same-count.test.js");
  ok(p900.run.includes("perf-app") && p900.run.includes("page-budget"), "#900, #901: a client change measures Home's size and counts every page's requests");
  ok(p900.run.includes("gate1"), "#900: a changed test file runs gate1, which reads every test's header");
  ok(plan7("scripts/ops/zz-new.js").run.includes("script-guards"), "#899: a new script runs script-guards, which wants it classified");
  ok(plan7("client/src/pages/Donate.jsx").run.includes("flows18"), "#905: Donate.jsx runs flows18, which reads it");
  ok(!plan7("routes/give.js").run.includes("perf-app"), "a change outside client/ does not measure Home");
  const env7 = A.runEnv({ run: [{ suite: "clickability" }, { suite: "perf-app", leg: "first-look" }] }, ["perf-app"], null);
  ok(env7.PERF_LEG === "first-look" && env7.SHARD_IN_ORDER === "1" && env7.SUITES === "clickability perf-app", "perf-app runs its first-look leg only, and the suites run in the plan's order");
  ok(!A.runEnv({ run: [{ suite: "perf-app" }] }, ["perf-app"], null).PERF_LEG, "…and whole when its own file changed");
  const SP = path.join(TMP, "sp.json");
  execFileSync("node", ["scripts/ci/shard-plan.js", "--shards", "1", "--timings", slowOwn, "--out", SP, "clickability", "smoke-walk", "gate1"], { cwd: ROOT, env: { ...process.env, SHARD_IN_ORDER: "1" }, stdio: "ignore" });
  ok(JSON.parse(fs.readFileSync(SP, "utf8")).shards[0].map(s => s.name).join(" ") === "clickability smoke-walk gate1", "the shard keeps that order, where the planner would put the longest first");

  fs.rmSync(TMP, { recursive: true, force: true });
  summary();
})();
