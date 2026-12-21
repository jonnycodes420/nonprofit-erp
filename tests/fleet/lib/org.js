// tests/fleet/lib/org.js · GUARD-1 item 3. The shared fixture for tests/fleet/*.test.js.
//
// Every fleet file seeds an org of its OWN (org_fleet_<id>), never the demo (org_b72demo) and never the boot fixture
// (org_creo). freshOrg wipes that org's rows and makes it again with one admin, so a file can be run twice in a row.
// The runner (tests/fleet.test.js) reads only the .js files directly in tests/fleet/, so this folder is not run.
"use strict";
const bcrypt = require("bcryptjs");
const { api, q, login, ok, summary, closeDb } = require("../../helpers");

const PASSWORD = "loadtest1234";
const FORBIDDEN = new Set(["org_b72demo", "org_creo"]);
let TABLES = null;

async function freshOrg(id, name, { slug, timezone = "America/New_York", sql = null } = {}) {
  if (FORBIDDEN.has(id) || !/^org_fleet_/.test(id)) throw new Error(`a fleet file seeds its own org_fleet_* org, not ${id}`);
  if (!TABLES) TABLES = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 5; pass++) {
    for (const t of TABLES) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [id]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [id]).then(() => true).catch(() => false)) break;
  }
  // FIX-75 item 3: drafts are signed by the Brand kit's signer; a fleet org has one, as a set-up org does.
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,receipt_signature_name,receipt_signature_title) VALUES ($1,$2,$3,1,'active','team',$4,'Fenna Fleetwood','Director')`,
    [id, name, slug || id.replace(/_/g, "-"), timezone]);
  if (sql) await q(sql, [id]);
  const email = `${id}@fleet.test`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Fenna Fleetwood','admin')`, ["u_" + id, id, email, bcrypt.hashSync(PASSWORD, 4)]);
  return login(email, PASSWORD);
}

// A made-up person, by the API (the one person record).
async function person(tok, name, extra = {}) {
  const r = await api("POST", "/donors", tok, { name, email: `${name.split(" ")[0].toLowerCase()}.${name.split(" ").slice(-1)[0].toLowerCase()}@fleet.invalid`, ...extra });
  const id = r.body && (r.body.id || (r.body.donor && r.body.donor.id));
  if (!id) throw new Error("person not made: " + JSON.stringify(r.body).slice(0, 200));
  return id;
}

// A gift through the one gift path (POST /donors/:id/gifts → recordGift). Returns the gift id.
async function give(tok, donorId, body) {
  const r = await require("../../lib/typedGift").typedGift(api, tok, donorId, { type: "one-time", ...body });
  const g = r.body && (r.body.gift || r.body);
  if (!g || !g.id) throw new Error("gift not recorded: " + JSON.stringify(r.body).slice(0, 200));
  return g.id;
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const cents = v => Math.round(Number(v || 0) * 100);

// Runs a fleet file's steps, then prints the runner's "N passed, M failed" line. A throw is one failure, named.
function run(main) {
  main().catch(e => ok("the steps ran to the end (threw: " + String(e && e.stack || e).slice(0, 300) + ")", false))
    .then(async () => { await closeDb().catch(() => {}); summary(); });
}

module.exports = { freshOrg, person, give, wait, cents, run, PASSWORD };
