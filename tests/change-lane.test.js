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
//   §6 LANES-1 · the product lanes: each product's own paths take its lane; every `full` trigger wins;
//      the gate's suite list holds what the lane requires; main never trusts a product run
//
// WHAT MAKES IT FAIL (planted and watched go red, then restored): a classifier that lets
// server/ paths through as marketing (§1, §2); `git diff` without --no-renames (§2); a
// tree check that trusts any successful run, or a marketing run on top of a main commit that has
// not passed (§3); a Core path let through in a Programs diff, the runLane line that reads a product
// plan as `full`, and a plan missing core-contract (§6); a hold that lets a full merge through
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
// FASTLANE-2 · 6d02da62 landed on main at 6:33 AM ET on 29 Dec over ten merges whose own runs had not finished. The tree check
// rightly trusted nothing, and the run took the marketing lane all the same: no shard ran, and `test` could go green on it.
ok("a marketing push whose tree was not tested runs the battery (lane full, class marketing for the tree check)", o.lane === "full" && o.class === "marketing" && o.docs_only === "false", o);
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

console.log("\n§3 · main trusts a run only when its lane covers the push");
const job = (name, conclusion) => ({ name, conclusion });
const battery = [job("guards", "success"), job("shard (1)", "success"), job("shard (2)", "success"), job("marketing", "skipped"), job("test", "success")];
const mlane = [job("guards", "success"), job("shard", "skipped"), job("marketing", "success"), job("test", "success")];
const docs = [job("guards", "success"), job("shard", "skipped"), job("marketing", "skipped")];
const ran = plan => [...battery, job(plan, "success")];
ok("a run whose shards passed on the battery's plan took the full lane", runLane(ran("plan (full)")) === "full" && runLane(ran("plan")) === "full");
ok("LANES-1: a run whose shards ran a product's plan took that product's lane, never full", runLane(ran("plan (product:programs)")) === "product:programs", runLane(ran("plan (product:programs)")));
ok("…and shards under no plan, or one nobody knows, vouch for docs at most", runLane(battery) === "docs" && runLane(ran("plan (product:money)")) === "docs" && runLane(ran("plan ()")) === "docs");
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
// FIX-129 · docs-only #942 landed on 226c27a at 8:09 PM on 27 Dec, three minutes after 226c27a's `test` passed and eleven
// before its staging walk ended: these are that run's jobs as GitHub had them. It ran all eight shards.
const cj = (name, status, conclusion) => ({ name, status, conclusion });
const walking = t => [cj("tree-check", "completed", "success"), cj("shard (1)", "completed", "success"), t, cj("deploy-staging", "completed", "success"), cj("staging-walk", "in_progress", null)];
const going = [mrun(7, "in_progress", null)];
ok("FIX-129: a commit whose `test` passed is trusted while its staging walk is still going", beforeGreen(going, walking(cj("test", "completed", "success"))));
ok("…and one whose whole tree had passed before, so its `test` was skipped", beforeGreen(going, walking(cj("test", "completed", "skipped"))));
for (const [says, t] of [["still running", cj("test", "in_progress", null)], ["waiting", cj("test", "queued", null)], ["red", cj("test", "completed", "failure")], ["cancelled", cj("test", "completed", "cancelled")], ["missing", cj("lint", "completed", "success")]])
  ok(`…never one whose \`test\` is ${says}`, !beforeGreen(going, walking(t)));
