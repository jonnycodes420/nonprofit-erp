// tests/fleet.test.js · GUARD-1 item 3. A BUG THE FLEET FOUND NEVER COMES BACK.
// guards: INV-20 (docs/INVARIANTS.md)
//
// Every FAIL the fleet (Muse's nightly walk) reports and a build fixes becomes a file in
// tests/fleet/, named for its fleet ID: tests/fleet/W-1128-Fundraising-T1.test.js. Each file
// reproduces the fleet's own steps against a seeded org of its own, at the API or in a browser,
// and asserts the right behaviour, so a fixed bug can only come back by failing CI.
//
// This runner runs every one of them and holds the folder to its shape:
//   · the name is a fleet ID: W-<MMDD>-<Area>-<n>.test.js (n may carry a letter, T1, N4);
//   · the file says what the fleet saw (`// fleet: "…"`, its words) and which build fixed it
//     (`// fixed by: <BRIEF>`), so a red run names the bug and the build to read;
//   · it runs (its own `N passed, M failed` line), passes, and asserts something (a file with no
//     passes guards nothing).
// The runner is proven able to fail: it runs a planted fleet file that asserts the wrong thing,
// and one with a bad name, in a scratch folder, and both must go red.
//
// A build that fixes a fleet ID adds its file here (docs/briefs/TEMPLATE.md says so). Running
// one: `node tests/fleet/W-1128-Fundraising-T1.test.js` against a booted $BASE.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const DIR = path.join(__dirname, "fleet");
const NAME = /^W-\d{4}-[A-Z][A-Za-z]+-[A-Z]?\d+\.test\.js$/;

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra !== undefined ? " — " + String(typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 600) : "")); }
};

// What is wrong with one fleet file, or null; and its result when it ran.
function judge(dir, file, { run = true } = {}) {
  if (!NAME.test(file)) return { file, problem: `${file} is not named for a fleet ID (W-<MMDD>-<Area>-<n>.test.js)` };
  const src = fs.readFileSync(path.join(dir, file), "utf8");
  if (!/^\/\/ fleet: .{12,}/m.test(src)) return { file, problem: `${file} does not quote what the fleet saw (a // fleet: "…" line)` };
  if (!/^\/\/ fixed by: [A-Z][A-Z0-9-]+/m.test(src)) return { file, problem: `${file} does not name the build that fixed it (a // fixed by: <BRIEF> line)` };
  if (!run) return { file, problem: null };
  const t0 = process.hrtime.bigint();
  const r = spawnSync(process.execPath, [path.join(dir, file)], { env: process.env, encoding: "utf8", timeout: 240000, maxBuffer: 32 << 20 });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  const out = (r.stdout || "") + (r.stderr || "");
  const m = /(\d+) passed, (\d+) failed/.exec(out.split("\n").reverse().find(l => /\d+ passed, \d+ failed/.test(l)) || "");
  const passed = m ? Number(m[1]) : 0, failed = m ? Number(m[2]) : 0;
  const fails = out.split("\n").filter(l => /^\s*FAIL\b|✗/.test(l)).slice(0, 4).map(l => l.trim().slice(0, 240));
  let problem = null;
  if (r.error && r.error.code === "ETIMEDOUT") problem = `${file} ran past four minutes`;
  else if (!m) problem = `${file} printed no "N passed, M failed" line (exit ${r.status}): ${out.trim().split("\n").slice(-3).join(" | ").slice(0, 300)}`;
  else if (failed || r.status !== 0) problem = `${file}: ${failed} failed — ${fails.join(" | ")}`;
  else if (!passed) problem = `${file} passed nothing, so it guards nothing`;
  return { file, problem, passed, failed, ms, out };
}

(async () => {
  // ── the folder ───────────────────────────────────────────────────────────
  const files = fs.readdirSync(DIR).filter(f => f.endsWith(".js")).sort();
  ok(`tests/fleet/ holds the fleet's fixed bugs (${files.length} files)`, files.length >= 8, files.length);
  for (const f of files) {
    const j = judge(DIR, f);
    if (j.out && process.env.FLEET_VERBOSE) console.log(j.out);
    ok(`${f.replace(/\.test\.js$/, "")} — ${j.problem ? "red" : `stays fixed (${j.passed} checks, ${(j.ms / 1000).toFixed(1)} s)`}`, !j.problem, j.problem || undefined);
  }

  // ── the runner can fail ──────────────────────────────────────────────────
  // A planted fleet file whose assertion is wrong (the bug is "back"), and one whose name is not
  // a fleet ID, in a scratch folder. Both must be reported red, or this runner proves nothing.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fleet-plant-"));
  const back = `// fleet: "the planted bug is back, as the runner must notice"\n// fixed by: GUARD-1\n` +
    `console.log("  FAIL  planted"); console.log("\\n0 passed, 1 failed"); process.exit(1);\n`;
  fs.writeFileSync(path.join(tmp, "W-1129-Plant-01.test.js"), back);
  fs.writeFileSync(path.join(tmp, "plant-unnamed.test.js"), back);
  fs.writeFileSync(path.join(tmp, "W-1129-Plant-02.test.js"), `// fixed by: GUARD-1\nconsole.log("\\n1 passed, 0 failed");\n`);
  const planted = ["W-1129-Plant-01.test.js", "plant-unnamed.test.js", "W-1129-Plant-02.test.js"].map(f => judge(tmp, f));
  ok("the runner goes red on a planted fleet file whose bug is back", !!planted[0].problem && /1 failed/.test(planted[0].problem), planted[0].problem);
  ok("the runner goes red on a file not named for a fleet ID", !!planted[1].problem && /not named/.test(planted[1].problem), planted[1].problem);
  ok("the runner goes red on a file that doesn't quote the fleet", !!planted[2].problem && /fleet saw/.test(planted[2].problem), planted[2].problem);
  fs.rmSync(tmp, { recursive: true, force: true });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
