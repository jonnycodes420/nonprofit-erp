// tests/ship2-fleet-door.test.js · SHIP-2. THE FLEET'S KEY OPENS ONE DOOR, AND ONLY WITH THE RIGHT KEY.
//
// Guards security: POST /ops/walk-results takes a walk report from whoever holds the fleet key, and
// that report decides what the Ship card says about a commit. What would make each section fail:
//   §1 the key check: comparing the raw key with FLEET_WALK_KEY_SHA256 (so the hash, which is not a
//      secret anywhere it is printed, opens the door), or letting any key through when the variable
//      is empty or unset                                                       → keyOk answers true
//   §2 the door: a missing, wrong or hash-as-key Authorization getting past the check, or a refused
//      post writing a row (fleet_verdicts or ops_imports)                     → not 401, or a count moves
//   §3 the right key: the report kept by commit, stamped system:fleet, read back with its verdict
//      and counts; the same report twice adds nothing; a second report on the commit adds a row and
//      is the one the card reads                                              → rows or the newest wrong
//   §4 the key opens nothing else: every other route in the route map, every method, answered no
//      better with the fleet key than with a made-up key                      → a 2xx where the other was refused
//
// The server must run with FLEET_WALK_KEY_SHA256 set to the hash of KEY below (tests/shard.sh does).
// KEY is a made-up test key: it exists only in this file and the test environment.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { ok, summary, BASE, q, closeDb } = require("./helpers");
const FV = require("../server/admin/fleetVerdicts");

const KEY = "ship2-test-fleet-key-not-a-secret-0001";
const HASH = crypto.createHash("sha256").update(KEY).digest("hex");
const OTHER = "ship2-made-up-key-that-is-not-the-fleet-0002";
const COMMIT = "5" + "e".repeat(39), COMMIT2 = "5" + "f".repeat(39);
const REPORT = `# Fleet verification, staging, 2026-12-19

SHIP-2 verdict: PARTLY — the card reads the verdict; the reason dialog not walked yet
- SHIP-2-F1 · PASS · the report reads back with its commit and counts
- SHIP-2-F2 · FAIL · the card showed no report link
- SHIP-2-F3 · PASS · a wrong key changed nothing
A line the fleet wrote that names no check
`;

const post = (headers, body) => fetch(`${BASE}/ops/walk-results`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) })
  .then(async r => ({ status: r.status, text: await r.text() }));
const counts = async () => {
  const n = async t => (await q(`SELECT COUNT(*)::int AS n FROM ${t}`).catch(() => [{ n: 0 }]))[0].n;
  return `${await n("fleet_verdicts")}/${await n("ops_imports")}`;
};
const cleanup = async () => {
  // fleet_verdicts is append-only to the application; the suite clears its own rows as the table's owner.
  await q(`ALTER TABLE fleet_verdicts DISABLE TRIGGER fleet_verdicts_append_only`).catch(() => {});
  await q(`DELETE FROM fleet_verdicts WHERE commit_sha = ANY($1)`, [[COMMIT, COMMIT2]]).catch(() => {});
  await q(`ALTER TABLE fleet_verdicts ENABLE TRIGGER fleet_verdicts_append_only`).catch(() => {});
  await q(`DELETE FROM ops_imports WHERE file_name LIKE 'ship2-door-%'`).catch(() => {});
};

