// tests/every-test-runs.test.js: FIX-58 item 1, rebuilt by ARCH-1. EVERY TEST RUNS.
// Pure source guard, no server. Run: node tests/every-test-runs.test.js
//
// IMPORT-5 merged tests/import5.test.js and nobody added it to run-all.sh, so
// the battery (and CI, which runs the same list) never ran it: twenty-eight
// assertions about donor money that guarded nothing. A suite that is never run
// reads, in a PR, exactly like a suite that passed.
//
// ARCH-1 took the hand-kept list away: run-all.sh finds every tests/*.test.js
// itself (tests/lib/suites.js). This guard holds that to account:
//   · run-all.sh keeps no list of names, and `run-all.sh --list` prints exactly
//     the files on disk, minus the ones that say `// battery: skip — <reason>`;
//   · every skip gives a reason, and every .spec.js has a .test.js that runs it;
//   · the plants below (a skip with no reason, a spec with no wrapper, a list
//     that drops a file) each go red, so the checks are proven able to fail.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { discover, entries, partsOf } = require("./lib/suites");

const root = path.join(__dirname, "..");
const testsDir = path.join(root, "tests");
let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log("  ✓ " + name); }
  else { fail++; console.error("  ✗ " + name + (extra ? "  " + extra : "")); }
};

// The rules, as a function of a tests folder and the list a runner printed.
function problems(dir, listed) {
  const out = [];
  const files = fs.readdirSync(dir).filter(f => f.endsWith(".test.js")).map(f => f.replace(/\.test\.js$/, ""));
  const { skipped } = discover(dir);
  const skip = new Set(skipped.map(s => s.file.replace(/\.test\.js$/, "")));
  for (const s of skipped) if (s.reason.length < 15) out.push(`${s.file} skips the battery without a reason`);
  const want = files.filter(n => !skip.has(n)).sort(), got = [...listed].sort();
  for (const n of want) if (!got.includes(n)) out.push(`${n}.test.js is not run`);
  for (const n of got) if (!want.includes(n)) out.push(`${n} is run but has no tests/${n}.test.js (or is skipped)`);
  for (const spec of fs.readdirSync(dir).filter(f => f.endsWith(".spec.js"))) {
    const name = spec.replace(/\.spec\.js$/, ""), wrapper = path.join(dir, name + ".test.js");
    const runs = fs.existsSync(wrapper) && fs.readFileSync(wrapper, "utf8").includes(`./${spec}`) && got.includes(name);
    if (!runs) out.push(`${spec} has no ${name}.test.js in the battery that requires it`);
  }
  return out;
}

// ── the real tree ──────────────────────────────────────────────────────────
const runAll = fs.readFileSync(path.join(testsDir, "run-all.sh"), "utf8");
ok("run-all.sh keeps no hand list of suite names (CORE comes from tests/lib/suites.js)",
  !/^CORE=\(\n\s*[a-z]/m.test(runAll) && /node tests\/lib\/suites\.js/.test(runAll));
ok("tests/NOT-IN-BATTERY.md is gone (a skip is said in the suite's own file)", !fs.existsSync(path.join(testsDir, "NOT-IN-BATTERY.md")));
const listed = execFileSync("bash", [path.join(testsDir, "run-all.sh"), "--list"], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);
ok("run-all.sh --list finds the suites", listed.length > 150, `${listed.length} suites`);
const real = problems(testsDir, listed);
ok("every tests/*.test.js is run by the battery or says why not, and every .spec.js is run", real.length === 0, real.join("; "));
const { skipped } = discover();
console.log(`  · ${listed.length} suites run; skipped: ${skipped.map(s => s.file).join(", ") || "none"}`);

// ── CI-2 · a browser suite walks its own shard's dist ──────────────────────
// Each shard holding a browser suite has a dist built for its own API, named
// in STEWARD_DIST and read through tests/lib/dist.js. A suite (or a helper it
// requires) that joins "client", "dist" itself reads shard 1's build from any
// other shard and quietly skips its browser leg (five did, in CI-2's first
// shuffled battery).
const OWN_DIST = /["']client["']\s*,\s*["']dist["']|["']client\/dist["']/;
function ownDist(dir) {
  const out = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!["node_modules", "fixtures", "lib"].includes(e.name)) walk(p); continue; }
      if (!/\.js$/.test(e.name) || p === __filename) continue;
      const code = fs.readFileSync(p, "utf8").split("\n").filter(l => !/^\s*\/\//.test(l)).join("\n");
      if (OWN_DIST.test(code)) out.push(path.relative(dir, p));
    }
  })(dir);
  return out;
}
const own = ownDist(testsDir);
ok("no suite builds its own client/dist path (tests/lib/dist.js gives this shard's)", own.length === 0, own.join(", "));

