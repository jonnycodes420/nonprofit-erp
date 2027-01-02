// tests/stage1-staging.test.js · STAGE-1. STAGING FIRST, AND ONLY A SUPER-ADMIN SHIPS.
//
// Guards security (who can put a commit in front of customers) and email
// (staging never reaches a real inbox). What would make each section fail:
//   §1 the door: a staff user or an org admin reaching Ship or Roll back
//      (opsOnly dropped from a route)                             → 404 becomes 200/409
//   §2 a press that ships while staging is not set up or not green
//      (the server trusting the page instead of re-reading)       → 202 instead of 409
//   §3 the rule: a red, walking or moving staging that may ship   → canShip true
//   §3c FIX-263: a merge still in its tests turning Ship off, a version moving onto staging missed because newer
//      runs hide it, or a press that sends anything but the green commit staging serves (tests/lib/fix263Checks.js)
//   §4 the lanes: a hotfix label with no written reason skipping staging
//   §5 ci.yml: STAGING_ENABLED unset changing today's deploy, or set and a
//      plain merge still deploying prod                          → the jobs' conditions
//   §6 mail on staging leaving the process, from any Resend client → the fake network sees a call
//   §7 a live Stripe key booting on staging, or its value printed
//   §8 a real name in the staging seed (scan against org_creo's people)
//   §8c FIX-171: a walk that skips its checks as staff or as a volunteer coordinator, a second
//       run that writes, a practice campaign that could go, a secret said, or any of it off
//       staging (tests/lib/stagingPeopleChecks.js says each)
//   §9 the staging frontend's config still pointing at prod's API
//   §10 Roll back's target: the commit prod served before this one
//   §11 STAGE-2 drift: STEWARD_ENV (or any must-have) missing on staging
//       passing, a stray build command passing, or a variable's value printed
//   §12 STAGE-2 deploy-staging: a railway up without --environment staging,
//       or the staging build-env dropped / prod's deploy given it
//   §13 FIX-84 item 12: the walk's clean-up removing an org off staging, or any
//       org but its own run's archived made org (the env guard dropped, or the
//       made org read from the caller)                           → the org is gone
//   §14 FIX-158: a ship, a staging deploy, a hotfix or a roll back that leaves the
//       website newer than the server, moves the server before Vercel has taken the
//       website, or lets the AI smoke hold the website back (tests/lib/fix158Checks.js
//       says each)                                               → where the three end up
"use strict";
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb } = require("./helpers");

const ROOT = path.join(__dirname, "..");
const ORG = "org_st1_hq", CUST = "org_st1_cust";
const ORGS = [ORG, CUST];
const PW = "loadtest1234";
const SHA_A = "a".repeat(40), SHA_B = "b".repeat(40), SHA_C = "c".repeat(40);

