// tests/gate1.test.js · GATE-1. EVERY SENTENCE STAYS GUARDED, AND EVERY FIXED FLEET BUG KEEPS ITS TEST.
// guards: INV-20, INV-21 (docs/INVARIANTS.md)
//
// The build's one new suite. It guards every invariant by making sure each one stays guarded:
//   §1 the repo as it is: scripts/ci/invariants-check.js (CI's guards job) is green;
//   §2 docs/INVARIANTS.md: a sentence whose guard loses its `// guards:` header, a test naming a
//      sentence that doesn't exist, a sentence with no guard at all, a listed test that's gone, and a
//      sentence with no Retest night each go red; and the script itself exits 1 on a planted root;
//   §3 docs/fleet/ids.json: an ID marked fixed with no test, a fleet test that doesn't quote the
//      fleet's inputs or names another build, a file in tests/fleet/ the ledger doesn't know, and an
//      "untested" ID from after the ledger began each go red;
//   §4 the fleet's verdicts (item 4, realtime from 30 Nov): a check is verified only by a PASS, a
//      build's own PARTLY or FAIL shows at once, a later upload wins, and a build is done only when
//      every check is verified; Ship lists every check not verified yet;
//   §5 an invariant change reads as the old sentence and the new one (what /ops shows Jonathan);
//   §6 only the approver's own account decides: OPS_APPROVER_EMAIL, or FOUNDER_EMAIL when it isn't set.
// No server and no database: it reads the repo's files and plants its defects in memory or in a
// scratch folder.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const CHECK = require("../scripts/ci/invariants-check");
const INV = require("../server/admin/gate/invariants");
const LEDGER = require("../server/admin/gate/fleetLedger");
const FC = require("../server/admin/gate/fleetChecks");
const VERIFY = require("../server/admin/gate/verification");

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra !== undefined ? " — " + JSON.stringify(extra).slice(0, 600) : "")); }
};
const has = (problems, re) => problems.some(p => re.test(p));

// ── §1 the repo as it is ───────────────────────────────────────────────────
const now = CHECK.run(ROOT);
ok(`§1 docs/INVARIANTS.md has about twenty sentences (${now.sentences})`, now.sentences >= 18, now.sentences);
ok("§1 every sentence is guarded, and every guard names a real sentence", now.invariants.length === 0, now.invariants);
ok("§1 every fixed fleet ID has its test, and the ledger knows every fleet test", now.ledger.length === 0, now.ledger);
ok("§1 the ledger records every ID GUARD-1 left out, fixed with a test or saying why not", now.counts.fixed >= 26 && now.counts.untested > 0, now.counts);

const doc = fs.readFileSync(path.join(ROOT, "docs/INVARIANTS.md"), "utf8");
const tests = CHECK.testSources(ROOT);
const ledger = JSON.parse(fs.readFileSync(path.join(ROOT, "docs/fleet/ids.json"), "utf8"));
const fleetFiles = Object.fromEntries(Object.entries(tests).filter(([f]) => /^tests\/fleet\/[^/]+\.test\.js$/.test(f)).map(([f, s]) => [f.slice("tests/fleet/".length), s]));