// ── CI-2 · the shards ran every suite exactly once ─────────────────────────
// CI's combine job runs this with SHARD_RESULTS (the folder of every matrix
// job's shard-<n>.json) and SHARD_COUNT: every suite discovered in this tree
// ran exactly once across the shards, by name. In the battery itself there are
// no shard results to read, and only the plants below run.
const { read, ranOnce, passCounts, mergeLanes } = require("./lib/shardResults");
if (process.env.SHARD_RESULTS) {
  const got = read(process.env.SHARD_RESULTS, Number(process.env.SHARD_COUNT || 0));
  ok(`every shard reported (${process.env.SHARD_COUNT} shards)`, Number(process.env.SHARD_COUNT) > 0 && got.problems.length === 0, got.problems.join("; "));
  // LANES-1: on a product lane, the lane's suites (the plan must hold every one the lane requires)
  let want = entries(), lane = "";   // CI-SPEED-2: a split suite is wanted as its parts, each once
  if (process.env.SUITE_LANE && process.env.SUITE_LANE !== "full") {
    try { want = require("../scripts/ci/lane-suites").want(); lane = ` of the ${process.env.SUITE_LANE} lane`; }
    catch (e) { ok("the plan is this lane's, with every suite the lane requires", false, e.message); }
  }
  const once = ranOnce(want, got.results);
  ok(`every one of the ${want.length} suites${lane} ran exactly once across the shards`, once.length === 0, once.slice(0, 10).join("; "));
}