async function reset() {
  await q(`DELETE FROM user_sessions WHERE org_id = ANY($1)`, [ORGS]).catch(() => {});
  await q(`DELETE FROM users WHERE org_id = ANY($1)`, [ORGS]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id = ANY($1)`, [ORGS]).catch(() => {});
}

// The `if:` of one job in a workflow file, read as text (no YAML parser in the repo).
function jobIf(yml, job) {
  const start = yml.indexOf(`\n  ${job}:\n`);
  if (start < 0) return null;
  const rest = yml.slice(start + 1);
  const next = rest.slice(3).search(/\n  [a-z][a-z0-9-]*:\n/);
  const block = next < 0 ? rest : rest.slice(0, next + 3);
  const m = /\n    if: ([\s\S]*?)\n    [a-z-]+:/.exec(block);
  return m ? { cond: m[1].replace(/\s*\n\s*/g, " ").trim(), block } : { cond: null, block };
}
// Evaluate a job condition for one push to main with a green battery.
function runs(cond, { staging, lane, vercel = "true", live = "true" }) {
  if (cond == null) return true;
  const js = cond
    .replace(/always\(\)/g, "true")
    .replace(/github\.event_name == 'push'/g, "true").replace(/github\.ref == 'refs\/heads\/main'/g, "true")
    .replace(/needs\.combine\.result == 'success'/g, "true").replace(/needs\.tree-check\.outputs\.skip == 'true'/g, "false")
    .replace(/needs\.deploy-railway\.outputs\.live/g, JSON.stringify(live))   // FIX-158: the server is live on this commit
    .replace(/needs\.deploy-staging\.result == 'success'/g, "true").replace(/needs\.deploy-staging\.outputs\.deployed == 'true'/g, "true")
    .replace(/vars\.STAGING_ENABLED/g, JSON.stringify(staging)).replace(/needs\.lane\.outputs\.lane/g, JSON.stringify(lane))
    .replace(/vars\.VERCEL_DEPLOY_ENABLED/g, JSON.stringify(vercel))
    .replace(/'/g, '"');
  if (/[a-z]+\.[a-z]/i.test(js.replace(/"[^"]*"/g, ""))) throw new Error(`unread expression left in: ${js}`);
  return Function(`return (${js});`)();
}

(async () => {
  await reset();
  const hash = bcrypt.hashSync(PW, 10);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,org_kind) VALUES
           ($1,'Stage HQ','st1-hq',1,'active','team','internal_test'), ($2,'Bramblewood Food Shelf','st1-cust',1,'active','team','customer')`, [ORG, CUST]);
  const user = (id, org, email, role, sup) => q(`INSERT INTO users (id,org_id,email,password_hash,name,role,is_super_admin) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [id, org, email, hash, id, role, sup]);
  await user("u_st1_super", ORG, "st1-super@t.local", "admin", true);
  await user("u_st1_demoted", ORG, "st1-demoted@t.local", "admin", true);
  await user("u_st1_admin", CUST, "st1-admin@t.local", "admin", false);
  await user("u_st1_staff", CUST, "st1-staff@t.local", "staff", false);
  const sup = await login("st1-super@t.local", PW), demoted = await login("st1-demoted@t.local", PW);
  const admin = await login("st1-admin@t.local", PW), staff = await login("st1-staff@t.local", PW);
  await q(`UPDATE users SET is_super_admin = false WHERE id = 'u_st1_demoted'`);
  await require("../server/admin/shipSources").ensureTables(sql => q(sql, []));
  const shipsBefore = (await q(`SELECT COUNT(*)::int AS n FROM prod_ships`))[0].n;

  console.log("\n§1 · Ship and Roll back are super-admin only: everyone else gets 404");
  for (const [who, tok] of [["signed out", null], ["staff", staff], ["an org admin", admin], ["a demoted super-admin", demoted]]) {
    const g = await api("GET", "/ops/ship", tok);
    const s = await api("POST", "/ops/ship", tok, { sha: SHA_A });
    const r = await api("POST", "/ops/rollback", tok, { sha: SHA_A });
    ok(`${who}: GET /ops/ship, POST /ops/ship and POST /ops/rollback are all 404`, g.status === 404 && s.status === 404 && r.status === 404, [g.status, s.status, r.status]);
  }

  console.log("\n§2 · a super-admin sees the card; a press is re-checked on the server");
  const card = await api("GET", "/ops/ship", sup);
  ok("a super-admin gets the card", card.status === 200 && card.body && "canShip" in card.body, card.status);
  ok("with no staging configured, Ship is off and says why", card.body && card.body.canShip === false && /not set up/i.test(card.body.shipReason || ""), card.body && card.body.shipReason);
  const press = await api("POST", "/ops/ship", sup, { sha: SHA_A });
  ok("pressing Ship anyway is refused (409), nothing dispatched", press.status === 409 && press.body.error === "not_now", [press.status, press.body]);
  const bad = await api("POST", "/ops/ship", sup, { sha: "main" });
  ok("a press must name a full commit", bad.status === 400, bad.status);
  const back = await api("POST", "/ops/rollback", sup, { sha: SHA_A });
  ok("Roll back with no known previous commit is refused (409)", back.status === 409, [back.status, back.body]);
  ok("no ship row was written by any of it", (await q(`SELECT COUNT(*)::int AS n FROM prod_ships`))[0].n === shipsBefore);
  const health = await api("GET", "/health");
  ok("/health says this copy is production (STEWARD_ENV unset)", health.body && health.body.env === "production", health.body && health.body.env);

  console.log("\n§3 · the rule: Ship only on a still, green staging that is ahead of prod");
  const { decide } = require("../server/admin/shipSources");
  const green = { configured: true, env: "staging", web: SHA_B, worker: SHA_B, frontend: SHA_B };
  const base = { prodSha: SHA_A, staging: green, pending: { ahead: 2 }, walk: { state: "success" }, inFlight: null, ship: null, previous: SHA_C };
  const cases = [
    ["green, still and ahead", {}, true, null],
    ["the walk failed", { walk: { state: "failure", says: "1 of 9 failed. First: 4 record a gift" } }, false, "Staging's walk on bbbbbbb failed: 1 of 9 failed. First: 4 record a gift. Ship turns on when a version with the fix is on staging and its walk passes."],
    ["the walk is still running", { walk: { state: "pending" } }, false, "Staging's walk on bbbbbbb has not finished. Ship turns on when it passes."],
    ["no walk at all", { walk: null }, false, "Staging's walk on bbbbbbb has not finished. Ship turns on when it passes."],
    ["a green walk that is being run again", { again: true }, false, "Staging's walk on bbbbbbb is being run again. Ship turns on when it passes."],
    ["a walk that didn't count, being run again", { again: true, walk: { state: "error", says: "Not walked" } }, false, "Staging's walk on bbbbbbb is being run again. Ship turns on when it passes."],
    ["the walk stepped out", { walk: { state: "error", says: "Not walked: staging had moved on to ccccccc" } }, false, "Staging's walk on bbbbbbb doesn't count: Not walked: staging had moved on to ccccccc. Run its walk again. Ship turns on when it passes."],
    ["the walk can't be counted", { walk: { state: "error", says: "Not judged: staging moved on to ccccccc during this walk" } }, false, "Staging's walk on bbbbbbb doesn't count: Not judged: staging moved on to ccccccc during this walk. Run its walk again. Ship turns on when it passes."],
    ["a merge is moving onto staging", { inFlight: { sha: SHA_C } }, false, "Staging is moving to ccccccc now. Ship turns on when that version's walk passes."],
    ["web and worker on different commits", { staging: { ...green, worker: SHA_C } }, false, "Staging's parts are on different versions: web bbbbbbb, worker ccccccc, frontend bbbbbbb. Ship turns on when they match and the walk passes."],
    ["staging's API says production", { staging: { ...green, env: "production" } }, false, "Staging's API does not say it is staging, so nothing ships from it."],
    ["staging is what prod has", { prodSha: SHA_B }, false, "Nothing to ship: customers already have bbbbbbb. Ship turns on when a newer version is on staging and its walk passes."],
    ["a ship is already running", { ship: { status: "in_progress", title: "Ship bbbb" } }, false, "A ship is running now. Ship turns on again when it finishes."],
    ["staging is unreachable", { staging: { ...green, error: "Staging's API did not answer." } }, false, "Staging's API did not answer. Ship turns on when it does."],
  ];
  for (const [name, change, want, says] of cases) {
    const d = decide({ ...base, ...change });
    ok(`${name}: Ship is ${want ? "on" : "off"}${says ? ", and says why" : ""}`, d.canShip === want && d.shipReason === says, d);
  }
  ok("Roll back is on with a known previous commit, off while a ship runs", decide(base).canRollback === true && decide({ ...base, ship: { status: "queued" } }).canRollback === false);

  console.log("\n§3a · FIX-158: prod's parts don't match, and Ship can finish the job");
  {
    const on = { ...base, prodSha: SHA_B, pending: { ahead: 0 }, previous: SHA_A, ship: { status: "completed", conclusion: "failure", title: "Ship bbbbbbb (pressed by J)" } };
    const back = { ...on.ship, title: "Roll back to aaaaaaa (pressed by J)" };
    const note = (name, change, may, title, words) => { const d = decide({ ...on, ...change });
      ok(`${name}: Ship is ${may ? "on" : "off"}, and it says so`, d.canShip === may && (title ? d.split && d.split.title === title && d.split.says === words : d.split === null), d); return d; };
    const APART = "The server and the website don't match", moved = { staging: { ...green, web: SHA_C, worker: SHA_C, frontend: SHA_C }, pending: { ahead: 1 } };
    const f = note("the website behind", { prod: { worker: SHA_B, site: SHA_A } }, true, APART, "The server is on bbbbbbb, and the website is still on aaaaaaa. Press Ship to customers to finish, or Roll back.");
    ok("…and the press is a finish, not a new ship", f.finish === true && decide(base).finish === false);
    note("the worker and the website behind", { prod: { worker: SHA_A, site: SHA_A } }, true, "The last ship stopped partway", "The server is on bbbbbbb. The background worker and the website are still on aaaaaaa. Press Ship to customers to finish, or Roll back.");
    note("the worker alone behind: only it is named", { prod: { worker: SHA_A, site: SHA_B } }, true, "The last ship stopped partway", "The server is on bbbbbbb. The background worker is still on aaaaaaa. Press Ship to customers to finish, or Roll back.");
    note("staging has moved on and is being walked", { ...moved, walk: { state: "pending" }, prod: { worker: SHA_B, site: SHA_A } }, false, APART, "The server is on bbbbbbb, and the website is still on aaaaaaa. The next ship puts both on the same version. Roll back works now.");
    note("a roll back that stopped partway", { ship: back, prod: { worker: SHA_B, site: SHA_A } }, true, "The last roll back stopped partway", "The website is back on aaaaaaa, and the server is still on bbbbbbb. Press Roll back to finish, or Ship to customers to put bbbbbbb back.");
    note("a roll back whose worker stayed: it doesn't offer Roll back, which would undo it", { ship: { ...back, title: "Roll back to bbbbbbb" }, ...moved, prod: { worker: SHA_A, site: SHA_B } }, true, "The last roll back stopped partway", "The server is on bbbbbbb. The background worker is still on aaaaaaa. The next ship puts them all on the same version.");
    // The run's title says where the roll back was going. Here the server is there and the website never moved.
    const escaped = { ship: { ...back, conclusion: "success", title: "Roll back to bbbbbbb, server only (pressed by J)" }, staging: { ...green, web: SHA_A, worker: SHA_A, frontend: SHA_A }, pending: { ahead: 1 }, prod: { worker: SHA_B, site: SHA_A } };
    const LEFT = "The server was rolled back to bbbbbbb, and the website is still on aaaaaaa. When Vercel is back, run the same roll back on GitHub with server_only off.";
    note("after a server_only roll back: never Roll back, which is the server he just left", escaped, true, APART, LEFT);
    note("…with the worker left too", { ...escaped, prod: { worker: SHA_A, site: SHA_A } }, true, "The last roll back stopped partway", "The server was rolled back to bbbbbbb. The background worker and the website are still on aaaaaaa. When Vercel is back, run the same roll back on GitHub with server_only off.");
    note("…the same with staging moved on", { ...escaped, ...moved }, true, APART, LEFT);
    note("…and after a later ship that Vercel refused", { ...escaped, ...moved, ship: { ...on.ship, title: "Ship ccccccc (pressed by J)" } }, true, APART, "The server is on bbbbbbb, and the website is still on aaaaaaa. The next ship puts both on the same version.");
    note("undoing a roll back that stopped at the website: Ship finishes it, and Roll back isn't offered", { ship: { ...back, title: "Roll back to bbbbbbb (pressed by J)" }, prod: { worker: SHA_B, site: SHA_A } }, true, APART, "The server is on bbbbbbb, and the website is still on aaaaaaa. Press Ship to customers to finish.");
    note("everything matches: the card of today", { prod: { worker: SHA_B, site: SHA_B } }, false, null);
    note("neither can be read: not known, never different", { prod: { worker: null, site: null } }, false, null);
    note("the website can't be read and the worker matches", { prod: { worker: SHA_B, site: "dev" } }, false, null);
    note("a ship is running: they differ on purpose", { ship: { status: "in_progress", title: "Ship bbbbbbb" }, prod: { worker: SHA_A, site: SHA_A } }, false, null);
    note("a hotfix is running: the same", { hotfix: true, prod: { worker: SHA_A, site: SHA_A } }, false, null);
    ok("a red walk still holds the finish, and comes first", /walk on bbbbbbb failed/.test(decide({ ...on, walk: { state: "failure" }, prod: { worker: SHA_B, site: SHA_A } }).shipReason || ""));
    ok("a running roll back is called a roll back", "A roll back is running now. Ship turns on again when it finishes." === (decide({ ...on, ship: { status: "queued", title: "Roll back to aaaaaaa" } }).shipReason || ""));
    const src = fs.readFileSync(path.join(ROOT, "server/admin/shipRoutes.js"), "utf8");
    ok("the press reads the same card, so the server applies the same rule", /const card = await SHIP\.readCard\([^\n]*\n[\s\S]{0,400}mode === "ship" \? card\.canShip/.test(src));
  }

  console.log("\n§3c · FIX-263: only a version really moving onto staging, or a second walk of the served one, turns Ship off");
  await require("./lib/fix263Checks")(ok);

  console.log("\n§3b · SHIP-2: shipping a commit the fleet hasn't walked, or failed, takes a typed reason");
  const FV = require("../server/admin/fleetVerdicts");
  const v = verdict => ({ verdict, counts: { pass: 3, partly: verdict === "PARTLY" ? 1 : 0, fail: verdict === "FAIL" ? 2 : 0 }, topFails: verdict === "FAIL" ? [{ id: "PLANT-1-F2", verdict: "FAIL", words: "the gift saved twice" }] : [] });
  const noneNeed = FV.reasonNeeded(null, SHA_B), failNeed = FV.reasonNeeded(v("FAIL"), SHA_B);
  ok("no verdict on the commit: asks, and says Not walked yet", noneNeed && noneNeed.kind === "not_walked" && /Not walked yet.*bbbbbbb/.test(noneNeed.says), noneNeed);
  ok("a FAIL: asks, and lists what failed", failNeed && failNeed.kind === "fail" && /FAIL \(2 fails\)/.test(failNeed.says) && failNeed.fails[0].id === "PLANT-1-F2", failNeed);
  ok("PASS and PARTLY ship with one press (no reason asked)", FV.reasonNeeded(v("PASS"), SHA_B) === null && FV.reasonNeeded(v("PARTLY"), SHA_B) === null);
  for (const [name, reason] of [["no reason", undefined], ["an empty one", "   "], ["too short", "hotfix"], ["two lines", "the walk is stale\nand I checked by hand"], ["too long", "x".repeat(301)]]) {
    const r = FV.reasonRefusal(failNeed, reason);
    ok(`a FAIL with ${name}: refused (needs_reason), naming what is missing`, r && r.error === "needs_reason" && /FAIL/.test(r.message), r);
  }
  ok("…and with one line of 10+ characters it may go", FV.reasonRefusal(failNeed, "Jarvis re-checked F2 by hand on staging") === null && FV.reasonRefusal(noneNeed, "fee-box fix, walked by hand at 9 AM") === null);
  ok("with nothing needed, no reason is asked", FV.reasonRefusal(null, undefined) === null);
  const shipSrc = fs.readFileSync(path.join(ROOT, "server", "admin", "shipRoutes.js"), "utf8");
  ok("the press asks the rule before it dispatches, and keeps the reason in prod_ships",
    shipSrc.indexOf("FV.reasonRefusal(") > 0 && shipSrc.indexOf("FV.reasonRefusal(") < shipSrc.indexOf("SHIP.dispatchShip(") && /unverified, reason, created_by/.test(shipSrc));
  const cols = await q(`SELECT column_name FROM information_schema.columns WHERE table_name = 'prod_ships' AND column_name = 'reason'`);
  ok("prod_ships has its reason column", cols.length === 1);

  console.log("\n§4 · the hotfix lane needs the label AND a written reason");
  const { laneFor } = require("../scripts/ci/deploy-lane");
  ok("label + reason → hotfix", laneFor([{ number: 9, labels: [{ name: "hotfix" }], body: "Fixes receipts.\nHotfix reason: receipts emailed twice since 9am" }]).lane === "hotfix");
  const noReason = laneFor([{ number: 9, labels: [{ name: "hotfix" }], body: "urgent" }]);
  ok("label without a reason → staging, with a warning", noReason.lane === "staging" && /no "Hotfix reason/.test(noReason.warning || ""), noReason);
  ok("a too-short reason → staging", laneFor([{ number: 9, labels: ["hotfix"], body: "Hotfix reason: fix" }]).lane === "staging");
  ok("no label → staging", laneFor([{ number: 9, labels: [], body: "Hotfix reason: receipts emailed twice since 9am" }]).lane === "staging");

  console.log("\n§5 · ci.yml: unset means today's flow; set means staging first");
  const yml = fs.readFileSync(path.join(ROOT, ".github", "workflows", "ci.yml"), "utf8");
  const jr = jobIf(yml, "deploy-railway"), jv = jobIf(yml, "deploy-vercel"), js = jobIf(yml, "deploy-staging"), jl = jobIf(yml, "lane"), jw = jobIf(yml, "staging-walk");
  ok("every job is found", jr && jv && js && jl && jw && jr.cond && jv.cond && js.cond && jl.cond);
  const at = (o) => ({ railway: runs(jr.cond, o), vercel: runs(jv.cond, o), staging: runs(js.cond, o) });
  const off = at({ staging: "", lane: "" });
  ok("STAGING_ENABLED unset: prod's Railway and Vercel jobs run on a merge, staging's do not", off.railway && off.vercel && !off.staging && !runs(jl.cond.replace(/github\.event_name == 'push' && github\.ref == 'refs\/heads\/main' && /, ""), { staging: "", lane: "" }), off);
  const on = at({ staging: "true", lane: "staging" });
  ok("STAGING_ENABLED true: a plain merge deploys staging and NOT prod", !on.railway && !on.vercel && on.staging, on);
  const hot = at({ staging: "true", lane: "hotfix" });
  ok("STAGING_ENABLED true, hotfix lane: prod deploys too", hot.railway && hot.vercel && hot.staging, hot);
  const lost = at({ staging: "true", lane: "" });
  ok("STAGING_ENABLED true and the lane job died: prod does NOT deploy", !lost.railway && !lost.vercel, lost);
  const down = { railway: runs(jr.cond, { staging: "true", lane: "hotfix", live: "" }), vercel: runs(jv.cond, { staging: "true", lane: "hotfix", live: "" }) };
  ok("FIX-158: a hotfix's website never goes out unless its server is live", down.railway && !down.vercel && !runs(jv.cond, { staging: "", lane: "", live: "" }), down);
  for (const line of ["railway up --service 799fdd60-1918-499c-84da-fd572d8abdef --ci", "node scripts/ci/deploy-turnstile.js --job deploy-railway --live-health https://nonprofit-erp-production.up.railway.app/health",
    "Verify prod is healthy at this commit", "node scripts/ci/prod-ai-smoke.js"])
    ok(`deploy-railway still runs "${line.slice(0, 60)}"`, jr.block.includes(line));
  ok("deploy-railway builds the website before the server moves, and deploy-vercel shows that build and no other",
    jr.block.indexOf(`site-release.js build --for hotfix --sha "$GITHUB_SHA"`) > 0 && jr.block.indexOf("site-release.js build") < jr.block.indexOf("railway up --service 799fdd60-1918-499c-84da-fd572d8abdef --ci")
    && jv.block.includes(`site-release.js promote --for hotfix --site "$SITE" --sha "$GITHUB_SHA"`) && !/site-release\.js build/.test(jv.block));
  // Railway renamed prod's web service on 28 Dec 2026 and every deploy that named it would have stopped. A name can change; the id can't.
  const wfDir = path.join(ROOT, ".github", "workflows"), prodWeb = require("../scripts/ci/railway-drift").PROD_WEB_ID;
  const wfText = Object.fromEntries(fs.readdirSync(wfDir).filter(f => /\.ya?ml$/.test(f)).map(f => [f, fs.readFileSync(path.join(wfDir, f), "utf8").replace(/^\s*#.*$/gm, "")]));
  const typed = Object.entries(wfText).flatMap(([f, t]) => [...t.matchAll(/(?:--service[ =]|\bSERVICE:\s*)["']?([^\s"']+)/g)].map(m => ({ f, name: m[1] }))).filter(x => !x.name.startsWith("$"));
  ok("every workflow that names a Railway service outright names prod's web by its id (ship, hotfix, error digest)",
    typed.length === 3 && typed.every(x => x.name === prodWeb) && ["ci.yml", "error-digest.yml", "ship.yml"].every(f => typed.some(x => x.f === f)), typed);
  ok("the walk writes the staging/walk status Ship reads", jw.block.includes("context=staging/walk") && js.block.includes("context=staging/walk"));
  // On 29 Dec 6d02da62's walk began 17 minutes after staging had gone on to eaca61d3, and wrote its green on 6d02da62. Red when: a
  // walk goes on over a newer version, a version staging has left is green, a red walk is softened, or a doubt stops a walk.
  {
    const dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "moved-")), out = path.join(dir, "out"), file = path.join(dir, "walk.json");
    fs.writeFileSync(path.join(dir, "gh"), `#!/bin/bash\n[ "$2" = "repos/example/repo/compare/${SHA_A}...${SHA_B}" ] && [ -n "$CMP" ] || exit 1\nprintf '{"status":"%s"}' "$CMP"\n`, { mode: 0o755 });
    let health = {};
    const api = require("http").createServer((_, r) => (health ? r.end(JSON.stringify(health)) : r.destroy()));
    await new Promise(r => api.listen(0, "127.0.0.1", r));
    // The status is worked out by ci.yml's own line.
    const says = (/state=\$\(node -e "(const w=.*?)"\)/.exec(jw.block) || [])[1];
    const moved = async (when, { web = SHA_B, env = "staging", cmp = "ahead", walk = null, dead = false } = {}) => {
      health = dead ? null : { env, buildSha: web }; fs.writeFileSync(out, ""); fs.rmSync(file, { force: true }); if (walk) fs.writeFileSync(file, JSON.stringify(walk));
      const code = await new Promise(r => require("child_process").spawn("node", [path.join(ROOT, "scripts/ci/staging-moved.js"), when], { cwd: dir, stdio: "ignore",
        env: { PATH: `${dir}:${process.env.PATH}`, GITHUB_SHA: SHA_A, GITHUB_REPOSITORY: "example/repo", GITHUB_OUTPUT: out, CMP: cmp, STAGING_API_URL: `http://127.0.0.1:${api.address().port}` } }).on("close", r));
      const has = fs.existsSync(file);
      return { code, out: fs.readFileSync(out, "utf8").trim(), line: has ? JSON.parse(fs.readFileSync(file, "utf8")).line : null, state: has ? require("child_process").execFileSync("node", ["-e", says], { cwd: dir, encoding: "utf8" }) : null };
    };
    const gone = await moved("before");
    ok("staging already serves a newer version: the walk steps out, says so, and is not green", gone.code === 0 && gone.out === "moved=true" && gone.state === "error" && gone.line === "Not walked: staging had moved on to bbbbbbb", gone);
    const stay = [];
    for (const o of [{ web: SHA_A }, { cmp: "behind" }, { cmp: "diverged" }, { cmp: "" }, { dead: true }, { web: null }, { env: "production" }]) { const m = await moved("before", o); if (m.code || m.out || m.state) stay.push([o, m]); }
    ok("the same version, an older server under a new frontend, or any doubt: it walks as before", stay.length === 0, stay);
    const green = { ok: true, line: "All 48 checks passed" }, red = { ok: false, line: "1 of 48 failed" };
    const during = await moved("after", { walk: green }), still = await moved("after", { walk: green, web: SHA_A }), bad = await moved("after", { walk: red });
    ok("it moves on during a green walk: that green isn't kept", during.state === "error" && during.line === "Not judged: staging moved on to bbbbbbb during this walk", during);
    ok("…a green walk of the version staging still serves is green, and a red one stays red", still.state === "success" && still.line === green.line && bad.state === "failure" && bad.line === red.line, { still, bad });
    const unsure = await moved("after", { walk: green, cmp: "" }), behind = await moved("after", { walk: green, cmp: "behind" }), dark = await moved("after", { walk: green, dead: true });
    ok("…a green walk isn't kept when staging serves another version and GitHub can't say which is newer; over an older server it is", unsure.state === "error" && unsure.line === "Not judged: staging serves bbbbbbb now, and GitHub couldn't say which is newer" && behind.state === "success" && dark.state === "success", { unsure, behind, dark });
    api.close(); fs.rmSync(dir, { recursive: true, force: true });
    let Y; try { Y = require("js-yaml"); } catch { Y = require(path.join(ROOT, "client", "node_modules", "js-yaml")); }
    const st = Y.load(yml).jobs["staging-walk"].steps, at0 = st.findIndex(x => /staging-moved\.js before$/.test(x.run || "")), last = st[st.length - 1];
    ok("the walk asks before anything else, does nothing more once it has stepped out, and asks again before it writes", st[at0].id === "served" && st.slice(0, at0).every(x => /^actions\/(checkout|setup-node)@/.test(x.uses || ""))
      && st.slice(at0 + 1, -1).length >= 6 && st.slice(at0 + 1, -1).every(x => /steps\.served\.outputs\.moved != 'true'/.test(x.if || "")) && /staging-moved\.js after[\s\S]*state=\$\(node/.test(last.run) && /context=staging\/walk/.test(last.run), st.map(x => [x.name || x.uses, x.if]));
  }
  const ship = fs.readFileSync(path.join(ROOT, ".github", "workflows", "ship.yml"), "utf8");
  ok("ship.yml checks staging serves the commit and its walk passed before it deploys",
    /\[ "\$web" = "\$SHIP_SHA" \]/.test(ship) && /select\(\.context=="staging\/walk"\)/.test(ship) && ship.indexOf("Check the commit may go out") > 0
      && ship.indexOf("Check the commit may go out") < ship.indexOf("site-release.js build") && ship.indexOf("site-release.js build") < ship.indexOf("railway up")
      && ship.indexOf("Check the commit may go out") < ship.indexOf("site-release.js back") && ship.indexOf("site-release.js back") < ship.indexOf("railway up"));

  console.log("\n§6 · on staging every email lands in the capture sink, from any Resend client");
  const S = require("../server/shared/stagingEnv");
  const real = []; const fakeNet = async (u) => { real.push(String(u.url || u)); return new Response("{}", { status: 200 }); };
  const savedFetch = globalThis.fetch, savedEnv = process.env.STEWARD_ENV;
  process.env.STEWARD_ENV = "staging";
  globalThis.fetch = S.wrapFetch(fakeNet);
  const subject = `STAGE-1 capture ${Math.random().toString(36).slice(2)}`;
  let sent, batch, mbox, other;
  try {
    const { Resend } = require("resend");
    const client = new Resend("re_looks_real_but_staging");
    sent = await client.emails.send({ from: "Harborlight <hello@harborlight.demo>", to: ["a.real.person@gmail.com"], subject, html: "<p>Thank you</p>" });
    batch = await client.batch.send([{ from: "x@harborlight.demo", to: "b@yahoo.com", subject: subject + " b1", text: "1" }, { from: "x@harborlight.demo", to: "c@yahoo.com", subject: subject + " b2", text: "2" }]);
    mbox = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", body: "{}" });
    other = await fetch("https://example.org/ping");
  } finally { globalThis.fetch = savedFetch; if (savedEnv == null) delete process.env.STEWARD_ENV; else process.env.STEWARD_ENV = savedEnv; }
  ok("a send answers like Resend (an id, no error)", sent && !sent.error && sent.data && /^cap_/.test(sent.data.id), sent);
  ok("a batch send answers with an id per message", batch && !batch.error && batch.data && batch.data.data && batch.data.data.length === 2, batch);
  const caught = await q(`SELECT to_addresses, subject, via FROM staging_mail_capture WHERE subject LIKE $1 ORDER BY subject`, [subject + "%"]);
  ok("all three messages are in staging_mail_capture, with their recipients", caught.length === 3 && caught[0].to_addresses === "a.real.person@gmail.com", caught);
  ok("a send through a connected Gmail is refused, not sent", mbox.status === 403);
  ok("NOTHING reached the network but the one unrelated call", real.length === 1 && real[0] === "https://example.org/ping", real);
  ok("with STEWARD_ENV unset, install() does nothing", S.install() === false && S.envName({}) === "production");
  await q(`DELETE FROM staging_mail_capture WHERE subject LIKE $1`, [subject + "%"]);

  console.log("\n§7 · a live Stripe key stops a staging boot, and its value is never printed");
  const boot = env => spawnSync(process.execPath, ["-e", "require('./server/shared/stagingEnv').install()"], { cwd: ROOT, encoding: "utf8", env: { PATH: process.env.PATH, ...env } });
  const live = boot({ STEWARD_ENV: "staging", STRIPE_SECRET_KEY: "sk_live_" + "Zq9".repeat(8) });
  ok("sk_live_ on staging: exit 1, naming the variable", live.status === 1 && /STRIPE_SECRET_KEY/.test(live.stderr), [live.status, live.stderr]);
  ok("…and never the key", !/Zq9Zq9/.test(live.stdout + live.stderr));
  const test = boot({ STEWARD_ENV: "staging", STRIPE_SECRET_KEY: "sk_test_abc", STRIPE_BILLING_SECRET_KEY: "sk_test_def" });
  ok("test keys on staging boot", test.status === 0, [test.status, test.stderr]);
  const prod = boot({ STRIPE_SECRET_KEY: "sk_live_" + "Zq9".repeat(8) });
  ok("prod (STEWARD_ENV unset) is untouched by the rule", prod.status === 0, [prod.status, prod.stderr]);

  console.log("\n§8 · the staging seed holds no real name (scan against org_creo)");
  const SEED = require("../scripts/ops/staging-seed");
  const creoNames = (await q(`SELECT name FROM donors WHERE org_id = 'org_creo'`)).map(r => r.name);
  ok("org_creo has people to scan against", creoNames.length > 0, creoNames.length);
  const XLSX = require(path.join(ROOT, "client", "node_modules", "xlsx"));
  const R = await import("../shared/sheetRead.js");
  const fixturePeople = [];
  for (const f of SEED.FIXTURE_FILES) {
    for (const sh of R.gridsFromWorkbook(XLSX.read(fs.readFileSync(path.join(ROOT, "tests", "fixtures", "import", "real-shaped", f)), { type: "buffer", cellDates: true }), XLSX))
      for (const row of sh.grid) for (const cell of row) if (typeof cell === "string" && /^[A-Z][a-z]+ [A-Z][a-z]+$/.test(cell.trim())) fixturePeople.push({ name: cell.trim(), org_id: "fixtures" });
  }
  const seedPeople = [...SEED.WALK_PEOPLE.map(name => ({ name, org_id: "walk" })), ...fixturePeople];
  ok("the fixture files give names to scan", fixturePeople.length > 50, fixturePeople.length);
  const fiction = SEED.bootSeedFiction();
  ok("org_creo on this database is the boot seed's own fiction", creoNames.every(n => !/\s/.test(n) || fiction.has(n.trim().replace(/\s+/g, " ").toLowerCase())), creoNames.filter(n => !fiction.has(n.toLowerCase())).slice(0, 3));
  const hits = SEED.scanNames(seedPeople, { creoNames, customerNames: ["Bramblewood Food Shelf"], fiction });
  ok("no walk person and no fixture name is an org_creo person or a customer org", hits.length === 0, hits.slice(0, 5));
  const realOne = "Thaddeus Wrenfield";   // stands for a real CREO donor copied onto staging
  const planted = SEED.scanNames([{ name: realOne, org_id: "walk" }, { name: "Bramblewood Food Shelf", org_id: "fixtures" }],
    { creoNames: [...creoNames, realOne], customerNames: ["Bramblewood Food Shelf"], strayOrgs: [{ id: "org_x", name: "A customer" }], fiction });
  ok("the scan catches real CREO data on staging, a person with that name, a customer name and a stray org", planted.length === 4, planted);

  // main-fix (30 Nov): the API's rate limit is per user, so CI's walk signs in as its own account in the walk org.
  const ciYml = fs.readFileSync(path.join(ROOT, ".github", "workflows", "ci.yml"), "utf8");
  const ciEmail = (/STAGING_WALK_EMAIL:\s*(\S+)/.exec(ciYml) || [])[1];
  ok("CI's staging walk signs in as its own account, which the seed makes, never the fleet's walker@",
    !!SEED.CI_WALK_EMAIL && SEED.CI_WALK_EMAIL !== SEED.WALK_EMAIL && ciEmail === SEED.CI_WALK_EMAIL, { seed: SEED.CI_WALK_EMAIL, ci: ciEmail });

  console.log("\n§8b · a rebuild gives the walk back its card payments, last month's gift and its page");
  {
    const N = require("../scripts/ops/stagingWalkNeeds"), acct = (id, name, ready = true) => ({ id, charges_enabled: ready, details_submitted: ready, business_profile: { name } });
    const fake = list => ({ accounts: { retrieve: async id => { const a = list.find(x => x.id === id); if (!a) throw new Error("gone"); return a; }, list: () => (async function* () { yield* list; })() } });
    const list = [acct("acct_other", "Another org"), acct("acct_half", N.NAME, false), acct("acct_walk", N.NAME)];
    const run = async (over = {}, rows = {}) => {
      const wrote = [], posts = [];
      const qq = async (sql, p) => { if (/^UPDATE orgs/.test(sql)) { wrote.push(p); return []; } return /FROM gifts/.test(sql) ? rows.gifts || [] : /FROM giving_pages/.test(sql) ? rows.pages || [] : /FROM donors/.test(sql) ? [{ id: "d1" }] : []; };
      const r = await N.walkNeeds({ q: qq, api: async (m, p, t, b) => { posts.push([p, b]); return { status: 201, body: {} }; }, token: "t", org: "org_w", now: new Date("2027-01-20T12:00:00Z"), key: "sk_test_x", stripe: fake(list), ...over });
      return { r, wrote, posts };
    };
    const lost = await run();
    ok("with its Stripe id lost, the walk org gets the finished test account that carries its name", lost.r.ok && lost.wrote.length === 1 && lost.wrote[0][1] === "acct_walk", lost);
    ok("…a gift dated in last month, across a new year, and the page with no goal", lost.posts.length === 2 && lost.posts[0][1].date === "2026-12-15" && lost.posts[1][0] === "/giving-pages" && !("goalAmount" in lost.posts[1][1]), lost.posts);
    const again = await run({ kept: "acct_other" }, { gifts: [{}], pages: [{}] });
    ok("the id it had is kept, and a second run adds nothing", again.wrote[0][1] === "acct_other" && !again.posts.length, again);
    const live = await run({ key: "sk_live_" + "x" });
    ok("a key that isn't a test key links nothing and says so", !live.r.ok && !live.wrote.length, live.r);
    const src = fs.readFileSync(path.join(ROOT, "scripts", "ops", "staging-seed.js"), "utf8"), stop = src.indexOf("if (demoOnly) {");
    ok("--demo-only returns before the walk org is torn down", stop > 0 && stop < src.indexOf("freshOrg(WALK") && src.slice(stop, stop + 300).includes("    return;"), stop);
  }

  console.log("\n§8c · FIX-171: the walk makes its own staff person and coordinator, and can't skip them");
  await require("./lib/stagingPeopleChecks")(ok);

  console.log("\n§8d · the staging seed writes only to that server's own database, not one with the same name");
  await require("./lib/stagingSeedDatabase")(ok);

  console.log("\n§9 · the staging frontend never calls prod's API");
  const { stagingConfig } = require("../scripts/ci/vercel-staging-config");
  const cfg = stagingConfig(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"), "https://web-staging.up.railway.app");
  ok("no prod API host is left in the staging config", !/nonprofit-erp-production|api\.stewardapp\.dev/.test(cfg));
  const parsed = JSON.parse(cfg);
  ok("the portal and unsubscribe rewrites go to staging", parsed.rewrites.filter(r => /^https:/.test(r.destination)).every(r => r.destination.startsWith("https://web-staging.up.railway.app/")), parsed.rewrites.length);
  // FIX-122: the API at Steward's own address. Staging's copy asks staging's API; prod's asks prod's; the site's own page rules leave it alone.
  const v1 = c => (c.rewrites || []).find(r => r.source === "/api/v1/:path*"), prodCfg = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
  ok("/api/v1 on the staging website asks staging's API, and on prod's asks prod's", v1(parsed)?.destination === "https://web-staging.up.railway.app/api/v1/:path*" && v1(prodCfg)?.destination === "https://nonprofit-erp-production.up.railway.app/api/v1/:path*", [v1(parsed), v1(prodCfg)]);
  const own = prodCfg.headers.filter(h => h.source.includes("portal-api/")), onPath = p => own.filter(h => new RegExp("^" + h.source + "$").test(p)).length;
  ok("…before the app's fallback, and the pages' own headers leave its answers alone", prodCfg.rewrites.indexOf(v1(prodCfg)) >= 0 && prodCfg.rewrites.indexOf(v1(prodCfg)) < prodCfg.rewrites.findIndex(r => r.destination === "/app.html") && own.length === 2 && onPath("/api/v1/me") === 0 && onPath("/developers") === 2, own.map(h => h.source));
  // FIX-68: unnamed, Vercel takes our root server.js for an Express app and answers every missing file with the home page.
  ok("the framework is named and the app fallback leaves /assets/ alone, so a script that is gone is a 404", parsed.framework === "vite" && !parsed.rewrites.some(r => r.source === "/(.*)"), parsed.framework);
  let threw = false; try { stagingConfig("{}", "https://nonprofit-erp-production.up.railway.app"); } catch { threw = true; }
  ok("prod's API as staging's is refused", threw);

  console.log("\n§10 · Roll back's target is the commit prod served before this one");
  const SHIP = require("../server/admin/shipSources");
  const qq = (sql, args) => { let i = 0; return q(sql.replace(/\?/g, () => `$${++i}`), args); };
  await qq(`DELETE FROM deploy_history`, []);
  for (const s of [SHA_A, SHA_B, SHA_B]) await SHIP.noteBoot({ run: qq, sha: s });
  ok("two boots on one commit are one row", (await qq(`SELECT COUNT(*)::int AS n FROM deploy_history`, []))[0].n === 2);
  ok("on B, the previous is A", await SHIP.previousSha({ run: qq, query: qq, current: SHA_B }) === SHA_A);
  await SHIP.noteBoot({ run: qq, sha: SHA_A });
  ok("after rolling back to A, the previous is B (Roll back undoes the roll back)", await SHIP.previousSha({ run: qq, query: qq, current: SHA_A }) === SHA_B);
  await qq(`DELETE FROM deploy_history`, []);

  console.log("\n§11 · drift between prod and staging is caught, by name only (STAGE-2)");
  {
    const D = require("../scripts/ci/railway-drift");
    const SECRET = "sk_test_PLANTED_" + Math.random().toString(36).slice(2);
    const names = (...n) => n;
    const PROD_WEB = names("DATABASE_URL", "JWT_SECRET", "STRIPE_SECRET_KEY", "RESEND_API_KEY", "CORS_ORIGIN", "SENTRY_DSN", "GOOGLE_CLIENT_ID", "OPS_SHIP_TOKEN", "DATABASE_PUBLIC_URL");
    const PROD_WORKER = names("DATABASE_URL", "JWT_SECRET", "STRIPE_SECRET_KEY", "RESEND_API_KEY", "CORS_ORIGIN", "SENTRY_DSN");
    const STG_WEB = names("DATABASE_URL", "JWT_SECRET", "STRIPE_SECRET_KEY", "RESEND_API_KEY", "CORS_ORIGIN", "STEWARD_ENV", "STEWARD_PROCESS", "DATABASE_PUBLIC_URL");
    const STG_WORKER = names("DATABASE_URL", "JWT_SECRET", "STRIPE_SECRET_KEY", "RESEND_API_KEY", "CORS_ORIGIN", "STEWARD_ENV", "STEWARD_PROCESS");
    const envOf = (name, svcs) => ({
      name,
      serviceInstances: { edges: svcs.map(x => ({ node: { serviceId: x.id || name + x.n, serviceName: x.n, buildCommand: x.build ?? null, startCommand: x.start ?? null } })) },
      // The fake answers with a value on every variable, as if Railway leaked one: none may reach the output.
      variables: { edges: [...svcs.flatMap(x => x.vars.map(v => ({ node: { name: v, serviceId: x.id || name + x.n, value: SECRET } }))),
        { node: { name: "ORPHAN_SHARED", serviceId: null, value: SECRET } }] },
    });
    let world, healthEnv, seen = [];
    const fake = require("http").createServer((req, res) => {
      let body = ""; req.on("data", c => (body += c)).on("end", () => {
        res.setHeader("content-type", "application/json");
        if (req.url === "/health") return res.end(JSON.stringify({ product: "steward", env: healthEnv, note: SECRET }));
        seen.push(body);
        const tok = req.headers["project-access-token"];
        const which = tok === "tok-prod" ? "prod" : tok === "tok-staging" ? "staging" : null;
        if (!which) return res.end(JSON.stringify({ errors: [{ message: "Not Authorized" }] }));
        const q = JSON.parse(body).query;
        if (/projectToken/.test(q)) return res.end(JSON.stringify({ data: { projectToken: { projectId: "p1", environmentId: which } } }));
        return res.end(JSON.stringify({ data: { environment: world[which] } }));
      });
    });
    await new Promise(r => fake.listen(0, "127.0.0.1", r));
    const port = fake.address().port;
    const fresh = () => ({
      prod: envOf("production", [{ id: D.PROD_WEB_ID, n: "Steward", start: "node server.js", vars: [...PROD_WEB] }, { n: "steward-worker", start: "node worker.js", vars: [...PROD_WORKER] }]),
      staging: envOf("staging", [{ n: "web", start: "node server.js", vars: [...STG_WEB] }, { n: "worker", start: "node server.js", vars: [...STG_WORKER] }]),
    });
    const run = async (mutate, extra = {}) => {
      world = fresh(); healthEnv = "staging"; seen = [];
      if (mutate) mutate(world);
      const lines = [];
      const code = await D.main({ RAILWAY_API_URL: `http://127.0.0.1:${port}/graphql/v2`, RAILWAY_PROD_TOKEN: "tok-prod", RAILWAY_STAGING_TOKEN: "tok-staging",
        STAGING_API_URL: `http://127.0.0.1:${port}`, ...extra }, l => lines.push(String(l)));
      return { code, out: lines.join("\n"), seen: seen.join("\n") };
    };
    const dropVar = (w, svc, v) => { w.staging.variables.edges = w.staging.variables.edges.filter(e => !(e.node.serviceId === "staging" + svc && e.node.name === v)); };
    const outs = [];
    try {
      const clean = await run();
      outs.push(clean);
      ok("staging matching prod (less the allowlist), worker on node server.js + STEWARD_PROCESS: no drift", clean.code === 0 && /No drift/.test(clean.out), clean.out);
      const renamed = await run(w => { w.prod.serviceInstances.edges[0].node.serviceName = "Some new name"; w.prod.variables.edges.push({ node: { name: "NEW_ON_PROD", serviceId: D.PROD_WEB_ID } }); });
      outs.push(renamed);
      ok("prod's web is found by its id under any name, still compared, and called what Railway calls it now",
        renamed.code === 1 && /web \(prod Some new name ↔ staging web\): prod has NEW_ON_PROD, staging does not/.test(renamed.out) && !/no service/.test(renamed.out), renamed.out);
      const gone = await run(w => { const n = w.prod.serviceInstances.edges[0].node; n.serviceId = "another-service"; n.serviceName = "nonprofit-erp"; });
      outs.push(gone);
      ok("another service wearing the old name isn't prod's web: it says which id is missing", gone.code === 1 && /web .*prod has no service with the id 799fdd60-/.test(gone.out), gone.out);
      const noEnv = await run(w => { dropVar(w, "web", "STEWARD_ENV"); dropVar(w, "worker", "STEWARD_ENV"); });
      outs.push(noEnv);
      ok("STEWARD_ENV missing on staging fails, on web and worker", noEnv.code === 1 && /web .*staging must have STEWARD_ENV/.test(noEnv.out) && /worker .*staging must have STEWARD_ENV/.test(noEnv.out), noEnv.out);
      for (const v of ["DATABASE_URL", "CORS_ORIGIN", "RESEND_API_KEY"]) {
        const r = await run(w => dropVar(w, "worker", v)); outs.push(r);
        ok(`${v} missing on staging worker fails`, r.code === 1 && new RegExp(`worker .*${v}`).test(r.out), r.out);
      }
      const noPub = await run(w => dropVar(w, "web", "DATABASE_PUBLIC_URL")); outs.push(noPub);
      ok("DATABASE_PUBLIC_URL missing on staging web fails", noPub.code === 1 && /staging must have DATABASE_PUBLIC_URL/.test(noPub.out), noPub.out);
      const stray = await run(w => { w.staging.serviceInstances.edges[0].node.buildCommand = "npm run build"; }); outs.push(stray);
      ok("a stray build command on staging web fails, naming both sides", stray.code === 1 && /web .*build command differs: prod \(none\), staging "npm run build"/.test(stray.out), stray.out);
      const lost = await run(w => dropVar(w, "web", "STRIPE_SECRET_KEY")); outs.push(lost);
      ok("a name prod has and staging lacks fails (not in the allowlist)", lost.code === 1 && /prod has STRIPE_SECRET_KEY, staging does not/.test(lost.out), lost.out);
      ok("…and the allowlisted ones (SENTRY_DSN, GOOGLE_*, OPS_SHIP_TOKEN) don't", !/SENTRY_DSN|GOOGLE_CLIENT_ID|OPS_SHIP_TOKEN/.test(lost.out));
      const wstart = await run(w => { w.staging.variables.edges = w.staging.variables.edges.filter(e => !(e.node.serviceId === "stagingworker" && e.node.name === "STEWARD_PROCESS")); }); outs.push(wstart);
      ok("staging worker on node server.js WITHOUT STEWARD_PROCESS is a start-command drift", wstart.code === 1 && /worker .*start command differs/.test(wstart.out), wstart.out);
      // FLAKE-5: the real pair. Prod's web has no start command (Railway runs
      // `npm start`, package.json's `node server.js`); staging's says it outright.
      const emptyStart = await run(w => { w.prod.serviceInstances.edges[0].node.startCommand = null; }); outs.push(emptyStart);
      ok("prod web with no start command ≡ staging web's node server.js (npm start is package.json's start): no drift", emptyStart.code === 0 && /No drift/.test(emptyStart.out), emptyStart.out);
      const otherStart = await run(w => { w.prod.serviceInstances.edges[0].node.startCommand = null; w.staging.serviceInstances.edges[0].node.startCommand = "node scripts/other.js"; }); outs.push(otherStart);
      ok("…while a genuinely different command still flags (no start command vs node scripts/other.js)", otherStart.code === 1 && /web .*start command differs: prod \(none\), staging "node scripts\/other\.js"/.test(otherStart.out), otherStart.out);
      const twoReal = await run(w => { w.staging.serviceInstances.edges[0].node.startCommand = "node --max-old-space-size=512 server.js"; }); outs.push(twoReal);
      ok("…and so do two different explicit commands", twoReal.code === 1 && /web .*start command differs/.test(twoReal.out), twoReal.out);
      const saysProd = await run(() => { healthEnv = "production"; }); outs.push(saysProd);
      ok("staging web's /health saying production fails (STEWARD_ENV's value)", saysProd.code === 1 && /says env "production"/.test(saysProd.out), saysProd.out);
      const refused = await run(null, { RAILWAY_STAGING_TOKEN: "tok-wrong" }); outs.push(refused);
      ok("a token that can't read the settings stops with exit 2 and says so", refused.code === 2 && /COULD NOT READ/.test(refused.out), refused.out);
      ok("the planted secret value appears in NO output", outs.every(o => !o.out.includes(SECRET)), outs.map(o => o.code));
      ok("no query asks for a value or the values-returning variables(...) root field",
        outs.every(o => !/\bvalue\b/.test(o.seen) && !/variables\s*\(\s*(projectId|environmentId|serviceId)/.test(o.seen)));
      const allow = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts/ci/drift-allow.json"), "utf8"));
      ok("every allowlist entry carries a reason", allow.length > 0 && allow.every(e => e.name && String(e.reason || "").trim().length > 10));
      ok("the must-haves are never allowlisted", !allow.some(e => ["STEWARD_ENV", "DATABASE_URL", "CORS_ORIGIN", "RESEND_API_KEY", "DATABASE_PUBLIC_URL"].includes(e.name)));
    } finally { fake.close(); }
    const yml2 = fs.readFileSync(path.join(ROOT, ".github", "workflows", "ci.yml"), "utf8");
    const jd = jobIf(yml2, "drift");
    ok("ci.yml's drift job runs on push to main, through drift.yml, and no job needs it",
      jd && /github\.event_name == 'push'/.test(jd.cond) && /uses: \.\/\.github\/workflows\/drift\.yml/.test(jd.block) && !/needs:[^\n]*\bdrift\b/.test(yml2));
    const dy = fs.readFileSync(path.join(ROOT, ".github", "workflows", "drift.yml"), "utf8");
    ok("drift.yml runs nightly, reads prod with RAILWAY_TOKEN and staging with RAILWAY_STAGING_TOKEN, and doesn't swallow a failure",
      /schedule:/.test(dy) && /RAILWAY_PROD_TOKEN: \$\{\{ secrets\.RAILWAY_TOKEN \}\}/.test(dy) && /RAILWAY_STAGING_TOKEN: \$\{\{ secrets\.RAILWAY_STAGING_TOKEN \}\}/.test(dy) && !/continue-on-error/.test(dy));
  }

  console.log("\n§12 · deploy-staging names staging and builds the staging strip (STAGE-2)");
  {
    const y = fs.readFileSync(path.join(ROOT, ".github", "workflows", "ci.yml"), "utf8");
    const st = jobIf(y, "deploy-staging").block, pv = jobIf(y, "deploy-vercel").block, pr = jobIf(y, "deploy-railway").block;
    const ups = st.split("\n").filter(l => /^\s*railway up /.test(l));
    ok("both railway up lines in deploy-staging carry --environment staging", ups.length === 2 && ups.every(l => /--environment staging\b/.test(l)), ups);
    ok("staging's frontend is built with VITE_STEWARD_ENV=staging", /--build-env VITE_STEWARD_ENV=staging/.test(st));
    ok("prod's deploys never set VITE_STEWARD_ENV and never name an environment", !/VITE_STEWARD_ENV/.test(pv + pr) && !/--environment/.test(pr));
  }

  console.log("\n§13 · FIX-84: a walk removes the org it made, on staging only, and no other");
  {
    const WN = require("../server/core/walkMadeOrg");
    const W = "org_st1_walk", M = "org_st1_made", X = "org_st1_other", MADE_ORGS = [W, M, X];
    const drop = async () => { await q(`DELETE FROM staging_walk_orders WHERE org_id = $1`, [W]).catch(() => {});
      for (const o of MADE_ORGS) { for (const t of ["gifts", "donors", "users"]) await q(`DELETE FROM ${t} WHERE org_id = $1`, [o]).catch(() => {}); await q(`DELETE FROM orgs WHERE id = $1`, [o]).catch(() => {}); } };
    await drop();
    for (const [id, kind, archived] of [[W, "internal_test", false], [M, "internal_test", true], [X, "internal_test", true]])
      await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,org_kind,archived_at) VALUES ($1,$1,$2,1,'active','team',$3,${archived ? "NOW()" : "NULL"})`, [id, id.replace(/_/g, "-"), kind]);
    for (const o of [M, X]) {
      await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,'x','Made Admin','admin')`, ["u_" + o, o, `${o}@walk.staging.invalid`]);
      await q(`INSERT INTO donors (id,org_id,name,created_by,created_by_name) VALUES ($1,$2,'Made Person','system:test','Test')`, ["d_" + o, o]);
      await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,created_by,created_by_name) VALUES ($1,$2,$3,25,'2026-12-01','system:test','Test')`, ["g_" + o, o, "d_" + o]);
    }
    await q(`INSERT INTO staging_walk_orders (id,org_id,snapshot,created_by,made_org_id) VALUES ('swo_st1',$1,'{}'::jsonb,'system:test',$2)`, [W, M]);
    const left = async o => (await q(`SELECT (SELECT COUNT(*) FROM orgs WHERE id=$1)::int + (SELECT COUNT(*) FROM users WHERE org_id=$1)::int + (SELECT COUNT(*) FROM donors WHERE org_id=$1)::int + (SELECT COUNT(*) FROM gifts WHERE org_id=$1)::int AS n`, [o]))[0].n;
    const prod = await WN.removeMadeOrg({ id: "swo_st1" }, { env: {} });
    const prodNamed = await WN.removeMadeOrg({ id: "swo_st1" }, { env: { STEWARD_ENV: "production" } });
    ok("§13 off staging (unset, or production) it refuses, and the made org is all still there", prod.removed === false && prod.refused === "not staging" && prodNamed.removed === false && await left(M) === 4, [prod, prodNamed]);
    await q(`UPDATE orgs SET archived_at = NULL WHERE id = $1`, [M]);
    const live = await WN.removeMadeOrg({ id: "swo_st1" }, { env: { STEWARD_ENV: "staging" } });
    ok("§13 a made org that isn't archived is refused", live.removed === false && await left(M) === 4, live);
    await q(`UPDATE orgs SET archived_at = NOW() WHERE id = $1`, [M]);
    const lied = await WN.removeMadeOrg({ id: "swo_st1", made_org_id: X }, { env: { STEWARD_ENV: "staging" } });
    const stranger = await WN.removeMadeOrg({ id: "swo_nobody", made_org_id: X }, { env: { STEWARD_ENV: "staging" } });
    ok("§13 a made org named by the caller is never the one removed: only the run's own row says which", await left(X) === 4 && stranger.removed === false, [lied, stranger]);
    ok("§13 on staging the run's own archived made org goes, every row of it; the walk org and the other test org stay",
      lied.removed === true && await left(M) === 0 && await left(W) === 1 && await left(X) === 4, [lied, await left(M), await left(W), await left(X)]);
    await drop();
  }

  console.log("\n§14 · FIX-158: the server and the website move together, or not at all");
  {
    const files = [...fs.readdirSync(path.join(ROOT, ".github/workflows")).map(f => `.github/workflows/${f}`), ...["ci", "ops", "lib"].flatMap(d => fs.readdirSync(path.join(ROOT, "scripts", d)).map(f => `scripts/${d}/${f}`))].filter(f => /\.(yml|js|sh)$/.test(f));
    const asks = files.filter(f => /npx[^\n]*vercel|\bvercel@|\bvercel (deploy|promote|rollback)\b/.test(fs.readFileSync(path.join(ROOT, f), "utf8").split("\n").filter(l => !/^\s*(#|\/\/)/.test(l)).join("\n")));
    ok("only site-release.js asks Vercel for anything", asks.length === 1 && asks[0] === "scripts/ci/site-release.js", asks);
    const src = fs.readFileSync(path.join(ROOT, "scripts/ci/site-release.js"), "utf8"), deploys = src.match(/\["deploy",[^\n]*/g) || [];
    ok("…with one pinned version, and no production build that would show itself", /const CLI = "vercel@\d+\.\d+\.\d+";/.test(src) && deploys.length === 1 && /"--prod", "--skip-domain"/.test(deploys[0]) && !/"--token"/.test(src), deploys);
    await require("./lib/fix158Checks")(ok);
  }

  await reset();
  await closeDb();
  summary();
})().catch(async e => { console.error(e); try { await closeDb(); } catch { /* closing */ } process.exit(1); });
