#!/usr/bin/env node
// scripts/ci/shard-combine.js — CHORE-2. THE ONE PLACE THAT SAYS THE BATTERY PASSED.
//
// CI runs the battery as six parallel shards. A green shard means a sixth of
// the battery passed; nothing should deploy on that. This job reads every
// shard's result and refuses the run when:
//
//   1. any suite failed;
//   2. any shard produced NO result — a shard whose server never started
//      writes nothing, and without this check the run would read green with a
//      sixth of the battery silently missing. This is the failure mode that
//      makes sharding dangerous, and it is the reason this file exists;
//   3. any suite's PASS COUNT dropped against audit/suite-counts.json. A
//      suite can go green by asserting less. The FIX leads compared counts by
//      eye at the end of every build; this does it every run.
//
//   4. (CI-2) a suite discovered in this tree did not run exactly once.
//
// The baseline RATCHETS: a run whose counts are all >= the baseline rewrites
// it upward, so today's numbers are tomorrow's floor. A count that must come
// down (an assertion a brief deliberately removed) is an edit to
// audit/suite-counts.json in the same commit, with the reason in the message
// — the same contract as the number census and the palette census.
const fs = require("fs");
const path = require("path");

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf("--" + n); return i === -1 ? d : argv[i + 1]; };
const IN = flag("in", "/tmp/shards");
const SHARDS = Number(flag("shards", "6"));
const BASELINE = flag("baseline", "audit/suite-counts.json");
const ROOT = path.join(__dirname, "..", "..");
const R = "\x1b[31m", G = "\x1b[32m", Y = "\x1b[33m", Z = "\x1b[0m";

// CI-2: one reader of the shard files (tests/lib/shardResults.js), shared
// with tests/every-test-runs.test.js. A shard with no file is a problem here.
const { read, ranOnce } = require("../../tests/lib/shardResults");
const { discover } = require("../../tests/lib/suites");
const got = read(IN, SHARDS);
const problems = [...got.problems];
const suites = got.results;
const seen = SHARDS - got.problems.length;
if (!seen) problems.push("no shard produced a result — the battery did not run");
// 4. (CI-2) every suite this tree has ran exactly once, by name, across the shards.
// LANES-1: on a product lane, that lane's suites (scripts/ci/lane-suites.js), and smoke-walk's count is not
// compared: it walked one product's screens.
const LANE = process.env.SUITE_LANE && process.env.SUITE_LANE !== "full" ? process.env.SUITE_LANE : "";
let want = discover().run;
if (LANE) try { want = require("./lane-suites").want(); } catch (e) { problems.push(e.message); }
const once = ranOnce(want, suites);
if (seen === SHARDS && once.length) problems.push(`not every suite ran exactly once:\n    ` + once.join("\n    "));

// SIGNAL-1: a quarantined suite (tests/quarantine.json, until its date) still
// runs and is reported by scripts/ci/merge-report.js, but does not fail here,
// and its count is not compared on a run where it failed or needed its retry.
const quarantine = require("../../tests/lib/quarantine");
const Q = quarantine.active(quarantine.load().entries, quarantine.todayUTC());
const unsteady = new Set(suites.filter(s => Q.has(s.name) && (s.rc !== 0 || s.flaky)).map(s => s.name));
const failed = suites.filter(s => s.rc !== 0 && !Q.has(s.name));
const countOf = last => { const m = /(\d+)\s+passed/.exec(last || ""); return m ? Number(m[1]) : null; };
const counts = {};
for (const s of suites) { const c = countOf(s.last); if (c !== null) counts[s.name] = c; }

// ── the count ratchet ──────────────────────────────────────────────────────
const basePath = path.join(ROOT, BASELINE);
let base = {};
try { base = (JSON.parse(fs.readFileSync(basePath, "utf8")) || {}).suites || {}; }
catch { console.log(`${Y}no ${BASELINE} yet — this run writes the first one${Z}`); }

