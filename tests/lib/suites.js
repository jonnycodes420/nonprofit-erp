// tests/lib/suites.js: ARCH-1 item 3. THE BATTERY FINDS ITS SUITES BY ITSELF.
//
// tests/run-all.sh used to list every suite by hand (CORE=( … )). It was
// changed by 148 briefs and collided in 50 merges, and a suite left off the
// list never ran (IMPORT-5's import5.test.js, FIX-58). Now every
// tests/*.test.js is a suite. A suite the battery cannot run says so on one
// line in its own file, with its reason:
//
//   // battery: skip — <reason, at least 15 characters>
//
// and a suite that must run after the others (the load-heavy ones) says
//
//   // battery: last — <reason>
//
// CI-SPEED-2 · a suite that measures time against a wall clock says
//
//   // battery: solo — <reason>
//
// and on a runner with two lanes (tests/shard.sh) it runs after both have finished, alone on the
// machine. It may say `last` as well. And a suite too long for one shard says how it splits:
//
//   // battery: parts SYSTEMS=salesforce,bloomerang,neon
//
// Each part is planned, timed, run and reported by itself, as `<suite>@<part>`: the same file with
// that variable set to that part. The gate wants every part exactly once (`entries` below), and holds the SUM
// of the parts' passes to the suite's own floor. Named whole (`SUITES=import-systems`, `npm run affected`, Repeat) the
// suite runs whole, in one piece.
//
// A <name>.spec.js is run by its <name>.test.js wrapper. run-all.sh,
// tests/affected.sh and tests/every-test-runs.test.js all read this module.
//   node tests/lib/suites.js            the battery's suite names, in run order
//   node tests/lib/suites.js --entries  the same, a split suite as its parts
//   node tests/lib/suites.js --skipped  the skipped files and their reasons
const fs = require("fs");
const path = require("path");

const TESTS = path.join(__dirname, "..");
const MARK = /^\s*\/\/\s*battery:\s*(skip|last)\s*[—–-]+\s*(.*)$/m;
const SOLO = /^\s*\/\/\s*battery:\s*solo\s*[—–-]+\s*(.*)$/m;
const PARTS = /^\s*\/\/\s*battery:\s*parts\s+([A-Z][A-Z0-9_]*)=([\w,-]+)\s*$/m;

const wholeOf = entry => String(entry).split("@")[0];
const partOf = entry => String(entry).split("@")[1] || "";
const sourceOf = (entry, dir = TESTS) => { try { return fs.readFileSync(path.join(dir, `${wholeOf(entry)}.test.js`), "utf8"); } catch { return ""; } };
// { env, parts } when the suite's file says how it splits, else null
function partsOf(name, dir = TESTS) {
  const m = sourceOf(name, dir).match(PARTS);
  return m ? { env: m[1], parts: m[2].split(",").filter(Boolean) } : null;
}
const isLast = (entry, dir = TESTS) => (sourceOf(entry, dir).match(MARK) || [])[1] === "last";
const isSolo = (entry, dir = TESTS) => SOLO.test(sourceOf(entry, dir));
// What the environment must hold for this entry to be its part; {} for a whole suite. A part the file does not
// declare throws: run with no variable set, it would be the whole suite under one part's name.
function envOf(entry, dir = TESTS) {
  const part = partOf(entry);
  if (!part) return {};
  const p = partsOf(entry, dir);
  if (!p || !p.parts.includes(part)) throw new Error(`${wholeOf(entry)} declares no part "${part}"`);
  return { [p.env]: part };
}
// The battery as it is planned and as the gate counts it: every suite once, a split one as its parts.
function entries(dir = TESTS) {
  return discover(dir).run.flatMap(n => { const p = partsOf(n, dir); return p ? p.parts.map(x => `${n}@${x}`) : [n]; });
}