ok("…nor one whose tree check did not pass, though `test` reads skipped", !beforeGreen(going, [cj("tree-check", "completed", "failure"), cj("test", "completed", "skipped")]));
ok("…nor a run that ended red after its tests (the staging walk failed): that is a doubt, and a doubt runs everything", !beforeGreen([mrun(7, "completed", "failure")], walking(cj("test", "completed", "success"))));
ok("ci.yml hands the commit before the push to the tree check", /BEFORE: \$\{\{ github\.event\.before \}\}\n        run: node scripts\/ci\/tree-already-passed\.js/.test(fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8")));

console.log("\n§4 · the overnight hold");
const at = iso => new Date(iso);
const night = at("2026-11-12T06:45:00Z"), noon = at("2026-11-12T17:00:00Z");   // 1:45 AM ET and noon ET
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
ok("the marketing job runs on the marketing lane, and beside the battery on a marketing push to main", ifOf(jobBlock("marketing")).includes("(needs.tree-check.outputs.lane == 'marketing' || (github.event_name == 'push' && needs.tree-check.outputs.class == 'marketing'))") && /skip != 'true'/.test(ifOf(jobBlock("marketing"))));
const mj = jobBlock("marketing");
ok("…builds the real way, runs onboard4 and opens the pages", /bash scripts\/ops\/build-local-dist\.sh/.test(mj) && /node tests\/onboard4\.test\.js/.test(mj) && /node scripts\/ci\/marketing-pages\.js/.test(mj));
const comb = jobBlock("combine");
ok("test waits for the marketing job", /needs: \[tree-check, guards, semgrep, starts, plan, shard, marketing\]/.test(comb));
const gate = comb.slice(comb.indexOf("- name: The plan and guards ran"), comb.indexOf("\n      - ", comb.indexOf("- name: The plan and guards ran") + 1));
const mBranch = gate.slice(gate.indexOf('if [ "$LANE" = "marketing" ]'), gate.indexOf("fi\n"));
ok("on the marketing lane test needs guards, semgrep AND the marketing job to have passed",
  /needs\.guards\.result \}\}" = "success"/.test(mBranch) && /needs\.semgrep\.result \}\}" = "success"/.test(mBranch) && /needs\.marketing\.result \}\}" = "success"/.test(mBranch) && /exit 1/.test(mBranch), mBranch);
ok("FASTLANE-2: beside the battery, a marketing job that ran and did not pass is red", /case "\$\{\{ needs\.marketing\.result \}\}" in success\|skipped\) ;; \*\) .*exit 1 ;; esac/.test(gate));
const after = comb.slice(comb.indexOf("\n      - ", comb.indexOf("- name: The plan and guards ran") + 1)).split("\n      - ").filter(s => s.trim());
ok("every step after the gate is skipped on the marketing lane (no shard to read)", after.length >= 8 && after.every(s => /if: .*needs\.tree-check\.outputs\.lane != 'marketing'/.test(s)), after.map(s => s.split("\n")[0]));
const ds = jobBlock("deploy-staging");
ok("deploy-staging asks what changed since staging's web and passes it to the hold",
  /change-lane\.js --since-health/.test(ds) && /FRONTEND_ONLY: \$\{\{ steps\.since\.outputs\.frontend_only \}\}/.test(ds));
