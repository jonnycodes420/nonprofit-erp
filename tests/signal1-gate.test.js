// tests/signal1-gate.test.js · SIGNAL-1. GREEN MEANS EVERY SUITE IN EVERY SHARD PASSED THE FIRST TIME.
// @no-retry: this suite guards the gate that judges retries, so a second chance would hide its own failure.
//
// Builds fake CI runs (shard result files, and the jobs and artifacts of every
// attempt, as scripts/ci/merge-report.js collects them) and asks the gate:
//   §1 a clean run                                → green, exit 0
//   §2 a suite that passed only on its retry      → red, by name, with the first run's error
//   §3 a dead shard (no result; the job died in the battery) → red
//      and a killed shard whose result was written but whose job was cancelled → red
//   §4 a re-run: attempt 1's shard was red, attempt 2's copy is green → red, attempt named
//      (run 47675048646); an attempt that died at setup before any suite ran → a note, green
//   §5 quarantine: a retry-only suite quarantined until tomorrow → green, still reported;
//      on its until day → red; a refused entry (tenant-matrix) → red
//   §6 the matrix said a shard failed and no job could be read → red
//   §7 the local summary (shard-report, which `npm run affected` reads) exits 1 on a retry-only pass
//
// What would make it fail (each planted and seen red before this went green):
//   · gate-verdict ignores `flaky`/`tries` (a retry pass reads green)          → §2, §4 red
//   · gate-verdict ignores the job's conclusion (a killed shard with a file)   → §3 red
//   · merge-report reads only the newest artifact per shard (the old gate)     → §4 red
//   · quarantine.active keeps an entry on its until day                         → §5 red
// No server, no database, no network.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const helpers = require("./helpers");
const { summary } = helpers;
const ok = (cond, name) => helpers.ok(name, !!cond);

