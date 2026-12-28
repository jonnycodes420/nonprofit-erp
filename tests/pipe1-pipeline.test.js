// tests/pipe1-pipeline.test.js · PIPE-1. MERGES LINE UP, AND MAIN FIXES ITSELF.
// The build's one new test. It guards money (the truth check that holds Home's
// figures to the ledger) and the gate every change to money, donors and mail
// goes through (CI, the merge queue, the runner).
//
// 12 to 13 Nov: GitHub moved ubuntu-latest to 26.04 and Chromium crashed, so
// nothing merged for 14 hours; then polish4-units went red on main's own code
// because the day's dollar gap landed on exactly $x.50 and the truth check
// rounded differently from Home; then every merge rebased every open PR and
// restarted its 25-minute CI.
//
//   §1 CI runs on the merge queue's merge_group events, with the same required
//      check (`test`) and nothing deploying from it; automerge enqueues a green
//      PR when main requires the queue, and keep-current stops rebasing then.
//   §2 the truth check rounds Home's whole dollars with the app's own function
//      (shared/numbers/wholeDollars.js): fixed gaps, then the whole stack at
//      three fixed calendar dates, each with a gap of exactly -$10,149.50.
//   §3 the runner canary: a canary that did not pass is never green, and an
//      image name with no runner is red in minutes, not a quiet pass.
//   §4 every job but the canary stays on ubuntu-24.04.
//   FIX-129 · a run goes red only for a real reason, and two changes that break each other are caught before the second merges:
//   §5 the late check: when main moved under a PR's run, today's main goes under the PR and the product's limits run again;
//      when it didn't, nothing does. 27 Dec: #940 and #934 each kept Donors under 520 KB, together 520.4.
//   §6 the overnight batteries: two, one after the other, in two orders; they wait for people's runs, and deploy nothing.
//   §7 each lane of a shard has its own Postgres, and a lane that would use another's refuses to start.
//
// WHAT MAKES IT FAIL (each planted and watched go red): CI without
// `merge_group:` (§1); Math.round back in surfacesAgree's door check (§2, the
// half-dollar rows and dates); the canary pointed at an image that does not
// exist passing (§3); a job back on ubuntu-latest (§4); `start` always saying main has not moved, or `check`
// not asking main again at the end (§5); the second battery starting beside the first (§6); lane_db_agrees returning 0 (§7). The release that waits
// on GitHub's schedule is guarded beside its siblings in
// tests/stage3-walk-window.test.js §8.
//
// §2's stacks need the scratch Postgres (DATABASE_URL); the rest needs nothing.
// Sends nothing. Made-up names. Tests set their own clock.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const WF = f => fs.readFileSync(path.join(ROOT, ".github", "workflows", f), "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, detail) => {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name}${detail !== undefined ? " — " + (typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 600) : ""}`); }
};
// The top-level `on:` block, and one job's block, of a workflow file.
const onBlock = yml => (/^on:\n((?:  .*\n|\n)+)/m.exec(yml) || [])[1] || "";
const jobBlock = (yml, name) => {
  const a = yml.indexOf(`\n  ${name}:\n`);
  if (a < 0) return "";
  const rest = yml.slice(a + 1);
  const b = rest.slice(1).search(/\n  [a-z][a-z-]*:\n/);
  return b < 0 ? rest : rest.slice(0, b + 1);
};
const jobIf = blk => { const m = /^    if: (.*(?:\n      .*)*)/m.exec(blk); return m ? m[1] : ""; };

