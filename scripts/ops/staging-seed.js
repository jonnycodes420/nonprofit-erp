#!/usr/bin/env node
// STAGE-1 · REBUILD STAGING'S DATA. ONE COMMAND, THE SAME RESULT EVERY TIME.
//
// Staging never holds customer data. It holds three orgs of made-up people:
//   org_b72demo        the Harborlight demo, by scripts/ci/seed-demo.js (the one
//                      writer of that org). Muse walks it; its baselines are the
//                      seed's own (SHAPE and DRIFTED in seed-demo.js).
//   org_stagewalk      "Staging walk": twelve made-up people with a gift each,
//                      and the walk account (scripts/ci/staging-walk.js writes here
//                      after every merge, so Muse's org stays still). FIX-171: and a
//                      staff person and a volunteer coordinator (stagingWalkPeople.js),
//                      with the Walk Account's own password; the walk makes them too when
//                      they are missing, and runs its role checks as both. The fleet's
//                      messy files (tests/fleet/fixtures/messy/) are checked to read
//                      there without a question, so the walker can import and undo them
//   org_stagefixtures  "Real-shaped fixtures": the scrubbed real-shaped files
//                      (tests/fixtures/import/real-shaped/, every name made up)
//                      imported the way a person imports them
// Each org is torn down and rebuilt, so a second run gives the same rows.
// (org_creo, the boot-seed fixture, is made by every fresh database's boot.)
//
// Then THE SCAN: no person in any of them may carry a real name. A name is real
// when it is the founder's, on the mail block, a staff user's (demoRealPeople.js),
// a person in org_creo, a customer org's name (STAGING_REAL_NAMES, a comma list
// you may pass in the environment and never commit), or when any org other than
// these four exists on staging at all. A hit fails the run and names what it found.
//
// SAFETY: it writes only where /health says env "staging" (prodGuard --staging),
// and refuses prod by construction: prod's /health says "production".
// And only to that server's OWN database, not another of the same name (prodGuard.assertSameDatabase).
// That uses one of the 20 sign-ins an address may try in 15 minutes, and a server in TEST_MODE or with
// DISABLE_RATE_LIMIT keeps no count of them, so it is refused.
//
// Run it (no secret is copied anywhere; Railway injects the variables):
//   railway run --environment staging --service web -- node scripts/ops/staging-seed.js --staging
// The walk org has TWO accounts with the one STAGING_WALK_PASSWORD: walker@ (the fleet, Jarvis) and
// ci-walker@ (CI's staging-walk job). The API's rate limit is per user, so each keeps its own allowance
// (main-fix, 30 Nov: the shared account ran out mid-walk three times). Add only the CI account, without
// rebuilding anything:
//   railway run --environment staging --service web -- node scripts/ops/staging-seed.js --staging --ci-walker-only
// FIX-68 item 8: the walk org is dressed as a made-up nonprofit (stagingWalkOrg.js: name, logo, colors, photos). To dress
// the one already on staging, and give its pages titled with a run's code a readable title, without rebuilding anything:
//   railway run --environment staging --service web -- node scripts/ops/staging-seed.js --staging --dress-walk-only
// ORDER-5 item 6: every run makes the founder's super-admin (FOUNDER_EMAIL) in org_steward_internal, with no
// password anybody knows. Jonathan sets it once, from a one-time link printed to his own terminal only:
//   railway run --environment staging --service web -- node scripts/ops/staging-seed.js --staging --founder-only --founder-link
// Re-seed the demo and nothing else (org_stagewalk, its Stripe test account and its gifts are left alone):
//   railway run --environment staging --service web -- node scripts/ops/staging-seed.js --staging --demo-only
// Put back what the staging walk needs in org_stagewalk (stagingWalkNeeds.js), without rebuilding anything:
//   railway run --environment staging --service web -- node scripts/ops/staging-seed.js --staging --walk-needs-only
// FIX-110: two open "Same gift?" questions from another tool, for the fleet to answer. Run it again once they are answered:
//   railway run --environment staging --service web -- node scripts/ops/staging-seed.js --staging --open-questions-only
// FIX-206: an add to a journey that stopped partway, for the fleet to read and undo. Run it again once it is undone:
//   railway run --environment staging --service web -- node scripts/ops/staging-seed.js --staging --stopped-add-only
// FIX-201: an email that stopped partway, for the fleet to read. Run it again once it is sent or ended:
//   railway run --environment staging --service web -- node scripts/ops/staging-seed.js --staging --stopped-campaign-only
// FIX-92: the walker's look-only seat in Harborlight (stagingWalkerSeat.js) is made by every run. To add it and nothing else:
//   railway run --environment staging --service web -- node scripts/ops/staging-seed.js --staging --walker-seat-only
// Locally, against a scratch server booted with STEWARD_ENV=staging:
//   BASE=http://localhost:5601 DATABASE_URL=… STAGING_WALK_PASSWORD=… node scripts/ops/staging-seed.js --staging
"use strict";
const path = require("path");
const fs = require("fs");
const { spawnSync } = require("child_process");
const { Client } = require("pg");
const bcrypt = require("bcryptjs");
const guard = require("../lib/prodGuard");
const { findRealPeople } = require("../lib/demoRealPeople");

