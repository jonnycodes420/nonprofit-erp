// tests/connect2/honest5.js: HONEST-5. ONE TRUE WORD PER CONNECTION.
// A part of connect2-sources (the integrations suite), extending HONEST-4's guard on what a person is
// told about their donors' money coming in. The brief adds no new test; this extends the suite.
//
//   §1  AN EXAMPLE NEVER SAYS CONNECTED. Every word a demo's connection or a sample-only source carries
//       (its own sentence, its flow, its proof, its word, the Home rail's line) is free of "Connected".
//       The demo's QuickBooks wrote "Connected. Nothing has been sent this month yet." in its own text.
//   §2  ONE SILENCE NUMBER. A quiet source's card, its badge reason, every row of its check history
//       (an old row stored "nothing in N days" the day before) and the Home rail say the same count of
//       days from the org's own today; a new check stores the day it went quiet, never a count.
//   §3  THE HEADER COUNTS EVERY CONNECTION. Each card is in exactly one bucket; silent and waiting are
//       "need you"; file tools are not "working"; examples are their own count; each number names its
//       cards (`header.ids`), and the bucket ids add up to every card.
//
// HOW IT GOES RED (planted and seen red on main): on main the demo's QuickBooks card's sentence is
// "Connected. Nothing has been sent this month yet." (§1), the history's old row says "nothing in 39
// days" beside the card's 40 and Home says "Last read …" from the sync stamp, with no `last` (§2), and
// GET /connections carries no `header` (§3).
"use strict";
const path = require("path");
const bcrypt = require("bcryptjs");
const { testNow } = require("../clock");

const ORG = "org_c2hon5", DEMO = "org_c2hon5demo";
const ADMIN = "admin@c2hon5-fixture.org", DEMO_ADMIN = "admin@c2hon5demo-fixture.org";
const ROOT = path.join(__dirname, "..", "..");
const TZ = "America/Los_Angeles";
const TABLES = ["connection_checks", "gifts", "giving_sources", "bookkeeping_connections", "donors", "fin_funds", "users"];
const DAY = 86400000;

async function reset(q) {
  for (const o of [ORG, DEMO]) for (let i = 0; i < 6; i++) {
    for (const t of TABLES) await q(`DELETE FROM ${t} WHERE org_id=$1`, [o]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [o]).then(() => true).catch(() => false)) break;
    await new Promise(r => setTimeout(r, 300));
  }
}

