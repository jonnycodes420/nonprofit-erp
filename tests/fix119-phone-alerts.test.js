// tests/fix119-phone-alerts.test.js · FIX-119's one new suite. Guards donor data and security: what an alert on a staff
// member's phone says, whose phone it reaches, and what address the server will call. Boots server.js in-process with a key
// pair made for this run, and sends to a stand-in on this machine, never to a real phone service.
//
//   §1 ADDRESSES. Only the four phone services, https, checked at sign-up and again at sending. The stand-in is allowed only
//      with the test setting on, and never on production.
//   §2 ONE GIFT, ONE ALERT, even with the job run twice at once. Not her own doing. Nothing from before she turned it on.
//   §3 WORDS. Names off: the sealed message is opened and read, and holds no donor's name. Names on: it does.
//   §4 WHOSE PHONE. Never another organization, a person whose access is off, a signed-out phone, about somebody she can't
//      see or somebody erased. An idle sign-out keeps them. A phone belongs to one person.
//   §5 QUIET. 9 PM to 7 AM on the organization's clock, not the server's; 7 AM is one alert that foots to the cent; more
//      than five in an hour are one.
//   §6 BUSY AND GONE. Busy is tried again, gone deletes the device. Saving a gift never calls the service.
//   §7 WHAT THE REVIEW FOUND. Somebody's bad phone silences nobody else. Access that can't be read sends nothing. A gift given
//      anonymously, a page somebody typed: never named. Whoever signs in on her browser, or Sign out pressed late, ends hers.
//      An outage is one alert after. A busy device gets it later. A folded alert opens what it counted.
//
// HOW IT GOES RED. §7: all nine were red on 252f6f9f, before the fixes. The rest (each planted and seen red, 28 Dec): in server/core/phone/alerts.js run() read everybody as seeing everyone
// (portfolio: null) → §4; in server/core/phone/words.js name the donor with names off → §2, §3; in server/core/phone/devices.js
// let keepOnly delete nothing → §4 "signing out everywhere else". On main every line fails: /me/phone-alerts is a 404.
"use strict";
const PORT = Number(process.env.PHONE_PORT || 5719), SERVICE = PORT + 1;
process.env.PORT = String(PORT);
process.env.BASE = `http://localhost:${PORT}`;
process.env.DATABASE_URL = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
if (/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)) process.env.DB_SSL = "disable";
Object.assign(process.env, { DISABLE_BACKGROUND_TICKS: "1", DISABLE_RATE_LIMIT: "1", SESSION_CACHE_TTL_MS: "0", TEST_MODE: "1", RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: "http://localhost:1" });
process.env.JWT_SECRET = process.env.JWT_SECRET || "local-test-secret";
process.env.STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || "sk_test_dummy";
process.env.STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
process.env.STEWARD_CREDENTIAL_KEY = process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789";
process.env.PHONE_ALERTS_TEST_ORIGIN = `http://localhost:${SERVICE}`;
delete process.env.ANTHROPIC_API_KEY;
const http = require("http"), crypto = require("crypto"), bcrypt = require("bcryptjs");
const { civilDay } = require("./clock");
const { ok, summary, login, api, q, closeDb, untilReady } = require("./helpers");

const ORG = "org_fix119", NEXT = "org_fix119_next", FIRST = "org_a119_first", PW = "loadtest1234";
const U = { her: "u_f119_her", mate: "u_f119_mate", port: "u_f119_port", next: "u_f119_next", first: "u_f119_first", vol: "u_f119_vol" };
const mail = id => `${id}@test.local`, NAMES = /Quillfeather|Oakhollow|Marrowby|Fernsby/i;