const ROOT = path.join(__dirname, "..", "..");
const DEMO = "org_b72demo", WALK = "org_stagewalk", FIX = "org_stagefixtures", CREO = "org_creo";
// seed-demo.js also makes two small demo orgs of made-up people (onboarding and privacy mode).
// ORDER-5 item 6: and Steward's own internal org, which holds only the founder's super-admin (stagingFounder.js).
const FOUNDER = require("./stagingFounder");
const KNOWN_ORGS = new Set([DEMO, WALK, FIX, CREO, "org_riverbend_demo", "org_meadowbrook_demo", FOUNDER.INTERNAL_ORG]);
const WALK_EMAIL = "walker@walk.staging.invalid";
const { dressWalkOrg, tidyWalkTitles, IDENTITY } = require("./stagingWalkOrg");
const CI_WALK_EMAIL = "ci-walker@walk.staging.invalid";   // CI's staging-walk signs in as this one (.github/workflows/ci.yml)
const PEOPLE = require("./stagingWalkPeople");   // FIX-171: the staff person and the volunteer coordinator
const MESSY = path.join(ROOT, "tests", "fleet", "fixtures", "messy");
const FIX_EMAIL = "fixtures@walk.staging.invalid";
const FX = path.join(ROOT, "tests", "fixtures", "import", "real-shaped");
const FIXTURE_FILES = ["jp-gift-history-287.xlsx", "jp-dinner-gifts-106.xlsx", "jp-contacts-656.xlsx"];
// The dinner file asks which event it was; the answers tests/real-shaped.test.js gives.
const FIXTURE_ANSWERS = { "jp-dinner-gifts-106.xlsx": { eventName: "Finding Joy Dinner", eventDate: "2026-10-22", useEventDate: false, pledgeDue: "event" } };
// Twelve made-up people for the walk org. Invented here; .invalid never delivers.
const WALK_PEOPLE = ["Marisol Vantreese", "Odell Brightwater", "Pernille Ashcombe", "Tobiah Quenneville", "Wrenna Halloway", "Caspian Delacroix-Moor",
  "Ines Fairweather", "Laszlo Underhill", "Philippa Rookwood", "Desmond Okonkwo-Lisle", "Hester Valdane", "Rufus Tallgrass"];

const norm = s => String(s == null ? "" : s).trim().replace(/\s+/g, " ").toLowerCase();