// A suite whose BROWSER LEG did not run is not comparable and is not a drop:
// `smoke-walk` runs 104 assertions with Chromium and 0 without it, and
// `hotfix1-profile` 49 and 38. Reading that as "asserting less" would fail
// every such run for ever and train people to ignore the one guard that
// catches a suite quietly doing less.
//
// GTM-1a A — it is the LEG skip that counts, not the word SKIP. It used to
// be `skips > 0`, which is every line containing "SKIP", and smoke-walk
// prints one of those for each tab hidden from the CRM on that org. So the
// suite that covers every screen was exempt from its own floor on EVERY run,
// laptop and CI alike, and could have dropped from 104 assertions to 2
// without a word. `legSkips` is set only by helpers' browserLegOrSkip.
//
// CI now installs Chromium and sets REQUIRE_BROWSER=1, under which a leg that
// cannot run EXITS 1 instead of skipping — so in CI this exemption can no
// longer be reached at all, and a skipped browser leg there is a failure.
const legless = suites.filter(s => (s.legSkips || 0) > 0).map(s => s.name);
if (process.env.REQUIRE_BROWSER === "1" && legless.length)
  problems.push(`REQUIRE_BROWSER=1 but a browser leg still skipped: ${legless.join(" ")}`);
const skipped = new Set([...legless, ...unsteady, ...(LANE ? ["smoke-walk"] : [])]);
const dropped = [];
const notCompared = [];
for (const [name, was] of Object.entries(base)) {
  if (!(name in counts)) continue;               // a retired suite is not a drop
  if (skipped.has(name)) { notCompared.push(`${name} (${was} → ${counts[name]}, ${LANE && name === "smoke-walk" ? "one product's screens" : "the browser leg skipped here"})`); continue; }
  if (counts[name] < was) dropped.push(`${name}: ${was} → ${counts[name]}`);
}
if (notCompared.length) console.log(`  ${Y}not compared (a partial walk, or a skipped browser leg):${Z} ${notCompared.join(" · ")}`);
if (dropped.length) problems.push(`a suite is asserting LESS than it did:\n    ` + dropped.join("\n    "));

console.log("");
console.log(`  shards reporting: ${seen}/${SHARDS}`);
console.log(`  suites: ${suites.length} · passed ${suites.length - failed.length} · failed ${failed.length}`);
const withSkips = suites.filter(s => (s.skips || 0) > 0);
if (withSkips.length) console.log(`  ${Y}suites containing a SKIP:${Z} ${withSkips.map(s => `${s.name}(${s.skips})`).join(" · ")}`);
const slowest = [...suites].sort((a, b) => b.secs - a.secs).slice(0, 10);
console.log(`  slowest 10: ${slowest.map(s => `${s.name} ${s.secs}s`).join(" · ")}`);
for (const f of failed) console.log(`  ${R}FAIL${Z}  [${f.shard}] ${f.name} — ${f.last}`);

if (failed.length) problems.unshift(`${failed.length} suite(s) failed: ${failed.map(f => f.name).join(" ")}`);

if (problems.length) {
  console.log(`\n${R}The battery did not pass.${Z}`);
  for (const p of problems) console.log(`  · ${p}`);
  process.exit(1);
}

// Green: ratchet the baseline up to what this run actually asserted.
const next = { ...base };
let raised = 0;
for (const [name, n] of Object.entries(counts)) {
  if (skipped.has(name)) continue;               // an incomplete run sets no floor
  if (!(name in next) || n > next[name]) { next[name] = n; raised++; }
}
try {
  fs.mkdirSync(path.dirname(basePath), { recursive: true });
  fs.writeFileSync(basePath, JSON.stringify({
    note: "The floor for every suite's pass count. A suite may assert MORE at any time; asserting less fails the combine job. Lowering a number here is a deliberate edit, in the commit that removes the assertion, with the reason in the message.",
    updated: new Date().toISOString().slice(0, 10),
    suites: Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b))),
  }, null, 1) + "\n");
  if (raised) console.log(`  (the floor rose for ${raised} suite(s) — commit audit/suite-counts.json to keep it)`);
} catch (e) { console.log(`  (could not write ${BASELINE}: ${e.message})`); }

console.log(`\n${G}${LANE ? `The ${LANE} lane's ${suites.length} suites` : "The full battery"} passed, across ${seen} shards.${Z}`);