// ── proven able to fail ────────────────────────────────────────────────────
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "every-test-runs-"));
try {
  fs.writeFileSync(path.join(tmp, "alpha.test.js"), "// a suite\n");
  fs.writeFileSync(path.join(tmp, "beta.test.js"), "// a suite\n");
  ok("plant: a clean folder passes", problems(tmp, ["alpha", "beta"]).length === 0);
  ok("plant: a list that drops a file goes red", problems(tmp, ["alpha"]).some(p => /beta\.test\.js is not run/.test(p)));
  fs.writeFileSync(path.join(tmp, "gamma.test.js"), "// battery: skip — no\n");
  ok("plant: a skip with no real reason goes red", problems(tmp, ["alpha", "beta"]).some(p => /without a reason/.test(p)));
  fs.unlinkSync(path.join(tmp, "gamma.test.js"));
  fs.writeFileSync(path.join(tmp, "delta.spec.js"), "// a spec\n");
  ok("plant: a .spec.js with no wrapper goes red", problems(tmp, ["alpha", "beta"]).some(p => /delta\.spec\.js/.test(p)));
  fs.writeFileSync(path.join(tmp, "epsilon.test.js"), 'const DIST = path.join(ROOT, "client", "dist");\n');
  ok("plant: a suite that joins its own client/dist goes red", ownDist(tmp).includes("epsilon.test.js"));
  fs.unlinkSync(path.join(tmp, "epsilon.test.js"));
  // CI-2: the shard results. Two shards, alpha in one and beta in the other.
  const shardDir = path.join(tmp, "shards"); fs.mkdirSync(shardDir);
  const put = (n, suites) => fs.writeFileSync(path.join(shardDir, `shard-${n}.json`), JSON.stringify({ shard: n, suites }));
  put(1, [{ name: "alpha", rc: 0 }]); put(2, [{ name: "beta", rc: 1 }]);
  let r = read(shardDir, 2);
  ok("plant: two shards that ran alpha and beta once each pass (a red suite still ran)", r.problems.length === 0 && ranOnce(["alpha", "beta"], r.results).length === 0);
  put(2, [{ name: "beta", rc: 0 }, { name: "alpha", rc: 0 }]);
  ok("plant: a suite that ran in two shards goes red", ranOnce(["alpha", "beta"], read(shardDir, 2).results).some(p => /alpha ran 2 times/.test(p)));
  fs.unlinkSync(path.join(shardDir, "shard-2.json"));
  r = read(shardDir, 2);
  ok("plant: a shard that crashed before reporting goes red, and its suites never ran", r.problems.some(p => /shard 2 produced no result/.test(p)) && ranOnce(["alpha", "beta"], r.results).some(p => /beta never ran/.test(p)));
  fs.writeFileSync(path.join(shardDir, "shard-2.json"), JSON.stringify({ shard: 2, error: "server did not start", suites: [] }));
  ok("plant: a shard whose server never started goes red", read(shardDir, 2).problems.some(p => /shard 2 did not run/.test(p)));

  // CI-SPEED-2: a split suite. The gate itself (shard-combine.js) on this tree's own entries, one shard, every one green;
  // then with one part dropped, and with a part that passed less.
  const all = entries(), split = discover().run.find(n => partsOf(n)), part = `${split}@${(partsOf(split) || { parts: [] }).parts[1]}`;
  const gateDir = path.join(tmp, "gate"); fs.mkdirSync(gateDir);
  const floor = path.join(gateDir, "floor.json");
  const gate = rows => {
    fs.writeFileSync(path.join(gateDir, "shard-1.json"), JSON.stringify({ shard: 1, suites: rows }));
    fs.writeFileSync(floor, JSON.stringify({ suites: { [split]: 3 * partsOf(split).parts.length } }));
    try { return { rc: 0, out: execFileSync("node", ["scripts/ci/shard-combine.js", "--in", gateDir, "--shards", "1", "--baseline", path.relative(root, floor)], { cwd: root, encoding: "utf8", env: { ...process.env, SUITE_LANE: "", REQUIRE_BROWSER: "" }, stdio: "pipe" }) }; }
    catch (e) { return { rc: e.status, out: String(e.stdout) }; }
  };
  const green = all.map(name => ({ name, rc: 0, secs: 1, last: "3 passed, 0 failed" }));
  let g = gate(green);
  ok(`plant: every suite once, ${split} as its ${partsOf(split).parts.length} parts, is green`, g.rc === 0, g.out.slice(-300));
  g = gate(green.filter(s => s.name !== part));
  ok("plant: one part of a split suite dropped turns the gate red, and the part is named", g.rc === 1 && g.out.includes(`${part} never ran`), g.out.slice(-300));
  g = gate(green.map(s => (s.name === part ? { ...s, last: "2 passed, 0 failed" } : s)));
  ok("plant: a part that checks less is a drop in its suite's own floor", g.rc === 1 && new RegExp(`${split}: \\d+ → \\d+`).test(g.out), g.out.slice(-300));
  g = gate([...green, { name: split, rc: 0, secs: 1, last: "3 passed, 0 failed" }]);
  ok("plant: the whole suite run beside its parts goes red", g.rc === 1 && g.out.includes(`${split} ran but is not a suite`), g.out.slice(-300));

  // CI-SPEED-2: two lanes read as one shard, and a lane that died is the shard's error
  const lane = (l, j) => fs.writeFileSync(path.join(shardDir, `lane-1-${l}.json`), JSON.stringify(j));
  lane(1, { shard: 1, suites: [{ name: "alpha", rc: 0, last: "4 passed, 0 failed", at: 2 }], numbers: { rc: 0, last: "ok" } });
  lane(2, { shard: 1, suites: [{ name: "beta", rc: 0, last: "5 passed, 0 failed", at: 1 }], numbers: { rc: 1, last: "1 of 2 orgs left a stored total wrong" } });
  let m = mergeLanes(shardDir, 1, 2);
  ok("two lanes merge into one shard's result, and one lane's red after-battery check is the shard's", m.suites.map(s => s.name).join() === "beta,alpha" && m.numbers.rc === 1 && !m.error);
  fs.unlinkSync(path.join(shardDir, "lane-1-2.json")); mergeLanes(shardDir, 1, 2);
  ok("plant: a lane that died without a result makes its shard red", read(shardDir, 1).problems.some(p => /shard 1 did not run: lane 2 left no readable result/.test(p)));
  ok("a split suite's passes are its parts' added up", passCounts([{ name: "x@a", last: "4 passed, 0 failed" }, { name: "x@b", last: "5 passed, 0 failed" }]).x === 9);
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
