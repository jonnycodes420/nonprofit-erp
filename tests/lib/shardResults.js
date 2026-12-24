// tests/lib/shardResults.js: CI-2. WHAT THE SHARDS SAY THEY RAN.
//
// CI runs the battery as a matrix: one job per shard, each uploading its
// shard-<n>.json, and one combine job reading them all. This is the one reader
// of those files, for scripts/ci/shard-combine.js (the gate) and
// tests/every-test-runs.test.js (every discovered suite ran exactly once).
//
//   read(dir, shards)   → { results: [{...suite, shard}], problems: [why a shard said nothing] }
//   ranOnce(want, results) → the problems: a suite that never ran, one that ran
//                            twice, one that ran but is not a suite here
const fs = require("fs");
const path = require("path");

function read(dir, shards) {
  const results = [], problems = [];
  for (let i = 1; i <= shards; i++) {
    const f = path.join(dir, `shard-${i}.json`);
    if (!fs.existsSync(f)) { problems.push(`shard ${i} produced no result at all`); continue; }
    let j;
    try { j = JSON.parse(fs.readFileSync(f, "utf8")); }
    catch (e) { problems.push(`shard ${i}'s result is unreadable (${e.message})`); continue; }
    if (j.error) { problems.push(`shard ${i} did not run: ${j.error}`); continue; }
    for (const s of j.suites || []) results.push({ ...s, shard: i });
    // NUMBERS-6: the after-battery check found an org the suites made with a stale stored total
    if (j.numbers && j.numbers.rc !== 0) problems.push(`shard ${i}, after the battery: ${j.numbers.last}`);
  }
  return { results, problems };
}

function ranOnce(want, results) {
  const out = [], seen = new Map();
  for (const r of results) { if (!r.missing) seen.set(r.name, [...(seen.get(r.name) || []), r.shard]); }
  for (const n of want) if (!seen.has(n)) out.push(`${n} never ran`);
  for (const [n, where] of seen) if (where.length > 1) out.push(`${n} ran ${where.length} times (shards ${where.join(", ")})`);
  const wanted = new Set(want);
  for (const n of seen.keys()) if (!wanted.has(n)) out.push(`${n} ran but is not a suite in this tree`);
  return out;
}

// CI-SPEED-2 · A SPLIT SUITE'S PASSES ARE ITS PARTS' ADDED UP, so its floor in audit/suite-counts.json is the whole
// suite's, the same number before and after a split: a part that ran nothing, or never ran, is a drop.
//   passCounts(results) → { suite: passes }, by the suite's own name
const { wholeOf } = require("./suites");
const passesIn = last => { const m = /(\d+)\s+passed/.exec(last || ""); return m ? Number(m[1]) : null; };
function passCounts(results) {
  const out = {};
  for (const r of results) { const n = passesIn(r.last); if (n !== null) out[wholeOf(r.name)] = (out[wholeOf(r.name)] || 0) + n; }
  return out;
}

// CI-SPEED-2 · a shard run as lanes: lane-<n>-<l>.json, one per lane, read as the one shard-<n>.json every reader above
// knows. A lane that left nothing, or whose server never started, is the shard's error, whatever the others ran.
//   node tests/lib/shardResults.js --merge-lanes <dir> <shard> <lanes>
function mergeLanes(dir, n, lanes) {
  const got = [], bad = [];
  for (let l = 1; l <= lanes; l++) {
    let j = null;
    try { j = JSON.parse(fs.readFileSync(path.join(dir, `lane-${n}-${l}.json`), "utf8")); } catch { bad.push(`lane ${l} left no readable result`); continue; }
    if (j.error) bad.push(`lane ${l}: ${j.error}`);
    got.push(j);
  }
  const red = got.filter(j => j.numbers && j.numbers.rc !== 0);
  const out = { shard: n, api: got[0] && got[0].api, db: got[0] && got[0].db, lanes, suites: got.flatMap(j => j.suites || []).sort((a, b) => a.at - b.at),
    numbers: red.length ? { rc: 1, last: red.map(j => j.numbers.last).join(" · ") } : (got.find(j => j.numbers) || { numbers: null }).numbers, ...(bad.length ? { error: bad.join("; ") } : {}) };
  fs.writeFileSync(path.join(dir, `shard-${n}.json`), JSON.stringify(out) + "\n");
  return out;
}

module.exports = { read, ranOnce, passCounts, mergeLanes };
if (require.main === module && process.argv[2] === "--merge-lanes") mergeLanes(process.argv[3], Number(process.argv[4]), Number(process.argv[5]));
