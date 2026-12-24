#!/usr/bin/env node
// scripts/ci/shard-plan.js — CHORE-2. WHICH SUITES GO IN WHICH SHARD.
//
// Longest-processing-time first: sort the suites by their recorded seconds,
// descending, and drop each one into whichever shard is currently emptiest.
// CI's matrix (one job per shard) and `SHARDS=n bash tests/run-all.sh` both
// plan here, from the same timings, so they run the same shards (CI-2).
// LPT is within 4/3 of optimal for this shape of problem and it is four lines;
// anything cleverer would be harder to read than the thing it schedules.
//
// A suite with no recorded time is assumed to be the MEDIAN of the ones that
// do have times, so a brand-new suite is never the thing that unbalances a
// run, and a missing timings file simply makes every suite equal.
//
// The plan is WRITTEN DOWN (--out), so a red shard can be re-run with the
// exact list it was given.
//
// Reads nothing but its arguments and the timings file. Writes one JSON file.
// Loopback-irrelevant: it touches no database and no network.
const fs = require("fs");
const path = require("path");

// ── THE BROWSER LEGS ───────────────────────────────────────────────────────
// A browser suite walks a built client (client/dist) made for ITS shard's API.
// Until CI-2 every browser suite was pinned to shard 1 because there was one
// dist; that shard carried 2,095 s of PR #294's 2,770 s. Now a browser suite
// is balanced like any other, and the plan names the shards that hold one
// (`browserShards`), so tests/run-all.sh builds a dist for each of them.
// Detected by reading the suite files (tests/lib/suites.js `needsDist`, which
// `npm run affected` shares), never a hand-kept list.
// `// battery: last` suites (the load-heavy ones) run after the rest of their shard.
// CI-SPEED-2 · A SPLIT SUITE AND A TIMED ONE. The names given here are entries (tests/lib/suites.js):
// `import-systems@neon` is one part of a split suite, planned like any suite. A `// battery: solo` suite
// measures time, so it runs alone after its shard's lanes have finished.
const { needsDist, isLast, isSolo, partsOf, partOf, wholeOf } = require("../../tests/lib/suites");

const argv = process.argv.slice(2);
const flag = (name, dflt) => { const i = argv.indexOf("--" + name); return i === -1 ? dflt : argv[i + 1]; };
const shards = Math.max(1, parseInt(flag("shards", "6"), 10) || 6);
const timingsPath = flag("timings", ".generated/suite-timings.json");
const outPath = flag("out", "");
// CI-SPEED-2 · --lanes n: each shard's machine runs n suites at once (tests/shard.sh).
const LANES = Math.max(1, parseInt(flag("lanes", "1"), 10) || 1);
const names = argv.filter((a, i) => !a.startsWith("--") && !(i > 0 && argv[i - 1].startsWith("--")));

if (!names.length) { console.error("shard-plan: no suites given"); process.exit(2); }

let timings = {};
try {
  const raw = JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", "..", timingsPath), "utf8"));
  timings = raw && raw.suites ? raw.suites : raw || {};
} catch { /* no timings yet: every suite weighs the same, which is a fine first run */ }

const known = names.map(n => timings[n]).filter(v => Number.isFinite(v)).sort((a, b) => a - b);
const median = known.length ? known[Math.floor(known.length / 2)] : 1;
// LANES-1: on a product lane smoke-walk walks one product's screens, not the hour its recorded time is for.
const LANE = process.env.SUITE_LANE && process.env.SUITE_LANE !== "full" ? process.env.SUITE_LANE : "";
const SMOKE_S = LANE ? require("./lane-suites").SMOKE_S : 0;
// A part with no time of its own yet (the run after a suite is first split) weighs its share of the whole suite's.
const shareOf = n => { const p = partOf(n) && partsOf(n), w = timings[wholeOf(n)]; return p && Number.isFinite(w) ? Math.round(w / p.parts.length) : null; };
const weightOf = n => (LANE && n === "smoke-walk" ? SMOKE_S : Number.isFinite(timings[n]) ? timings[n] : shareOf(n) ?? median);

// --shuffle <seed>: a different, seeded, random plan: which suites share a
// shard and their order in it. CI-2 uses it to prove the suites do not lean
// on each other's leftovers (two batteries, two orders, the same results).
// Without it the plan is a pure function of the suites and the timings, so a
// run in CI and a run on a laptop with the same timings run the same shards.
const shuffleSeed = flag("shuffle", "");
let rand = null;
if (shuffleSeed) {
  let a = (parseInt(shuffleSeed, 10) || 1) >>> 0;
  rand = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const shuffle = xs => { const out = [...xs]; for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; } return out; };