ok("…and Railway deploys only when the hold says backend", /- name: Deploy staging's web and worker\n        if: steps\.hold\.outputs\.deploy == 'true' && steps\.hold\.outputs\.backend == 'true'/.test(ds));

console.log("\n§6 · LANES-1: the product lanes");
const P = require(path.join(ROOT, "scripts/ci/products.js"));
const { mapMoves, productLane } = require(path.join(ROOT, "scripts/ci/change-lane.js"));
const L = require(path.join(ROOT, "scripts/ci/lane-suites.js"));
const map = P.loadMap(ROOT);
const ctxOf = (over = {}) => ({ map, read: () => "const a = 1;\n", changed: () => [], baseMap: () => map.raw, suiteMoves: () => new Set(), ...over });
const lane = (paths, over) => classify(paths, ctxOf(over));
const suiteOfProduct = p => "tests/" + map.suites[p].find(t => /^[^/]+\.test\.js$/.test(t) && !/access|session|role|scope|auth/.test(t));
const LISTS = {
  programs: ["client/src/components/Grants.jsx", "client/src/components/Auctions.jsx", "docs/changelog/x.md"],
  outreach: ["client/src/components/Communications.jsx", "client/src/components/Tasks.jsx"],
  atlas: ["server/atlas/answers.js", "client/src/components/AtlasNote.jsx"],
};
for (const [p, paths] of Object.entries(LISTS)) {
  const c = lane([...paths, suiteOfProduct(p)]);
  ok(`${p}'s modules, screens and suite take product:${p}, and the reason says so`, c.lane === `product:${p}` && /^all \d paths are (Programs|Outreach|Atlas) \(/.test(c.why), c);
}
const PROG = LISTS.programs;
for (const [what, extra] of [
  ["a Core path (the planted defect)", "client/src/App.jsx"], ["shared/numbers/", "shared/numbers/money.js"], ["a Money path", "client/src/components/Finance.jsx"],
  ["an Imports path", map.files.imports[0]], ["sign-in", "server/auth/auth.js"], ["server.js", "server.js"], ["db.js", "db.js"],
  ["boot DDL", "server/db/ddl/part1.js"], ["package.json", "package.json"], ["the lockfile", "package-lock.json"], ["a workflow", ".github/workflows/ci.yml"],
  ["scripts/ci/", "scripts/ci/change-lane.js"], ["tests/lib/", "tests/lib/surfacesAgree.js"], ["a browser walk", "tests/smoke-walk.test.js"], ["the tenant matrix", "tests/tenant-matrix.test.js"],
  ["core-contract", "tests/core-contract.test.js"], ["the quarantine list", "tests/quarantine.json"], ["a second product", "client/src/components/Tasks.jsx"],
  ["a marketing path", "client/src/marketing/front/Home.jsx"], ["a path nobody placed", "server/nobody/knows.js"], ["a file named for access", "client/src/lib/majorGiftsAccess.js"],
]) { const c = lane([...PROG, extra]); ok(`…plus ${what} (${extra}) says full`, c.lane === "full" && c.why.length > 10, c); }
for (const [what, text] of [["records a gift", "await recordGift({})"], ["talks to Stripe", "stripe.charges"], ["writes a money table", "INSERT INTO gifts (id)"], ["holds a table definition", "ALTER TABLE events ADD COLUMN x TEXT"]])
  ok(`a Programs file that ${what} says full`, lane(PROG, { read: () => text }).lane === "full", lane(PROG, { read: () => text }));
ok("a file that can't be read says full", lane(PROG, { read: () => null }).lane === "full");
for (const line of ['app.get("/events/x", requireAuth, h)', "WHERE e.id=$1 AND e.org_id=$2", "const orgId = req.body.orgId;"])
  ok(`a server line that changes a route, its check or its scope says full (${line.slice(0, 34)})`, lane(["server/atlas/answers.js"], { changed: () => [line] }).lane === "full");
ok("…and passing the org id along does not", lane(["server/atlas/answers.js"], { changed: () => ["const n = await counted(orgId, id);"] }).lane === "product:atlas");
const M = "docs/architecture/products.json", copy = () => JSON.parse(JSON.stringify(map.raw));
const withMap = edit => { const base = copy(); edit(base); return classify([...PROG, M], ctxOf({ baseMap: () => base })); };
ok("products.json with one new Programs file stays in the lane", withMap(b => b.files.programs.pop()).lane === "product:programs", withMap(b => b.files.programs.pop()));
ok("…but moving a Core file into Programs says full", withMap(b => { b.files.core.push(b.files.programs.pop()); }).lane === "full");
ok("…and so does any other change to it, or a base nobody can read", withMap(b => { b.signals = "other"; }).lane === "full" && lane([...PROG, M], { baseMap: () => null }).lane === "full" && lane([M, "docs/a.md"]).lane === "full");
// PIPE-2: the tests' products are worked out, never written into products.json, so the lane compares both sides itself.
ok("products.json holds no list a script writes", !("suites" in map.raw) && !("touches" in map.raw) && map.suites.programs.length > 5);
ok("a new test of the product's own stays in the lane; one that moves between products, or a base nobody can read, says full",
  lane(PROG, { suiteMoves: () => new Set(["programs"]) }).lane === "product:programs" && lane(PROG, { suiteMoves: () => new Set(["programs", "all"]) }).lane === "full" && lane(PROG, { suiteMoves: () => null }).lane === "full");
ok("a new site file named in products.json is still the marketing lane", (() => { const b = copy(); b.files.site = (b.files.site || []).slice(1); return mapMoves(b, map.raw) && classify(["client/src/marketing/front/Home.jsx", M], ctxOf({ baseMap: () => b })).lane; })() === "marketing");
ok("a product run vouches for its own product and docs only", covers("product:programs", "product:programs") && covers("product:programs", "docs") && covers("full", "product:atlas")
  && !["product:atlas", "marketing", "full", undefined].some(c => covers("product:programs", c)) && !covers("marketing", "product:programs") && !covers("docs", "product:programs"));
ok("money, imports and core have no lane", !["money", "imports", "core", "all", ""].some(p => productLane("product:" + p)));
const tc = fs.readFileSync(path.join(ROOT, "scripts/ci/tree-already-passed.js"), "utf8");
ok("main reads a product push as full, so only a whole battery is trusted", /PUSH_CLASS = \["docs", "marketing", "full"\]\.includes\(/.test(tc));
// From git, as CI runs it: the same copy change is a lane on a PR and the battery on main.
{
  const gg = (...a) => execFileSync("git", a, { cwd: tmp, encoding: "utf8" }).trim();
  write("docs/architecture/products.json", JSON.stringify(map.raw)); write("client/src/components/Grants.jsx", "export default 'a';\n"); write("client/src/App.jsx", "export default 1;\n");
  gg("add", "-A"); gg("commit", "-q", "-m", "map"); const b0 = gg("rev-parse", "HEAD");
  write("client/src/components/Grants.jsx", "export default 'b';\n"); gg("commit", "-qam", "copy");
  const pr = run({ GITHUB_EVENT_NAME: "pull_request", BASE_SHA: b0 }), push = run({ GITHUB_EVENT_NAME: "push", BEFORE: b0 });
  ok("a one-line Programs change on a PR: lane product:programs, with its base", pr.lane === "product:programs" && pr.product === "programs" && pr.base === b0 && pr.docs_only === "false", pr);
  ok("…the same change pushed to main runs the full battery", push.lane === "full" && push.product === "", push);
  // The same change, and a shared test that now reads only Programs: it left the whole battery's list, so the PR is full.
  write("tests/zz.test.js", 'read("client/src/components/Grants.jsx"); read("client/src/components/Finance.jsx");\n'); write("client/src/components/Finance.jsx", "export default 1;\n");
  gg("add", "-A"); gg("commit", "-q", "-m", "a shared test"); const b1 = gg("rev-parse", "HEAD");
  write("tests/zz.test.js", 'read("client/src/components/Grants.jsx");\n'); gg("commit", "-qam", "narrowed");
  ok("a test that stops being shared makes the PR full, read from git", run({ GITHUB_EVENT_NAME: "pull_request", BASE_SHA: b1 }).lane === "full");
  write("tests/yy.test.js", 'read("client/src/components/Grants.jsx");\n'); gg("add", "-A"); gg("commit", "-q", "-m", "a new Programs test");
  ok("…and a new test of Programs' own stays in its lane", run({ GITHUB_EVENT_NAME: "pull_request", BASE_SHA: gg("rev-parse", "HEAD~1") }).lane === "product:programs");
  write("client/src/App.jsx", "export default 2;\n"); gg("commit", "-qam", "core");
  ok("…and with a Core line beside it the PR is full", run({ GITHUB_EVENT_NAME: "pull_request", BASE_SHA: b0 }).lane === "full");
}
// The suites: what the gate insists on.
for (const p of Object.keys(LISTS)) {
  const must = L.required(p);
  ok(`${p}'s lane requires its suites, core-contract, tenant-isolation and smoke-walk`, ["core-contract", "tenant-isolation", "smoke-walk"].every(n => must.includes(n)) && must.length > 5, must);
}
const planFile = tmp + ".plan.json", planOf = (names, l = "product:programs") => { fs.writeFileSync(planFile, JSON.stringify({ lane: l, shards: [names.map(name => ({ name }))] })); };
const wants = () => { const was = process.env.SUITE_LANE; process.env.SUITE_LANE = "product:programs"; try { return L.want(planFile).length; } catch (e) { return e.message; } finally { if (was === undefined) delete process.env.SUITE_LANE; else process.env.SUITE_LANE = was; } };
const need = L.required("programs");
planOf([...need, "fleet"]); ok("the gate takes a plan that holds them", wants() === need.length + 1, wants());
planOf(need.filter(n => n !== "core-contract")); ok("…refuses one without core-contract, by name", /core-contract/.test(String(wants())), wants());
planOf(need, "product:atlas"); ok("…and one made for another lane", /the plan is for product:atlas/.test(String(wants())), wants());
const picked = files => L.pick({ product: "programs", map, all: ["core-contract", "smoke-walk", "fleet", "lag1"], timings: { fleet: 212, "core-contract": 10, lag1: 5 }, why: new Map(), files }).names;
ok("a related suite whose retry would pass 15 minutes is left to main (fleet)", !picked(["client/src/components/Grants.jsx"]).includes("fleet"), picked([]));
ok("…unless the change is to a fleet check", picked(["tests/fleet/W-1209-Events-02.test.js"]).includes("fleet"));
ok("ci.yml names the plan with its lane, gives the shards the product, and hands the gate the lane",
  /name: plan \(\$\{\{ needs\.tree-check\.outputs\.lane \}\}\)/.test(jobBlock("plan")) && /SUITE_LANE: \$\{\{ needs\.tree-check\.outputs\.lane \}\}/.test(jobBlock("plan"))
  && /SMOKE_PRODUCT: \$\{\{ needs\.tree-check\.outputs\.product \}\}/.test(jobBlock("shard")) && /SUITE_LANE: \$\{\{ needs\.tree-check\.outputs\.lane \}\}/.test(comb) && /LANE_PLAN: \/tmp\/plan\/plan\.json/.test(comb));

fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(tmp + ".out", { force: true }); fs.rmSync(planFile, { force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