(async () => {
  await cleanup();

  console.log("\n§1 · the key check: the hash of the key, compared in constant time, and nothing when unset");
  ok("the right key opens", FV.keyOk(`Bearer ${KEY}`, HASH) === true);
  ok("…with the stored hash in capitals too", FV.keyOk(`Bearer ${KEY}`, HASH.toUpperCase()) === true);
  ok("a wrong key does not", FV.keyOk(`Bearer ${OTHER}`, HASH) === false);
  ok("the hash itself, presented as the key, does not (the raw comparison)", FV.keyOk(`Bearer ${HASH}`, HASH) === false);
  ok("with the variable empty, no key opens (not even an empty one)", FV.keyOk(`Bearer ${KEY}`, "") === false && FV.keyOk("Bearer ", "") === false && FV.keyOk("", "") === false);
  ok("with it unset, no key opens", FV.keyOk(`Bearer ${KEY}`, undefined) === false);
  ok("with it malformed (not 64 hex), no key opens", FV.keyOk(`Bearer ${KEY}`, KEY) === false && FV.keyOk(`Bearer ${KEY}`, HASH.slice(0, 63)) === false);
  ok("no Bearer, no entry", FV.keyOk(KEY, HASH) === false && FV.keyOk(`Basic ${KEY}`, HASH) === false);

  console.log("\n§2 · the door refuses a missing or wrong key with a plain 401, and writes nothing");
  await FV.ensureTable(sql => q(sql, []));
  const before = await counts();
  const body = { commit: COMMIT, report: REPORT, fileName: "ship2-door-2026-12-19.md" };
  for (const [who, h] of [["no Authorization", {}], ["a wrong key", { Authorization: `Bearer ${OTHER}` }], ["the hash as the key", { Authorization: `Bearer ${HASH}` }],
    ["an empty Bearer", { Authorization: "Bearer " }], ["the key without Bearer", { Authorization: KEY }]]) {
    const r = await post(h, body);
    ok(`${who}: 401`, r.status === 401, [r.status, r.text.slice(0, 200)]);
    ok(`…and the answer never carries the key or its hash`, !r.text.includes(KEY) && !r.text.includes(HASH));
  }
  ok("no row was written by any refusal", (await counts()) === before, [before, await counts()]);

  console.log("\n§3 · the right key: kept by commit, stamped system:fleet, read back");
  const good = { Authorization: `Bearer ${KEY}` };
  const r1 = await post(good, body);
  const b1 = JSON.parse(r1.text || "{}");
  ok("201, with the commit, the date and the verdict it read", r1.status === 201 && b1.commit === COMMIT && b1.date === "2026-12-19" && b1.verdict === "FAIL", [r1.status, b1]);
  ok("…the counts: 2 PASS, 1 PARTLY, 1 FAIL", b1.counts && b1.counts.pass === 2 && b1.counts.partly === 1 && b1.counts.fail === 1, b1.counts);
  ok("…and the line it could not read", (b1.unread || []).some(u => /names no check/.test(u.text)), b1.unread);
  const [row] = await q(`SELECT commit_sha, verdict, fail_count, created_by, created_by_name, report FROM fleet_verdicts WHERE commit_sha = $1`, [COMMIT]);
  ok("one fleet_verdicts row, created_by system:fleet, with the report", row && row.created_by === "system:fleet" && row.created_by_name && row.verdict === "FAIL" && row.report === REPORT, row && { ...row, report: undefined });
  const [imp] = await q(`SELECT created_by FROM ops_imports WHERE file_name = 'ship2-door-2026-12-19.md'`);
  ok("…and it fed the board through the import's own table", imp && imp.created_by === "system:fleet", imp);
  const r2 = await post(good, body);
  ok("the same report on the same commit again: 200 unchanged, no new row", r2.status === 200 && JSON.parse(r2.text).unchanged === true && (await q(`SELECT COUNT(*)::int AS n FROM fleet_verdicts WHERE commit_sha = $1`, [COMMIT]))[0].n === 1, r2.status);
  const r3 = await post(good, { ...body, report: REPORT.replace("SHIP-2-F2 · FAIL", "SHIP-2-F2 · PASS").replace("PARTLY —", "PASS —"), fileName: "ship2-door-2026-12-20.md" });
  ok("a second report on the commit adds a row", r3.status === 201 && (await q(`SELECT COUNT(*)::int AS n FROM fleet_verdicts WHERE commit_sha = $1`, [COMMIT]))[0].n === 2, r3.status);
  const latest = await FV.latestFor((s, p) => q(s.replace(/\?/g, () => "$1"), p), COMMIT);
  ok("…and the newest is the one the card reads: PASS", latest && latest.verdict === "PASS" && latest.counts.fail === 0, latest);
  ok("another commit has no verdict (the card says Not walked yet)", (await FV.latestFor((s, p) => q(s.replace(/\?/g, () => "$1"), p), COMMIT2)) === null);
  let updated = false;
  try { await q(`UPDATE fleet_verdicts SET verdict = 'PASS' WHERE commit_sha = $1`, [COMMIT]); updated = true; } catch { /* refused */ }
  ok("a kept verdict cannot be edited (append-only)", !updated);
  const bad = await post(good, { ...body, commit: "main" });
  ok("a post must name the full commit", bad.status === 400 && /40-character/.test(bad.text), bad.status);

  console.log("\n§4 · the fleet key opens no other route");
  // PIPE-2: the route map is worked out here, from this tree (scripts/ci/route-map.js), never a committed copy
  const map = require("child_process").execFileSync(process.execPath, [path.join(__dirname, "..", "scripts/ci/route-map.js"), "--print"], { encoding: "utf8", maxBuffer: 64 << 20 });
  const routes = [...new Set([...map.matchAll(/^\| `(GET|POST|PUT|PATCH|DELETE) (\/[^`]*)` \|/gm)].map(m => `${m[1]} ${m[2]}`))]
    .filter(r => r !== "POST /ops/walk-results");
  ok("the route map lists the routes (and this door)", routes.length > 1000 && /`POST \/ops\/walk-results`/.test(map), routes.length);
  const call = async (method, url, key) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    try {
      const r = await fetch(BASE + url, { method, redirect: "manual", signal: ctrl.signal, headers: { Authorization: `Bearer ${key}`, ...(method === "GET" ? {} : { "Content-Type": "application/json" }) },
        body: method === "GET" ? undefined : "{}" });
      await r.arrayBuffer().catch(() => {});
      return r.status;
    } catch { return "timeout"; } finally { clearTimeout(t); }
  };
  const keptId = (await q(`SELECT id FROM fleet_verdicts WHERE commit_sha = $1 ORDER BY seq DESC LIMIT 1`, [COMMIT]))[0].id;
  const opened = [];
  let i = 0, answered = 0;
  const worker = async () => {
    while (i < routes.length) {
      const [method, p] = routes[i++].split(" ");
      // The report behind a verdict is the route nearest the door: ask it for a verdict that exists.
      const url = (p.startsWith("/ops/walk-results/") ? p.replace(":id", keptId) : p).replace(/:[A-Za-z_]+\??/g, "ship2x0").replace(/\*/g, "x");
      const other = await call(method, url, OTHER);
      const fleet = await call(method, url, KEY);
      if (typeof other === "number" && typeof fleet === "number") answered++;
      const good = s => typeof s === "number" && s < 400;
      if (good(fleet) && !good(other)) opened.push(`${method} ${p}: ${fleet} with the fleet key, ${other} without`);
    }
  };
  await Promise.all(Array.from({ length: 12 }, worker));
  ok("…and the server answered (nearly) every one of them, both ways", answered >= routes.length * 0.95, [answered, routes.length]);
  ok(`no route answers the fleet key better than a made-up key (${routes.length} routes)`, opened.length === 0, opened.slice(0, 10));

  await cleanup();
  summary();
  await closeDb();
})().catch(async e => { console.error(e); await cleanup().catch(() => {}); process.exit(1); });