// org_creo on a fresh database is the boot seed's fiction (scripts/seed/boot-fixture.js): "Margaret
// Chen" is in it on purpose, and in the demo too, as the landing page's example. So a
// name the boot seed itself writes is fiction. An org_creo person the boot seed did NOT
// write is real CREO data that reached staging: it is a hit, and so is anyone with its name.
function bootSeedFiction() {
  const src = fs.readFileSync(path.join(ROOT, "scripts", "seed", "boot-fixture.js"), "utf8");
  return new Set([...src.matchAll(/"([^"\n]{1,80})"/g)].map(m => norm(m[1])));
}

// The scan, pure so the test can hold it: every staging person against the real lists.
function scanNames(people, { creoNames = [], customerNames = [], strayOrgs = [], fiction = new Set() } = {}) {
  const realCreo = creoNames.filter(n => norm(n).includes(" ") && !fiction.has(norm(n)));
  const creo = new Set(realCreo.map(norm));
  const cust = customerNames.map(norm).filter(Boolean);
  const hits = realCreo.map(name => ({ org_id: CREO, name, reason: "a person in org_creo the boot seed did not write (real CREO data on staging)" }));
  for (const p of people) {
    const n = norm(p.name);
    if (!n) continue;
    if (creo.has(n)) hits.push({ ...p, reason: "the same name as a person in org_creo" });
    else if (cust.some(c => n === c || (c.length > 5 && n.includes(c)))) hits.push({ ...p, reason: "a customer org's name" });
  }
  for (const o of strayOrgs) hits.push({ org: o.id, name: o.name, reason: "an org staging should not have (only the demo, walk, fixtures and org_creo belong)" });
  return hits;
}

async function main() {
  const argv = process.argv;
  if (!argv.includes(guard.STAGING_FLAG)) { console.error(`REFUSED: pass ${guard.STAGING_FLAG}. This script writes, and only to staging.`); process.exit(1); }
  const env = process.env;
  if (!env.BASE && env.RAILWAY_PUBLIC_DOMAIN) env.BASE = `https://${env.RAILWAY_PUBLIC_DOMAIN}`;
  const DB = env.DATABASE_PUBLIC_URL || env.DATABASE_URL;
  const PASSWORD = env.STAGING_WALK_PASSWORD || "";
  if (!DB) { console.error("REFUSED: DATABASE_URL (or DATABASE_PUBLIC_URL) is not set."); process.exit(1); }
  if (PASSWORD.length < 12) { console.error("REFUSED: STAGING_WALK_PASSWORD must be set (12 characters or more) on staging's web service."); process.exit(1); }

  const BASE = guard.writerBase("http://localhost:5601");
  const health = guard.assertServerIdentity(BASE);
  if (health.env !== "staging") { console.error(`REFUSED: ${BASE}/health says env "${health.env}". Only staging is rebuilt.`); process.exit(1); }
  const client = new Client({ connectionString: DB, ssl: /localhost|127\.0\.0\.1/.test(DB) ? false : { rejectUnauthorized: false } });
  await client.connect();
  // Before any write, whichever flag was given: this is that server's own database, not one with the same name.
  const q = (sql, p = []) => client.query(sql, p).then(r => r.rows);
  const [{ current_database: dbName }] = await q("SELECT current_database()");
  if (dbName !== health.database) { console.error(`REFUSED: ${BASE} serves database "${health.database}" but this connection is to "${dbName}".`); process.exit(1); }
  await guard.assertSameDatabase(BASE, q);
  // CI's own walk account in the walk org: the same password, its own rate-limit allowance. Idempotent.
  const ensureCiWalker = async q => {
    await q(`DELETE FROM users WHERE lower(email) = lower($1) AND org_id <> $2`, [CI_WALK_EMAIL, WALK]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'CI Walk Account','admin')
             ON CONFLICT (id) DO UPDATE SET org_id=EXCLUDED.org_id, email=EXCLUDED.email, password_hash=EXCLUDED.password_hash, role='admin', deactivated_at=NULL`,
      ["u_" + WALK + "_ci", WALK, CI_WALK_EMAIL, bcrypt.hashSync(PASSWORD, 10)]);
  };
  // ORDER-5 item 6: the founder's super-admin, and (only when asked, only to a person's own terminal) the link.
  const founder = async qq => {
    const f = await FOUNDER.ensureFounder(qq, env.FOUNDER_EMAIL);
    if (!f.ok) { console.error(`[staging] founder account: ${f.why}`); return f; }
    console.log(`[staging] ${FOUNDER.INTERNAL_ORG}: the founder's super-admin is ${f.made ? "made, with no password yet" : "in place (its password kept)"}.`);
    if (argv.includes("--founder-link")) {
      if (!FOUNDER.mayPrint()) console.error("[staging] the founder's link is printed only to a person's own terminal (not CI, not a pipe); none was made.");
      else console.log(`\n  Set the founder's staging password (one use, 24 hours):\n  ${await FOUNDER.issueLink(qq, require("../../server/shared/publicUrl").publicAppUrl())}\n`);
    }
    return f;
  };
  if (argv.includes("--founder-only")) {
    const qq = (sql, p = []) => client.query(sql, p).then(r => r.rows);
    const f = await founder(qq);
    await client.end();
    process.exit(f.ok ? 0 : 1);
  }
  if (argv.includes("--ci-walker-only")) {
    const qq = (sql, p = []) => client.query(sql, p).then(r => r.rows);
    if (!(await qq(`SELECT 1 FROM orgs WHERE id=$1`, [WALK])).length) { console.error(`REFUSED: ${WALK} does not exist; run the whole seed first.`); process.exit(1); }
    await ensureCiWalker(qq);
    await client.end();
    console.log(`[staging] ${WALK}: the CI walk account ${CI_WALK_EMAIL} is in place (nothing else changed).`);
    return;
  }
  const seat = async () => { const r = await require("./stagingWalkerSeat").seatWalker(q); console[r.ok ? "log" : "error"](`[staging] ${DEMO}: ${r.sentence}`); return r.ok; };
  if (argv.includes("--walker-seat-only")) {   // FIX-92 item 1
    const ok = await seat();
    await client.end();
    process.exit(ok ? 0 : 1);
  }
  if (argv.includes("--dress-walk-only")) {
    if (!(await q(`SELECT 1 FROM orgs WHERE id=$1`, [WALK])).length) { console.error(`REFUSED: ${WALK} does not exist; run the whole seed first.`); process.exit(1); }
    await q("BEGIN");
    const d = await dressWalkOrg(q, WALK), tidied = await tidyWalkTitles(q, WALK);
    await q("COMMIT");
    await client.end();
    for (const t of tidied) console.log(`  ${t.table} ${t.id}: "${t.from}" is now "${t.to}"`);
    console.log(`[staging] ${WALK} is dressed as ${d.name}: logo, four colors, ${d.photos} photos; ${tidied.length} test titles made readable (nothing else changed).`);
    return;
  }
  if (argv.includes("--qbo-only")) {   // QBO-2 item 1: switch QuickBooks on for the walk org and map it; nothing else changes
    const call = async (method, p, token, body) => {
      const res = await fetch(BASE + p, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, body: await res.json().catch(() => null) };
    };
    const login = await call("POST", "/auth/login", null, { email: CI_WALK_EMAIL, password: PASSWORD });
    const out = login.status === 200 ? await require("./staging-qbo").seedQbo({ q, api: call, token: login.body.token, org: WALK }) : { ok: false, sentence: `could not sign in (${login.status})` };
    await client.end();
    console.log(`[staging] ${WALK}: ${out.sentence}`);
    process.exit(out.ok ? 0 : 1);
  }
  const NEEDS = require("./stagingWalkNeeds");
  const onlyQuestions = argv.includes("--open-questions-only");
  const onlyStopped = argv.includes("--stopped-add-only");
  if (argv.includes("--stopped-campaign-only")) {
    const made = await require("./stagingStoppedCampaign").stoppedCampaign({ q, org: WALK });
    await client.end();
    console.log(`[staging] ${WALK}: ${made.sentence}`);
    process.exit(made.ok ? 0 : 1);
  }
  if (onlyQuestions || onlyStopped || argv.includes("--walk-needs-only")) {
    const call = async (method, p, token, body) => {
      const res = await fetch(BASE + p, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, body: await res.json().catch(() => null) };
    };
    const login = await call("POST", "/auth/login", null, { email: CI_WALK_EMAIL, password: PASSWORD });
    const signedIn = login.status === 200, give = { q, api: call, token: signedIn && login.body.token, org: WALK };
    const out = !signedIn ? { ok: false, lines: [`could not sign in (${login.status})`] } : onlyQuestions || onlyStopped ? { ok: true, lines: [] } : await NEEDS.walkNeeds({ ...give, kept: await NEEDS.keepStripe(q, WALK) });
    if (signedIn && !onlyQuestions) { const add = await require("./stagingStoppedAdd").stoppedAdd(give); out.lines.push(add.sentence); out.ok = out.ok && add.ok; }
    if (signedIn && !onlyStopped) { const asked = await NEEDS.openQuestions(give); out.lines.push(asked.sentence); out.ok = out.ok && asked.ok; }
    await client.end();
    for (const l of out.lines) console.log(`[staging] ${WALK}: ${l}`);
    process.exit(out.ok ? 0 : 1);
  }
  const demoOnly = argv.includes("--demo-only");
  console.log(`[staging] ${BASE} is staging, database "${dbName}". ${demoOnly ? "Re-seeding the demo only" : "Rebuilding"}.\n`);

  // 1. the demo, by its one writer
  const r = spawnSync(process.execPath, [path.join(ROOT, "scripts", "ci", "seed-demo.js"), guard.STAGING_FLAG],
    { stdio: "inherit", env: { ...env, BASE, DATABASE_URL: DB } });
  if (r.status !== 0) { console.error("[staging] the demo seed failed; stopping."); process.exit(1); }

  if (demoOnly) {
    await seat();   // the demo was torn down, and the seat with it
    await client.end();
    console.log(`[staging] the demo is re-seeded. ${WALK} and ${FIX} were not touched.`);
    return;
  }

  const { teardownOrg } = require("../ci/seed-demo");
  const api = async (method, p, token, body) => {
    const res = await fetch(BASE + p, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch { /* none */ }
    return { status: res.status, body: j };
  };
  // HUB-1: each seeded org's Home opens on one of Steward's 4K landscapes (server/shared/landscapes.js), never a stray photo.
  // The walk org's is "wheat-field-low-sun" by Dean Vallance; the fixtures org's "golden-rolling-hills" by Spencer DeMera.
  const freshOrg = async (id, name, email, userName, landscape) => {
    await q(`DELETE FROM users WHERE lower(email) = lower($1) AND org_id <> $2`, [email, id]);
    // FIX-171: a seat one of its people holds in another org points at them, and would stop the teardown. The walk makes it again.
    await q(`DELETE FROM org_memberships WHERE user_id IN (SELECT id FROM users WHERE org_id = $1)`, [id]);
    if ((await q(`SELECT 1 FROM orgs WHERE id=$1`, [id])).length) await teardownOrg(q, id);
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,emails_enabled)
             VALUES ($1,$2,$3,1,'active','team','America/New_York',NOW(),false)`, [id, name, id.replace(/_/g, "-")]);
    await q(`UPDATE orgs SET home_photo=$2 WHERE id=$1`, [id, "landscape:" + landscape]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,$5,'admin')`, ["u_" + id, id, email, bcrypt.hashSync(PASSWORD, 10), userName]);
    const login = await api("POST", "/auth/login", null, { email, password: PASSWORD });
    if (login.status !== 200) throw new Error(`could not sign in to ${id} (${login.status})`);
    return login.body.token;
  };

  // 2. the walk org: people through the app's own routes, each gift through recordGift
  const qbo = require("./staging-qbo"), signedIn = await qbo.keep(q, WALK);   // QBO-2: one sign-in to Intuit's sandbox outlives a rebuild
  const stripeId = await NEEDS.keepStripe(q, WALK);   // the walk's card payments outlive a rebuild too
  const wt = await freshOrg(WALK, IDENTITY.name, WALK_EMAIL, "Walk Account", "wheat-field-low-sun");
  await qbo.putBack(q, signedIn);
  await ensureCiWalker(q);
  const dressed = await dressWalkOrg(q, WALK);
  console.log(`[staging] ${WALK}: dressed as ${dressed.name}, ${dressed.photos} photos in its library`);
  // ORG-1: its background work is on by the org's own setting (the super admin's switch), not by its id in app code
  await q(`UPDATE orgs SET run_background_work = true WHERE id = $1`, [WALK]);
  // THREAD-4: Kind Fixture, so no morning email goes from it (morningToday.neverSends); "Send me a test" still goes, to the walker
  await q(`UPDATE orgs SET org_kind = 'fixture' WHERE id = $1`, [WALK]);
  for (const [i, name] of WALK_PEOPLE.entries()) {
    const d = await api("POST", "/donors", wt, { name, email: `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@walk.staging.invalid` });
    const id = d.body && (d.body.id || (d.body.donor && d.body.donor.id));
    if (!id) throw new Error(`the walk org's person ${name} was not made (${d.status})`);
    const g = await api("POST", `/donors/${id}/gifts`, wt, { amount: 50 + i * 25, date: `2026-0${1 + (i % 9)}-15`, type: "one-time", payment_method: "check" });
    if (g.status !== 200 && g.status !== 201) throw new Error(`a gift for ${name} was not recorded (${g.status})`);
  }
  const needs = await NEEDS.walkNeeds({ q, api, token: wt, org: WALK, kept: stripeId, rebuilt: true });
  for (const l of needs.lines) console.log(`[staging] ${WALK}: ${l}`);
  console.log(`[staging] ${WALK}: ${(await NEEDS.openQuestions({ q, api, token: wt, org: WALK })).sentence}`);
  console.log(`[staging] ${WALK}: ${(await require("./stagingStoppedAdd").stoppedAdd({ q, api, token: wt, org: WALK })).sentence}`);
  console.log(`[staging] ${WALK}: ${(await require("./stagingStoppedCampaign").stoppedCampaign({ q, org: WALK })).sentence}`);
  // NAV-2: the walk org keeps all four entries that start off a new org's rail, so the fleet walks what it walked
  await require("../../server/org/navTurnOn").turnOn(q, WALK, require("../../server/org/navTurnOn").NAV2_OFF);
  console.log(`[staging] ${WALK}: ${WALK_PEOPLE.length} people, one gift each, and the walk accounts ${WALK_EMAIL} and ${CI_WALK_EMAIL}`);

  console.log(`[staging] ${WALK}: ${(await qbo.seedQbo({ q, api, token: wt, org: WALK })).sentence}`);

  // 2b. FIX-171: what the walk also makes for itself after every merge, made now so a rebuilt staging is whole at once
  const practice = await NEEDS.practiceCampaign({ api, token: wt });
  const staffPerson = await PEOPLE.ensurePerson({ api, token: wt, password: PASSWORD, who: PEOPLE.STAFF });
  const coordinator = await PEOPLE.ensurePerson({ api, token: wt, password: PASSWORD, who: PEOPLE.COORDINATOR });
  const people171 = [practice, staffPerson, coordinator, await PEOPLE.practiceVolunteer({ api, token: wt }), await PEOPLE.longIdle({ api, token: wt })];
  for (const x of people171) console[x.ok ? "log" : "error"](`[staging] ${WALK}: ${x.ok ? x.sentence : x.why}`);

  // 2c. GATE-1 item 7: the fleet's messy files read in the walk org without a question (nothing is written)
  for (const file of fs.readdirSync(MESSY).filter(f => f.endsWith(".csv")).sort()) {
    const grid = require("../ci/staging-walk").csvGrid(fs.readFileSync(path.join(MESSY, file), "utf8"));
    const u = await api("POST", "/sheet-import/understand", wt, { fileName: file, sheets: [{ name: file.replace(/\.csv$/, ""), grid }] });
    console.log(`[staging] ${WALK}: tests/fleet/fixtures/messy/${file} ${u.status === 200 && u.body.ready === true ? "reads without a question" : `asks first (${u.status} ${JSON.stringify((u.body && u.body.questions) || u.body).slice(0, 120)})`}`);
  }

  // 3. the real-shaped fixtures, imported the way a person imports them
  const XLSX = require(path.join(ROOT, "client", "node_modules", "xlsx"));
  const R = await import(path.join(ROOT, "shared", "sheetRead.js"));
  const ft = await freshOrg(FIX, "Real-shaped fixtures (made-up names)", FIX_EMAIL, "Fixture Account", "golden-rolling-hills");
  for (const file of FIXTURE_FILES) {
    const sheets = R.gridsFromWorkbook(XLSX.read(fs.readFileSync(path.join(FX, file)), { type: "buffer", cellDates: true }), XLSX);
    const body = { fileName: file, sheets, ...(FIXTURE_ANSWERS[file] ? { answers: FIXTURE_ANSWERS[file] } : {}) };
    const u = await api("POST", "/sheet-import/understand", ft, body);
    if (!u.body || u.body.ready !== true) throw new Error(`${file}: the preview is not ready (${JSON.stringify((u.body && u.body.questions) || u.body).slice(0, 200)})`);
    const start = await api("POST", "/sheet-import/commit", ft, { ...body, background: true });
    if (start.status !== 202) throw new Error(`${file} did not start (${start.status} ${JSON.stringify(start.body).slice(0, 200)})`);
    let end = null;
    for (let t = 0; t < 400 && !end; t++) {
      const j = await api("GET", `/sheet-import/jobs/${encodeURIComponent(start.body.importId)}`, ft);
      if (j.status === 200 && j.body.status !== "running") end = j.body;
      else await new Promise(res => setTimeout(res, 500));
    }
    if (!end || end.status !== "done") throw new Error(`${file} did not finish (${JSON.stringify(end).slice(0, 200)})`);
    console.log(`[staging] ${FIX}: ${file} imported`);
  }

  await seat();   // FIX-92: both orgs are new, so the seat is too
  // FIX-171 item 5: and the two seats in the fixtures org, for the fleet to switch to
  const seats = await PEOPLE.secondSeats({ api, password: PASSWORD, coordinator: coordinator.ok ? coordinator : null });
  for (const l of [...seats.lines, ...seats.trouble.map(t => `${t.name} wasn't made: ${t.why}`)]) console.log(`[staging] ${FIX}: ${l}`);

  // 3b. ORDER-5 item 6: the founder's super-admin in Steward's internal org (a missing FOUNDER_EMAIL is said, not fatal)
  await founder(q);

  // 4. the scan
  const people = await q(`SELECT org_id, id, name FROM donors WHERE org_id = ANY($1) AND deleted_at IS NULL`, [[DEMO, WALK, FIX]]);
  const creoNames = (await q(`SELECT name FROM donors WHERE org_id=$1`, [CREO])).map(x => x.name);
  const strayOrgs = (await q(`SELECT id, name FROM orgs`)).filter(o => !KNOWN_ORGS.has(o.id));
  const customerNames = String(env.STAGING_REAL_NAMES || "").split(",").map(s => s.trim()).filter(Boolean);
  const hits = scanNames(people, { creoNames, customerNames, strayOrgs, fiction: bootSeedFiction() });
  for (const org of [DEMO, WALK, FIX]) {
    const seeded = org === DEMO ? require("../ci/seed-demo").SEEDED_USER_EMAILS : org === WALK ? [WALK_EMAIL, CI_WALK_EMAIL, ...PEOPLE.addressesOf(PEOPLE.STAFF), ...PEOPLE.addressesOf(PEOPLE.COORDINATOR)] : [FIX_EMAIL];
    for (const h of await findRealPeople(q, org, { seededUserEmails: seeded })) hits.push({ org_id: org, name: h.name, reason: h.reason });
  }

  // 4b. SALES-1: a made-up sales CRM for /ops → Sales (staging only; sales-staging-seed.js)
  const sales = await require("./sales-staging-seed").seedSales(q, Date.now(), { payingStewardOrgId: WALK });
  console.log(`[staging] sales CRM: ${sales.orgs} organizations, ${sales.contacts} contacts, ${sales.deals} deals, ${sales.partners} partners, ${sales.emails} fixture emails (made-up)`);

  // 5. the baselines Muse walks against
  const count = async (sql, org) => (await q(sql, [org]))[0].n;
  const base = {};
  for (const org of [DEMO, WALK, FIX]) {
    base[org] = { people: await count(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1 AND deleted_at IS NULL AND COALESCE(is_sample,false)=false`, org),
      gifts: await count(`SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1 AND amount > 0`, org) };
  }
  await client.end();
  console.log(`\n[staging] baselines: ${Object.entries(base).map(([o, b]) => `${o} ${b.people} people, ${b.gifts} gifts`).join(" · ")}`);
  if (hits.length) {
    console.error(`\n[staging] FAILED THE SCAN: ${hits.length} real name(s) or stray org(s) on staging:`);
    for (const h of hits.slice(0, 20)) console.error(`  ${h.org_id || h.org || "?"} · ${h.name} · ${h.reason}`);
    process.exit(1);
  }
  if (!needs.ok || people171.some(x => !x.ok)) { console.error(`\n[staging] ${WALK} is missing something the staging walk needs (above), so the walk will fail.`); process.exit(1); }
  console.log("[staging] the scan found no real name and no stray org. Staging is rebuilt.");
}

if (require.main === module) main().catch(e => { console.error(`[staging] ${e.message}`); process.exit(1); });
module.exports = { scanNames, bootSeedFiction, WALK_PEOPLE, KNOWN_ORGS, WALK_EMAIL, CI_WALK_EMAIL, FIXTURE_FILES };
