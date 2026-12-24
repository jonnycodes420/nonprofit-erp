#!/usr/bin/env node
// scripts/ci/lane-suites.js · LANES-1. WHICH SUITES DOES THIS LANE RUN?
//
// SUITE_LANE (CI sets it from change-lane.js) is empty or `full` for the battery, or `product:<name>`:
//
//   required   that product's own suites (suite-products.js), core-contract,
//              tenant-isolation, and smoke-walk on that product's screens (SMOKE_PRODUCT). The gate
//              works this list out itself, from the tree, and never takes the plan's word for it.
//   related    then, while the lane stays inside its time: the other suites the diff reaches (affected.js's
//              reasons: the suite imports, names or calls what changed), and the suites of `all`
//              that touch this product or guard the whole tree, fastest first. Planned once, in plan.json.
//
// The battery on main runs everything else (docs/decisions/tests-and-ci.md, "The product lanes").
//
//   node scripts/ci/lane-suites.js --plan-names      the names to plan, one a line (run-all.sh --plan)
//   want(planFile)                                   what the gate says must have run exactly once
"use strict";
const fs = require("fs");
const path = require("path");
const { discover, entries } = require("../../tests/lib/suites");
const { loadMap } = require("./products");
const { productLane } = require("./change-lane");

const ROOT = path.join(__dirname, "..", "..");
const ALWAYS = ["core-contract", "tenant-isolation", "smoke-walk"];
const SMOKE_S = 300;       // smoke-walk on one product's screens; its recorded time is the whole walk's
const LANE_S = 2300;       // suite seconds across the eight shards, two at once in each: about 3 minutes each, beside 5 of setup
const ONE_S = 150;        // a related suite longer than this is the battery's: its retry alone would pass 15 minutes (#792: fleet twice, 16 min 37 s)
const RELATED = ["own", "import", "pin", "route"];
const lane = () => process.env.SUITE_LANE || "full";

function required(product, map = loadMap(ROOT), all = discover().run) {
  const names = new Set(ALWAYS);
  for (const t of (map.suites || {})[product] || []) if (/^[^/]+\.test\.js$/.test(t)) names.add(t.replace(/\.test\.js$/, ""));
  return all.filter(n => names.has(n));       // a suite marked `battery: skip` stays skipped
}

function pick({ product, map, all, timings, why, files }) {
  const must = required(product, map, all), have = new Set(must);
  const known = all.map(n => timings[n]).filter(Number.isFinite).sort((a, b) => a - b);
  const median = known.length ? known[Math.floor(known.length / 2)] : 10;
  const secs = n => (n === "smoke-walk" ? SMOKE_S : Number.isFinite(timings[n]) ? timings[n] : median);
  let spent = must.reduce((a, n) => a + secs(n), 0);
  const rank = n => {
    if (n === "fleet" && files.some(f => f.startsWith("tests/fleet/"))) return 0;
    const w = why.get(n), i = w ? RELATED.indexOf(w.tier) : -1;
    if (i >= 0) return i;
    if (map.suiteOf(`tests/${n}.test.js`) !== "all") return -1;
    const t = (map.touches || {})[n];
    return !t ? 5 : t.split(" ").includes(product) ? 6 : -1;
  };
  const more = all.filter(n => !have.has(n)).map(n => ({ n, r: rank(n), s: secs(n) })).filter(x => x.r >= 0 && (x.r === 0 || x.s <= ONE_S) && x.n !== "tenant-matrix")
    .sort((a, b) => a.r - b.r || a.s - b.s || a.n.localeCompare(b.n));
  for (const x of more) if (x.r === 0 || spent + x.s <= LANE_S) { have.add(x.n); spent += x.s; }
  return { names: all.filter(n => have.has(n)), must: must.length, spent };
}

function planNames() {
  const all = discover().run, product = productLane(lane());
  if (lane() === "full" || !lane()) return { names: all };
  if (!product) throw new Error(`"${lane()}" is not a lane that has suites`);
  const { execFileSync } = require("child_process");
  const base = process.env.LANE_BASE;
  if (!/^[0-9a-f]{40}$/.test(base || "")) throw new Error("LANE_BASE is not a commit");
  const files = execFileSync("git", ["diff", "--name-only", "--no-renames", base, "HEAD"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
  let timings = {};
  try { const j = JSON.parse(fs.readFileSync(path.resolve(ROOT, process.env.SHARD_TIMINGS || ".generated/suite-timings.json"), "utf8")); timings = j.suites || j; } catch { /* none yet */ }
  const p = pick({ product, map: loadMap(ROOT), all, timings, why: require("./affected").relevance(files, base, all), files });
  console.error(`[lane-suites] ${lane()}: ${p.names.length} of ${all.length} suites (${p.must} required, ${p.names.length - p.must} related), est ${p.spent}s`);
  return p;
}

// What must have run exactly once: every suite the plan names, and the plan must be for this lane and
// hold every required suite. Throws when it is not.
function want(planFile) {
  const all = discover().run;
  if (lane() === "full") return entries();   // CI-SPEED-2: the battery, a split suite as its parts; a lane runs suites whole
  const product = productLane(lane());
  if (!product) throw new Error(`"${lane()}" is not a lane that has suites`);
  const plan = JSON.parse(fs.readFileSync(planFile || process.env.LANE_PLAN, "utf8"));
  if (plan.lane !== lane()) throw new Error(`the plan is for ${plan.lane || "full"}, and this run is ${lane()}`);
  const names = plan.shards.flat().map(s => s.name), missing = required(product).filter(n => !names.includes(n));
  if (missing.length) throw new Error(`the plan left out ${missing.join(", ")}, which the ${lane()} lane must run`);
  return [...new Set(names)];
}

module.exports = { required, pick, want, lane, SMOKE_S, LANE_S, ONE_S, ALWAYS };

if (require.main === module) {
  try { console.log(planNames().names.join("\n")); }
  catch (e) { console.error(`lane-suites: ${e.message}`); process.exit(2); }
}
