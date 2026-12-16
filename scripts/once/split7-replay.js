#!/usr/bin/env node
// scripts/once/split7-replay.js · SPLIT-7 item 4. Every Stripe event and every billing request the suites send, through
// main and through this tree: the same answer, the same rows written, the same audit rows, the same calls out.
//
//   node scripts/once/split7-replay.js run <tree> <out.jsonl> [suite …]     run the suites on a tree, recording
//   node scripts/once/split7-replay.js diff <main.jsonl> <main-again.jsonl> <branch.jsonl> [--md <out.md>]
//
// `run` starts tests/run-all.sh in <tree> on a database and port block of its own, with split7-record.js preloaded, for
// every suite that names a moved route (or the ones given). `diff` compares main with the branch. main-again is main run
// a second time: a request that differs between two runs of the SAME code (a race the suite makes on purpose, a clock)
// is named and counted as not comparable, never passed over in silence. Exit 1 on any difference.
"use strict";
const fs = require("fs"), path = require("path");
const { spawnSync } = require("child_process");
const ROOT = path.join(__dirname, "..", "..");
const [cmd, ...args] = process.argv.slice(2);

// tenant-matrix, the browser walks and the load and timing suites run in CI; they send no event these do not.
// numbers1-foot picks the gifts it refunds in the order of their random ids, so no two runs send the same refunds.
const LEAVE = /^(tenant-matrix|tenant-isolation|smoke-walk|scale1-load|load2|house1-equivalence|redteam|profile-speed1|numbers1-foot)\b/;
const NAMES = /\/(stripe|resend|paypal|mailchimp|billing)\/webhook|\/inbound-email|\/unsubscribe|"\/billing\/|"\/admin\/|`\/admin\/|\/auth\/(register|invite|reset-password|forgot-password|logout)|\/public\/(pricing|agreement|signup|checkout-signin)|lost-and-found\/|\/stripe\/(connect|status|campaign-link|donation-page)/;
function suites(tree) {
  const { needsDist } = require(path.join(tree, "tests", "lib", "suites"));
  return fs.readdirSync(path.join(tree, "tests")).filter(f => f.endsWith(".test.js")).filter(f => {
    const src = fs.readFileSync(path.join(tree, "tests", f), "utf8");
    return !LEAVE.test(f) && NAMES.test(src) && !/playwright|chromium/.test(src) && !needsDist(f.replace(/\.test\.js$/, ""), path.join(tree, "tests"));
  }).map(f => f.replace(/\.test\.js$/, ""));
}

// What two runs of one tree cannot share: a generated id, an instant, a hash of either.
const same = s => String(s)
  // a PDF carries the second it was made: named, not compared, whether in base64, as a buffer's bytes or as the answer
  .replace(/JVBERi0[A-Za-z0-9+/=]+/g, "<pdf>").replace(/\[37,80,68,70,[\d,]+\]/g, "<pdf>")
  .replace(/([a-z][a-z0-9]{0,9})_[0-9a-f]{12,32}(?![0-9a-z])/g, "$1_#")
  .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, "<jwt>").replace(/\$2[aby]\$\d\d\$[./\w]{53}/g, "<bcrypt>")
  .replace(/\beyJ[\w-]{20,}\.[\w-]{20,}/g, "<signed>")
  .replace(/\b20\d\d-\d\d-\d\d[T ]\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d(:?\d\d)?)?/g, "<instant>")
  .replace(/\b20\d\d-\d\d-\d\dT\d\d%3A\d\d%3A\d\d(\.\d+)?Z/g, "<instant>").replace(/(sample_rand\\*":\\*")[\d.]+/g, "$1<n>")
  .replace(/([?&]k=|%26k%3D|"(?:key|token)\\*":\\*"|\/start\/)[\w-]{28,36}(?![\w-])/g, "$1<key>")
  .replace(/(\/ticket\/STW1\.[\w.<>#-]+)\.[\w-]{24}\.png/g, "$1.<signature>.png").replace(/("code\\*":\\*")[a-z2-9]{4}-[a-z2-9]{4}"/g, '$1<code>"')
  .replace(/mx[p-z][a-z0-9]{5}(?![a-z0-9])/g, "<ms36>").replace(/\b\d{1,2}:\d\d [AP]M\b/g, "<clock>").replace(/\b\w{3}, \d\d \w{3} 20\d\d \d\d:\d\d:\d\d GMT\b/g, "<instant>")
  .replace(/\b([a-z0-9]+(?:-[a-z0-9]+)*)-[0-9a-f]{6}\b/g, "$1-<slug>")
  .replace(/(?<!\d)1[789]\d{11}(?!\d)/g, "<ms>").replace(/\b1[789]\d{8}\b/g, "<s>")
  .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, "<uuid>").replace(/\b[0-9a-f]{32,}\b/g, "<hex>")
  .replace(/(csrfToken\\*":\\*")[\w-]{43}/g, "$1<csrf>").replace(/(localhost(?::|%3A))\d{4,5}\b/g, "$1<port>").replace(/"(ms|durationMs|uptime|took|elapsedMs)":\s*[\d.]+/g, '"$1":<n>');
// The super admin's org list has no order among orgs made in the same instant: compared as a set.
const asSet = (req, out) => { if (!/^GET \/admin\/orgs(\?|$)/.test(req)) return out; try { const j = JSON.parse(out); const l = Array.isArray(j) ? j : j.orgs; l.sort((x, y) => (same(JSON.stringify(x)) < same(JSON.stringify(y)) ? -1 : 1)); return JSON.stringify(j); } catch { return out; } };
function load(f) {
  const by = new Map();
  for (const l of fs.readFileSync(f, "utf8").split("\n").filter(Boolean)) {
    const r = JSON.parse(l), type = (/webhook/.test(r.req) && (/"type":\s*"([a-z_.]+)"/.exec(r.in) || [])[1]) || "";
    const key = same(r.req) + "\n" + same(r.in);
    const v = { name: r.req.split("?")[0].replace(/\/(org|u|cl|nap|job)_\w+/g, "/:id").replace(/(webhook|cancel|invite)\/(?!accept).+/, "$1/:token") + (type ? ` ${type}` : ""), answer: same(JSON.stringify([r.status, r.location, /^%PDF/.test(r.out) ? "a PDF" : asSet(r.req, r.out)])),
      writes: r.writes.map(w => same(JSON.stringify(w))).filter(w => !SWEEP.test(w)), calls: r.calls.filter(c => !/sentry_key=/.test(c[1])).map(c => same(JSON.stringify(c))) };
    if (!by.has(key)) by.set(key, []);
    by.get(key).push(v);
  }
  return by;
}
// One request sent more than once (a redelivery) is compared as the set of what its sendings did.
// Nobody's writes: the limiter's own sweep, on one request in some at random, and the job queue's periodic journey
// sweep, which a request sometimes wakes (main against itself has it in two runs of three).
const SWEEP = /^\["DELETE FROM rate_limit_hits WHERE reset_at|^\["SELECT pg_advisory_(un)?lock\(hashtext\(\$1\)\)",\["journey-sweep:/;
const sig = vs => vs.map(v => JSON.stringify([v.answer, v.writes.slice().sort(), v.calls.slice().sort()])).sort();

if (cmd === "run") {
  for (const k of ["BASE", "DATABASE_URL", "PGHOST"]) if (process.env[k] && !/localhost|127\.0\.0\.1/.test(process.env[k])) { console.error(`Refused: ${k} is not on this machine, and this runs suites that write.`); process.exit(2); }
  const tree = path.resolve(args[0]), out = path.resolve(args[1]), list = args.length > 2 ? args.slice(2) : suites(ROOT);
  fs.rmSync(out, { force: true });
  fs.rmSync(path.join(tree, ".generated", "suite-timings.json"), { force: true });   // git-ignored; it orders the suites, and both trees must run them in one order
  console.log(`${list.length} suites on ${tree}`);
  const r = spawnSync("bash", ["tests/run-all.sh"], { cwd: tree, stdio: "inherit", env: { ...process.env, SUITES: list.join(" "), SHARDS: "1", SHARD_SELF: "1",
    BATTERY_LOCK: "0", SHARD_RETRY: "0", SHARD_BUILD_DIST: "0", SHARD_PREVIEW: "0", SHARD_BROWSER_SUITES: "", SPLIT7_OUT: out, NODE_OPTIONS: `-r ${path.join(__dirname, "split7-record.js")}` } });
  process.exit(r.status || 0);
} else if (cmd === "diff") {
  const md = args.indexOf("--md"), mdOut = md < 0 ? null : args.splice(md, 2)[1];
  const [A, C, B] = args.map(load);
  const n = { requests: 0, writes: 0, audit: 0, calls: 0 }, per = new Map(), loose = new Map(), diffs = [];
  for (const key of new Set([...A.keys(), ...B.keys()])) {
    const a = A.get(key) || [], b = B.get(key) || [], c = C.get(key) || [], name = (a[0] || b[0]).name;
    const sa = sig(a), sb = sig(b), sc = sig(c);
    if (sa.join("\n") === sb.join("\n") || sb.join("\n") === sc.join("\n")) {
      n.requests += b.length; per.set(name, (per.get(name) || 0) + b.length);
      for (const v of b) { n.writes += v.writes.length; n.audit += v.writes.filter(w => /INSERT INTO (fin_)?audit_log/i.test(w)).length; n.calls += v.calls.length; }
    } else if (sa.join("\n") !== sc.join("\n")) loose.set(name, (loose.get(name) || 0) + Math.max(a.length, b.length));
    else diffs.push({ name, key, a, b });
  }
  const L = [`${n.requests} requests compared: ${n.writes} write statements (${n.audit} of them audit rows) and ${n.calls} calls out.`,
    `${diffs.length} difference(s) between main and this tree.`,
    `${[...loose.values()].reduce((s, x) => s + x, 0)} request(s) not comparable: main differs from itself on them.`];
  console.log(L.join("\n"));
  for (const [k, v] of [...loose].sort()) console.log(`  not comparable: ${k} ×${v}`);
  for (const d of diffs.slice(0, 20)) {
    console.log(`  ✗ ${d.name}  main sent ${d.a.length}, this tree ${d.b.length}`);
    const f = v => v.flatMap(x => [x.answer, ...x.writes, ...x.calls]), fa = f(d.a), fb = f(d.b);
    const xa = fa.filter(x => !fb.includes(x)), xb = fb.filter(x => !fa.includes(x));
    for (let i = 0; i < Math.min(3, Math.max(xa.length, xb.length)); i++) {   // each pair, from just before where they part
      const x = xa[i] || "", y = xb[i] || ""; let k = 0; while (k < x.length && x[k] === y[k]) k++;
      const at = x && y ? Math.max(0, k - 60) : 0;
      if (x) console.log("      - " + x.slice(at, at + 240)); if (y) console.log("      + " + y.slice(at, at + 240));
    }
  }
  if (mdOut) fs.writeFileSync(mdOut, L.join("\n") + "\n\n| Request | Compared the same | Not comparable |\n|---|---|---|\n"
    + [...new Set([...per.keys(), ...loose.keys()])].sort().map(k => `| ${k} | ${per.get(k) || 0} | ${loose.get(k) || 0} |`).join("\n") + "\n");
  process.exit(diffs.length ? 1 : 0);
} else { console.error("usage: split7-replay.js run <tree> <out.jsonl> [suite …] | diff <main> <main-again> <branch> [--md out.md]"); process.exit(2); }