// A shard takes its lanes' suites divided by its lanes (never less than its longest one), then its solo suites one by one.
const bins = Array.from({ length: shards }, () => ({ total: 0, shared: 0, longest: 0, solo: 0, suites: [] }));
const lightest = () => bins.reduce((a, b) => (b.total < a.total ? b : a));
// Two parts of one suite never share a shard while there is a shard without one: smoke-walk's last part writes on the demo
// its others read, and the parts of one long suite are what the plan most needs apart.
const binFor = name => { if (!partOf(name)) return lightest();
  const free = bins.filter(b => !b.suites.some(s => partOf(s.name) && wholeOf(s.name) === wholeOf(name)));
  return free.length ? free.reduce((a, b) => (b.total < a.total ? b : a)) : lightest(); };
const place = name => { const bin = binFor(name); const secs = weightOf(name), solo = LANES > 1 && isSolo(name);
  bin.suites.push({ name, secs, ...(needsDist(name) ? { dist: true } : {}), ...(solo ? { solo: true } : {}) });
  if (solo) bin.solo += secs; else { bin.shared += secs; bin.longest = Math.max(bin.longest, secs); }
  bin.total = Math.max(bin.shared / LANES, bin.longest) + bin.solo; };
const costOf = n => (LANES > 1 && !isSolo(n) ? weightOf(n) / LANES : weightOf(n));
const timed = names.filter(n => Number.isFinite(timings[n]) || shareOf(n) !== null);
const untimed = names.filter(n => !Number.isFinite(timings[n])).sort();
// PIPE-2 · SHARD_IN_ORDER=1 (npm run affected): one shard, the suites exactly as they were named. The quick suites that
// read a changed file come first there, so a two-second red shows in the first minute and not after the longest walk.
const inOrder = process.env.SHARD_IN_ORDER === "1" && shards === 1;
if (inOrder) {
  for (const name of names) place(name);
} else if (rand) {
  // A random order into the lightest shard: still balanced, different neighbours.
  for (const name of shuffle(timed)) place(name);
} else {
  // Longest first into the lightest shard (LPT). Ties broken by NAME, so the
  // same list always produces the same plan: a plan that shuffles between
  // runs makes a flake impossible to reproduce.
  for (const name of [...timed].sort((a, b) => (costOf(b) - costOf(a)) || a.localeCompare(b))) place(name);
}
// A suite with no timing yet (new, or renamed) goes to the lightest shard,
// weighed at the median so several new suites spread out.
if (!inOrder) for (const name of untimed) if (!timed.includes(name)) place(name);
// Within a shard: the `battery: last` suites at the end; otherwise in plan
// order (or a random one, with --shuffle).
if (!inOrder) for (const b of bins) {
  const order = rand ? shuffle(b.suites) : b.suites;
  // With lanes, whichever lane is free takes the next suite, so the longest go first and only the solo ones wait to the end.
  const end = LANES > 1 ? s => !!s.solo : s => isLast(s.name);
  if (LANES > 1 && !rand) order.sort((a, b) => b.secs - a.secs || a.name.localeCompare(b.name));
  b.suites = [...order.filter(s => !end(s)), ...order.filter(end)];
}
const browserShards = bins.map((b, i) => (b.suites.some(s => s.dist) ? i + 1 : 0)).filter(Boolean);

const plan = {
  shards: bins.map(b => b.suites),
  totals: bins.map(b => Math.round(b.total)),
  ...(LANES > 1 ? { lanes: LANES } : {}),
  suiteCount: names.length,
  median,
  knownTimings: known.length,
  generatedFrom: timingsPath,
  browserShards,
  browserSuites: bins.reduce((n, b) => n + b.suites.filter(s => s.dist).length, 0),
  untimed,
  ...(LANE ? { lane: LANE } : {}),
  ...(shuffleSeed ? { shuffle: shuffleSeed } : {}),
};
if (outPath) fs.writeFileSync(outPath, JSON.stringify(plan, null, 1));
const spread = plan.totals.length > 1 ? Math.max(...plan.totals) - Math.min(...plan.totals) : 0;
console.log(`[shard-plan] ${names.length} suites → ${shards} shards${LANES > 1 ? ` of ${LANES} lanes` : ""} · est ${plan.totals.join("s / ")}s · spread ${spread}s`
  + (known.length ? ` · ${known.length} timed, median ${median}s` : " · no timings yet, every suite weighed equally")
  + (untimed.length && known.length ? ` · ${untimed.length} with no timing yet, to the lightest shard` : "")
  + (plan.browserSuites ? ` · ${plan.browserSuites} browser legs in shards ${browserShards.join(",")}` : "")
  + (shuffleSeed ? ` · shuffled (seed ${shuffleSeed})` : ""));
