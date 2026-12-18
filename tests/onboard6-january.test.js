// tests/onboard6-january.test.js · ONBOARD-6. /ops's JANUARY 1 CARD: SIX CHECKS, EACH GREEN ONLY WHEN THE REAL RUN WOULD SUCCEED.
//
// Two made-up orgs. Larkspur pays once a year on January 1 (a close link she signed, a card on file, a Stripe stand-in
// that keeps state). Fernmoss moved from another system and signed MIGRATE-1's sheet. Each defect the brief names is
// planted, the card is rechecked and goes red (or amber), then the defect is taken away and the same check goes green:
//
//   §1 a card that expires before the charge date → Charge red, "Card expires 12/YY"; a later card → green
//   §2 an EIN of 000000000 → Statements red; a donor with no email and no address → counted and opened; fixed → green
//   §3 a gift edited after the sheet was signed → Data amber, "Changed since signed", opening that gift
//   §4 one unthanked gift after the start date and one before it → only the first counts, Home's count
//   §5 an expired invite → People red; gone → green; the order's signer with no mobile → amber
//   §6 the door: a non-super-admin gets 404 and no card; the 6 AM run is kept once a day
//
// Reads only, nothing sends: the server's mail goes to a local sink, Stripe is a stand-in on BILLING_MOCK_PORT.
"use strict";
const http = require("http");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb, BILLING_MOCK_PORT, SINK_PORT } = require("./helpers");
const { testNow } = require("./clock");
const F = require("../shared/numbers/orderFigures");
const { orgToday } = require("../shared/numbers/orgTime");
const PLAN = require("../server/receipts/statementPlan");

const PASS = "loadtest1234", ZONE = "America/New_York";
const HQ = "org_onb6hq", LARK = "org_onb6lark", FERN = "org_onb6fern", ORGS = [HQ, LARK, FERN];
const SUPER = "onb6-super@example.org", STAFF = "onb6-staff@example.org", LARK_ADMIN = "onb6-lark@example.org", FERN_ADMIN = "onb6-fern@example.org";
const SUB = "sub_onb6_lark", CLOSE = "cl_onb6_lark";
const today = orgToday({ timezone: ZONE }, new Date(testNow()));
const YEAR = PLAN.defaultYear(today);                                   // the statements' year (this one from November)
const JAN = `${Number(today.slice(5, 7)) === 1 ? Number(today.slice(0, 4)) : Number(today.slice(0, 4)) + 1}-01`;
const JAN1 = `${JAN}-01`, CHARGE_AT = F.noonIn(JAN1, ZONE);
const START = `${YEAR}-06-01T16:00:00Z`;                                // the day these orgs started with Steward
const unix = ms => Math.floor(ms / 1000);

// ── Stripe, keeping state ──────────────────────────────────────────────────
const subs = new Map();
const card = (expMonth, expYear) => ({ id: "pm_onb6", object: "payment_method", type: "card", card: { brand: "visa", last4: "4242", exp_month: expMonth, exp_year: expYear } });
function makeSub(cents, pm) {
  subs.set(SUB, { id: SUB, object: "subscription", status: "trialing", customer: { id: "cus_onb6", object: "customer", invoice_settings: { default_payment_method: null } },
    trial_end: unix(CHARGE_AT.getTime()), cancel_at_period_end: false, cancel_at: null, metadata: { closeLinkId: CLOSE }, default_payment_method: pm, latest_invoice: null,
    items: { data: [{ id: "si_onb6", current_period_end: unix(CHARGE_AT.getTime()), price: { id: "price_onb6", unit_amount: cents, currency: "usd", recurring: { interval: "year", interval_count: 1 } } }] } });
}
function billing() {
  return http.createServer((req, res) => {
    let b = ""; req.on("data", c => b += c);
    req.on("end", () => {
      const p = new URL(req.url, "http://x").pathname, f = Object.fromEntries(new URLSearchParams(b));
      res.setHeader("Content-Type", "application/json");
      const send = (o, code = 200) => { res.statusCode = code; res.end(JSON.stringify(o)); };
      const missing = () => send({ error: { type: "invalid_request_error", code: "resource_missing", message: "No such object" } }, 404);
      let m;
      if (p === "/v1/subscriptions") return send({ object: "list", has_more: false, data: [...subs.values()] });
      if ((m = p.match(/^\/v1\/subscriptions\/([^/]+)$/))) return subs.has(m[1]) ? send(subs.get(m[1])) : missing();
      if (p === "/v1/invoices/create_preview") { const s = subs.get(f.subscription); return s ? send({ object: "invoice", amount_due: s.items.data[0].price.unit_amount }) : missing(); }
      missing();
    });
  });
}
const sink = () => http.createServer((req, res) => { req.resume(); req.on("end", () => { res.setHeader("Content-Type", "application/json"); res.end(`{"id":"sunk_onb6"}`); }); });
const listen = (s, port) => new Promise((ok_, no) => { s.once("error", no); s.listen(port, ok_); });