// ── THE STAND-IN ────────────────────────────────────────────────────────────
const phones = new Map();   // name -> { ecdh, auth, mode, got: [message] }
let hits = 0;
const service = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", c => chunks.push(c)).on("end", () => {
    hits++;
    const p = phones.get(req.url.replace("/send/", ""));
    if (!p) { res.statusCode = 404; return res.end(); }
    if (/^\d+$/.test(p.mode)) { res.statusCode = Number(p.mode); return res.end(); }
    if (p.mode === "busy") { res.statusCode = 503; return res.end(); }
    if (p.mode === "gone") { res.statusCode = 410; return res.end(); }
    if (p.mode === "elsewhere") { res.statusCode = 307; res.setHeader("location", `http://localhost:${SERVICE}/send/${p.to}`); return res.end(); }
    const open = require("http_ece").decrypt(Buffer.concat(chunks), { version: "aes128gcm", privateKey: p.ecdh, authSecret: p.auth.toString("base64url") });
    p.got.push(JSON.parse(open.toString("utf8")));
    res.statusCode = 201; res.end();
  });
});
const subscription = name => {
  if (!phones.has(name)) { const ecdh = crypto.createECDH("prime256v1"); ecdh.generateKeys(); phones.set(name, { ecdh, auth: crypto.randomBytes(16), mode: "ok", got: [] }); }
  const p = phones.get(name);
  return { endpoint: `http://localhost:${SERVICE}/send/${name}`, keys: { p256dh: p.ecdh.getPublicKey().toString("base64url"), auth: p.auth.toString("base64url") } };
};
// Turned on from an iPhone, by the browser's own words for itself.
const turnOn = (tok, name) => fetch(`${process.env.BASE}/me/phone-alerts/devices`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tok}`, "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile" }, body: JSON.stringify(subscription(name)) })
  .then(async r => ({ status: r.status, body: await r.json() }));
const got = name => { const p = phones.get(name), out = p.got; p.got = []; return out; };

// ── THE ORGANIZATIONS ───────────────────────────────────────────────────────
async function freshOrg(id, name) {
  const tables = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 5; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [id]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [id]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,onboarded_at) VALUES ($1,$2,$3,1,'active','team',NOW())`, [id, name, id.replace(/_/g, "-")]);
}
const person = (id, org, name, role = "staff", sees = "everyone") => q(`INSERT INTO users (id,org_id,email,password_hash,name,role,sees) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [id, org, mail(id), bcrypt.hashSync(PW, 4), name, role, sees]);
const donor = (id, name, org = ORG, owner = null) => q(`INSERT INTO donors (id,org_id,name,assigned_to) VALUES ($1,$2,$3,$4)`, [id, org, name, owner]);
let n = 0;
async function gift(donorId, amount, { org = ORG, by = U.mate, ago = 0, page = null } = {}) {
  const id = `g_f119_${++n}`;
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,type,date,created_at,created_by,created_by_name,giving_page_id) VALUES ($1,$2,$3,$4,'cash',to_char(NOW() AT TIME ZONE COALESCE((SELECT timezone FROM orgs WHERE id=$2),'UTC'),'YYYY-MM-DD'),NOW() - ($5 || ' minutes')::interval,$6,'Someone',$7)`, [id, org, donorId, amount, String(ago), by, page]);
  return id;
}
// A zone whose clock now reads `hour`, so the quiet hours are tested at any time of day, and never in the server's own zone.
async function clockAt(hour, org = ORG) {
  const [{ h }] = await q(`SELECT EXTRACT(HOUR FROM NOW() AT TIME ZONE 'UTC')::int AS h`);
  let off = hour - h; if (off > 12) off -= 24; if (off < -12) off += 24;
  await q(`UPDATE orgs SET timezone=$1 WHERE id=$2`, [off === 0 ? "Etc/GMT" : `Etc/GMT${off > 0 ? "-" : "+"}${Math.abs(off)}`, org]);
}
// (the one gift the app saved, §6, has a line in the books: it goes with its gift)
const clearGifts = () => q(`DELETE FROM fin_transactions WHERE org_id=$1 AND gift_id IS NOT NULL`, [ORG]).then(() => q(`DELETE FROM gifts WHERE org_id=$1`, [ORG])).then(() => q(`DELETE FROM notification_sends WHERE org_id=$1`, [ORG]));
// As if she turned alerts on yesterday, so a gift typed a moment "ago" is one she would hear about.
const sinceYesterday = () => q(`UPDATE push_devices SET added_at=NOW() - interval '2 days' WHERE org_id=$1`, [ORG]);