function discover(dir = TESTS) {
  const suites = [], last = [], skipped = [];
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".test.js")).sort()) {
    const name = f.replace(/\.test\.js$/, "");
    const m = fs.readFileSync(path.join(dir, f), "utf8").match(MARK);
    if (m && m[1] === "skip") skipped.push({ file: f, reason: m[2].trim() });
    else if (m && m[1] === "last") last.push(name);
    else suites.push(name);
  }
  return { run: [...suites, ...last], skipped };
}

// A browser suite walks a built client (client/dist). The shard planner gives
// its shard a dist (CI-2), and `npm run affected` leaves it to CI (CI-SPEED-1).
// Detected by reading the suite file, never a hand-kept list. The net is wide
// on purpose: a non-browser suite flagged here only costs a dist.
const NEEDS_DIST = /playwright|client\/dist|"client",\s*"dist"|lib\/dist/;
// FIX-65: a suite that loads its parts by name from a folder (`require(\`./connect2/${name}.js\`)`) depends on every
// file in that folder. Read only by its own text, connect2-sources (whose fix64 part walks a browser) was neither given a
// client nor seen by `npm run affected` when a part or what a part requires changed.
const DYN_REQ = /require\(\s*`(\.{1,2}\/[^`$]*\/)\$\{[^}]+\}(\.js)?`\s*\)/g;
function dynamicParts(file) {
  let src; try { src = fs.readFileSync(file, "utf8"); } catch { return []; }
  const out = [];
  for (const m of src.matchAll(DYN_REQ)) {
    const d = path.resolve(path.dirname(file), m[1]);
    try { for (const f of fs.readdirSync(d).sort()) if (f.endsWith(".js")) out.push(path.join(d, f)); } catch { /* no folder */ }
  }
  return out;
}
// A suite whose browser leg lives in a file it requires (money1-amounts > lib/money1Boxes.js) needs a client too. Followed
// through every test file it requires by a plain path, comments left out: a helper that only mentions one costs nothing.
const PLAIN_REQ = /require\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g;
function requiredNeeds(file, dir, seen = new Set([file])) {
  let src; try { src = fs.readFileSync(file, "utf8").replace(/^\s*\/\/.*$/gm, ""); } catch { return false; }
  if (seen.size > 1 && NEEDS_DIST.test(src)) return true;
  for (const m of src.matchAll(PLAIN_REQ)) {
    const to = path.resolve(path.dirname(file), /\.\w+$/.test(m[1]) ? m[1] : m[1] + ".js");
    if (!to.endsWith(".js") || !to.startsWith(dir + path.sep) || to === __filename || seen.has(to)) continue;   // this file only names them
    seen.add(to);
    if (requiredNeeds(to, dir, seen)) return true;
  }
  return false;
}
function needsDist(entry, dir = TESTS) {
  const name = wholeOf(entry);
  const needs = f => { try { return NEEDS_DIST.test(fs.readFileSync(f, "utf8")); } catch { return false; } };
  if (needs(path.join(dir, `${name}.test.js`))) return true;
  if (dynamicParts(path.join(dir, `${name}.test.js`)).some(needs)) return true;
  if (requiredNeeds(path.join(dir, `${name}.test.js`), dir)) return true;
  // FIX-62: a suite that runs a folder of files (fleet, tests/fleet/) walks a browser when one of them does. Read only
  // by its own file, fleet was given no client: red on a shard where no other suite had asked for one.
  try { return fs.readdirSync(path.join(dir, name)).some(f => f.endsWith(".test.js") && needs(path.join(dir, name, f))); }
  catch { return false; }
}

module.exports = { discover, entries, wholeOf, partOf, partsOf, envOf, isLast, isSolo, MARK, SOLO, PARTS, NEEDS_DIST, needsDist, dynamicParts };

if (require.main === module) {
  const d = discover();
  if (process.argv.includes("--skipped")) for (const s of d.skipped) console.log(`${s.file}\t${s.reason}`);
  else if (process.argv.includes("--entries")) console.log(entries().join("\n"));
  else console.log(d.run.join("\n"));
}