async function wipe(org) {
  const tables = (await q(`SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.table_name);
  for (let pass = 0; pass < 4; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [org]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [org]).then(() => true).catch(() => false)) return;
  }
}
async function mkUser(id, org, email, role, superAdmin = false) {
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,is_super_admin) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [id, org, email, bcrypt.hashSync(PASS, 4), email.split("@")[0], role, superAdmin]);
}
async function mkOrg(id, name, extra = "") {
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,org_kind,legal_name,ein,receipt_address,receipts_enabled)
           VALUES ($1,$2,$3,1,'active','team',$4,'customer',$5,'84-2716395','1 Test Way, Testville, TS 00000',true)`, [id, name, id.replace(/_/g, "-"), ZONE, `${name}, Inc.`]);
  if (extra) await q(`UPDATE orgs SET ${extra} WHERE id=$1`, [id]);
}

const recheck = async sup => {
  const r = await api("POST", "/ops/january/recheck", sup, {});
  return { status: r.status, run: (r.body && r.body.run) || { orgs: [] } };
};
const orgIn = (run, id) => (run.orgs || []).find(o => o.orgId === id);
const chk = (run, id, key) => ((orgIn(run, id) || { checks: {} }).checks[key]) || { state: "absent", line: "", rows: [] };

(async () => {
  console.log("ONBOARD-6: the January 1 card\n");
  const servers = [billing(), sink()];
  await listen(servers[0], BILLING_MOCK_PORT); await listen(servers[1], SINK_PORT).catch(() => servers.pop());
  for (const o of ORGS) await wipe(o);
  await q(`DELETE FROM close_links WHERE id=$1`, [CLOSE]);
  await q(`DELETE FROM users WHERE email LIKE 'onb6-%'`);
  await q(`DELETE FROM january_checks WHERE created_by LIKE 'u_onb6_%' OR created_by = 'system:onboard/january'`);

  await mkOrg(HQ, "Onboard Six HQ");
  await q(`UPDATE orgs SET org_kind='internal_test' WHERE id=$1`, [HQ]);
  // Larkspur: $1,490 a year, a signed close link, its free time ending at noon on January 1, a card on file.
  await q(`INSERT INTO close_links (id,org_name,contact_email,plan,status,price_cents,billing_every,created_at,created_by,created_by_name,target_org_id) VALUES ($1,'Larkspur Reading Room','onb6-lark@example.org','r500_yearly','completed',149000,'year',NOW(),'u_onb6_super','Super',$2)`, [CLOSE, LARK]);
  await mkOrg(LARK, "Larkspur Reading Room", `plan='r500_yearly', close_link_id='${CLOSE}', stripe_subscription_id='${SUB}', subscription_status='trialing', trial_ends_at='${CHARGE_AT.toISOString()}', billing_card_last4='4242', data_in_at='${START}'`);
  await mkOrg(FERN, "Fernmoss Garden Trust");
  await mkUser("u_onb6_super", HQ, SUPER, "admin", true); await mkUser("u_onb6_staff", HQ, STAFF, "staff");
  await mkUser("u_onb6_lark", LARK, LARK_ADMIN, "admin"); await mkUser("u_onb6_fern", FERN, FERN_ADMIN, "admin");
  const sup = await login(SUPER), staff = await login(STAFF), lark = await login(LARK_ADMIN), fern = await login(FERN_ADMIN);

  // Larkspur's people, each gift through the gift route (recordGift), all dated in the statements' year.
  const person = async (tok, body) => { const r = await api("POST", "/donors", tok, body); return r.body.id || (r.body.donor && r.body.donor.id); };
  const gift = async (tok, id, amount, date) => { const r = await api("POST", `/donors/${id}/gifts`, tok, { amount, date, type: "Donation" }); return r.body && (r.body.id || (r.body.gift && r.body.gift.id)); };
  const ada = await person(lark, { name: "Ada Quillfeather", email: "ada.quill@example.org", address: "12 Elm St", city: "Testville", state: "TS", zip: "00001" });
  const hush = await person(lark, { name: "Hollis Underbrook" });   // no email, no address
  await q(`UPDATE donors SET created_at=$2 WHERE org_id=$1`, [LARK, START]);
  const before = await gift(lark, ada, 40, `${YEAR}-03-02`);   // before Larkspur started with Steward: never owed a thank-you
  const after = await gift(lark, hush, 75, `${YEAR}-07-15`);   // after it: owed
  ok("§0 the fixture's gifts went in through the gift route", !!before && !!after, { before, after });

  // ── §1 Charge ──
  console.log("— §1 · Charge —");
  makeSub(149000, card(12, Number(JAN.slice(0, 4)) - 1));
  let r = await recheck(sup);
  const c1 = chk(r.run, LARK, "charge");
  const yy = String(Number(JAN.slice(0, 4)) - 1).slice(-2);
  ok("§1 Recheck runs and Larkspur is on the card", r.status === 200 && !!orgIn(r.run, LARK), [r.status, (r.run.orgs || []).map(o => o.orgId)]);
  ok(`§1 a card that expires before the charge date: Charge red, "Card expires 12/${yy}, before the Jan 1 charge"`, c1.state === "red" && c1.line.includes(`Card expires 12/${yy}, before the Jan 1 charge`), c1);
  const nc = (await api("GET", "/admin/next-charges", sup)).body.rows.find(x => x.orgId === LARK) || {};
  ok("§1 the line's amount and day are /admin's Next charges, to the cent", c1.rows[0] && c1.rows[0].cents === nc.amountCents && c1.rows[0].date === nc.on && nc.amountCents === 149000 && nc.on === JAN1, [c1.rows[0], nc.amountCents, nc.on]);
  makeSub(149000, card(8, Number(JAN.slice(0, 4)) + 2));
  r = await recheck(sup);
  const c2 = chk(r.run, LARK, "charge");
  ok("§1 a card good past the charge: Charge green, $1,490.00 on Jan 1, card ending 4242, from the close link", c2.state === "green" && c2.line.startsWith("$1,490.00 on Jan 1, card ending 4242"), c2);
  makeSub(99000, card(8, Number(JAN.slice(0, 4)) + 2));
  r = await recheck(sup);
  ok("§1 Stripe would charge another amount: Charge red, saying both", chk(r.run, LARK, "charge").state === "red" && /Steward says \$1,490.*Stripe will charge \$990/.test(chk(r.run, LARK, "charge").line), chk(r.run, LARK, "charge"));
  makeSub(149000, card(8, Number(JAN.slice(0, 4)) + 2));
  ok("§1 an org with no charge in January says so, and isn't red", chk(r.run, FERN, "charge").state === "absent" || chk(r.run, FERN, "charge").state === "none", chk(r.run, FERN, "charge"));

  // ── §2 Statements ──
  console.log("— §2 · Statements —");
  await q(`UPDATE orgs SET ein='000000000' WHERE id=$1`, [LARK]);
  r = await recheck(sup);
  let s = chk(r.run, LARK, "statements");
  ok("§2 an EIN of 000000000: Statements red, naming the EIN", s.state === "red" && /EIN/.test(s.line), s.line);
  ok("§2 the donor with neither an email nor an address is counted and opened", /1 donor of 2 has neither an email nor an address/.test(s.line) && s.rows.length === 1 && s.rows[0].id === hush, [s.line, s.rows]);
  const plan = await PLAN.planYear((sql, p = []) => { let i = 0; return q(sql.replace(/\?/g, () => "$" + (++i)), p); }, LARK, YEAR, { today });
  ok("§2 how many and the total are the statement plan's", s.line.includes(`make 2 statements for ${YEAR}, $115.00 in all`) && plan.all.length === 2, [s.line, plan.all.length]);
  await q(`UPDATE orgs SET ein='84-2716395' WHERE id=$1`, [LARK]);
  await api("PUT", `/donors/${hush}`, lark, { name: "Hollis Underbrook", address: "4 Birch Ln", city: "Testville", state: "TS", zip: "00002" });
  r = await recheck(sup); s = chk(r.run, LARK, "statements");
  ok("§2 a real EIN and an address for print: Statements green", s.state === "green" && !s.rows.length, s);

  // ── §3 Data ──
  console.log("— §3 · Data —");
  ok("§3 Larkspur answered Looks right: Data green", chk(r.run, LARK, "data").state === "green" && /Looks right/.test(chk(r.run, LARK, "data").line), chk(r.run, LARK, "data"));
  const R = await import("../shared/sheetRead.js");
  const csv = `Name,Email,Address,City,State,Zip,Amount,Date\nMarisol Thrushwood,marisol.t@example.org,9 Oak Rd,Testville,TS,00003,250.00,${YEAR}-08-02\nQuentin Larchmere,quentin.l@example.org,3 Ash Ct,Testville,TS,00004,125.00,${YEAR}-09-10\n`;
  const body = { fileName: "fernmoss.csv", sheets: [{ name: "fernmoss", grid: R.gridFromText(csv) }], answers: {} };
  const u = (await api("POST", "/sheet-import/understand", fern, body)).body;
  const c = await api("POST", "/sheet-import/commit", fern, { ...body, fileKey: u.fileKey, files: [{ name: "fernmoss.csv", bytes: Buffer.byteLength(csv), sha256: crypto.createHash("sha256").update(csv).digest("hex") }] });
  ok("§3 Fernmoss's file imported", c.status === 201, [c.status, JSON.stringify(c.body).slice(0, 200)]);
  await q(`UPDATE donors SET created_at=$2 WHERE org_id=$1`, [FERN, START]);
  r = await recheck(sup);
  ok("§3 nothing confirmed yet: Data red", chk(r.run, FERN, "data").state === "red", chk(r.run, FERN, "data"));
  const imp = (await api("GET", "/migrations", fern)).body, s0 = (imp.suggestions || [])[0] || { imports: [] };
  const mig = (await api("POST", "/migrations", fern, { system: s0.system || "spreadsheet", importIds: s0.imports.map(i => i.id) })).body.id;
  const sheet = (await api("GET", `/migrations/${mig}`, fern)).body;
  const signed = await api("POST", `/migrations/${mig}/sign`, fern, { name: "Imogen Fernsby", title: "Treasurer", stateKey: sheet.stateKey });
  r = await recheck(sup);
  ok("§3 the sheet signed, nothing changed: Data green", signed.status === 201 && chk(r.run, FERN, "data").state === "green", [signed.status, signed.body, chk(r.run, FERN, "data")]);
  const [g] = await q(`SELECT id, amount FROM gifts WHERE org_id=$1 AND import_id IS NOT NULL ORDER BY amount DESC LIMIT 1`, [FERN]);
  const edit = await api("PUT", `/gifts/${g.id}`, fern, { amount: Number(g.amount) + 5 });
  r = await recheck(sup);
  const d = chk(r.run, FERN, "data");
  ok("§3 a gift edited after signing: Data amber, Changed since signed, opening that gift", edit.status === 200 && d.state === "amber" && /^Changed since signed on [A-Z][a-z]{2} \d{1,2}/.test(d.line) && d.rows.length === 1 && d.rows[0].id === g.id, [edit.status, d]);

  // ── §4 Thank-yous ──
  console.log("— §4 · Thank-yous —");
  const t = chk(r.run, LARK, "thanks");
  ok("§4 only the gift after the start date is waiting: 1 gift, $75.00", t.state === "red" && t.total === 1 && t.rows.length === 1 && t.rows[0].id === after && /1 gift since Jun 1 is waiting for a thank-you, \$75\.00 in all/.test(t.line), t);
  const home = ((await api("GET", "/home/cards", lark)).body || {}).thankYous || {};
  ok("§4 the count and dollars are Home's Thank-yous card's, from the same start day", home.n === t.total && home.cents === 7500 && home.since === `${YEAR}-06-01`, [home.n, home.cents, home.since, t.total]);

  // ── §5 People ──
  console.log("— §5 · People —");
  ok("§5 the admin signed in today: People green", chk(r.run, LARK, "people").state === "green", chk(r.run, LARK, "people"));
  await q(`INSERT INTO invites (id,org_id,email,token,role,invited_by,expires_at,created_at) VALUES ('inv_onb6',$1,'onb6-late@example.org',$2,'staff','u_onb6_lark',$3,$4)`,
    [LARK, crypto.randomBytes(16).toString("hex"), new Date(testNow() - 2 * 86400000).toISOString(), new Date(testNow() - 9 * 86400000).toISOString()]);
  r = await recheck(sup);
  const p = chk(r.run, LARK, "people");
  ok("§5 an expired invite: People red, naming when it was sent", p.state === "red" && /1 invite expired without being accepted \(sent [A-Z][a-z]{2} \d{1,2}\)/.test(p.line) && p.rows.some(x => x.id === "inv_onb6"), p);
  await q(`DELETE FROM invites WHERE id='inv_onb6'`);
  r = await recheck(sup);
  ok("§5 the invite gone: People green again", chk(r.run, LARK, "people").state === "green", chk(r.run, LARK, "people"));
  // Item 7: the person who signed the order has no mobile number on file → amber, naming them; with one → green.
  await q(`INSERT INTO order_signatures (id,org_id,start_link_id,order_number,order_version,snapshot,snapshot_sha256,terms_version,signer_name,signer_title,signer_email,signed_at,first_charge_at,created_by,created_by_name,signer_phone)
           VALUES ('osg_onb6',$1,'sl_onb6','SO-ONB6',1,'{}'::jsonb,'x','t','Wren Halloway','Director','onb6-lark@example.org',NOW(),NOW(),'system:test','test',NULL)`, [LARK]);
  r = await recheck(sup);
  const ps = chk(r.run, LARK, "people");
  ok("§5 the order's signer has no mobile number on file: People amber, naming them and opening that row",
    ps.state === "amber" && /Wren Halloway, who signed the order, has no mobile number on file\./.test(ps.line) && ps.rows.some(x => x.type === "signer" && x.name === "Wren Halloway"), ps);
  // A signature is never edited (trigger): the newer one, with a mobile, is what the check reads.
  await q(`INSERT INTO order_signatures (id,org_id,start_link_id,order_number,order_version,snapshot,snapshot_sha256,terms_version,signer_name,signer_title,signer_email,signed_at,first_charge_at,created_by,created_by_name,signer_phone)
           VALUES ('osg_onb6b',$1,'sl_onb6b','SO-ONB6',2,'{}'::jsonb,'y','t','Wren Halloway','Director','onb6-lark@example.org',NOW() + interval '1 second',NOW(),'system:test','test','(859) 555-0142')`, [LARK]);
  r = await recheck(sup);
  ok("§5 with the signer's mobile on file: People green", chk(r.run, LARK, "people").state === "green", chk(r.run, LARK, "people"));
  await q(`DELETE FROM order_signatures WHERE id IN ('osg_onb6','osg_onb6b')`);

  // ── §6 The door, the kept run, the morning ──
  console.log("— §6 · The door —");
  const g1 = await api("GET", "/ops/january", sup);
  ok("§6 GET /ops/january draws the newest run, with when it ran", g1.status === 200 && g1.body.run && g1.body.run.ranAt && !!orgIn(g1.body.run, LARK), [g1.status, g1.body.run && g1.body.run.ranAt]);
  ok("§6 every org on the card has all six checks", (g1.body.run.orgs || []).every(o => ["charge", "statements", "data", "thanks", "mail", "people"].every(k => o.checks[k] && o.checks[k].state)));
  const st = await api("GET", "/ops/january", staff), sr = await api("POST", "/ops/january/recheck", staff, {});
  ok("§6 a non-super-admin gets no card and can't recheck", st.status === 404 && sr.status === 404 && !(st.body && st.body.run), [st.status, sr.status]);
  const qq = (sql, prm = []) => { let i = 0; return q(sql.replace(/\?/g, () => "$" + (++i)), prm); };
  const JAN_MOD = require("../server/onboard/january");
  const six = new Date(`${today}T11:30:00Z`).getTime();   // 6:30 AM in New York in winter, 7:30 in summer
  await q(`DELETE FROM january_checks WHERE kind='morning' AND day=$1`, [today]);
  // The morning's claim, in this process: the checks' own reads are stubbed (they ran for real above, through the server).
  const deps = { nextCharges: { nextCharges: async () => ({ rows: [], stripeRead: false, stripeError: "not read in this test" }), SUB_EXPAND: [] },
    statementPlan: { defaultYear: PLAN.defaultYear, planYear: async () => ({ all: [] }) }, receiptsReady: () => import("../shared/receiptsReady.js"),
    mail: { orgMaySendEmail: async () => ({ send: true }), donorMailDecisions: async () => new Map() }, mailPolicy: { REASON_SENTENCE: {} },
    mailTypes: { adminTypes: async () => ({ types: [] }) }, migrations: { latestSigned: async () => ({ moves: 0, signed: null }) }, thanksSince: async () => `${YEAR}-06-01` };
  const early = await JAN_MOD.morning({ query: qq, stripe: null, deps: { ...deps, nextCharges: { nextCharges: async () => { throw new Error("ran before 6"); } } }, now: new Date(`${today}T08:00:00Z`).getTime() });
  ok("§6 before 6 AM in New York the morning run waits", early.skipped === "before_6am", early);
  const m1 = await JAN_MOD.morning({ query: qq, stripe: null, deps, now: six }), m2 = await JAN_MOD.morning({ query: qq, stripe: null, deps, now: six + 60000 });
  const kept = await q(`SELECT COUNT(*)::int AS n FROM january_checks WHERE kind='morning' AND day=$1`, [today]);
  ok("§6 the 6 AM run is kept once a day", m1.ran === true && m2.skipped === "already_ran_today" && kept[0].n === 1, [m1, m2, kept[0]]);
  await q(`DELETE FROM january_checks WHERE kind='morning' AND day=$1 AND created_by='system:onboard/january'`, [today]);

  for (const o of ORGS) await wipe(o);
  await q(`DELETE FROM close_links WHERE id=$1`, [CLOSE]);
  await q(`DELETE FROM january_checks WHERE created_by LIKE 'u_onb6_%'`);
  for (const sv of servers) sv.close();
  await closeDb();
  summary();
})().catch(async e => { console.error(e); try { await closeDb(); } catch { /* closing */ } process.exit(1); });
