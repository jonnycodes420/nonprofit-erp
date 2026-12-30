#!/usr/bin/env node
// scripts/ops/staging-donor-links.js · FIX-274. TEST LINKS FOR MADE-UP DONORS, ON STAGING AND NOWHERE ELSE.
//
// Testers on staging never send email, so they had no way into a made-up donor's own pages. This leaves one-use sign-in links
// for made-up donors of org_stagewalk in a "Test links" note on each person's timeline. The tester opens them from there.
//   who     up to ten made-up donors with a monthly gift that is running, late or paused; `--person <id>` adds one more
//   what    five links to the donor portal and five to Your page each, one use each, good for 7 days
//   again   a second run ends the unused links of the run before and replaces each note
//   --late-plan   makes one Past due monthly gift first, in Stripe's TEST mode, when there is none (stagingLatePlan.js)
// It never prints a link, sends nothing, changes no setting, and never makes a card link.
//
// IT REFUSES ANYTHING THAT ISN'T STAGING, before it writes one row, and no flag or variable turns a check off. The app never
// loads this file: tests/staging-donor-links.test.js looks, and runs it against a server that says production.
//
// Run (from a fresh checkout at the commit staging serves, linked to Railway):
//   railway run --environment staging --service web -- node scripts/ops/staging-donor-links.js --staging
"use strict";
const crypto = require("crypto");
const { Client } = require("pg");
const guard = require("../lib/prodGuard");
const { newId } = require("../../server/shared/newId");
const { liveKeyProblems, isStaging } = require("../../server/shared/stagingEnv");
const { LIVE } = require("../../shared/numbers/money");
const { orgToday } = require("../../shared/numbers/orgTime");

const ORG = "org_stagewalk", APP = "https://staging.stewardapp.dev";
const EACH = 5, DAYS = 7, MOST = 10;
const BY = { id: "system:staging-donor-links", name: "Staging test links" };
const TITLE = "Test links for this made-up donor";
const noteId = personId => "i_testlinks_" + personId;
// `.invalid` can never be anybody's address. One @, no spaces, and that ending exactly.
const madeUp = email => /^[^\s@]+@(?:[a-z0-9-]+\.)*[a-z0-9-]+\.invalid$/i.test(String(email || ""));

class Refused extends Error {}
const refuse = why => { throw new Refused(why); };
const sha256 = s => crypto.createHash("sha256").update(s).digest("hex");

function readFlags(argv) {
  const f = { staging: false, late: false, person: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === guard.CONFIRM_FLAG) refuse(`${guard.CONFIRM_FLAG} is never taken here. This makes test links on staging only.`);
    else if (a === guard.STAGING_FLAG) f.staging = true;
    else if (a === "--late-plan") f.late = true;
    else if (a === "--person" && argv[i + 1] && !argv[i + 1].startsWith("--")) f.person = argv[++i];
    else refuse(a === "--person" ? "--person needs a person's id after it." : `"${a}" isn't a flag this takes.`);
  }
  if (!f.staging) refuse(`pass ${guard.STAGING_FLAG}. This makes test links on staging only.`);
  return f;
}

