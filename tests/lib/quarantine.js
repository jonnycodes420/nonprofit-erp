// tests/lib/quarantine.js · SIGNAL-1 item 3. A FLAKY SUITE IS FIXED OR QUARANTINED, AND A QUARANTINE ENDS.
//
// tests/quarantine.json lists the suites that may fail, or pass only on their
// retry, without turning the `test` gate red. Each entry says which suite, the
// cause found for it, the day it was added and the day by which it is fixed:
//
//   { "suite": "stale2", "cause": "…", "added": "2026-12-07", "until": "2026-12-21" }
//
// A quarantined suite still runs and is still reported (yellow, by name, with
// its cause) in the merge report; it only stops gating. On its `until` day the
// entry lapses and the suite gates again, whether or not the file is edited.
//
// An entry is refused (and refusing it is itself red, so a bad file never
// quietly widens the gate) when: the suite is tenant-matrix or security (a red
// that comes and goes there is still a hole, the same rule as the retry
// policy); the cause is under 15 characters; a date is not YYYY-MM-DD; or
// `until` is more than MAX_DAYS after `added`. One entry per suite.
//
//   load(file?)               → { entries: [...], problems: [why an entry is refused] }
//   active(entries, today)    → Map(suite → entry) of entries whose `until` is after today
//   todayUTC(env?)            → "YYYY-MM-DD" (GATE_TODAY overrides, so tests set their clock)
const fs = require("fs");
const path = require("path");

const FILE = path.join(__dirname, "..", "quarantine.json");
const MAX_DAYS = 28;
const NEVER = new Set(["tenant-matrix", "security"]);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const days = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400e3);

function validate(list) {
  const entries = [], problems = [], seen = new Set();
  if (!Array.isArray(list)) return { entries, problems: ["quarantine.json has no `suites` list"] };
  for (const e of list) {
    const name = e && typeof e.suite === "string" ? e.suite : "";
    const why = [];
    if (!name) why.push("no suite named");
    if (NEVER.has(name)) why.push(`${name} is never quarantined`);
    if (!e || typeof e.cause !== "string" || e.cause.trim().length < 15) why.push("no cause (15 characters at least)");
    if (!e || !DAY.test(e.added || "") || !Number.isFinite(Date.parse(e.added))) why.push("`added` is not a YYYY-MM-DD day");
    if (!e || !DAY.test(e.until || "") || !Number.isFinite(Date.parse(e.until))) why.push("`until` is not a YYYY-MM-DD day");
    else if (DAY.test(e.added || "") && (days(e.added, e.until) > MAX_DAYS || days(e.added, e.until) < 1))
      why.push(`\`until\` must be 1 to ${MAX_DAYS} days after \`added\``);
    if (seen.has(name)) why.push("listed twice");
    seen.add(name);
    if (why.length) problems.push(`quarantine entry ${name || "(unnamed)"} refused: ${why.join("; ")}`);
    else entries.push({ suite: name, cause: e.cause.trim(), added: e.added, until: e.until });
  }
  return { entries, problems };
}

function load(file = FILE) {
  let j;
  try { j = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (e) {
    if (e.code === "ENOENT") return { entries: [], problems: [] };
    return { entries: [], problems: [`${path.basename(file)} is unreadable (${e.message})`] };
  }
  return validate(j && j.suites);
}

// Active through the day before `until`: on the until day the suite gates again.
function active(entries, today) {
  // CI-SPEED-2: an entry names a suite; a split suite's parts (`import-systems@neon`) are that suite.
  const { partsOf } = require("./suites");
  return new Map(entries.filter(e => today < e.until).flatMap(e => [[e.suite, e], ...((partsOf(e.suite) || { parts: [] }).parts.map(p => [`${e.suite}@${p}`, e]))]));
}

function todayUTC(env = process.env) {
  if (env.GATE_TODAY && DAY.test(env.GATE_TODAY)) return env.GATE_TODAY;
  return new (require("../clock").RealDate)(require("../clock").testNow()).toISOString().slice(0, 10);   // the run's clock (tests/clock.js)
}

module.exports = { load, validate, active, todayUTC, FILE, MAX_DAYS, NEVER };
