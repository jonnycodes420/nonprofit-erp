#!/usr/bin/env node
// scripts/ci/affected.js — CI-SPEED-1. `npm run affected`: ONE COMMAND, TEN MINUTES.
//
// The loop is: build → your new suite plus `npm run affected` → push → CI
// gates → auto-merge. CI runs the full battery on eight shards; this is the few
// minutes of it that tell you, before the push, that your change did not
// break what it touches. It is not a local battery and it never grows into one.
//
// 1. WHAT CHANGED: the files that differ from the merge base with origin/main
//    (committed, staged, unstaged and untracked; _briefs/ ignored).
// 2. WHICH SUITES COVER THEM, strongest reason first:
//      own     the suite's own file (or its .spec.js)            always runs
//      import  the suite requires the file (transitively)
//      pin     the suite names the file's path (a source pin)
//      route   the suite calls a route the change touches (paths read from
//              the diff's hunks in server.js / routes/, or from the route
//              files that require a changed module)
//      name    the suite's name carries the file's name
//      broad   a shared surface changed (db.js, tests/helpers.js, package.json
//              …): every suite is relevant, so the fastest ones are a smoke
// 2b. WHAT READS THEM (PIPE-2): a suite that reads a changed file by its path, or lists the folder it is in, ALWAYS
//    runs, first, and is never dropped for time. #903 lost a 40-minute CI run to clickability, two seconds long, which
//    reads the file #903 changed: the PR also edited smoke-walk, "its own suite always runs", and smoke-walk's
//    1,249 s used up the 600 before anything else was considered (on #899 that left no suite at all).
//    A suite that only lists the folder always runs when it takes FOLDER_S or less (script-guards always does when a
//    script changed: it holds each one to its class); a longer one has first call on the ten minutes instead.
// 2c. HOME'S FIRST LOOK (PIPE-2): when client/ changed, the client is built, Home's bytes on a phone are measured
//    (perf-app with PERF_LEG=first-look, under a minute) and every page's requests are counted (page-budget).
//    Never skipped for time: 1 KB over cost #900 and #901 a full run each.
// 3. WHAT FITS: by the timings CI measured (.generated/suite-timings.json;
//    fetched from the newest CI run when there is none), strongest reason
//    first, fastest first within a reason, until the budget (600 s) is spent.
// 4. HEAVY SUITES NEVER RUN HERE (tenant-matrix, smoke-walk, every browser
//    walk, the load suites, anything over HEAVY_S) unless the change is to
//    that suite's own file. CI runs them.
// 5. It runs them against a server and database of its own (tests/run-all.sh
//    with SHARD_SELF=1), in one of two machine slots (affected-slots.js), not
//    under the battery lock. It never waits more than two minutes for a slot;
//    when it would, it says so and the answer is to push.
//
//   npm run affected                 plan, then run
//   npm run affected -- --dry-run    plan only
//   npm run affected -- --files routes/auctions.js,shared/x.js   (instead of git)
//   npm run affected -- --budget 300 --base origin/main --json
//
// No BASE, no DATABASE_URL of its own, no network but `gh` for timings. Exit 0
// when the suites it ran passed (or it skipped to the push), 1 when one failed.
const fs = require("fs");
const path = require("path");
const { execFileSync, spawn } = require("child_process");
const { discover, MARK, needsDist, dynamicParts } = require("../../tests/lib/suites");
const slots = require("./affected-slots");

const ROOT = path.resolve(process.env.AFFECTED_ROOT || path.join(__dirname, "..", ".."));   // AFFECTED_ROOT: plan for another checkout (a replay of an old PR)
const TESTS = path.join(ROOT, "tests");
const argv = process.argv.slice(2);
const flag = (name, dflt) => { const i = argv.indexOf("--" + name); return i === -1 ? dflt : argv[i + 1]; };
const has = name => argv.includes("--" + name);

