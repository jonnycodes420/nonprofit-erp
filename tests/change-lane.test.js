// tests/change-lane.test.js · FASTLANE-1. ONLY THE MARKETING SITE SKIPS THE BATTERY.
// The build's one new test. It guards the deploy gate: scripts/ci/change-lane.js decides
// whether a change runs the whole battery or the marketing lane, and a wrong `marketing`
// puts untested server, sign-in or money code on staging with a green `test`.
//
//   §1 the rule: a marketing-only list says `marketing`; that list plus one server file,
//      plus /login's page, plus the lockfile, plus a workflow, each says `full`; docs alone
//      say `docs`; an empty list says `full`
//   §2 from git, as CI runs it: a pull request's paths come from base...HEAD, and a server
//      file MOVED into client/src/marketing/ is still `full` (both sides of a rename count)
//   §3 main trusts a run only when that run's lane covers the push (tree-already-passed.js):
//      a marketing-lane run vouches for a marketing push, never for a server push
//   §4 the overnight hold: a frontend-only merge is not held inside the walk window, deploys
//      its frontend and leaves web and worker for the release; any other merge is held
//   §5 ci.yml reads the lane: plan and shard skip on marketing, the marketing job runs only
//      there, and `test` on the marketing lane is green only when guards, semgrep and the
//      marketing job all passed
//
// WHAT MAKES IT FAIL (planted and watched go red, then restored): a classifier that lets
// server/ paths through as marketing (§1, §2); `git diff` without --no-renames (§2); a
// tree check that trusts any successful run, or a marketing run on top of a main commit that has
// not passed (§3); a hold that lets a full merge through
// inside the window (§4); `test` on the marketing lane not reading the marketing job (§5).
//
// No database, no server, no network: git in a temp folder and the files on disk.
// Sends nothing. Made-up paths. The clock is passed in (§4).
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const { classify, covers } = require(path.join(ROOT, "scripts/ci/change-lane.js"));
const { runLane, beforeGreen } = require(path.join(ROOT, "scripts/ci/tree-already-passed.js"));
const W = require(path.join(ROOT, "scripts/lib/stagingWindow.js"));