(async () => {
  console.log("\n§1 · CI runs on the merge queue, and nothing deploys from it");
  const ci = WF("ci.yml");
  ok("ci.yml runs on merge_group (checks_requested)", /^  merge_group:\n    types: \[checks_requested\]/m.test(onBlock(ci)), onBlock(ci));
  ok("…and still on push to main and pull_request", /^  push:\n    branches: \[main\]/m.test(onBlock(ci)) && /^  pull_request:\n    branches: \[main\]/m.test(onBlock(ci)));
  const battery = ["tree-check", "guards", "semgrep", "plan", "shard", "combine"];
  for (const j of battery) {
    const cond = jobIf(jobBlock(ci, j));
    ok(`the battery's ${j} job is not limited to push or pull_request`, jobBlock(ci, j) && !/github\.event_name ==/.test(cond), cond);
  }
  ok("the required check is still named test", /\n  combine:\n    name: test\n/.test(ci));
  ok("a merge-queue run is never cancelled by another (only a PR's run is)", /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/.test(ci));
  for (const j of ["lane", "deploy-railway", "deploy-vercel", "deploy-staging", "drift", "playwright-cache"]) {
    ok(`${j} runs only on a push to main (never from the queue)`, /github\.event_name == 'push'/.test(jobIf(jobBlock(ci, j))), jobIf(jobBlock(ci, j)));
  }
  ok("a docs-only PR's queue run skips the battery too (base from merge_group)",
    // FASTLANE-1: the classifier moved to scripts/ci/change-lane.js, which reads merge_group's base the same way
    /node scripts\/ci\/change-lane\.js/.test(jobBlock(ci, "tree-check")) && /ev === "merge_group"/.test(fs.readFileSync(path.join(ROOT, "scripts/ci/change-lane.js"), "utf8"))
      && /github\.event\.merge_group\.base_sha/.test(jobBlock(ci, "tree-check")));
  const am = WF("automerge.yml"), kc = WF("keep-current.yml");
  ok("automerge: with a merge_queue rule on main, a green PR joins the queue (no method flag)",
    /select\(\.type == "merge_queue"\)/.test(am) && /gh pr merge --auto "\$PR_URL"/.test(am));
  ok("automerge: without the rule, the old squash auto-merge", /gh pr merge --auto --squash --delete-branch "\$PR_URL"/.test(am));
  const kcRun = kc.slice(kc.indexOf("run: |"));
  const iRule = kcRun.indexOf('select(.type == "merge_queue")'), iUpdate = kcRun.indexOf("gh pr update-branch");
  ok("keep-current: with a merge_queue rule it exits before it rebases anything", iRule > 0 && iUpdate > iRule && /exit 0/.test(kcRun.slice(iRule, iUpdate)), { iRule, iUpdate });

  // QUEUE-1 · every check a ruleset might require reports on the queue's commit, `test` judges a
  // queue run by the same rules as a PR's, and a PR the queue ejects is told which suite.
  ok("QUEUE-1: CodeQL runs on merge_group (if it is ever required, the queue does not stall)", /^  merge_group:\n    types: \[checks_requested\]/m.test(onBlock(WF("codeql.yml"))), onBlock(WF("codeql.yml")));
  ok("QUEUE-1: invariants.yml runs on merge_group", /^  merge_group:\n    types: \[checks_requested\]/m.test(onBlock(WF("invariants.yml"))));
  const comb = jobBlock(ci, "combine");
  const stepOf = name => { const a = comb.indexOf(`- name: ${name}`); if (a < 0) return ""; const b = comb.indexOf("\n      - ", a + 1); return b < 0 ? comb.slice(a) : comb.slice(a, b); };
  for (const st of ["The plan and guards ran", "Every suite ran exactly once", "No suite may assert less than it did", "The merge report (every suite, every shard, first run)"]) {
    const blk = stepOf(st);
    ok(`QUEUE-1: combine's "${st}" judges a queue run exactly as a PR's (no event condition)`, blk && !/github\.event_name/.test(blk), blk.slice(0, 200));
  }
  ok("QUEUE-1: a dead shard is red on the queue too (the merge report reads the shard job's result)", /--shard-result "\$SHARD_RESULT"/.test(stepOf("The merge report (every suite, every shard, first run)")));
  const ej = stepOf("Tell an ejected PR which suite");
  ok("QUEUE-1: an ejected PR is told which suite: merge_group only, the queued PR from its ref, only if it left the queue",
    /if: always\(\) && github\.event_name == 'merge_group'/.test(ej) && /queue-pr\.js "\$QUEUE_REF"/.test(ej) && /isInMergeQueue/.test(ej) && /"false OPEN"\)/.test(ej) && /report\.md/.test(ej), ej.slice(0, 300));
  const qpr = ref => execFileSync("node", [path.join(ROOT, "scripts/ci/queue-pr.js"), ref], { encoding: "utf8" });
  ok("QUEUE-1: queue-pr.js reads the PR from a queue ref, with or without refs/heads/",
    qpr("refs/heads/gh-readonly-queue/main/pr-685-ccc20c85ccc20c85ccc20c85ccc20c85ccc20c85") === "685" && qpr("gh-readonly-queue/main/pr-7-abcdef0") === "7");
  ok("QUEUE-1: …and names nothing for a ref that is not the queue's", qpr("refs/heads/pr-7-abcdef0") === "" && qpr("refs/heads/gh-readonly-queue/main/pr-x-abcdef0") === "" && qpr("") === "");

  console.log("\n§2 · the truth check rounds Home's dollars with the app's own function");
  const { wholeDollars, wholeDollarCents, dollarsLabel } = require("../shared/numbers/wholeDollars");
  const { doorKeyCents } = require("./lib/surfacesAgree");
  const HL = await import("../shared/homeLead.js");
  // [gap in cents, what Home says, to the dollar]
  const rows = [[-1014950, -1015000], [1014950, 1015000], [-1014949, -1014900], [-1014951, -1015000], [-50, -100], [50, 100], [-49, 0], [6398400, 6398400]];
  for (const [gap, want] of rows) {
    ok(`a gap of ${(gap / 100).toFixed(2)} is held to ${(want / 100).toFixed(0)} (half away from zero)`, doorKeyCents(gap) === want && wholeDollarCents(gap) === want, doorKeyCents(gap));
  }
  ok("a door that shows cents is held to the cent", doorKeyCents(-1014950, "10,149.50") === -1014950);
  ok("wholeDollars: 2.675 → 3, -0.5 → -1, 0.49 → 0, -0.49 → 0", wholeDollars(2.675) === 3 && wholeDollars(-0.5) === -1 && wholeDollars(0.49) === 0 && Object.is(wholeDollars(-0.49), 0));
  ok("dollarsLabel: $10,150 and -$10,150", dollarsLabel(10149.5) === "$10,150" && dollarsLabel(-10149.5) === "-$10,150");
  const d = HL.doors({ compare: { label: "Giving this year", thisYear: 20000, lastYear: 30149.5 } });
  ok("Home's door for a gap of -$10,149.50 says $10,150 behind", d.why && d.why.line === "Giving this year is $10,150 behind last year at this point.", d);
  const shown = /is \$([\d,.]+) (behind|ahead of)/.exec((d.why && d.why.line) || "");
  ok("…and the truth check holds that sentence equal to the ledger's gap", shown && -Number(shown[1].replace(/,/g, "")) * 100 === doorKeyCents(-1014950), shown);
  ok("Home's money is shared/numbers/wholeDollars.js, not a rounding of its own", HL.money(10149.5) === dollarsLabel(10149.5) && /wholeDollarsMod\.dollarsLabel/.test(fs.readFileSync(path.join(ROOT, "shared", "homeLead.js"), "utf8")));

  if (!process.env.DATABASE_URL) {
    console.log("  SKIP  the full stack at fixed dates: no DATABASE_URL (CI's shards have one)");
    if (process.env.CI) ok("CI has a database for §2's stacks", false);
  } else {
    const { runAt, nextCalendarNoon } = require("./lib/pinnedStack");
    // Three fixed calendar dates (noon in New York, never in the past): early
    // spring, the last day of June, mid-September. None is in Home's year-end
    // season, so the door speaks; the fixture puts the gap on exactly -$10,149.50.
    for (const mmdd of ["03-02", "06-30", "09-15"]) {
      const at = nextCalendarNoon(mmdd);
      const code = await runAt(path.join(__dirname, "pipe1", "halfDollar.js"), at);
      ok(`at noon on ${new Date(at).toISOString().slice(0, 10)}, Home says $10,150 behind and every surface agrees`, code === 0, `exit ${code} (its PASS/FAIL lines are above)`);
    }
  }

  console.log("\n§3 · the runner canary is never green on a canary that did not pass");
  const { verdict } = require("../scripts/ci/runner-canary");
  const v = (job, waitedMin) => verdict({ job, image: "ubuntu-99.04", waitedMin, startMin: 20, runMin: 60 });
  ok("passed → green", v({ status: "completed", conclusion: "success" }, 5).ok === true);
  for (const c of ["failure", "cancelled", "skipped", "timed_out", null]) ok(`${c || "no conclusion"} → red`, v({ status: "completed", conclusion: c }, 5).ok === false && v({ status: "completed", conclusion: c }, 5).done);
  ok("still queued at 5 minutes → keep watching", v({ status: "queued" }, 5).done === false);
  const none = v({ status: "queued" }, 21);
  ok("an image with no runner (still queued at 21 minutes) → red, and says the name may not exist", none.done && none.ok === false && /may not exist/.test(none.line), none);
  ok("the job not listed at all after 21 minutes → red", v(null, 21).ok === false);
  ok("started and still running after 81 minutes → red", v({ status: "in_progress" }, 81).ok === false);
  // The watch script itself, against a stub gh: the canary job stuck queued.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pipe1-canary-"));
  const bin = path.join(tmp, "bin"); fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "gh"), `#!/usr/bin/env node
const a = process.argv.slice(2);
require("fs").appendFileSync(${JSON.stringify(path.join(tmp, "calls.log"))}, JSON.stringify(a) + "\\n");
if (a[0] === "api") process.stdout.write(JSON.stringify({ jobs: [{ name: "canary", status: "queued" }, { name: "watch", status: "in_progress" }] }));
else if (a[0] === "issue" && a[1] === "list") process.stdout.write("[]");
else process.stdout.write("https://github.com/acme/steward/issues/1\\n");
`, { mode: 0o755 });
  const r = spawnSync("node", ["scripts/ci/runner-canary.js"], { cwd: ROOT, encoding: "utf8",
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: "acme/steward", GITHUB_RUN_ID: "77", GH_TOKEN: "x",
      CANARY_IMAGE: "ubuntu-99.04", START_MIN: "0", OPEN_ISSUE: "true", GITHUB_STEP_SUMMARY: path.join(tmp, "summary.md") } });
  const calls = fs.existsSync(path.join(tmp, "calls.log")) ? fs.readFileSync(path.join(tmp, "calls.log"), "utf8") : "";
  ok("the canary on an image that does not exist: the watch exits 1 with an ::error::", r.status === 1 && /::error::No runner took the canary job on "ubuntu-99\.04"/.test(r.stderr), { status: r.status, err: r.stderr.slice(-300) });
  ok("…and opens an issue saying so", /"issue","create"/.test(calls) && /may not exist/.test(calls), calls.slice(-400));
  fs.rmSync(tmp, { recursive: true, force: true });
  const canary = WF("runner-canary.yml");
  ok("the canary runs weekly on ubuntu-latest (or the image asked for)", /^  schedule:\n    - cron: "[^"]+"/m.test(onBlock(canary)) && /runs-on: \$\{\{ inputs\.image \|\| 'ubuntu-latest' \}\}/.test(jobBlock(canary, "canary")));
  ok("it runs the Playwright install and a browser suite on that image", /install-playwright\.sh 1\.61\.1/.test(jobBlock(canary, "canary")) && /node tests\/screens1-parts\.test\.js/.test(jobBlock(canary, "canary")) && /REQUIRE_BROWSER: "1"/.test(canary));
  ok("the verdict runs on the pinned image and opens an issue on a scheduled run", /runs-on: ubuntu-24\.04/.test(jobBlock(canary, "watch")) && /issues: write/.test(jobBlock(canary, "watch")) && /OPEN_ISSUE: \$\{\{ github\.event_name == 'schedule'/.test(canary));

  console.log("\n§4 · every other job stays on ubuntu-24.04");
  const loose = [];
  for (const f of fs.readdirSync(path.join(ROOT, ".github", "workflows")).filter(f => /\.ya?ml$/.test(f) && f !== "runner-canary.yml")) {
    for (const m of WF(f).matchAll(/^\s+runs-on:\s*(.+)$/gm)) if (!/ubuntu-24\.04/.test(m[1])) loose.push(`${f}: ${m[1].trim()}`);
  }
  ok("no workflow but the canary runs on a moving image", loose.length === 0, loose);

  console.log("\n§5 · FIX-129: when main moved during a run, the whole product's limits are checked again before the merge");
  const L = require("../scripts/ci/late-check");
  const yaml = (() => { try { return require("js-yaml"); } catch { return require(path.join(ROOT, "client", "node_modules", "js-yaml")); } })();
  {
    // A made-up GitHub: `origin`, a PR branch, and this run's checkout, one commit deep, of the PR merged into main as it was.
    const T = fs.mkdtempSync(path.join(os.tmpdir(), "pipe1-late-")), up = path.join(T, "origin");
    const g = (cwd, ...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.org", ...a], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    const put = (file, text, says) => { fs.writeFileSync(path.join(up, file), text); g(up, "add", "-A"); g(up, "commit", "-qm", says); return g(up, "rev-parse", "HEAD"); };
    fs.mkdirSync(up); g(up, "init", "-q", "-b", "main"); g(up, "config", "uploadpack.allowAnySHA1InWant", "true");
    const was = put("size.txt", "500\n", "main as it was");
    g(up, "checkout", "-qb", "pr"); const pr = put("pr.txt", "12\n", "the change");
    g(up, "checkout", "-q", "--detach", was); g(up, "merge", "-q", "--no-ff", "--no-edit", pr); g(up, "branch", "merged"); g(up, "checkout", "-q", "main");
    let n = 0;
    const begin = () => {
      const w = path.join(T, `w${++n}`), out = path.join(T, `out${n}`); fs.writeFileSync(out, "");
      g(T, "clone", "-q", "--depth", "1", "--branch", "merged", `file://${up}`, w);
      const r2 = spawnSync("node", [path.join(ROOT, "scripts/ci/late-check.js"), "start"], { cwd: w, encoding: "utf8", env: { ...process.env, LATE_DIR: path.join(T, `late${n}`), GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: "", LATE_NO_WAIT: "1" } });
      return { w, rc: r2.status, said: r2.stdout + r2.stderr, out: fs.readFileSync(out, "utf8"), head: g(w, "rev-parse", "HEAD") };
    };
    const still = begin();
    ok("main has not moved: it says so, moved=false, and the checkout is as it was", still.rc === 0 && still.out === "moved=false\n" && still.head === g(up, "rev-parse", "merged") && /Nothing to check again/.test(still.said), still);
    const now = put("main.txt", "9\n", "another PR landed");
    const moved = begin();
    ok("main moved: moved=true, and today's main and the PR are both in the checkout", moved.rc === 0 && moved.out === "moved=true\n" && g(moved.w, "log", "-1", "--format=%P") === `${pr} ${now}` && ["pr.txt", "main.txt"].every(f => fs.existsSync(path.join(moved.w, f))), moved);
    put("pr.txt", "13\n", "a PR that edits the same line");
    const clash = begin();
    ok("main moved onto the same lines: red, naming the file in plain words", clash.rc === 1 && /edit the same lines, so they can't be put together: pr\.txt\. Merge main into the branch/.test(clash.said), clash.said);
    fs.rmSync(T, { recursive: true, force: true });

    // The order of `check`, with the machine handed in.
    const st = { tested: "a".repeat(40), now: "b".repeat(40), pr: "c".repeat(40), merged: ["another PR landed (#940)"] };
    const good = [{ name: "page-budget", ok: true, why: "" }], over = [{ name: "page-budget", ok: false, why: "the first load of Donors downloads at most 520 KB (520.4 KB)" }];
    const play = async ({ mains = [st.now], suites = [good], clashAt = null }) => {
      const ran = []; let m = 0, k = 0;
      const r3 = await L.check(st, { both: () => ({ run: [{ suite: "tasks" }], left: [{ suite: "smoke-walk" }] }), guards: async () => [{ name: "lint", ok: true, why: "" }],
        suites: async extra => { ran.push(extra.map(x => x.suite).join()); return suites[Math.min(k++, suites.length - 1)]; },
        mainNow: () => mains[Math.min(m++, mains.length - 1)], mix: () => ({ clash: clashAt }), refresh: () => {} });
      return { ...r3, ran, md: L.report(st, r3) };
    };
    const p1 = await play({});
    ok("green: the limits and the suites both changes reach ran once, and the report says main moved and names what ran and what it left", p1.ok && p1.ran.join("|") === "tasks" && /Late check: green/.test(p1.md) && /main is now bbbbbbb/.test(p1.md) && /#940/.test(p1.md) && /page-budget/.test(p1.md) && /main's own full run has: smoke-walk/.test(p1.md), p1);
    const p2 = await play({ suites: [over] });
    ok("27 Dec: Donors over 520 KB only on the two together is red, with the size", !p2.ok && /Late check: RED/.test(p2.md) && /520\.4 KB/.test(p2.md) && /Merge main into the branch/.test(p2.md), p2.md);
    const d2 = "d".repeat(40), e2 = "e".repeat(40);
    const p3 = await play({ mains: [d2, e2], suites: [good, over] });
    ok("main moved again meanwhile: the limits run once more on the newer mix, without the extra suites, and a red there is red", !p3.ok && p3.ran.join("|") === "tasks|" && /Main moved once more/.test(p3.md), p3);
    const p4 = await play({ mains: [d2, e2] });
    ok("…once, never a third time", p4.ok && p4.ran.length === 2, p4.ran);
    ok("…and a clash found then is red", !(await play({ mains: [d2], clashAt: ["a.js"] })).ok);
    const W = o => new Map(Object.entries(o).map(([k2, tier]) => [k2, { tier, reason: "x" }]));
    const pick = L.pickBoth(W({ a: "import", b: "route", c: "name", d: "own", e: "import", f: "own", g: "import" }), W({ a: "route", b: "import", c: "own", d: "own", e: "import", g: "import", z: "own" }), k2 => ({ a: 200, b: 40, d: 90, e: 10, g: null }[k2]), { budget: 300 });
    ok("the suites both reach (own file, import or route on both sides), shortest first, up to five minutes; the rest named, and one never timed left", pick.run.map(x => x.suite).join() === "e,b,d" && pick.left.map(x => x.suite).join() === "a,g" && L.BOTH_S === 300, pick);
    const scans = L.guardSteps(), own = yaml.load(ci).jobs.guards.steps.filter(x => x.run);
    ok("the scans run again are the guards job's own, every one but its two installs", scans.length === own.length - 2 && scans.some(x => /arch-check/.test(x.run)) && scans.some(x => /run lint/.test(x.run)), scans.map(x => x.name));

    const comb2 = yaml.load(ci).jobs.combine, at = comb2.steps.findIndex(x => /late-check\.js start/.test(x.run || "")), tail = comb2.steps.slice(at);
    ok("it is the end of the `test` job, on a pull request, after everything the job already did", at > 0 && comb2.steps[at].if.includes("github.event_name == 'pull_request'") && !comb2.steps.slice(0, at).some(x => /late-check/.test(JSON.stringify(x))) && comb2.steps.slice(0, at).some(x => /merge-report\.js/.test(x.run || "")));
    ok("…every step after the first waits for moved == 'true', so a run main didn't move under adds one question", tail.length > 2 && tail.slice(1).every(x => x.if.includes("steps.late.outputs.moved == 'true'")), tail.map(x => x.if));
    ok("…and a late check never vouches for a tree: tree-already-passed.js knows nothing of it", !/late-check/.test(fs.readFileSync(path.join(ROOT, "scripts/ci/tree-already-passed.js"), "utf8")));
  }

  console.log("\n§6 · FIX-129: the battery runs twice a night on main, in two orders, and touches nothing");
  {
    const N = require("../scripts/ci/battery-nightly"), { nightMarkdown } = require("../scripts/ci/flaky-week");
    const play = async ({ busy = () => 0, takes = 3, ends = "success" }) => {
      let min = 0, going = null, most = 0; const log = [];
      const is = { now: () => Date.parse("2026-12-29T08:20:00Z") + min * 60e3, pause: async () => { min++; }, active: async () => busy(min),
        start: async order => { most = Math.max(most, going ? 2 : 1); going = { until: min + takes }; log.push(`${order}@${min}`); return { id: 100 + log.length, sha: "f".repeat(40) }; },
        ended: async () => (min >= going.until ? (going = null, ends) : null), reds: async () => (ends === "success" ? [] : [{ suite: "lag1", kind: "RETRY", line: "lag1 passed only on its retry: FAIL  §2 x" }]) };
      const r4 = await N.night({ orders: N.ordersFor(is.now()), is }); return { ...r4, log, most, md: nightMarkdown(r4) };
    };
    const a1 = await play({ ends: "failure" });
    ok("two orders, one after the other, each written down", a1.runs.length === 2 && a1.most === 1 && a1.log.join() === "202612291@0,202612292@3" && a1.runs[0].order !== a1.runs[1].order, a1);
    ok("…and the issue names each order and each suite's first failing line", /Order 202612291/.test(a1.md) && /Order 202612292/.test(a1.md) && /`lag1` retry: .*FAIL §2 x/.test(a1.md), a1.md);
    const a2 = await play({ busy: m => (m < 20 ? 2 : 0) });
    ok("a person's run is let finish first", a2.runs.length === 2 && a2.log[0].endsWith("@20"), a2.log);
    const a3 = await play({ busy: () => 1 });
    ok("…and when it won't, the night is skipped and says so", a3.runs.length === 0 && /Both orders were skipped: 1 other CI run was still going after 60 minutes/.test(a3.md) && /It did not run/.test(a3.md), a3.md);
    const c1 = yaml.load(ci), nb = yaml.load(WF("battery-nightly.yml"));
    ok("it starts at 00:20 UTC, which GitHub's lateness makes the small hours in New York, on main, holding no secret and no permission but to start a run", nb.on.schedule[0].cron === "20 0 * * *" && JSON.stringify(nb.permissions) === '{"contents":"read","actions":"write"}' && !/secrets\./.test(WF("battery-nightly.yml")));
    ok("…ci.yml takes the order for its plan, from a run started by hand only", "shuffle" in c1.on.workflow_dispatch.inputs && c1.jobs.plan.env.SHARD_SHUFFLE === "${{ github.event_name == 'workflow_dispatch' && inputs.shuffle || '' }}");
    for (const [j2, x] of Object.entries(c1.jobs)) if (/secrets\./.test(JSON.stringify(x)) || /^(deploy|staging|drift|lane)/.test(j2))
      ok(`…and ${j2} never runs from it`, /github\.event_name == 'push'/.test(x.if || "") || (j2 === "staging-walk" && /needs\.deploy-staging\.result == 'success'/.test(x.if)), x.if);
    ok("…and no step comments on a PR unless a PR started the run", c1.jobs.combine.steps.filter(x => /gh pr comment/.test(x.run || "")).every(x => /pull_request|merge_group|steps\.late\.outputs\.moved/.test(x.if || "")));
  }

  console.log("\n§7 · FIX-129: each lane has its own Postgres, and no suite is on another lane's");
  {
    const sh7 = yaml.load(ci).jobs.shard, ports = String(sh7.env.SHARD_LANE_PGPORTS).split(" "), served = Object.values(sh7.services).map(x => String(x.ports[0]).split(":")[0]);
    ok("CI's shard has one Postgres a lane, each on its own port", ports.length === Number(sh7.env.SHARD_LANES) && new Set(ports).size === ports.length && ports.every(p7 => served.includes(p7)), { ports, served });
    const lane = (cmd, env = {}) => spawnSync("bash", ["-c", `. tests/lib/lane-db.sh; ${cmd}`], { cwd: ROOT, encoding: "utf8", env: { ...process.env, SHARD_PGPORT: "", SHARD_LANE_PGPORTS: "", ...env } });
    ok("a lane is given its own port, and the shared one when none are named (a laptop)", lane("lane_port 1; lane_port 2", { SHARD_LANE_PGPORTS: "5544 5545" }).stdout === "5544\n5545\n" && lane("lane_port 2").stdout === "5544\n");
    ok("…and a lane with no port of its own stops the run", lane("lane_port 2", { SHARD_LANE_PGPORTS: "5544" }).status !== 0);
    if (process.env.DATABASE_URL) {
      const u = new URL(process.env.DATABASE_URL), other = new URL(u); other.port = String(Number(u.port || 5432) + 1000);
      const empty = new URL(u); empty.pathname = "/postgres";
      const agrees = (x, y) => lane(`lane_db_agrees '${x}' '${y}'`);
      ok("a server and suites on one database agree", agrees(u, u).status === 0, agrees(u, u).stdout);
      const no = agrees(u, other);
      ok("PLANTED: suites pointed at another port are refused, naming both", no.status !== 0 && no.stdout.includes(`:${u.port}/`) && no.stdout.includes(`:${other.port}/`), no.stdout);
      ok("…and so is a database the server never built its tables in", agrees(empty, empty).status !== 0);
    }
    const shard7 = fs.readFileSync(path.join(ROOT, "tests", "shard.sh"), "utf8");
    ok("the shard asks before its first suite, and stops there", /if ! lane_why=\$\(lane_db_agrees "\$DBURL" "\$DATABASE_URL"\); then[\s\S]{0,260}exit 2/.test(shard7) && shard7.indexOf("lane_db_agrees") < shard7.indexOf("run_suite "));
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