const BUDGET_S = parseInt(flag("budget", process.env.AFFECTED_BUDGET_S || "600"), 10);
const BOOT_S = 30;                                    // a fresh database + a server boot
const HEAVY_S = 240;                                  // one suite this long is CI's, not a laptop's
const FOLDER_S = 10;                                  // a suite that only lists the changed file's folder always runs up to this long
const SHARED_BY = 10;                                 // a tests/ helper more suites than this load is no one suite's own
const FIRST_LOOK_S = 45;                              // perf-app's PERF_LEG=first-look
const HEAVY_NAMED = ["tenant-matrix", "tenant-isolation", "smoke-walk", "scale1-load"];
const BROWSER = /require\([^)]*playwright|chromium\.launch\(|webkit\.launch\(|PLAYWRIGHT_DIR|require\(\s*["'`][^"'`]*lib\/dist["'`]/;
const WAIT_S = parseInt(process.env.AFFECTED_WAIT_S || "120", 10);
const SLOT_DIR = process.env.AFFECTED_SLOT_DIR || `/tmp/steward-affected-${process.getuid ? process.getuid() : 0}`;
const TIMINGS = path.resolve(ROOT, flag("timings", process.env.SHARD_TIMINGS || ".generated/suite-timings.json"));
// Files that every suite leans on: a change here makes every suite relevant.
const BROAD = /^(db\.js|server\.js|auth\.js|tests\/helpers\.js|tests\/run-all\.sh|tests\/shard\.sh|package(-lock)?\.json|middleware\/.*|shared\/numbers\/.*)$/;
const IGNORE = /^(_briefs\/|archive\/|docs\/|audit\/|\.claude\/|.*\.md$)/;
const CLIENT = /^client\/(?!.*\.md$)/;
const NEVER = /^(_briefs\/|\.claude\/|archive\/)/;     // no suite reads these; other docs only reach a suite that reads them
const TIERS = ["own", "import", "pin", "route", "name", "reads", "broad"];
const GENERIC = new Set(["index", "utils", "util", "helpers", "helper", "shared", "server", "routes", "route", "test", "tests", "spec", "lib", "main", "config", "client", "src", "components", "pages", "scripts", "the", "and"]);

const sh = (cmd, args) => execFileSync(cmd, args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const read = f => { try { return fs.readFileSync(path.join(ROOT, f), "utf8"); } catch { return ""; } };

// A route file is any server-side file that registers a route: server.js,
// routes/*.js and the server/<domain>/ modules (108 of them in Nov 2026).
const ROUTE_TEST = /\b(?:app|router)\.(?:get|post|put|patch|delete|all)\(\s*["'`]\//;
const memo = fn => { const m = new Map(); return k => { if (!m.has(k)) m.set(k, fn(k)); return m.get(k); }; };   // PIPE-2: a plan took minutes on a big diff without it
const isRouteFile = memo(f => f === "server.js" || (/^(routes|server)\/.+\.js$/.test(f) && ROUTE_TEST.test(read(f))));

// ── 1. what changed ────────────────────────────────────────────────────────
function changedFiles() {
  if (flag("files", "")) return { base: "(fixture)", files: flag("files", "").split(",").map(s => s.trim()).filter(Boolean) };
  const ref = flag("base", "origin/main");
  let base;
  try { base = sh("git", ["merge-base", ref, "HEAD"]).trim(); }
  catch { console.error(`affected: no merge base with ${ref} (git fetch first?)`); process.exit(2); }
  const files = new Set([
    ...sh("git", ["diff", "--name-only", base]).split("\n"),
    ...sh("git", ["ls-files", "--others", "--exclude-standard"]).split("\n"),
  ].filter(Boolean));
  return { base, files: [...files] };
}

// ── the local require graph ────────────────────────────────────────────────
// `require("./x")`, `require("../x")`, and require(path.join(__dirname, "..", "x")).
const REQ = /require\(\s*["'`](\.{1,2}\/[^"'`]+)["'`]\s*\)/g;
// (the argument list is taken whole, then its strings picked out: no nested quantifier)
const REQ_JOIN = /require\(\s*path\.(?:join|resolve)\(\s*__dirname\s*,([^()]*)\)\s*\)/g;
function resolveFrom(fromFile, spec) {
  const abs = path.resolve(path.dirname(path.join(ROOT, fromFile)), spec);
  for (const c of [abs, abs + ".js", abs + ".jsx", path.join(abs, "index.js")]) {
    try { if (fs.statSync(c).isFile()) return path.relative(ROOT, c); } catch { /* next */ }
  }
  return null;
}
const depCache = new Map();
function directDeps(file) {
  if (depCache.has(file)) return depCache.get(file);
  const src = read(file), out = new Set();
  for (const m of src.matchAll(REQ)) { const r = resolveFrom(file, m[1]); if (r) out.add(r); }
  for (const m of src.matchAll(REQ_JOIN)) {
    const parts = [...m[1].matchAll(/["'`]([^"'`]+)["'`]/g)].map(x => x[1]);
    const r = resolveFrom(file, path.join(...parts)); if (r) out.add(r);
  }
  // FIX-65: parts loaded by name from a folder (connect2-sources' tests/connect2/*.js) are each a dependency.
  for (const f of dynamicParts(path.join(ROOT, file))) out.add(path.relative(ROOT, f));
  depCache.set(file, out);
  return out;
}
// The walk stops AT server.js and at any other file that registers routes: a
// suite that boots the app in-process, or borrows one helper from a route
// module, reaches every route behind it, which says nothing about which route
// it tests (the route tier answers that). The route file itself still counts.
const closure = memo(file => {
  const seen = new Set(), stack = [file];
  while (stack.length) {
    const f = stack.pop();
    if (f !== file && isRouteFile(f)) continue;
    for (const d of directDeps(f)) if (!seen.has(d)) { seen.add(d); stack.push(d); }
  }
  return seen;
});

// ── route paths a change touches ──────────────────────────────────────────
const ROUTE = /\b(?:app|router)\.(?:get|post|put|patch|delete|all)\(\s*["'`](\/[^"'`]*)["'`]/g;
function routePrefixes(text) {
  const out = new Set();
  for (const m of text.matchAll(ROUTE)) {
    const p = m[1].split(/\/:|\*|\(/)[0].replace(/\/$/, "");
    if (p.length >= 4) out.add(p);
  }
  return out;
}
function touchedRoutes(file, base) {
  // The hunks with forty lines either side: the handler the change sits in.
  if (base && base !== "(fixture)") {
    try {
      const hunk = sh("git", ["diff", "-U40", base, "--", file]);
      const p = routePrefixes(hunk);
      if (p.size || file === "server.js") return p;
    } catch { /* fall through to the whole file */ }
  }
  return file === "server.js" ? new Set() : routePrefixes(read(file));
}
let routeFilesCache = null;
function routeFilesRequiring(file) {
  if (!routeFilesCache) {
    const walk = d => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })
      .flatMap(e => (e.isDirectory() ? walk(`${d}/${e.name}`) : e.name.endsWith(".js") ? [`${d}/${e.name}`] : []));
    routeFilesCache = [...walk("routes"), ...walk("server")].filter(f => f !== "server.js" && isRouteFile(f));
  }
  return routeFilesCache.filter(r => closure(r).has(file));
}

const tokens = f => path.basename(f).replace(/\.(test|spec)?\.?[jt]sx?$/, "").replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase()
  .split(/[^a-z0-9]+/).filter(t => t.length >= 4 && !GENERIC.has(t));

// ── 2b. who reads a file, by its path or by listing its folder ─────────────
const noComments = t => t.split("\n").filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
const QUOTED = /["'`]([^"'`\n$]+)["'`]/g;
const JOINED = /\[([^[\]()]*)\]|\.(?:join|resolve)\(([^()]*)\)/g;      // path.join(ROOT, "client", "src"), ["client", "src"]
const RUNS = /\b(?:exec|spawn)\w*\([^;]{0,240}?["'`]((?:[\w-]+\/)+[\w.-]+\.(?:mjs|cjs|js|sh))["'`]/g;
const LISTS = /\breaddir(?:Sync)?\(|\bls-files\b/;
const isDir = memo(d => { try { return fs.statSync(path.join(ROOT, d)).isDirectory(); } catch { return false; } });
const tidy = p => path.posix.normalize(p).replace(/^(\.\.\/)+/, "").replace(/^\.\//, "").replace(/\/$/, "");
// What one source file reads: the paths it names, and the folders it lists.
const readsOf = memo(file => {
  const text = noComments(read(file)), paths = new Set(), folders = new Set();
  for (const m of text.matchAll(QUOTED)) if (/[\w)]/.test(m[1])) paths.add(tidy(m[1]));
  for (const m of text.matchAll(JOINED)) {
    const parts = [...(m[1] || m[2] || "").matchAll(QUOTED)].map(x => x[1]);
    // A path has a handful of parts; a longer list is data, and pairing it all up took a minute.
    for (let i = 0; i < parts.length; i++) for (let j = i + 2; j <= Math.min(parts.length, i + 8); j++) paths.add(tidy(parts.slice(i, j).join("/")));
  }
  if (LISTS.test(text)) {
    for (const p of paths) if (p && !/^(node_modules|\.|tests\/fixtures)/.test(p) && isDir(p)) folders.add(p);
    if (/readdirSync\(\s*(?:__dirname|DIR|dir)\s*\)/.test(text) && file.startsWith("tests/")) folders.add("tests");
    if (/\bls-files\b/.test(text)) folders.add("");
  }
  const runs = [...text.matchAll(RUNS)].map(m => tidy(m[1])).filter(f => read(f));
  return { text, paths, folders, runs };
});
// A suite's own files: itself, its .spec.js, the tests/ helpers it requires (never helpers.js, which every suite has),
// and a script it runs (support1-answers runs support/buildIndex.mjs, which reads docs/help).
const filesOf = memo(s => {
  const own = [`tests/${s}.test.js`, `tests/${s}.spec.js`].filter(f => read(f));
  const all = new Set(own.flatMap(f => [f, ...[...closure(f)].filter(d => d.startsWith("tests/") && d !== "tests/helpers.js")]));
  for (const f of [...own]) for (const x of readsOf(f).runs) all.add(x);
  return [...all];
});
// "path", "folder" or null. A root file (server.js) is on nearly every suite's lips, so there it must be inside a read call.
// The same for a document, and a document that is not there is not read (docs/history/X.md is this picker's own test's).
// A document counts as listed only by a suite that lists its very folder: many name "docs" and list something else.
function howRead(s, f, own = false) {
  let folder = false;
  const doc = IGNORE.test(f);
  if (doc && !read(f)) return null;
  for (const file of filesOf(s)) {
    if (file === f) continue;
    const r = readsOf(file);
    if (own && filesOf(s).includes(f)) return "path";                                                    // its own helper
    if (r.paths.has(f) && (f.includes("/") || new RegExp(`\\bread\\w*\\([^;\\n]*["'\`/]${f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'\`]`, "i").test(r.text))) return "path";
    if (!folder) folder = [...r.folders].some(d => d === "" ? /\.(?:js|jsx|cjs|mjs)$/.test(f) : doc ? path.posix.dirname(f) === d : f.startsWith(d + "/"));
  }
  return folder ? "folder" : null;
}
function readers(files, suites) {
  const out = new Map();
  for (const f of files) {
    if (NEVER.test(f)) continue;
    const helper = f.startsWith("tests/") && f !== "tests/helpers.js" && suites.filter(s => filesOf(s).includes(f)).length <= SHARED_BY;
    for (const s of suites) {
      const how = howRead(s, f, helper);
      if (how && (!out.has(s) || (how === "path" && out.get(s).how === "folder"))) out.set(s, { how, file: f });
    }
  }
  return out;
}

// ── 2. which suites, and why ──────────────────────────────────────────────
function relevance(files, base, suites) {
  const why = new Map();   // suite → { tier, reason }
  const give = (s, tier, reason) => {
    const cur = why.get(s);
    if (!cur || TIERS.indexOf(tier) < TIERS.indexOf(cur.tier)) why.set(s, { tier, reason });
  };
  const src = Object.fromEntries(suites.map(s => {
    const spec = read(`tests/${s}.spec.js`);
    return [s, read(`tests/${s}.test.js`) + "\n" + spec];
  }));
  const deps = Object.fromEntries(suites.map(s => {
    const d = closure(`tests/${s}.test.js`);
    if (fs.existsSync(path.join(TESTS, `${s}.spec.js`))) for (const x of closure(`tests/${s}.spec.js`)) d.add(x);
    return [s, d];
  }));
  // FIX-65: a part a suite loads by name from a folder (tests/connect2/fix64.js for connect2-sources) is the suite's own code.
  const partOf = new Map();
  for (const s of suites) for (const f of dynamicParts(path.join(TESTS, `${s}.test.js`))) partOf.set(path.relative(ROOT, f), s);
  let broad = [];
  for (const f of files) {
    if (IGNORE.test(f)) continue;
    const own = f.match(/^tests\/([^/]+)\.(test|spec)\.js$/);
    if (own && suites.includes(own[1])) { give(own[1], "own", f); continue; }
    if (partOf.has(f)) { give(partOf.get(f), "own", f); continue; }
    if (BROAD.test(f)) broad.push(f);
    const base_ = path.basename(f), dir = path.dirname(f);
    const prefixes = isRouteFile(f) ? touchedRoutes(f, base) : new Set();
    if (!isRouteFile(f) && /\.js$/.test(f) && !f.startsWith("tests/") && !f.startsWith("client/")) {
      const via = routeFilesRequiring(f);
      if (via.length && via.length <= 5) for (const r of via) for (const p of routePrefixes(read(r))) prefixes.add(p);
    }
    const toks = tokens(f);
    for (const s of suites) {
      if (deps[s].has(f)) { give(s, "import", f); continue; }
      const text = src[s];
      if (text.includes(f) || (text.includes(base_) && dir !== "." && text.includes(path.basename(dir)))) { give(s, "pin", f); continue; }
      const hit = [...prefixes].find(p => new RegExp(`["'\`]${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:[/?"'\`$]|$)`).test(text));
      if (hit) { give(s, "route", `${f} → ${hit}`); continue; }
      if (toks.some(t => s.includes(t))) give(s, "name", f);
    }
  }
  if (broad.length) for (const s of suites) give(s, "broad", broad.join(", "));
  return why;
}

// ── timings ────────────────────────────────────────────────────────────────
function loadTimings() {
  const fresh = () => { try { return (Date.now() - fs.statSync(TIMINGS).mtimeMs) < 3 * 86400e3; } catch { return false; } };
  if (!fresh() && !has("no-fetch") && !flag("timings", "")) {
    // The newest CI run that kept its timings (each PR run uploads them).
    try {
      const runs = JSON.parse(execFileSync("gh", ["run", "list", "--workflow", "CI", "--status", "success", "--limit", "30", "--json", "databaseId"],
        { cwd: ROOT, encoding: "utf8", timeout: 20000, stdio: ["ignore", "pipe", "ignore"] }));
      const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "affected-timings-"));
      for (const r of runs) {
        try {
          execFileSync("gh", ["run", "download", String(r.databaseId), "--name", "suite-timings", "--dir", tmp], { cwd: ROOT, timeout: 30000, stdio: "ignore" });
          fs.mkdirSync(path.dirname(TIMINGS), { recursive: true });
          fs.copyFileSync(path.join(tmp, "suite-timings.json"), TIMINGS);
          console.log(`[affected] timings from CI run ${r.databaseId}`);
          break;
        } catch { /* that run kept none */ }
      }
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch { /* no gh, or offline: the old file, or none */ }
  }
  try { const raw = JSON.parse(fs.readFileSync(TIMINGS, "utf8")); return raw.suites || raw; } catch { return {}; }
}

// ── 3. the plan ─────────────────────────────────────────────────────────────
function heavyReason(s, secs) {
  if (HEAVY_NAMED.includes(s)) return "heavy";
  const m = read(`tests/${s}.test.js`).match(MARK);
  if (m && m[1] === "last") return "load";
  // A browser walk: the suite, its spec or a test helper it requires launches
  // Playwright or reads the built client. Narrower than
  // the planner's needsDist, whose wide net only costs a dist; here a false
  // hit would send a plain suite to CI.
  if (isBrowser(s)) return "browser";
  if (secs >= HEAVY_S) return `${secs}s`;
  return "";
}
function isBrowser(s) {
  if (!needsDist(s, TESTS)) return false;
  const own = [`tests/${s}.test.js`, `tests/${s}.spec.js`];
  const helpers = own.flatMap(f => [...closure(f)]).filter(f => f.startsWith("tests/"));
  return [...own, ...helpers].some(f => BROWSER.test(read(f)));
}
function plan({ files, base }) {
  const suites = discover(TESTS).run;
  const timings = loadTimings();
  const known = suites.map(s => timings[s]).filter(Number.isFinite).sort((a, b) => a - b);
  const median = known.length ? known[Math.floor(known.length / 2)] : 10;
  const secsOf = s => (Number.isFinite(timings[s]) ? timings[s] : median);
  const why = relevance(files, base, suites);
  const by = readers(files, suites), client = files.find(f => CLIENT.test(f));
  for (const [s, r] of by) if (!why.has(s)) why.set(s, { tier: "reads", reason: r.file });
  if (client) for (const s of ["perf-app", "page-budget"]) if (!why.has(s)) why.set(s, { tier: "reads", reason: client });
  const rows = [...why.entries()].map(([s, w]) => ({ suite: s, ...w, secs: secsOf(s), heavy: heavyReason(s, secsOf(s)) }))
    .sort((a, b) => TIERS.indexOf(a.tier) - TIERS.indexOf(b.tier) || a.secs - b.secs || a.suite.localeCompare(b.suite));
  const run = [], skipped = [];
  // PIPE-2 · first, whatever the budget says: Home's first look and the suites that read a changed file. Quickest first, so a
  // two-second answer is not behind a browser walk; the plain ones before the ones that open a browser.
  const always = [], lists = [];
  for (const r of rows) {
    if (client && r.suite === "perf-app" && r.tier !== "own") { always.push({ ...r, tier: "first look", reason: client, secs: FIRST_LOOK_S, heavy: "browser", leg: "first-look" }); continue; }
    if (client && r.suite === "page-budget") { always.push({ ...r, tier: "first look", reason: client }); continue; }
    const how = by.get(r.suite);
    if (r.tier === "own" || !how || (r.heavy && r.heavy !== "browser")) continue;
    const guard = r.suite === "script-guards" && files.some(f => f.startsWith("scripts/"));
    if (how.how === "folder" && !guard && (r.heavy || r.secs > FOLDER_S)) { lists.push(r.suite); continue; }
    always.push({ ...r, tier: how.how === "path" ? "reads" : "lists", reason: how.file });
  }
  always.sort((a, b) => !!a.heavy - !!b.heavy || a.secs - b.secs || a.suite.localeCompare(b.suite));
  let spent = BOOT_S, over = 0;
  for (const r of always) { run.push({ ...r, first: true }); spent += r.secs; }
  const have = new Set(always.map(r => r.suite)), long = [];
  for (const r of [...rows.filter(r => lists.includes(r.suite)), ...rows.filter(r => !lists.includes(r.suite))]) {
    if (have.has(r.suite)) continue;
    // Its own suite always runs. PIPE-2: a long one (smoke-walk, 1,249 s) runs last and is not charged to the others: it
    // used to leave them nothing of the 600 s, which is how a two-second suite went unrun on #903.
    if (r.tier === "own" && r.secs >= HEAVY_S) { long.push(r); over += r.secs; continue; }
    if (r.tier === "own") { run.push(r); spent += r.secs; continue; }
    if (r.heavy) { skipped.push({ ...r, because: `heavy (${r.heavy}): CI runs it` }); continue; }
    if (spent + r.secs > BUDGET_S) { skipped.push({ ...r, because: "past the budget: CI runs it" }); continue; }
    run.push(r); spent += r.secs;
  }
  run.push(...long);
  return { base, files, run, skipped, estimate: spent + over, budget: BUDGET_S, timed: known.length };
}

function print(p) {
  const code = p.files.filter(f => !IGNORE.test(f));
  console.log(`[affected] ${p.files.length} changed file(s) against ${p.base.slice(0, 12)} (${code.length} that suites can see) · budget ${p.budget}s · ${p.timed} suites timed`);
  if (!p.run.length && !p.skipped.length) { console.log("[affected] no suite covers these files. CI will run the rest."); return; }
  console.log(`[affected] will run ${p.run.length} suite(s), est ${p.estimate}s with the boot; ${p.run.filter(r => r.first).length} of them read a changed file or measure Home, and run first whatever the budget:`);
  for (const r of p.run) console.log(`   run   ${r.suite.padEnd(34)} ${String(r.secs).padStart(4)}s  ${r.tier}: ${r.reason}${r.leg ? ` (${r.leg} only; CI runs the rest)` : ""}`);
  const shown = p.skipped.slice(0, 25);
  if (p.skipped.length) console.log(`[affected] skipping ${p.skipped.length}:`);
  for (const r of shown) console.log(`   skip  ${r.suite.padEnd(34)} ${String(r.secs).padStart(4)}s  ${r.tier} · ${r.because}`);
  if (p.skipped.length > shown.length) console.log(`   … and ${p.skipped.length - shown.length} more`);
}

// ── FLAKE-3 · a browser suite runs fully, or is skipped saying so ─────────
// CI-SPEED-1 started a changed browser suite with no client build and no
// preview, so its browser leg could not connect (ERR_CONNECTION_REFUSED) and
// read like a broken app. Now: what a browser suite needs is checked here, and
// a suite that cannot have it is skipped with the reason; one that can gets
// the client built for this run's server and served before it starts.
const PLAYWRIGHT = path.join(process.env.PLAYWRIGHT_DIR || path.join(require("os").homedir(), "steward-qa"), "node_modules", "playwright");
function browserCannot() {
  if (process.env.AFFECTED_NO_BROWSER) return process.env.AFFECTED_NO_BROWSER;   // test seam: the reason to report
  if (!fs.existsSync(PLAYWRIGHT)) return `Playwright is not installed at ${PLAYWRIGHT}`;
  if (!fs.existsSync(path.join(ROOT, "client", "node_modules"))) return "this worktree has no client/node_modules to build the client with (npm ci --prefix client)";
  return null;
}
// { browser: the browser suites that will run, said: the lines to print };
// a browser suite that cannot run fully moves from p.run to p.skipped.
function browserLeg(p) {
  const browser = p.run.filter(r => isBrowser(r.suite)).map(r => r.suite);
  if (!browser.length) return { browser: [], said: [] };
  const why = process.env.BASE ? null : browserCannot();
  if (why) {
    p.skipped.push(...p.run.filter(r => browser.includes(r.suite)).map(r => ({ ...r, because: `a browser suite, and ${why}. CI will run it` })));
    p.run = p.run.filter(r => !browser.includes(r.suite));
    return { browser: [], said: browser.map(s => `[affected] skip ${s}: a browser suite, and ${why}. CI will run it.`) };
  }
  return { browser, said: [`[affected] browser suite(s) ${browser.join(", ")}: the client is built for this run's server and served before they start`] };
}

// The run's environment. Its own server and database unless BASE is given: a
// server that happens to be up on :5601 may be another worktree's, running
// other code. FLAKE-3: with a browser suite to run, the client is built for
// that server and served on the run's own port, and the shard waits for it to
// answer; a browser suite with no ready preview is skipped, saying so
// (tests/shard.sh).
// SIGNAL-1: no retry on a laptop (SHARD_RETRY=0): a suite that fails once is
// red, the same as CI's merge report, so nobody reads "29/30 green" off a retry.
function runEnv(p, browser, base = process.env.BASE, out = "") {
  const env = { ...process.env, SUITES: p.run.map(r => r.suite).join(" "), SHARDS: "1", SHARD_IN_ORDER: "1", BATTERY_LOCK: "0", SHARD_RETRY: "0" };
  const leg = p.run.find(r => r.leg);
  // One leg of perf-app is not perf-app's time: this run's timings go to a copy, so the next plan is not misled.
  if (leg) { env.PERF_LEG = leg.leg; if (out) { env.SHARD_TIMINGS = path.join(out, "timings.json"); try { fs.copyFileSync(TIMINGS, env.SHARD_TIMINGS); } catch { /* none yet */ } } }
  else delete env.PERF_LEG;
  if (out) env.SHARD_OUT = out;
  if (!base) Object.assign(env, { SHARD_SELF: "1", SHARD_BUILD_DIST: browser.length ? "1" : "0", SHARD_PREVIEW: browser.length ? "1" : "0",
    SHARD_BROWSER_SUITES: browser.join(" ") });
  return env;
}

// ── 4. run it ─────────────────────────────────────────────────────────────
function tag() {
  return (process.env.STEWARD_WT_TAG || path.basename(ROOT).toLowerCase().replace(/[^a-z0-9\n]/g, "_").replace(/^steward_/, "").replace(/_*$/, "").slice(0, 30)) || "wt";
}
async function main() {
  const p = plan(changedFiles());
  const { browser, said } = browserLeg(p);
  if (has("json")) { console.log(JSON.stringify({ ...p, run: p.run.map(r => r.suite), skipped: p.skipped.map(r => ({ suite: r.suite, because: r.because })) }, null, 1)); }
  else { print(p); for (const line of said) console.log(line); }
  if (has("dry-run") && !process.env.AFFECTED_HOLD_MS) { console.log("[affected] dry run. CI will run the rest."); return 0; }

  const t = tag();
  const got = await slots.acquire({
    dir: SLOT_DIR, tag: t, slots: 2, waitS: WAIT_S, pollMs: 1000,
    onWait: h => console.log(`[affected] both slots are busy (${h.join(" | ")}); waiting up to ${WAIT_S}s`),
  });
  if (!got.ok) {
    console.log(`[affected] no slot after ${got.waited}s. Skipping to the push: CI will run these and the rest.`);
    return 0;
  }
  console.log(`[affected] slot ${got.slot} of 2${got.waited ? ` after ${got.waited}s` : ""}`);
  if (process.env.AFFECTED_HOLD_MS) {         // test seam: hold the slot, run nothing
    await new Promise(r => setTimeout(r, parseInt(process.env.AFFECTED_HOLD_MS, 10)));
    got.release(); console.log("[affected] held and released"); return 0;
  }
  if (!p.run.length) { got.release(); console.log("[affected] nothing to run. CI will run the rest."); return 0; }

  if (!fs.existsSync(path.join(ROOT, "client", "node_modules"))) {
    console.log("[affected] note: no client/node_modules in this worktree; the suites that read client source need `npm ci --prefix client`");
  }
  const t0 = Date.now();
  // SIGNAL-1: a BASE left in the shell runs the suites against a server that
  // is not this worktree's (ATLAS-18's access1-roles §1). Say which one, plainly.
  if (process.env.BASE) console.log(`[affected] running against BASE=${process.env.BASE}, a server this run did not boot; its code and its TEST_MODE are whatever it was started with`);
  const out = fs.mkdtempSync(path.join(require("os").tmpdir(), `steward-affected-${t}-`));
  const env = runEnv(p, browser, process.env.BASE, out);
  const rc = await new Promise(res => spawn("bash", ["tests/run-all.sh"], { cwd: ROOT, env, stdio: "inherit" }).on("exit", c => res(c ?? 1)));
  got.release();
  const took = Math.round((Date.now() - t0) / 1000);
  const lines = verdictLines(p.run.map(r => r.suite), readResults(out), rc);
  fs.rmSync(out, { recursive: true, force: true });
  for (const l of lines.body) console.log(l);
  console.log(lines.last(took, p.skipped.length));
  return lines.green ? 0 : 1;
}

// ── 5. say it honestly (SIGNAL-1 item 5) ───────────────────────────────────
// Every suite that failed is printed red by name, whether or not this diff
// touches what it tests: "a route this diff doesn't touch" is not a verdict,
// and "CI will judge it" is never written over a red. The LAST line says
// "not green" when anything failed, so it is the line a PR quotes.
function readResults(dir) {
  const out = [];
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => /^shard-\d+\.json$/.test(f)); } catch { return out; }
  for (const f of files) {
    try { const j = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); for (const s of j.suites || []) out.push(s); if (j.error) out.push({ name: "(the shard)", rc: 1, last: j.error }); if (j.numbers && j.numbers.rc) out.push({ name: "after-battery numbers", rc: 1, last: j.numbers.last }); }
    catch { out.push({ name: "(the shard)", rc: 1, last: `${f} is unreadable` }); }
  }
  return out;
}
function verdictLines(planned, results, rc) {
  const R = "\x1b[31m", G = "\x1b[32m", Z = "\x1b[0m";
  const red = results.filter(s => s.rc !== 0 || s.flaky);
  const ran = new Set(results.map(s => s.name));
  const never = planned.filter(n => !ran.has(n));
  const green = rc === 0 && !red.length && !never.length;
  const body = [];
  for (const s of red) body.push(`${R}[affected] RED   ${s.name}: ${s.last || ""}${s.err ? ` · ${s.err}` : ""}${Z}`);
  for (const n of never) body.push(`${R}[affected] RED   ${n}: never ran${Z}`);
  if (rc !== 0 && !red.length && !never.length) body.push(`${R}[affected] RED   the run itself exited ${rc}${Z}`);
  const passed = results.filter(s => s.rc === 0 && !s.flaky && !s.missing).length;
  return {
    green, body,
    last: (took, skipped) => green
      ? `${G}[affected] green: ${passed}/${planned.length} passed in ${took}s; skipped ${skipped}, which CI runs.${Z}`
      : `${R}[affected] not green: ${body.length} red of ${planned.length} (${[...red.map(s => s.name), ...never].join(", ") || "the run"}). Fix it, or quarantine it with its cause (tests/quarantine.json), before you push.${Z}`,
  };
}

if (require.main === module) main().then(c => process.exit(c), e => { console.error(e); process.exit(2); });
module.exports = { plan, relevance, readers, heavyReason, isBrowser, browserLeg, runEnv, readResults, verdictLines };