async function run({ ok, login, api, q }) {
  const now = testNow();
  const OT = require(path.join(ROOT, "shared", "numbers", "orgTime.js"));
  const today = OT.orgToday({ timezone: TZ }, new Date(now));
  const dayOff = n => OT.addDays(today, -n);
  await reset(q);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone)
           VALUES ($1,'Honest Five Rowing','honest-five-rowing',1,'active','team',$2)`, [ORG, TZ]);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,org_kind,timezone,qbo_sync_enabled,qbo_auto_sync)
           VALUES ($1,'Honest Five Demo','honest-five-demo',1,'active','team','demo',$2,true,false)`, [DEMO, TZ]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_c2hon5',$1,$2,$3,'Hon Five','admin'),('u_c2hon5d',$4,$5,$3,'Hon Five Demo','admin')`,
    [ORG, ADMIN, bcrypt.hashSync("loadtest1234", 10), DEMO, DEMO_ADMIN]);
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ('ff_h5_gen',$1,'General',false),('ff_h5_bld',$1,'Boathouse',true)`, [DEMO]);
  await q(`INSERT INTO donors (id,org_id,name,email,status,created_by,created_by_name) VALUES
           ('d_h5_1',$1,'Ines Calder','ines@c2hon5-fixture.org','active','system:test','honest5 suite'),
           ('d_h5_d',$2,'Demo Person','demo@c2hon5demo-fixture.org','active','system:test','honest5 suite')`, [ORG, DEMO]);
  // Real org: Givebutter, weekly, quiet for 40 days (a sign-in held, read an hour ago); Zeffy, samples only.
  // Demo org: PayPal and Givebutter with no sign-in (as Harborlight), and QuickBooks never sent.
  await q(`INSERT INTO giving_sources (id,org_id,provider,display_name,status,credentials_sealed,last_synced_at,backfilled_at,created_by,created_by_name) VALUES
           ('gs_h5_gb',$1,'givebutter','Givebutter','active','v1.sealed-fixture',$2,$2,'system:test','honest5 suite'),
           ('gs_h5_zf',$1,'zeffy','Zeffy','active','v1.sealed-fixture',$2,$2,'system:test','honest5 suite'),
           ('gs_h5_dpp',$3,'paypal','PayPal','active',NULL,$4,$4,'system:test','honest5 suite'),
           ('gs_h5_dgb',$3,'givebutter','Givebutter','active',NULL,$4,$4,'system:test','honest5 suite')`,
    [ORG, new Date(now - 3600000), DEMO, new Date(now - 6 * DAY)]);
  await q(`INSERT INTO bookkeeping_connections (id,org_id,vendor,status,mapping,created_by,created_by_name)
           VALUES ('bk_h5_qbo',$1,'quickbooks','active','{}'::jsonb,'system:test','honest5 suite')`, [DEMO]);
  const gift = (id, org, src, day, sample = false) => q(
    `INSERT INTO gifts (id,org_id,donor_id,amount,date,type,giving_source_id,is_sample,created_by,created_by_name)
     VALUES ($1,$2,$3,25,$4,'online',$5,$6,'system:test','honest5 suite')`, [id, org, org === DEMO ? "d_h5_d" : "d_h5_1", day, src, sample]);
  for (let i = 0; i < 8; i++) await gift("g_h5_gb" + i, ORG, "gs_h5_gb", dayOff(40 + 7 * i));
  for (let i = 0; i < 3; i++) await gift("g_h5_zf" + i, ORG, "gs_h5_zf", dayOff(2 + i), true);
  for (let i = 0; i < 6; i++) await gift("g_h5_dgb" + i, DEMO, "gs_h5_dgb", dayOff(70 + 7 * i));
  for (let i = 0; i < 6; i++) await gift("g_h5_dpp" + i, DEMO, "gs_h5_dpp", dayOff(7 * i + 1));
  // Yesterday's check, as written before this build: the count frozen on the day it ran.
  await q(`INSERT INTO connection_checks (org_id,card_key,checked_at,ok,reasons,counts,created_by,created_by_name)
           VALUES ($1,'gs_h5_gb',$2,false,'["nothing in 39 days"]'::jsonb,'{"seen":0}'::jsonb,'system:test','honest5 suite')`,
    [ORG, new Date(now - DAY)]);

  const tok = await login(ADMIN), dtok = await login(DEMO_ADMIN);
  const get = async (t, p) => (await api("GET", p, t)).body || {};

  // ── §1 · an example never says Connected ───────────────────────────────────
  const d = await get(dtok, "/connections");
  const r0 = await get(tok, "/connections");
  const examples = [...(d.cards || []), ...(r0.cards || [])].filter(c => c.example);
  const said = c => JSON.stringify({ sentence: c.sentence, flow: c.flow, proof: c.proof, word: c.word, badge: c.badge });
  const leaks = examples.filter(c => /\bConnected\b/.test(said(c))).map(c => ({ id: c.id, said: said(c).match(/.{0,60}\bConnected\b.{0,40}/)[0] }));
  ok("§1 every example card (the demo's three, the real org's sample-only Zeffy) is an example",
    ["gs_h5_dpp", "gs_h5_dgb", "bk_h5_qbo", "gs_h5_zf"].every(id => examples.some(c => c.id === id)), examples.map(c => c.id));
  ok("§1 no word an example carries says Connected: its own sentence, its flow, its proof, its word", examples.length >= 4 && !leaks.length, leaks);
  const qb = (d.cards || []).find(c => c.id === "bk_h5_qbo");
  ok("§1 the demo's QuickBooks says Example data and its story, with no step to take", qb && /^Example data: /.test(qb.sentence) && qb.flow.label === "Example data" && !qb.flow.step, qb && { s: qb.sentence, f: qb.flow });
  const dh = await get(dtok, "/home/cards");
  const homeEx = (dh.connections || []);
  ok("§1 Home's rail says an example's own proof line, never Connected",
    homeEx.length >= 3 && homeEx.every(c => !/\bConnected\b/.test(JSON.stringify(c)) && c.last === ((d.cards || []).find(x => x.id === c.id) || {}).proof.lastWords), homeEx);
  const W = require(path.join(ROOT, "shared", "connectionWords.js"));
  ok("§1 the scrub itself: an example's sentence loses its Connected opening",
    W.exampleWords("Connected. Nothing has been sent this month yet.") === "Example data: Nothing has been sent this month yet."
    && W.exampleWords("Connected, but giving pages are off, so no one can give yet.") === "Example data: Giving pages are off, so no one can give yet.");

  // ── §2 · one silence number ─────────────────────────────────────────────────
  const CK = require(path.join(ROOT, "server", "connections", "checks.js"));
  const deps = { query: (sql, args = []) => { let i = 0; return q(sql.replace(/\?/g, () => "$" + (++i)), args); } };
  deps.run = deps.query; deps.orgTime = OT;
  const r = await get(tok, "/connections");
  const gb = (r.cards || []).find(c => c.id === "gs_h5_gb");
  ok("§2 the card counts 40 days in the org's own today", gb && gb.silentDays === 40 && /hasn't sent a gift in 40 days\./.test(gb.flow.sentence), gb && { n: gb.silentDays, s: gb.flow && gb.flow.sentence });
  ok("§2 the badge's reason says the same 40", gb && /^nothing in 40 days/.test(gb.badge.reason || ""), gb && gb.badge);
  ok("§2 yesterday's history row, stored as \"nothing in 39 days\", reads back as today's 40, with its day",
    gb && gb.checks.length === 1 && gb.checks[0].reasons[0] === `nothing in 40 days, since ${W.sinceWords(dayOff(40))}`, gb && gb.checks);
  // Today's check (the daily job): it stores the day, never the count.
  const H = require(path.join(ROOT, "server", "connections", "honest.js"));
  const live = await H.connectionsFor({ ...deps, orgTz: async () => TZ, orgToday: tz => OT.orgToday({ timezone: tz }, new Date(now)) }, ORG, { now: new Date(now), skipChecks: true });
  const gbLive = live.cards.find(c => c.id === "gs_h5_gb");
  ok("§2 a check stores the day the source went quiet, never a count that drifts",
    JSON.stringify(CK.storedReasons(gbLive, gbLive.reasons)).includes(`"nothing since ${W.sinceWords(dayOff(40))}"`) && !CK.storedReasons(gbLive, gbLive.reasons).some(x => /^nothing in /.test(x)), gbLive.reasons);
  ok("§2 a stored day reads back as the live count", CK.liveReason(`nothing since ${W.sinceWords(dayOff(40))}`, { checkedAt: new Date(now).toISOString(), tz: TZ, today }) === `nothing in 40 days, since ${W.sinceWords(dayOff(40))}`);
  const home = await get(tok, "/home/cards");
  const hgb = (home.connections || []).find(c => c.id === "gs_h5_gb");
  ok("§2 Home's rail names the same 40 days, and its last line is the Connections page's",
    hgb && /^Set up, nothing moving now · nothing in 40 days/.test(hgb.words || "") && hgb.last === gb.proof.lastWords, { home: hgb, page: gb && gb.proof });
  ok("§2 the public page's example row says it in the app's own words", /quietReason\(12\)/.test(require("fs").readFileSync(path.join(ROOT, "client/src/marketing/pages/product.jsx"), "utf8"))
    && !/none in 12 days/.test(require("fs").readFileSync(path.join(ROOT, "client/src/marketing/pages/product.jsx"), "utf8")));

  // ── §3 · the header counts every connection, by its one word ───────────────
  const hd = d.header, hr = r.header;
  const all = b => (b.cards || []).length;
  const sum = h => h ? Object.values(h.counts).reduce((t, n) => t + n, 0) : -1;
  ok("§3 every card is in exactly one bucket, and the buckets add up to every card",
    hd && hr && sum(hd) === all(d) && sum(hr) === all(r) && W.BUCKETS.every(b => hd.ids[b].length === hd.counts[b]), { demo: hd && hd.counts, real: hr && hr.counts });
  ok("§3 the demo's three are examples, not working and not left out", hd && hd.counts.example === 3 && hd.counts.working === 0
    && ["gs_h5_dpp", "gs_h5_dgb", "bk_h5_qbo"].every(id => hd.ids.example.includes(id)), hd);
  ok("§3 a source silent past its rhythm needs you", hr && hr.ids.needs_you.includes("gs_h5_gb") && !hr.ids.working.includes("gs_h5_gb"), hr);
  ok("§3 a file tool is never counted as working", hr && !hr.ids.working.includes("statements") && !hd.ids.working.includes("statements"), { real: hr && hr.ids, demo: hd && hd.ids });
  ok("§3 waiting counts as needing you", W.bucketOf({ badgeState: null, flowState: "waiting" }) === "needs_you"
    && W.bucketOf({ badgeState: "connected", flowState: "working" }) === "working" && W.bucketOf({ status: "ready" }) === "file");
  ok("§3 the header says what each number means", hd && /0 moving, 0 need you, 3 examples/.test(hd.sentence) && Object.keys(hd.definitions).length === 5, hd && hd.sentence);
  await reset(q);
}

module.exports = { run };