let pass = 0, fail = 0;
const ok = (name, cond, detail) => {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name}${detail !== undefined ? " — " + (typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 400) : ""}`); }
};

const MARKETING = [
  "client/src/marketing/front/Home.jsx",
  "client/src/marketing/routes.js",
  "client/public/front/hero.webp",
  "client/public/team/founder.webp",
  "client/public/fonts/serif.woff2",
  "assets/stock/porch.jpg",
  "docs/history/FASTLANE-1.md",
  "README.md",
];

console.log("\n§1 · the rule");
ok("a marketing-only list says marketing", classify(MARKETING).lane === "marketing", classify(MARKETING));
for (const [what, extra] of [
  ["a server file", "server/site/sitePartnerRoutes.js"],
  ["/login's page", "client/src/pages/LoginPage.jsx"],
  ["the lockfile", "package-lock.json"],
  ["a workflow", ".github/workflows/ci.yml"],
  ["shared/", "shared/numbers/served.js"],
  ["the client's package.json", "client/package.json"],
  ["another public folder", "client/public/sw.js"],
]) {
  const c = classify([...MARKETING, extra]);
  ok(`…plus ${what} (${extra}) says full, naming it`, c.lane === "full" && c.why.includes(extra), c);
}
ok("docs alone say docs (ARCH-1's docs-only PR, unchanged)", classify(["docs/decisions/staging.md", "CLAUDE.md"]).lane === "docs");
ok("an empty list says full", classify([]).lane === "full");
ok("a list of blanks says full", classify(["", "  "]).lane === "full");
ok("a look-alike outside the folder says full (client/src/marketingX/)", classify(["client/src/marketingX/a.jsx"]).lane === "full");
ok("the CLI prints the same answer", execFileSync("node", ["scripts/ci/change-lane.js", "--paths", ...MARKETING, "server.js"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() === "full");

console.log("\n§2 · from git, as CI runs it");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "change-lane-"));
const g = (...a) => execFileSync("git", a, { cwd: tmp, encoding: "utf8" }).trim();
const write = (f, body) => { fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true }); fs.writeFileSync(path.join(tmp, f), body); };
g("init", "-q", "-b", "main"); g("config", "user.email", "lane@example.org"); g("config", "user.name", "Lane Test");
write("server/site/sitePartnerRoutes.js", "module.exports = 1;\n".repeat(30));
write("client/src/marketing/front/Home.jsx", "export default 1;\n");
g("add", "-A"); g("commit", "-q", "-m", "base");
const base = g("rev-parse", "HEAD");
const run = (env) => {
  const outFile = tmp + ".out"; fs.writeFileSync(outFile, "");
  const r = spawnSync("node", [path.join(ROOT, "scripts/ci/change-lane.js")], { cwd: tmp, encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: process.env.HOME, GITHUB_OUTPUT: outFile, ...env } });
  return Object.fromEntries(fs.readFileSync(outFile, "utf8").trim().split("\n").filter(Boolean).map(l => l.split("=")));
};
write("client/src/marketing/front/Home.jsx", "export default 2;\n");
g("commit", "-qam", "one word");
let o = run({ GITHUB_EVENT_NAME: "pull_request", BASE_SHA: base });
ok("a pull request that changes one marketing file takes the marketing lane", o.lane === "marketing" && o.class === "marketing" && o.docs_only === "false", o);
o = run({ GITHUB_EVENT_NAME: "merge_group", BASE_SHA: base });
ok("…and so does its merge-queue run", o.lane === "marketing", o);
o = run({ GITHUB_EVENT_NAME: "push", BEFORE: base });
ok("…and the push to main (class marketing, for the tree check)", o.lane === "marketing" && o.class === "marketing", o);
g("mv", "server/site/sitePartnerRoutes.js", "client/src/marketing/sitePartnerRoutes.js");
g("commit", "-qm", "move a server file into the marketing folder");
o = run({ GITHUB_EVENT_NAME: "pull_request", BASE_SHA: base });
ok("a server file MOVED into client/src/marketing/ is full (the deletion counts)", o.lane === "full", o);
const docBase = g("rev-parse", "HEAD");
write("docs/notes.md", "a note\n"); g("add", "-A"); g("commit", "-qm", "docs");
o = run({ GITHUB_EVENT_NAME: "pull_request", BASE_SHA: docBase });
ok("a docs-only pull request is docs_only, as before", o.lane === "docs" && o.docs_only === "true", o);
o = run({ GITHUB_EVENT_NAME: "push", BEFORE: docBase });
ok("a docs-only push runs the battery when its tree was not tested (lane full, class docs)", o.lane === "full" && o.class === "docs" && o.docs_only === "false", o);
o = run({ GITHUB_EVENT_NAME: "pull_request", BASE_SHA: "f".repeat(40) });
ok("a base commit it cannot find means full", o.lane === "full", o);
o = run({ GITHUB_EVENT_NAME: "push", BEFORE: "0".repeat(40) });
ok("a push with no previous commit means full", o.lane === "full", o);
o = run({ GITHUB_EVENT_NAME: "workflow_dispatch" });
ok("any other event means full", o.lane === "full", o);
fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(tmp + ".out", { force: true });

console.log("\n§3 · main trusts a run only when its lane covers the push");
const job = (name, conclusion) => ({ name, conclusion });
const battery = [job("guards", "success"), job("shard (1)", "success"), job("shard (2)", "success"), job("marketing", "skipped"), job("test", "success")];
const mlane = [job("guards", "success"), job("shard", "skipped"), job("marketing", "success"), job("test", "success")];
const docs = [job("guards", "success"), job("shard", "skipped"), job("marketing", "skipped")];
ok("a run whose shards passed took the full lane", runLane(battery) === "full");
ok("a run whose marketing job passed took the marketing lane", runLane(mlane) === "marketing");
ok("a run with only the guards took the docs lane", runLane(docs) === "docs");
ok("a marketing-lane run vouches for a marketing push", covers("marketing", "marketing") && covers("marketing", "docs"));
ok("…never for a full push", !covers("marketing", "full") && !covers("docs", "full") && !covers("docs", "marketing"));
ok("the battery vouches for everything", covers("full", "full") && covers("full", "marketing") && covers("full", "docs"));
ok("an unknown class is treated as full", !covers("marketing", undefined) && covers("full", undefined));
// The commit under a marketing merge must have passed on main itself (FASTLANE-1, found on the proof
// merge c70eac32: it landed on fb0b81b5 while fb0b81b5's own battery was still running).
const mrun = (n, status, conclusion) => ({ run_number: n, status, conclusion });
ok("a marketing-lane run is trusted only when main's run for the commit before passed", beforeGreen([mrun(7, "completed", "success")]));
ok("…not while that run is still going", !beforeGreen([mrun(7, "in_progress", null)]));
ok("…not when it failed, even if an older run of the same commit passed", !beforeGreen([mrun(6, "completed", "success"), mrun(7, "completed", "failure")]));
ok("…and not when main never ran it", !beforeGreen([]) && !beforeGreen(undefined));
ok("ci.yml hands the commit before the push to the tree check", /BEFORE: \$\{\{ github\.event\.before \}\}\n        run: node scripts\/ci\/tree-already-passed\.js/.test(fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8")));

console.log("\n§4 · the overnight hold");
const at = iso => new Date(iso);
const night = at("2026-11-12T05:45:00Z"), noon = at("2026-11-12T17:00:00Z");   // 12:45 AM ET and noon ET
let d = W.decideHold({ now: night, frontendOnly: true });
ok("a frontend-only merge inside the window is not held: the frontend deploys now", d.hold === false && d.backend === false && /3:15 AM ET/.test(d.line), d);
d = W.decideHold({ now: night, frontendOnly: false });
ok("any other merge inside the window is held, backend and all", d.hold === true && d.backend === false, d);
d = W.decideHold({ now: noon, frontendOnly: true });
ok("outside the window a frontend-only merge deploys web, worker and frontend", d.hold === false && d.backend === true, d);
d = W.decideHold({ now: night, frontendOnly: true, released: true });
ok("its release after the walk deploys web and worker (the re-run)", d.hold === false && d.backend === true, d);

console.log("\n§5 · ci.yml reads the lane");
const ci = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
const jobBlock = name => { const a = ci.indexOf(`\n  ${name}:\n`); if (a < 0) return ""; const rest = ci.slice(a + 1); const b = rest.slice(1).search(/\n  [a-z][a-z-]*:\n/); return b < 0 ? rest : rest.slice(0, b + 1); };
const ifOf = blk => ((/^    if: (.*)$/m.exec(blk) || [])[1] || "");
ok("tree-check classifies with change-lane.js and hands the class to the tree check",
  /node scripts\/ci\/change-lane\.js\n/.test(jobBlock("tree-check")) && /PUSH_CLASS: \$\{\{ steps\.d\.outputs\.class \}\}/.test(jobBlock("tree-check")) && /lane: \$\{\{ steps\.d\.outputs\.lane \}\}/.test(jobBlock("tree-check")));
for (const j of ["plan", "shard"]) ok(`${j} skips on the marketing lane`, /needs\.tree-check\.outputs\.lane != 'marketing'/.test(ifOf(jobBlock(j))), ifOf(jobBlock(j)));
ok("the marketing job runs only on the marketing lane", /needs\.tree-check\.outputs\.lane == 'marketing'/.test(ifOf(jobBlock("marketing"))) && /skip != 'true'/.test(ifOf(jobBlock("marketing"))));
const mj = jobBlock("marketing");
ok("…builds the real way, runs onboard4 and opens the pages", /bash scripts\/ops\/build-local-dist\.sh/.test(mj) && /node tests\/onboard4\.test\.js/.test(mj) && /node scripts\/ci\/marketing-pages\.js/.test(mj));
const comb = jobBlock("combine");
ok("test waits for the marketing job", /needs: \[tree-check, guards, semgrep, plan, shard, marketing\]/.test(comb));
const gate = comb.slice(comb.indexOf("- name: The plan and guards ran"), comb.indexOf("\n      - ", comb.indexOf("- name: The plan and guards ran") + 1));
const mBranch = gate.slice(gate.indexOf('if [ "$LANE" = "marketing" ]'), gate.indexOf("fi\n"));
ok("on the marketing lane test needs guards, semgrep AND the marketing job to have passed",
  /needs\.guards\.result \}\}" = "success"/.test(mBranch) && /needs\.semgrep\.result \}\}" = "success"/.test(mBranch) && /needs\.marketing\.result \}\}" = "success"/.test(mBranch) && /exit 1/.test(mBranch), mBranch);
const after = comb.slice(comb.indexOf("\n      - ", comb.indexOf("- name: The plan and guards ran") + 1)).split("\n      - ").filter(s => s.trim());
ok("every step after the gate is skipped on the marketing lane (no shard to read)", after.length >= 8 && after.every(s => /if: .*needs\.tree-check\.outputs\.lane != 'marketing'/.test(s)), after.map(s => s.split("\n")[0]));
const ds = jobBlock("deploy-staging");
ok("deploy-staging asks what changed since staging's web and passes it to the hold",
  /change-lane\.js --since-health/.test(ds) && /FRONTEND_ONLY: \$\{\{ steps\.since\.outputs\.frontend_only \}\}/.test(ds));
ok("…and Railway deploys only when the hold says backend", /- name: Deploy staging's web and worker\n        if: steps\.hold\.outputs\.deploy == 'true' && steps\.hold\.outputs\.backend == 'true'/.test(ds));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