// The settings in hand, before anything is asked of anybody.
function checkSettings(env) {
  if (!isStaging(env)) refuse("the settings in hand aren't staging's (STEWARD_ENV doesn't say staging).");
  const live = liveKeyProblems(env);
  if (live.length) refuse(`${live.join(", ")} holds a live Stripe key. Staging has test keys only.`);
  if (!/^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY || "")) refuse("STRIPE_SECRET_KEY isn't a Stripe test key.");
}
const HERE = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const isHere = base => { try { return HERE.has(new URL(base).hostname); } catch { return false; } };
// The host the driver will really dial: it reads the whole address, `?host=` too, so no search of the text can be fooled.
const databaseIsHere = url => { try { return HERE.has(String(new Client({ connectionString: url }).host).toLowerCase()); } catch { return false; } };
// A server on this machine can't speak for a database that isn't, nor the other way round. Only https leaves this machine.
function checkPlace(base, url) {
  if (!isHere(base) && !/^https:\/\//i.test(base)) refuse("the server's address isn't https.");
  if (isHere(base) !== databaseIsHere(url)) refuse(isHere(base) ? "the server is on this machine and the database isn't." : "the database is on this machine and the server isn't.");
}
function checkServer(env, url) {
  if (!env.BASE && env.RAILWAY_PUBLIC_DOMAIN) env.BASE = `https://${env.RAILWAY_PUBLIC_DOMAIN}`;
  checkPlace(env.BASE || "http://localhost:5601", url);
  const base = guard.writerBase("http://localhost:5601");
  const health = guard.assertServerIdentity(base);
  if (health.env !== "staging") refuse(`the server at ${base} says it is "${health.env}", not staging.`);
  return base;
}
// Unset, the address falls back to the customers' own, so it is held to exactly what it must be.
function checkAddress(base) {
  const app = require("../../server/shared/publicUrl").publicAppUrl();
  const ok = guard.isLoopback(base) ? /^http:\/\/localhost(:\d+)?$/.test(app) : app === APP;
  if (!ok) refuse(`the links would point at ${app}, not at staging.`);
  return app;
}
async function checkOrg(q) {
  const [org] = await q("SELECT id, org_slug, org_kind, timezone, stripe_account_id, stripe_connected FROM orgs WHERE id = $1", [ORG]);
  if (!org) refuse(`${ORG} isn't in this database, so it isn't staging's.`);
  if (org.org_kind !== "fixture") refuse(`${ORG} isn't marked as a test organization here, so this isn't staging's database.`);
  if (!org.org_slug) refuse(`${ORG} has no web address of its own.`);
  return org;
}

// Why a person gets no links; null when they may have them.
const WHY = { trash: "in the Trash", address: "without a made-up address", account: "with a donor account" };
const PERSON = `d.id, d.email, ${LIVE("d")} AS live,
  EXISTS (SELECT 1 FROM donor_accounts a WHERE LOWER(TRIM(a.email)) = LOWER(TRIM(d.email)) OR EXISTS
    (SELECT 1 FROM donor_account_aliases x WHERE x.account_id = a.id AND LOWER(TRIM(x.email)) = LOWER(TRIM(d.email)))) AS account`;
const whyNot = p => (!p.live ? "trash" : !madeUp(p.email) ? "address" : p.account ? "account" : null);

async function onePerson(q, id) {
  const [p] = await q(`SELECT ${PERSON} FROM donors d WHERE d.org_id = $1 AND d.id = $2`, [ORG, id]);
  if (!p) refuse(`--person: nobody in ${ORG} has that id.`);
  if (whyNot(p)) refuse(`--person: that person is ${WHY[whyNot(p)]}, so no links are made for them.`);
  return p;
}
// A late gift first, then a paused one, then a running one, and round again, so ten people cover all three.
async function peopleWithPlans(q) {
  const rows = await q(`SELECT ${PERSON}, MIN(CASE WHEN r.status IN ('past_due','recovering') THEN 0 WHEN r.status = 'paused' THEN 1 ELSE 2 END) AS sort
      FROM donors d JOIN recurring_subscriptions r ON r.donor_id = d.id AND r.org_id = d.org_id
     WHERE d.org_id = $1 AND r.status NOT IN ('canceled','incomplete','incomplete_expired')
     GROUP BY d.id ORDER BY d.id`, [ORG]);
  const skipped = {}, kinds = [[], [], []];
  for (const p of rows) { const why = whyNot(p); if (why) skipped[why] = (skipped[why] || 0) + 1; else kinds[p.sort].push(p); }
  const people = [];
  for (let i = 0; people.length < MOST && kinds.some(k => i < k.length); i++) for (const k of kinds) if (i < k.length && people.length < MOST) people.push(k[i]);
  return { people, skipped };
}

// Everything in the caller's transaction. Hands back counts, never a link.
async function writeLinks(q, { org, app, person }) {
  const { people, skipped } = await peopleWithPlans(q);
  if (person && !people.some(p => p.id === person)) people.push(await onePerson(q, person));
  // The run before: its unused links end, whoever they were for.
  await q("UPDATE portal_magic_links SET superseded_at = NOW() WHERE org_id = $1 AND requested_ip = $2 AND used_at IS NULL AND superseded_at IS NULL", [ORG, BY.id]);
  await q("UPDATE supporter_links SET superseded_at = NOW() WHERE org_id = $1 AND created_by = $2 AND used_at IS NULL AND superseded_at IS NULL", [ORG, BY.id]);
  await q("UPDATE interactions SET note = $3 WHERE org_id = $1 AND created_by = $2 AND id LIKE 'i\\_testlinks\\_%' AND NOT (id = ANY($4))",
    [ORG, BY.id, "The test links that were here have ended.", people.map(p => noteId(p.id))]);
  const slug = encodeURIComponent(org.org_slug), today = orgToday(org);
  for (const p of people) {
    const email = p.email.toLowerCase(), portal = [], page = [];
    for (let n = 1; n <= EACH; n++) {
      const a = crypto.randomBytes(32).toString("base64url"), b = crypto.randomBytes(32).toString("base64url");
      // This table has no actor column, so the mark sits where a request's address would.
      await q(`INSERT INTO portal_magic_links (id, org_id, email, token_hash, expires_at, requested_ip, purpose)
               VALUES ($1,$2,$3,$4, NOW() + $5 * INTERVAL '1 day', $6, 'portal')`, [newId("pml"), ORG, email, sha256(a), DAYS, BY.id]);
      await q(`INSERT INTO supporter_links (id, org_id, person_id, email, token_hash, expires_at, created_by, created_by_name)
               VALUES ($1,$2,$3,$4,$5, NOW() + $6 * INTERVAL '1 day', $7, $8)`, [newId("sl"), ORG, p.id, email, sha256(b), DAYS, BY.id, BY.name]);
      portal.push(`Donor portal ${n}: ${app}/portal/${slug}/verify#token=${a}`);
      page.push(`Your page ${n}: ${app}/you/${slug}/enter#t=${b}`);
    }
    const note = [TITLE, `Each link works once, for ${DAYS} days. Never copy one into a report.`, ...portal, ...page].join("\n");
    await q(`INSERT INTO interactions (id, org_id, donor_id, type, note, date, created_by, logged_by_name) VALUES ($1,$2,$3,'note',$4,$5,$6,$7)
             ON CONFLICT (id) DO UPDATE SET note = EXCLUDED.note, date = EXCLUDED.date, donor_id = EXCLUDED.donor_id
               WHERE interactions.org_id = EXCLUDED.org_id AND interactions.created_by = EXCLUDED.created_by`,
      [noteId(p.id), ORG, p.id, note, today, BY.id, BY.name]);
  }
  return { people: people.length, links: people.length * EACH * 2, skipped };
}

function said({ people, links, skipped }) {
  const n = Object.values(skipped).reduce((a, b) => a + b, 0);
  return `${people} made-up ${people === 1 ? "donor has" : "donors have"} ${links} test links in all, good for ${DAYS} days, in the "Test links" note on each timeline.`
    + (n ? ` ${n} skipped: ${Object.entries(skipped).map(([k, v]) => `${v} ${WHY[k]}`).join(", ")}.` : "");
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const flags = readFlags(argv);
  checkSettings(env);
  const url = env.DATABASE_PUBLIC_URL || env.DATABASE_URL;
  if (!url) refuse("DATABASE_URL isn't set.");
  const base = checkServer(env, url), app = checkAddress(base);
  const client = new Client({ connectionString: url, ssl: databaseIsHere(url) ? false : { rejectUnauthorized: false } });
  // A connection that drops between two questions has nobody waiting to hear it. Without this, Node stops with a stack.
  let dropped = false;
  client.on("error", () => { dropped = true; });
  // The driver's own words can name the database's address, so only its code is said.
  await client.connect().catch(e => refuse(`the database didn't answer (${e.code || "no code"}).`));
  const q = (sql, p = []) => client.query(sql, p).then(r => r.rows, e => {
    if (dropped || e.code === "57P01" || /Connection terminated|not queryable/.test(e.message)) throw Object.assign(new Error("the database connection dropped. Run it again."), { dropped: true });
    throw e;
  });
  try {
    await guard.assertSameDatabase(base, q);
    const org = await checkOrg(q);
    const [{ mine }] = await q("SELECT pg_try_advisory_lock(hashtext($1)) AS mine", [BY.id]);
    if (!mine) refuse("another run of this is still going. Wait for it, then run it again.");
    if (flags.person) await onePerson(q, flags.person);
    let late = null;
    if (flags.late) {
      late = await require("./stagingLatePlan").run({ q, base, org, env });
      console.log(`[staging] ${late.sentence}`);
    }
    await q("BEGIN");
    const done = await writeLinks(q, { org, app, person: flags.person }).catch(async e => { await q("ROLLBACK"); throw e; });
    await q("COMMIT");
    console.log(`[staging] ${said(done)}`);
    return late && !late.ok ? 1 : 0;
  } finally { await client.end().catch(() => {}); }
}

if (require.main === module) main().then(code => process.exit(code), e => {
  console.error(e instanceof Refused ? `REFUSED: ${e.message} Nothing was written.` : `[staging] it stopped partway: ${e.message}`);
  process.exit(1);
});
module.exports = { ORG, APP, BY, TITLE, EACH, DAYS, madeUp, noteId };