// ── §2 the sentences, planted ──────────────────────────────────────────────
{
  const stripped = { ...tests, "tests/stale2.test.js": tests["tests/stale2.test.js"].replace(/^\/\/ guards:.*\n/m, "") };
  const p = INV.check({ doc, tests: stripped });
  ok("§2 one guard loses its header: red, naming INV-10 and the file", has(p, /INV-10 lists tests\/stale2\.test\.js, but that file's guards: header does not name INV-10/), p);
}
{
  const p = INV.check({ doc, tests: { ...tests, "tests/planted.test.js": "// planted\n// guards: INV-99\n" } });
  ok("§2 a test names a sentence that doesn't exist: red", has(p, /tests\/planted\.test\.js guards INV-99, which is not a sentence/), p);
}
{
  const lonely = doc + "\n### INV-90 · A planted sentence nobody guards.\nRetest: Monday\n";
  const p = INV.check({ doc: lonely, tests });
  ok("§2 a sentence with no guard: red", has(p, /INV-90 has no guard/), p);
}
{
  const gone = { ...tests }; delete gone["tests/mail-block.test.js"];
  const p = INV.check({ doc, tests: gone });
  ok("§2 a listed guard is deleted: red", has(p, /INV-13 lists tests\/mail-block\.test\.js, which does not exist/), p);
}
{
  const p = INV.check({ doc: doc.replace(/(### INV-4 ·[^\n]*\nGuarded by:[^\n]*\n)Retest:[^\n]*\n/, "$1"), tests });
  ok("§2 a sentence with no Retest night: red (the fleet's rotation would never retest it)", has(p, /INV-4 has no Retest: night/), p);
}
{
  const nights = INV.NIGHTS.map(n => INV.tonight(doc, n).length);
  ok("§2 the rotation covers every sentence, a few a night", nights.reduce((a, b) => a + b, 0) === now.sentences && nights.every(n => n >= 1 && n <= 4), nights);
}
{
  // The script, as CI runs it, on a scratch root where one guard lost its header: exit 1.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gate1-"));
  fs.mkdirSync(path.join(tmp, "docs/fleet"), { recursive: true });
  fs.mkdirSync(path.join(tmp, "tests/fleet"), { recursive: true });
  fs.writeFileSync(path.join(tmp, "docs/INVARIANTS.md"), "### INV-1 · A planted sentence.\nGuarded by: `tests/a.test.js`\nRetest: Monday\n");
  fs.writeFileSync(path.join(tmp, "docs/fleet/ids.json"), JSON.stringify({ ids: [] }));
  fs.writeFileSync(path.join(tmp, "tests/a.test.js"), "// a\n// guards: INV-1\n");
  const run = () => spawnSync(process.execPath, [path.join(ROOT, "scripts/ci/invariants-check.js"), "--root", tmp], { encoding: "utf8" });
  const green = run();
  fs.writeFileSync(path.join(tmp, "tests/a.test.js"), "// a, its header removed\n");
  const red = run();
  ok("§2 the CI script: green with the header, exit 1 when the guard's header is removed",
    green.status === 0 && red.status === 1 && /INV-1 lists tests\/a\.test\.js, but that file's guards: header does not name INV-1/.test(red.stdout), { green: green.status, red: red.status, out: red.stdout.slice(0, 300) });
  fs.rmSync(tmp, { recursive: true, force: true });
}

// ── §3 the fleet ledger, planted ───────────────────────────────────────────
const withEntry = (id, patch) => ({ ...ledger, ids: ledger.ids.map(e => (e.id === id ? { ...e, ...patch } : e)) });
{
  const untested = ledger.ids.find(e => e.status === "untested" && /^W-1126-/.test(e.id));
  const p = LEDGER.check(withEntry(untested.id, { status: "fixed", test: `tests/fleet/${untested.id}.test.js` }), fleetFiles);
  ok(`§3 an ID marked fixed with no test (${untested.id}): red`, has(p, new RegExp(`${untested.id} is marked fixed but has no test`)), p);
}
{
  const f = "W-1126-Finance-01.test.js";
  const p = LEDGER.check(ledger, { ...fleetFiles, [f]: fleetFiles[f].replace(/^\/\/ inputs:.*\n/m, "") });
  ok("§3 a fleet test that doesn't quote the fleet's inputs: red", has(p, /W-1126-Finance-01\.test\.js does not quote the fleet's inputs/), p);
  const q = LEDGER.check(ledger, { ...fleetFiles, [f]: fleetFiles[f].replace(/^\/\/ fixed by: \S+/m, "// fixed by: SOMEONE-ELSE") });
  ok("§3 a fleet test naming another build than the ledger: red", has(q, /W-1126-Finance-01: the ledger says NUMBERS-9 fixed it, its test says SOMEONE-ELSE/), q);
}
{
  const p = LEDGER.check(ledger, { ...fleetFiles, "W-1201-Plant-01.test.js": "// fleet: \"planted, not in the ledger\"\n" });
  ok("§3 a fleet test the ledger doesn't know: red", has(p, /tests\/fleet\/W-1201-Plant-01\.test\.js is not in docs\/fleet\/ids\.json/), p);
}
{
  const late = { ...ledger, ids: [...ledger.ids, { id: "W-1201-Plant-02", status: "untested", build: "GATE-1", why: "planted after the ledger began" }] };
  const p = LEDGER.check(late, fleetFiles);
  ok("§3 an ID from after the ledger began can't be left untested: red", has(p, /W-1201-Plant-02 is marked untested, but only an ID from before the ledger/), p);
}

// ── §4 the fleet's verdicts ────────────────────────────────────────────────
{
  const md = "# PLANT-7\n- **PLANT-7-F1** · Open the card\n- PLANT-7-F2 · Press Ship\n| PLANT-7-F3 | the third |\nA sentence naming PLANT-7-F1 in passing.\n";
  const checks = FC.checksIn(md, "PLANT-7");
  ok("§4 a build's checks are the IDs that open their lines, once each", checks.map(c => c.id).join() === "PLANT-7-F1,PLANT-7-F2,PLANT-7-F3", checks);
  const reports = [
    { report_date: "2026-12-01", seq: 1, body: "| PLANT-7-F1 | FAIL | the card was blank |\n- PLANT-7-F2 PASS" },
    { report_date: "2026-12-01", seq: 2, body: "PLANT-7 verdict: PARTLY — F3 not reached\n- PLANT-7-F1 PASS: draws now" },
  ];
  const v = FC.verdictsIn(reports), b = FC.buildVerdictsIn(reports);
  const st = FC.stateOf(checks, v, b.get("PLANT-7"));
  ok("§4 a later upload wins (F1 failed, then passed the same day)", st.checks[0].state === "verified", st.checks[0]);
  ok("§4 the build's own PARTLY shows on a check with no line of its own", st.checks[2].state === "partly" && st.checks[2].by === "build", st.checks[2]);
  ok("§4 the build is not done while one check is partly", st.done === false && st.state === "partly", st.state);
  const all = FC.stateOf(checks, FC.verdictsIn([...reports, { report_date: "2026-12-02", seq: 3, body: "- PLANT-7-F3 PASS" }]), b.get("PLANT-7"));
  ok("§4 every check verified: the build is done", all.done === true && all.state === "verified", all.state);
  ok("§4 a build with no checks and no verdict is not done", FC.stateOf([], new Map(), null).done === false);
  const ship = VERIFY.unverifiedOf([{ build: "PLANT-7", hasDoc: true, ...st }, { build: "PLANT-8", hasDoc: false, checks: [], unverified: [], verdict: null, error: null }]);
  ok("§4 Ship lists every check not verified yet, and a build with no checks",
    ship.map(u => u.id || `${u.build}:${u.state}`).join() === "PLANT-7-F3,PLANT-8:no checks", ship);
}

// ── §5 an invariant change, as /ops shows it ───────────────────────────────
{
  const before = "### INV-1 · A GET never changes state.\nGuarded by: `tests/a.test.js`\nRetest: Monday\n### INV-2 · Two.\nGuarded by: `tests/b.test.js`\nRetest: Tuesday\n";
  const after = "### INV-1 · A GET or a HEAD never changes state.\nGuarded by: `tests/a.test.js`\nRetest: Monday\n### INV-3 · Three.\nGuarded by: `tests/c.test.js`\nRetest: Friday\n";
  const d = INV.diffDocs(before, after);
  ok("§5 the old sentence and the new one, an added one and a removed one",
    JSON.stringify(d.map(x => [x.id, x.change, x.old, x.new])) === JSON.stringify([["INV-1", "changed", "A GET never changes state.", "A GET or a HEAD never changes state."], ["INV-2", "removed", "Two.", null], ["INV-3", "added", null, "Three."]]), d);
}

// ── §6 who may approve ─────────────────────────────────────────────────────
async function approver() {
  const { mayDecide } = require("../server/admin/gate/gateRoutes");
  const keys = ["OPS_APPROVER_EMAIL", "FOUNDER_EMAIL", "OPS_SHIP_TOKEN"], was = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  const asks = async (email, env) => {
    for (const k of keys) { delete process.env[k]; if (env[k] !== undefined) process.env[k] = env[k]; }
    return mayDecide(async () => (email ? [{ email }] : []), { user: { userId: "u_planted" } });
  };
  const may = async (email, env) => (await asks(email, env)).ok;
  const both = { OPS_APPROVER_EMAIL: " Approver@example.org ", FOUNDER_EMAIL: "sender@example.org", OPS_SHIP_TOKEN: "planted" };
  const { OPS_APPROVER_EMAIL: _set, ...unset } = both;
  try {
    ok("§6 the account OPS_APPROVER_EMAIL names may approve, whatever its case", await may("approver@example.org", both));
    ok("§6 with it set, the sending address's account may not", !(await may("sender@example.org", both)));
    ok("§6 any other super-admin may not", !(await may("someone@example.org", both)) && !(await may(null, both)));
    ok("§6 not set, or blank: FOUNDER_EMAIL's account may, and only that one", await may("sender@example.org", unset) && await may("sender@example.org", { ...both, OPS_APPROVER_EMAIL: " " }) && !(await may("approver@example.org", unset)));
    ok("§6 neither set: nobody may, not even an account with no email", !(await may("sender@example.org", { OPS_SHIP_TOKEN: "planted" })) && !(await may(null, { OPS_SHIP_TOKEN: "planted" })));
    // FIX-128 item 4: a greyed Approve names the setting to change, and never a word of its value. Red on 9af61e1: one sentence for both.
    const set = await asks("someone@example.org", both), notSet = await asks("someone@example.org", unset), blank = await asks("someone@example.org", { ...both, OPS_APPROVER_EMAIL: " " });
    ok("§6 refused with OPS_APPROVER_EMAIL set: it says the sign-in email doesn't match that setting", set.why === "Your sign-in email doesn't match OPS_APPROVER_EMAIL, the Railway setting that says who approves. Sign in with that account, or change the setting to the email you use here.", set.why);
    ok("§6 refused with it not set, or blank: it says FOUNDER_EMAIL decides and which setting to add", [notSet, blank].every(r => r.why === "OPS_APPROVER_EMAIL isn't set, so FOUNDER_EMAIL decides who approves, and your sign-in email doesn't match it. Set OPS_APPROVER_EMAIL in Railway to the email you use here."), [notSet.why, blank.why]);
    ok("§6 no refusal holds any part of an address", [set, notSet, blank].every(r => !/@|example|approver@|sender|someone/i.test(r.why)), [set.why, notSet.why]);
  } finally { for (const k of keys) { if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; } }
}

approver().catch(e => ok("§6 ran to the end", false, e.message)).then(() => {
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
});