(async () => {
  const deadline = setTimeout(() => { console.error("fix119: past its 170 s deadline"); process.exit(1); }, 170000);
  const keys = (await import("web-push")).generateVAPIDKeys();
  Object.assign(process.env, { VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey, VAPID_SUBJECT: "mailto:alerts@example.org" });
  await new Promise(r => service.listen(SERVICE, r));
  require("../server.js");
  await untilReady();
  const { run } = require("../server/core/phone/alerts"), { addressProblem } = require("../server/core/phone/address");

  await freshOrg(ORG, "Fix One Nineteen"); await freshOrg(NEXT, "Next Door One Nineteen");
  await q(`DELETE FROM org_memberships WHERE user_id = ANY($1)`, [Object.values(U)]);
  await person(U.her, ORG, "Wren Tester", "admin"); await person(U.mate, ORG, "Rhea Tester", "admin"); await person(U.port, ORG, "Ossian Tester", "staff", "assigned"); await person(U.next, NEXT, "Odell Nextdoor", "admin");
  await donor("d_f119_ada", "Ada Quillfeather"); await donor("d_f119_bram", "Bram Oakhollow"); await donor("d_f119_cleo", "Cleo Marrowby", ORG, U.port); await donor("d_f119_next", "Dov Fernsby", NEXT);
  await clockAt(13); await clockAt(13, NEXT);
  const her = await login(mail(U.her), PW), port = await login(mail(U.port), PW), next = await login(mail(U.next), PW);

  // ── §1 ADDRESSES ─────────────────────────────────────────────────────────
  const good = ["https://web.push.apple.com/abc", "https://fcm.googleapis.com/fcm/send/abc", "https://updates.push.services.mozilla.com/wpush/v2/abc", "https://wns2-by3p.notify.windows.com/w/?token=abc"];
  const bad = ["http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.test/x", "https://evil.test/fcm.googleapis.com", "https://push.apple.com.evil.test/", "https://evilpush.apple.com/", "https://u:p@fcm.googleapis.com/x",
    "https://fcm.googleapis.com:8443/x", "https://169.254.169.254/latest", "http://localhost:5432/", "https://web.push.apple.com@evil.test/", "ftp://fcm.googleapis.com/x", "", null];
  ok("§1 the four phone services are taken, and nothing else", good.every(a => !addressProblem(a, {})) && bad.every(a => !!addressProblem(a, {})), [good.map(a => addressProblem(a, {})), bad.filter(a => !addressProblem(a, {}))]);
  const here = `http://localhost:${SERVICE}/send/x`, env = { TEST_MODE: "1", PHONE_ALERTS_TEST_ORIGIN: `http://localhost:${SERVICE}` };
  ok("§1 the stand-in is taken only with the test setting on, and production refuses it", !addressProblem(here, env) && !!addressProblem(here, { ...env, TEST_MODE: "" }) && !!addressProblem(here, { ...env, NODE_ENV: "production" })
    && !!addressProblem(here, { ...env, RAILWAY_ENVIRONMENT_NAME: "staging" }) && !!addressProblem(here, { ...env, RAILWAY_ENVIRONMENT: "x" }));
  const refused = await api("POST", "/me/phone-alerts/devices", her, { ...subscription("nowhere"), endpoint: "https://evil.test/hook" });
  const before = await api("GET", "/me/phone-alerts", her);
  ok("§1 an address outside them is refused at sign-up, and nothing is kept", refused.status === 400 && before.status === 200 && before.body.available === true && before.body.devices.length === 0, [refused.status, refused.body, before.body]);

  // ── §2 ONE GIFT, ONE ALERT ───────────────────────────────────────────────
  await gift("d_f119_ada", 5000, { ago: 1 });   // before she turned them on
  const on = await turnOn(her, "her"), list = (await api("GET", "/me/phone-alerts", her)).body;
  ok("§2 a phone turned on is listed by name and day, and its address and keys are never handed back", on.status === 200 && list.devices.length === 1 && list.devices[0].here === true && !JSON.stringify([on.body, list]).includes("/send/") && !JSON.stringify([on.body, list]).includes(subscription("her").keys.auth), [on.status, on.body, list]);
  const [kept] = await q(`SELECT * FROM push_devices WHERE org_id=$1`, [ORG]), logged = await q(`SELECT * FROM fin_audit_log WHERE org_id=$1`, [ORG]);
  ok("§2 … sealed in the table, stamped with who added it, and in no log", kept && !JSON.stringify(kept).includes("/send/") && kept.created_by === U.her && kept.created_by_name === "Wren Tester" && !/\/send\/|p256dh/.test(JSON.stringify(logged)), kept && Object.keys(kept));
  await run(); ok("§2 nobody gets what came before they turned alerts on", got("her").length === 0);
  await gift("d_f119_ada", 1500); await gift("d_f119_ada", 60); await gift("d_f119_ada", 2000, { by: U.her }); await gift("d_f119_next", 9000, { org: NEXT, by: "system:stripe-webhook" });
  await Promise.all([run(), run()]); await run();
  const one = got("her");
  ok("§2 one gift is one alert with the job run twice at once and again; a small one, her own and the org next door's are none", one.length === 1 && one[0].title === "A $1,500 gift came in", one);

  // ── §3 THE WORDS ─────────────────────────────────────────────────────────
  await clearGifts();
  for (const [id, title] of [["gp_f119_ok", "Winter Drive"], ["gp_f119_mem", "In memory of Marlowe Penn"], ["gp_f119_nm", "The Oakhollow Fund"]])
    await q(`INSERT INTO giving_pages (id,org_id,title,slug,status) VALUES ($1,$2,$3,$1,'active')`, [id, ORG, title]);
  await q(`INSERT INTO payment_recovery_events (id,org_id,donor_id,subscription_id,type,stripe_event_id,detail) VALUES ('pre_f119',$1,'d_f119_bram','sub_f119','payment_failed','evt_f119','{"amount":25}')`, [ORG]);
  await q(`INSERT INTO calendar_events (id,org_id,owner_user_id,provider,provider_event_id,title,starts_at,ends_at,person_ids,created_by) VALUES ('cal_f119',$1,$2,'google','e1','Coffee with Ada Quillfeather',NOW() + interval '40 minutes',NOW() + interval '70 minutes','{d_f119_ada}',$2),
    ('cal_f119b',$1,$3,'google','e2','Somebody else''s',NOW() + interval '40 minutes',NOW() + interval '70 minutes','{d_f119_ada}',$3), ('cal_f119c',$1,$2,'google','e3','Later',NOW() + interval '90 minutes',NOW() + interval '99 minutes','{d_f119_ada}',$2)`, [ORG, U.her, U.mate]);
  await gift("d_f119_ada", 1500, { page: "gp_f119_ok" }); await gift("d_f119_ada", 1600, { page: "gp_f119_mem" }); await gift("d_f119_ada", 1700, { page: "gp_f119_nm" });
  await run();
  const off = got("her"), t = off.map(a => a.title), bodyOf = ti => (off.find(a => a.title === ti) || {}).body;
  ok("§3 names off: three gifts, a declined card and a meeting, and nobody's name anywhere in what was sent", off.length === 5 && !NAMES.test(JSON.stringify(off)) && !/Marlowe|memory|Coffee/i.test(JSON.stringify(off)) && t.some(x => /^A meeting at \d{1,2}:\d\d [AP]M$/.test(x)), off);
  ok("§3 … an ordinary page is named, one that names a person is not", bodyOf("A $1,500 gift came in") === "Online, to Winter Drive. Tap to open it." && bodyOf("A $1,600 gift came in") === "Online. Tap to open it." && bodyOf("A $1,700 gift came in") === "Online. Tap to open it."
    && bodyOf("A monthly gift was declined") === "$25 a month. Tap to open the plan.", off.map(a => a.body));
  await api("PUT", "/me/phone-alerts", her, { names: true });
  const gid = await gift("d_f119_bram", 1800); await run();
  const named = got("her");
  ok("§3 names on: the alert names the donor and opens the gift", named.length === 1 && named[0].title === "Bram Oakhollow gave $1,800" && named[0].url === `/donors/d_f119_bram#gift-${gid}`, named);
  await q(`UPDATE calendar_events SET starts_at=NOW() + interval '50 minutes' WHERE id='cal_f119'`); await run();
  ok("§3 a meeting moved to a new time alerts again, by the donor's name and never its title", (m => m.length === 1 && /^Ada Quillfeather at /.test(m[0].title) && !/Coffee/.test(JSON.stringify(m)))(got("her")));
  await api("PUT", "/me/phone-alerts", her, { names: false });
  await q(`DELETE FROM payment_recovery_events WHERE org_id=$1`, [ORG]); await q(`DELETE FROM calendar_events WHERE org_id=$1`, [ORG]);   // from here on, only gifts

  // ── §4 WHOSE PHONE ───────────────────────────────────────────────────────
  const [{ id: hers }] = await q(`SELECT id FROM push_devices WHERE user_id=$1`, [U.her]), tries = [await api("DELETE", `/me/phone-alerts/devices/${hers}`, port), await api("DELETE", `/me/phone-alerts/devices/${hers}`, next)];
  ok("§4 nobody else, here or next door, can remove her phone", tries.every(r => r.status === 404) && (await q(`SELECT 1 FROM push_devices WHERE id=$1`, [hers])).length === 1, tries.map(r => r.status));
  await turnOn(port, "port"); await turnOn(next, "next"); await clearGifts(); got("port"); got("next");
  await gift("d_f119_bram", 1100); await gift("d_f119_cleo", 1200); await run();
  ok("§4 somebody who sees only their own people hears about them and nobody else; the org next door hears nothing", (p => p.length === 1 && p[0].title === "A $1,200 gift came in")(got("port")) && got("her").length === 2 && got("next").length === 0);
  await gift("d_f119_bram", 1300); await q(`UPDATE donors SET erased_at=NOW() WHERE id='d_f119_bram'`); await run();
  ok("§4 nothing about somebody erased", got("her").length === 0); await q(`UPDATE donors SET erased_at=NULL WHERE id='d_f119_bram'`); await q(`DELETE FROM gifts WHERE org_id=$1`, [ORG]);
  // Signed out for being idle: a phone in a pocket still rings. Signed out by her: it stops, and nothing her phone does is needed.
  await q(`UPDATE user_sessions SET revoked_at=NOW(), revoked_by='system:idle' WHERE user_id=$1`, [U.her]); await gift("d_f119_ada", 1400); await run();
  ok("§4 an idle sign-out keeps her alerts", got("her").length === 1);
  const her2 = await login(mail(U.her), PW); await turnOn(her2, "her"); await api("POST", "/auth/logout", her2, {}); await gift("d_f119_ada", 1410); await run();
  ok("§4 signing out stops them", got("her").length === 0 && got("port").length === 0);
  const her3 = await login(mail(U.her), PW); await turnOn(her3, "her"); await q(`UPDATE user_sessions SET revoked_at=NOW(), revoked_by='system:idle' WHERE user_id=$1 AND revoked_at IS NULL`, [U.her]);
  const her4 = await login(mail(U.her), PW); await api("POST", "/me/sessions/sign-out-others", her4, {}); await gift("d_f119_ada", 1420); await run();
  ok("§4 signing out everywhere else stops a phone that was only idle", got("her").length === 0);
  await turnOn(her4, "her"); await api("POST", "/me/phone-alerts/devices", port, subscription("her")); await gift("d_f119_ada", 1430); await run();
  ok("§4 a phone belongs to one person: turned on by a second, it is theirs, and says nothing the second can't see", got("her").length === 0 && (await api("GET", "/me/phone-alerts", her4)).body.devices.length === 0);
  await turnOn(her4, "her"); await q(`UPDATE users SET deactivated_at=NOW() WHERE id=$1`, [U.her]); await gift("d_f119_ada", 1440); await run();
  ok("§4 a person whose access is off hears nothing", got("her").length === 0); await q(`UPDATE users SET deactivated_at=NULL WHERE id=$1`, [U.her]);
  await run(); const now4 = await login(mail(U.her), PW); await turnOn(now4, "her"); await q(`UPDATE users SET role='volunteer_coordinator' WHERE id=$1`, [U.her]); await gift("d_f119_ada", 1450); await run();
  ok("§4 a volunteer coordinator, who sees no giving, hears nothing", got("her").length === 0); await q(`UPDATE users SET role='admin' WHERE id=$1`, [U.her]);

  // ── §5 QUIET ─────────────────────────────────────────────────────────────
  const tok = await login(mail(U.her), PW); await turnOn(tok, "her"); await clearGifts(); await sinceYesterday(); got("port");
  await clockAt(23); for (const a of [1000.1, 2000.25, 3000]) await gift("d_f119_ada", a, { ago: 60 }); await gift("d_f119_ada", 70, { ago: 60 }); const dropped = await gift("d_f119_ada", 4000, { ago: 60 }); await run();
  ok("§5 nothing at 11 PM on the organization's clock", got("her").length === 0);
  await q(`DELETE FROM gifts WHERE id=$1`, [dropped]); await clockAt(7); await q(`UPDATE gifts SET created_at=NOW() - interval '150 minutes' WHERE org_id=$1`, [ORG]); await run(); await run();
  const morning = got("her");
  ok("§5 at 7 AM the night is one alert, to the cent, without the one deleted", morning.length === 1 && morning[0].title === "3 gifts came in overnight" && morning[0].body === "$6,000.35 in all. Tap to see them.", morning);
  await clearGifts(); await clockAt(13); for (let i = 0; i < 8; i++) await gift("d_f119_ada", 800); await run(); await gift("d_f119_ada", 800); await run();
  const drive = got("her");
  ok("§5 more than five in an hour are one, and the next waits", drive.length === 1 && drive[0].title === "8 gifts came in this hour" && drive[0].body === "$6,400 in all. Tap to see them.", drive);

  // ── §6 BUSY AND GONE ─────────────────────────────────────────────────────
  await clearGifts(); phones.get("her").mode = "busy"; const h0 = hits;
  const saved = await api("POST", "/donors/d_f119_ada/gifts", await login(mail(U.mate), PW), { amount: 2500, date: civilDay() });
  ok("§6 saving a gift never calls the phone service", saved.status < 300 && hits === h0, [saved.status, saved.body, hits - h0]);
  await run(); const quiet = got("her").length; phones.get("her").mode = "ok"; await run(); await run();
  ok("§6 a busy service is tried again, once it answers", quiet === 0 && (a => a.length === 1 && a[0].title === "A $2,500 gift came in")(got("her")));
  phones.get("her").mode = "elsewhere"; phones.get("her").to = "port"; await gift("d_f119_ada", 2600); await run();
  ok("§6 a redirect is not followed", got("port").length === 0);
  await q(`UPDATE gifts SET created_at=NOW() - interval '3 hours' WHERE org_id=$1`, [ORG]); phones.get("her").mode = "ok"; await run();
  ok("§6 what is over two hours old is dropped", got("her").length === 0);
  const tests = []; for (let i = 0; i < 6; i++) tests.push(await api("POST", "/me/phone-alerts/test", tok, {}));
  ok("§6 a test alert says it was sent, and is limited to a few an hour", tests[0].status === 200 && tests[0].body.sentence === "Sent to 1 phone." && tests[5].status === 429 && got("her").every(a => a.title === "Alerts are working" && a.body === "This is a test from Steward."), tests.map(x => [x.status, x.body]));
  phones.get("her").mode = "gone"; await gift("d_f119_ada", 2700); await run();
  ok("§6 a phone the service says is gone is deleted", !(await q(`SELECT 1 FROM push_devices WHERE org_id=$1 AND user_id=$2`, [ORG, U.her])).length);
  // An address changed in the table is refused at sending too.
  phones.get("her").mode = "ok"; await turnOn(tok, "her");
  const D = require("../server/core/phone/devices"), h1 = hits, r = await require("../server/core/phone/send").sendTo({ endpoint: "https://evil.test/x", keys: subscription("her").keys }, { title: "x" });
  ok("§6 an address outside the four is refused at sending", r === "gone" && hits === h1 && typeof D.live === "function", r);
  const saveKey = process.env.VAPID_PRIVATE_KEY; delete process.env.VAPID_PRIVATE_KEY; await gift("d_f119_ada", 2800); const idle = await run(), hidden = (await api("GET", "/me/phone-alerts", tok)).body;
  ok("§6 with no key pair the card is hidden and the job does nothing", hidden.available === false && !idle.orgs.length && got("her").length === 0, [hidden, idle]); process.env.VAPID_PRIVATE_KEY = saveKey;

  // ── §7 WHAT THE REVIEW FOUND ─────────────────────────────────────────────
  const idleOut = u => q(`UPDATE user_sessions SET revoked_at=NOW(), revoked_by='system:idle' WHERE user_id=$1 AND revoked_at IS NULL`, [u]);
  const fresh = async () => { await clearGifts(); await q(`DELETE FROM push_devices WHERE org_id = ANY($1)`, [[ORG, NEXT, FIRST]]); for (const p of phones.values()) { p.mode = "ok"; p.got = []; } };
  await freshOrg(FIRST, "Aardvark One Nineteen"); await person(U.first, FIRST, "Ines Nextdoor", "admin"); await donor("d_f119_first", "Gus Fernsby", FIRST); await clockAt(13, FIRST); await clockAt(13);
  // One organization's bad phones say nothing about anybody else's.
  await fresh(); const first = await login(mail(U.first), PW), crowd = [];
  for (let i = 0; i < 9; i++) { const id = `u_f119_c${i}`; await q(`DELETE FROM users WHERE id=$1`, [id]); await person(id, ORG, "Crowd Tester", "admin"); await turnOn(await login(mail(id), PW), id); crowd.push(id); }
  const heard = {};
  for (const mode of ["400", "403", "429", "503"]) {
    await clearGifts(); await q(`DELETE FROM gifts WHERE org_id=$1`, [FIRST]); await turnOn(first, "bad1"); await turnOn(first, "bad2"); phones.get("bad1").mode = phones.get("bad2").mode = mode;
    for (let i = 0; i < 3; i++) await gift("d_f119_first", 900, { org: FIRST, by: "system:stripe-webhook" });
    await gift("d_f119_ada", 1500); await run(); heard[mode] = crowd.filter(c => got(c).length === 1).length;
  }
  ok("§7 two phones next door that are refused, or whose service is down, silence nobody here", Object.values(heard).every(n => n === crowd.length), heard);
  await q(`DELETE FROM push_devices WHERE user_id LIKE 'u_f119_c%'`); await q(`UPDATE users SET deactivated_at=NOW() WHERE id LIKE 'u_f119_c%'`);
  // One read of what somebody may see fails: nothing is sent, and the next minute tries again.
  await fresh(); const port2 = await login(mail(U.port), PW); await turnOn(port2, "port"); await gift("d_f119_ada", 1510); await gift("d_f119_cleo", 1520);
  const WA = require("../server/auth/whoAsks"), real = WA.whoAsks, unsure = [];
  for (const broken of [async () => { throw new Error("planted: the read failed"); }, async () => null]) { WA.whoAsks = broken; await run(); unsure.push(got("port").length); } WA.whoAsks = real; await run();
  ok("§7 when what somebody may see can't be read they are sent nothing, and then only their own", unsure.every(n => n === 0) && (p => p.length === 1 && p[0].title === "A $1,520 gift came in")(got("port")), unsure);
  // Given anonymously: never named, whatever she chose.
  await fresh(); let me = await login(mail(U.her), PW); await turnOn(me, "her"); await api("PUT", "/me/phone-alerts", me, { names: true, refund: true });
  await q(`INSERT INTO donors (id,org_id,name,kind) VALUES ('d_f119_anon',$1,'Hollis Fernsby','anonymous')`, [ORG]);
  const ag = await gift("d_f119_ada", 1530); await q(`UPDATE gifts SET anonymous=true WHERE id=$1`, [ag]); await gift("d_f119_anon", 1540);
  const rf = await gift("d_f119_ada", -1530); await q(`UPDATE gifts SET refund_of=$1 WHERE id=$2`, [ag, rf]);
  await q(`INSERT INTO payment_recovery_events (id,org_id,donor_id,subscription_id,type,stripe_event_id,detail) VALUES ('pre_f119b',$1,'d_f119_ada','sub_f119b','payment_failed','evt_f119b','{"amount":25}')`, [ORG]);
  await gift("d_f119_bram", 1550); await run();
  const anon = got("her");
  ok("§7 names on: a gift given anonymously, its refund, and that person's declined card name nobody; the next gift still does", anon.length === 5 && anon.filter(a => NAMES.test(JSON.stringify(a))).map(a => a.title).join() === "Bram Oakhollow gave $1,550", anon.map(a => a.title));
  await q(`DELETE FROM payment_recovery_events WHERE org_id=$1`, [ORG]); await api("PUT", "/me/phone-alerts", me, { names: false, refund: false });
  // Names off: only a page whose whole title is ordinary is said, and only a company's own name.
  await clearGifts(); const typed = ["The Eleanor Whitfield Scholarship", "Team Whitfield", "Friends of Eleanor", "Winter Whitfield Drive", "The Winter Fund", "Annual Fund 2027"];
  for (const [i, title] of typed.entries()) { await q(`INSERT INTO giving_pages (id,org_id,title,slug,status) VALUES ($1,$2,$3,$1,'active')`, [`gp_f119_t${i}`, ORG, title]); if (i === 4) { await run(); await clearGifts(); } await gift("d_f119_ada", 1600 + i, { page: `gp_f119_t${i}` }); }
  await q(`INSERT INTO giving_sources (id,org_id,provider,display_name) VALUES ('gs_f119a',$1,'paypal','Eleanor Whitfield''s PayPal'), ('gs_f119b',$1,'zeffy','Zeffy')`, [ORG]);
  for (const s of ["gs_f119a", "gs_f119b"]) { const g = await gift("d_f119_ada", 1700); await q(`UPDATE gifts SET giving_source_id=$1 WHERE id=$2`, [s, g]); }
  await run(); const said = got("her").map(a => a.body), count = b => said.filter(x => x === b).length;
  ok("§7 names off: a title or a connection's name somebody typed is never said", said.length === 8 && !/Eleanor|Whitfield|Winter/.test(said.join()) && count("Online. Tap to open it.") === 5 && count("Online, to Annual Fund 2027. Tap to open it.") === 1 && count("From Zeffy. Tap to open it.") === 1 && count("From PayPal. Tap to open it.") === 1, said);
  // Whoever signs in on her browser ends her hold on it, though they can't have alerts themselves.
  await fresh(); await q(`DELETE FROM users WHERE id=$1`, [U.vol]); await person(U.vol, ORG, "Vesper Tester", "volunteer_coordinator");
  await turnOn(me, "her"); await idleOut(U.her); const vol = await login(mail(U.vol), PW), took = await api("POST", "/me/phone-alerts/here", vol, { endpoint: subscription("her").endpoint }); await gift("d_f119_ada", 1560); await run();
  ok("§7 a volunteer coordinator signing in on her idle browser ends her alerts there", took.status === 200 && got("her").length === 0 && !(await q(`SELECT 1 FROM push_devices WHERE org_id=$1`, [ORG])).length);
  // Sign out, pressed: before the browser said it was here again, and once the server had already signed her out for sitting idle.
  const IPHONE = { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile" }, MAC = { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" };
  const signOut = (tok, agent, body = {}) => fetch(`${process.env.BASE}/auth/logout`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tok}`, ...agent }, body: JSON.stringify(body) }).then(r => r.status);
  const rings = async () => { await clearGifts(); await gift("d_f119_ada", 1570); await run(); return got("her").length; }, ends = {};
  await fresh(); me = await login(mail(U.her), PW); await turnOn(me, "her"); await idleOut(U.her); ends.mac = await signOut(await login(mail(U.her), PW), MAC); ends.macRings = await rings();
  ends.back = await signOut(await login(mail(U.her), PW), IPHONE); ends.backRings = await rings();
  me = await login(mail(U.her), PW); await turnOn(me, "her"); await idleOut(U.her); ends.idleAgain = await signOut(me, IPHONE, { idle: true }); ends.idleRings = await rings();
  ends.forged = await signOut(me.slice(0, -3) + "abc", IPHONE); ends.forgedRings = await rings();
  ends.late = await signOut(me, IPHONE); ends.lateRings = await rings();
  ok("§7 Sign out ends this phone's alerts though it was tied to an idle sign-in, or she was already signed out; another device's, an idle sign-out's and a forged one don't", ends.macRings === 1 && ends.backRings === 0 && ends.idleRings === 1 && ends.forgedRings === 1 && ends.late === 401 && ends.lateRings === 0, ends);
  // Back after an outage: one alert, not twenty. And a phone that was busy gets what her computer already had.
  await fresh(); me = await login(mail(U.her), PW); await turnOn(me, "her"); await sinceYesterday(); await clockAt(15); for (let i = 0; i < 20; i++) await gift("d_f119_ada", 500, { ago: 70 }); await run(); const back = got("her");
  ok("§7 twenty gifts waiting when the service comes back are one alert", back.length === 1 && back[0].title === "20 gifts came in over the last two hours" && back[0].body === "$10,000 in all. Tap to see them.", back.map(a => a.title));
  await clearGifts(); await turnOn(me, "her_two"); phones.get("her_two").mode = "busy"; await gift("d_f119_ada", 1580); await run(); const early = [got("her").length, got("her_two").length]; phones.get("her_two").mode = "ok"; await run(); await run();
  ok("§7 one device took it and the other was busy: the busy one gets it next time, and the first isn't told twice", early.join() === "1,0" && got("her").length === 0 && got("her_two").length === 1, early);
  // "Only gifts from people assigned to me": what a tap lists is what the alert counted.
  await fresh(); await turnOn(me, "her"); await api("PUT", "/me/phone-alerts", me, { assigned: true }); await q(`UPDATE donors SET assigned_to=$1 WHERE id='d_f119_bram'`, [U.her]);
  for (let i = 0; i < 6; i++) await gift("d_f119_bram", 700); await gift("d_f119_ada", 700); await run(); const theirs = got("her");
  ok("§7 a folded alert about her own people opens only theirs", theirs.length === 1 && theirs[0].title === "6 gifts came in this hour" && /[?&]size=25000(&|$)/.test(theirs[0].url) && /[?&]mine=1(&|$)/.test(theirs[0].url), theirs);

  await require("../shared/numbers/donorTotals").recomputeStoredTotals(q, ORG, ["d_f119_ada", "d_f119_bram", "d_f119_cleo", "d_f119_anon"]); await require("../shared/numbers/donorTotals").recomputeStoredTotals(q, NEXT, ["d_f119_next"]); await require("../shared/numbers/donorTotals").recomputeStoredTotals(q, FIRST, ["d_f119_first"]);
  clearTimeout(deadline); service.close(); await closeDb(); summary();
})().catch(e => { console.error(e); process.exit(1); });