const ROOT = path.join(__dirname, "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "signal1-"));
const { entries } = require("./lib/suites");
const SUITES = entries();   // CI-SPEED-2: a split suite is its parts
const half = Math.ceil(SUITES.length / 2);
const SPLIT = [SUITES.slice(0, half), SUITES.slice(half)];
const A = SPLIT[0][0], B = SPLIT[1][0];   // the suites the scenarios make red

const clean = n => ({ shard: n, suites: SPLIT[n - 1].map(name => ({ name, rc: 0, secs: 1, last: "3 passed, 0 failed" })), numbers: { rc: 0, last: "ok" } });
const withSuite = (res, name, patch) => ({ ...res, suites: res.suites.map(s => (s.name === name ? { ...s, ...patch } : s)) });
const T = (h, m) => `2026-12-06T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00Z`;

// A fake run on disk: the latest results in in/, and (optionally) the history of every attempt.
let k = 0;
function fakeRun({ latest, attempts = null, quarantine = null }) {
  const dir = path.join(TMP, `run-${++k}`), inDir = path.join(dir, "in");
  fs.mkdirSync(inDir, { recursive: true });
  for (const [n, res] of Object.entries(latest)) if (res) fs.writeFileSync(path.join(inDir, `shard-${n}.json`), JSON.stringify(res));
  let history = "";
  if (attempts) {
    history = path.join(dir, "hist");
    const jobs = [], arts = [];
    let id = 1000;
    for (const a of attempts) if (a.test) jobs.push({ attempt: a.attempt, name: "test", conclusion: a.test, failedStep: "", started_at: T(14, 0), completed_at: T(14, 1) });
    for (const a of attempts) for (const j of a.jobs) {
      jobs.push({ attempt: a.attempt, name: `shard (${j.n})`, conclusion: j.conclusion, failedStep: j.failedStep || "", started_at: j.start, completed_at: j.end });
      if (j.result && !j.copied) {
        const d = path.join(history, "artifacts", String(++id)); fs.mkdirSync(d, { recursive: true });
        fs.writeFileSync(path.join(d, `shard-${j.n}.json`), JSON.stringify(j.result));
        arts.push({ id, name: `shard-${j.n}`, created_at: j.end });
      }
    }
    fs.writeFileSync(path.join(history, "jobs.json"), JSON.stringify(jobs));
    fs.writeFileSync(path.join(history, "artifacts.json"), JSON.stringify(arts));
  }
  const qf = path.join(dir, "quarantine.json");
  fs.writeFileSync(qf, JSON.stringify({ suites: quarantine || [] }));
  return { inDir, history, qf, dir };
}
function gate(run, { today = "2026-12-06", shardResult = "success" } = {}) {
  const args = ["scripts/ci/merge-report.js", "--in", run.inDir, "--shards", "2", "--quarantine", run.qf, "--shard-result", shardResult,
    "--md", path.join(run.dir, "report.md"), "--json", path.join(run.dir, "report.json")];
  if (run.history) args.push("--history", run.history);
  const r = spawnSync("node", args, { cwd: ROOT, encoding: "utf8", env: { ...process.env, GATE_TODAY: today, GITHUB_STEP_SUMMARY: "", GITHUB_RUN_ATTEMPT: "" } });
  let json = null; try { json = JSON.parse(fs.readFileSync(path.join(run.dir, "report.json"), "utf8")); } catch { /* none */ }
  const md = fs.existsSync(path.join(run.dir, "report.md")) ? fs.readFileSync(path.join(run.dir, "report.md"), "utf8") : "";
  return { rc: r.status, out: r.stdout + r.stderr, json, md };
}
const ok1 = n => ({ n, conclusion: "success", start: T(10, n), end: T(11, n) });

(async () => {
  // §1 clean
  const c = gate(fakeRun({ latest: { 1: clean(1), 2: clean(2) }, attempts: [{ attempt: 1, jobs: [{ ...ok1(1), result: clean(1) }, { ...ok1(2), result: clean(2) }] }] }));
  ok(c.rc === 0 && c.json && c.json.green && c.json.firstTime === SUITES.length && /^\*\*test: GREEN/.test(c.md),
    `§1 a clean run is green: every one of ${SUITES.length} suites passed on its first run (rc ${c.rc}${c.rc ? `: ${c.out.slice(-300)}` : ""})`);

  // §1b CI-SPEED-2: one part of a split suite is dropped (nothing else is wrong), then run whole in its parts' place
  const PART = SUITES.find(n => n.includes("@")), drop = n => ({ ...clean(n), suites: clean(n).suites.filter(s => s.name !== PART) });
  const c2 = gate(fakeRun({ latest: { 1: drop(1), 2: drop(2) } }));
  ok(PART && c2.rc === 1 && c2.json.reds.length === 1 && c2.json.reds[0].kind === "ONCE" && c2.json.reds[0].line === `${PART} never ran`,
    `§1 a split suite with one part missing is red, naming the part (rc ${c2.rc}: ${c2.json && c2.json.reds.map(r => r.line).join("; ").slice(0, 200)})`);

  // §2 retry-only
  const flaky = withSuite(clean(1), A, { tries: 2, flaky: true, firstLast: "2 passed, 1 failed", firstErr: "FAIL  §3 the total is $1,250.00" });
  const r2 = gate(fakeRun({ latest: { 1: flaky, 2: clean(2) }, attempts: [{ attempt: 1, jobs: [{ ...ok1(1), result: flaky }, { ...ok1(2), result: clean(2) }] }] }));
  const red2 = r2.json && r2.json.reds.find(x => x.kind === "RETRY" && x.suite === A);
  ok(r2.rc === 1 && !r2.json.green && red2 && /FAIL  §3 the total is \$1,250\.00/.test(red2.line),
    `§2 a suite that passed only on its retry is red, by name, with the first run's error (rc ${r2.rc})`);
  ok(/RETRY \| 1 \|/.test(r2.md) && /^\*\*test: RED, not green/.test(r2.md) && !/build is green/i.test(r2.md), "…and the report says RED in its first line, never that the build is green");

  // §3 dead shard: no result, job died in the battery step
  const dead = { n: 2, conclusion: "failure", failedStep: "The battery (shard 2 of 6)", start: T(10, 2), end: T(10, 40) };
  const r3 = gate(fakeRun({ latest: { 1: clean(1), 2: null }, attempts: [{ attempt: 1, jobs: [{ ...ok1(1), result: clean(1) }, dead] }] }));
  ok(r3.rc === 1 && r3.json.reds.some(x => x.kind === "DEAD" && x.shard === 2), `§3 a shard that left no result is red (rc ${r3.rc})`);
  ok(!r3.json.reds.some(x => x.kind === "ONCE"), "…as one line, not its suites listed as never run");
  const killed = { n: 2, conclusion: "cancelled", failedStep: "The battery (shard 2 of 6)", start: T(10, 2), end: T(11, 2), result: clean(2) };
  const r3b = gate(fakeRun({ latest: { 1: clean(1), 2: clean(2) }, attempts: [{ attempt: 1, jobs: [{ ...ok1(1), result: clean(1) }, killed] }] }));
  ok(r3b.rc === 1 && r3b.json.reds.some(x => x.kind === "DEAD" && x.shard === 2 && /cancelled/.test(x.line)),
    `§3 a killed shard whose result file reads green is red: every shard's exit counts (rc ${r3b.rc})`);

  // §4 re-run: attempt 1 red (the after-battery check, as on 47675048646), attempt 2 green; shard 1 copied
  const redNumbers = { ...clean(2), numbers: { rc: 1, last: "after-battery numbers: 1 of 165 org(s) left a stored total wrong" } };
  const rerun = fakeRun({ latest: { 1: clean(1), 2: clean(2) }, attempts: [
    { attempt: 1, jobs: [{ ...ok1(1), result: clean(1) }, { n: 2, conclusion: "failure", failedStep: "The battery (shard 2 of 6)", start: T(10, 2), end: T(11, 2), result: redNumbers }] },
    { attempt: 2, jobs: [{ ...ok1(1), result: clean(1), copied: true }, { n: 2, conclusion: "success", start: T(12, 0), end: T(13, 0), result: clean(2) }] },
  ] });
  const r4 = gate(rerun);
  ok(r4.rc === 1 && r4.json.reds.some(x => x.kind === "NUMBERS" && x.shard === 2 && /^attempt 1: /.test(x.line)),
    `§4 a red shard re-run to green is still red, with the attempt named (rc ${r4.rc})`);
  ok(r4.json.reds.length === 1, `…and a passed job copied into attempt 2 is one run, not two (${r4.json.reds.length} red)`);
  const flakyRerun = fakeRun({ latest: { 1: clean(1), 2: clean(2) }, attempts: [
    { attempt: 1, jobs: [{ ...ok1(1), result: clean(1) }, { n: 2, conclusion: "failure", failedStep: "The battery (shard 2 of 6)", start: T(10, 2), end: T(11, 2), result: withSuite(clean(2), B, { rc: 1, last: "1 passed, 2 failed", err: "FAIL  §2 the gift is on the Thread" }) }] },
    { attempt: 2, jobs: [{ ...ok1(1), result: clean(1), copied: true }, { n: 2, conclusion: "success", start: T(12, 0), end: T(13, 0), result: clean(2) }] },
  ] });
  const r4b = gate(flakyRerun);
  ok(r4b.rc === 1 && r4b.json.reds.some(x => x.kind === "FAIL" && x.suite === B && /the gift is on the Thread/.test(x.line)),
    "§4 a suite that failed in attempt 1 and passed when the job was re-run is red, with attempt 1's error");
  const setup = fakeRun({ latest: { 1: clean(1), 2: clean(2) }, attempts: [
    { attempt: 1, jobs: [{ ...ok1(1), result: clean(1) }, { n: 2, conclusion: "failure", failedStep: "Install Playwright", start: T(10, 2), end: T(10, 5) }] },
    { attempt: 2, jobs: [{ ...ok1(1), result: clean(1), copied: true }, { n: 2, conclusion: "success", start: T(12, 0), end: T(13, 0), result: clean(2) }] },
  ] });
  const r4c = gate(setup);
  ok(r4c.rc === 0 && r4c.json.notes.some(n => /Install Playwright/.test(n)),
    `§4 an attempt whose shard stopped at setup, before any suite ran, is noted and does not gate (rc ${r4c.rc})`);

  // §4b CI-SPEED-2: every job re-run. GitHub deleted attempt 1's files, so only its jobs are left to read (PR #920, run 51533193562)
  const again = n => ({ n, conclusion: "success", start: T(12, n), end: T(13, n), result: clean(n) });
  const allAgain = (test, first = ok1(1), last = again(1)) => gate(fakeRun({ latest: { 1: last.result || null, 2: clean(2) }, attempts: [
    { attempt: 1, test, jobs: [first, ok1(2)] }, { attempt: 2, jobs: [last, again(2)] }] }));
  const deadIn = (r, n, re) => r.rc === 1 && r.json.reds.some(x => x.kind === "DEAD" && x.shard === n && re.test(x.line));
  const g1 = allAgain("success");
  ok(g1.rc === 0 && g1.json.notes.filter(n => /^attempt 1: shard [12] was green/.test(n)).length === 2, `§4b a green run re-run whole is green, and says attempt 1's files are gone (rc ${g1.rc}: ${g1.json.reds.map(r => r.line).join("; ")})`);
  const g2 = allAgain("failure"), g3 = allAgain("");
  ok(deadIn(g2, 1, /^attempt 1: /) && deadIn(g3, 1, /^attempt 1: /), "§4b …but with attempt 1's own report red, or unknown, its missing results are still DEAD");
  const g4 = allAgain("success", { ...ok1(1), conclusion: "failure", failedStep: "The battery (shard 1 of 2)" });
  ok(deadIn(g4, 1, /^attempt 1: .*died inside the battery/), "§4b …and a shard that died in the battery is DEAD whatever that report said");
  const g5 = allAgain("success", ok1(1), { ...again(1), result: null });
  ok(deadIn(g5, 1, /^shard 1 produced no result/), "§4b …and so is a shard with no result in the attempt being judged");

  // §5 quarantine
  const qe = [{ suite: A, cause: "the first page.goto races the dist's first load", added: "2026-12-06", until: "2026-12-07" }];
  const flakyRun = () => fakeRun({ latest: { 1: flaky, 2: clean(2) }, quarantine: qe });
  const q1 = gate(flakyRun(), { today: "2026-12-06" });
  ok(q1.rc === 0 && q1.json.quarantined.some(x => x.suite === A) && /Quarantined/.test(q1.md) && /Gates again on 2026-12-07/.test(q1.md)
    && !/All \d+ suites passed on their first run/.test(q1.md) && /1 quarantined/.test(q1.md),
    `§5 a quarantined suite's retry does not gate, and is still reported with its cause and date (rc ${q1.rc})`);
  const q2 = gate(flakyRun(), { today: "2026-12-07" });
  ok(q2.rc === 1 && q2.json.reds.some(x => x.kind === "RETRY" && x.suite === A), `§5 on its until day the quarantine lapses and the suite gates again (rc ${q2.rc})`);
  const bad = fakeRun({ latest: { 1: clean(1), 2: clean(2) }, quarantine: [{ suite: "tenant-matrix", cause: "it comes and goes, they say", added: "2026-12-06", until: "2026-12-20" }, { suite: B, cause: "too long a quarantine here", added: "2026-12-06", until: "2027-03-01" }] });
  const q3 = gate(bad);
  ok(q3.rc === 1 && q3.json.reds.filter(x => x.kind === "QUARANTINE").length === 2, "§5 a refused entry (tenant-matrix, or past 28 days) is itself red");

  // §6 no jobs readable, matrix failed
  const r6 = gate(fakeRun({ latest: { 1: clean(1), 2: clean(2) } }), { shardResult: "failure" });
  ok(r6.rc === 1 && r6.json.reds.some(x => x.kind === "DEAD"), `§6 the matrix said a shard failed and nothing explains it: red (rc ${r6.rc})`);

  // §7 the local summary
  const out = path.join(TMP, "local"); fs.mkdirSync(out);
  fs.writeFileSync(path.join(out, "plan.json"), JSON.stringify({ shards: [[{ name: "fixture-flaky" }, { name: "fixture-ok" }]] }));
  fs.writeFileSync(path.join(out, "shard-1.json"), JSON.stringify({ shard: 1, suites: [
    { name: "fixture-flaky", rc: 0, secs: 1, last: "1 passed, 0 failed", tries: 2, flaky: true, firstLast: "0 passed, 1 failed", firstErr: "FAIL  §1 x" },
    { name: "fixture-ok", rc: 0, secs: 1, last: "1 passed, 0 failed" }], numbers: null }));
  const sr = spawnSync("node", ["scripts/ci/shard-report.js", "--out", out, "--plan", path.join(out, "plan.json"), "--timings", path.join(out, "t.json")], { cwd: ROOT, encoding: "utf8" });
  const lastLine = sr.stdout.trim().split("\n").pop();
  ok(sr.status === 1 && /NOT GREEN: 0 failed, 1 passed only on retry/.test(lastLine), `§7 the local summary is red on a retry-only pass, and its last line says NOT GREEN (rc ${sr.status}: ${lastLine})`);

  // the wiring: the `test` job runs the merge report over every attempt
  const yaml = (() => { try { return require("js-yaml"); } catch { return require(path.join(ROOT, "client", "node_modules", "js-yaml")); } })();
  const ci = yaml.load(fs.readFileSync(path.join(ROOT, ".github", "workflows", "ci.yml"), "utf8"));
  const step = ci.jobs.combine.steps.find(s => /merge-report\.js/.test(s.run || ""));
  ok(ci.jobs.combine.name === "test" && step && /--collect/.test(step.run) && /--history/.test(step.run) && /needs\.shard\.result/.test(JSON.stringify(step.env)) && /^always\(\)( && needs\.tree-check\.outputs\.lane != 'marketing' && needs\.tree-check\.outputs\.held != 'true')?$/.test(step.if || ""),
    // FASTLANE-1: the merge report runs on every run but the marketing lane's, which has no shards
    // HOLD-1: and a run on hold, which has none either and is always red (automerge-workflows §7)
    "the `test` job runs the merge report on every run, over every attempt, with the matrix's own result");
  // FIX-129 · the late check is part of `test`: red there is red, whatever the battery said
  const late = ci.jobs.combine.steps.filter(s => /late-check\.js/.test(s.run || ""));
  ok(late.length === 2 && late.every(s => !s["continue-on-error"] && !/\|\||always\(\)/.test(s.run + s.if)), "a red late check is a red `test`: neither of its steps may fail quietly");
  const over = spawnSync("node", ["scripts/ci/late-check.js", "check"], { cwd: ROOT, encoding: "utf8", env: { ...process.env, LATE_DIR: path.join(TMP, "no-late"), GITHUB_STEP_SUMMARY: "" } });
  ok(over.status === 1 && /::error::the late check could not run/.test(over.stderr), `…and one that could not run is red, never a quiet pass (rc ${over.status})`);

  fs.rmSync(TMP, { recursive: true, force: true });
  summary();
})();
