// tests/lib/comms4Checks.js · COMMS-4, for tests/comms1.test.js (§13-§15; extended there rather than a new suite).
//
//   §13 every old Public pages address and every old Communications tab lands on the right one of the four
//       tabs, and the rail has Communications and no Public pages.
//   §14 a Live page's card: its figure is the page's own (GET /giving-pages), and opens the rows that add up to it.
//   §15 an automatic thank-you turned on with only ONE of the two switches sends nothing; with both, it goes.
//       The card's switch is Settings' own switch, and the card writes nothing itself.
//   §16 a page's Edit and Use this are drawn for exactly the people the server lets in: an officer pressed Edit
//       and met "Admin access required" (main before it: no lib/pageEditor.js, and the button drawn for everyone).
//
// What makes it fail on main: lib/commsTabs.js doesn't exist and ?view=templates stays on Public pages (§13);
// GET /communications/made is a 404 and the list has no such card (§14, §15's source check).
// Planted: the organization's switch left out of the send decision turns §15's first check red.
"use strict";
const fs = require("fs"), path = require("path"), http = require("http"), bcrypt = require("bcryptjs");
const { pathToFileURL } = require("url");
const { ok, login, api, q, BASE, SINK_PORT, civilToday, waitFor } = require("../helpers");
const ROOT = path.join(__dirname, "..", "..");
const ORG = "org_comms4t", ACCT = "acct_comms4t", PW = "loadtest1234", sys = "'system:test','COMMS-4 suite'";

async function wipe() {
  const all = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name NOT IN ('orgs','fin_audit_log')`)).map(r => r.t);
  for (let i = 0; i < 3; i++) for (const t of all) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).catch(() => {});
}

async function addresses() {
  const url = f => pathToFileURL(path.join(ROOT, "client/src/lib", f)).href;
  const U = await import(url("appUrls.js")), C = await import(url("commsTabs.js")).catch(() => null), N = await import(url("navGroups.js"));
  const lands = href => {
    const u = new URL(href, "https://x"), r = U.parseAppUrl(u.pathname, u.search, "") || {}, o = r.opts || {};
    const p = C ? C.commsPlace(o.subtab || u.searchParams.get("subtab"), { templateId: o.templateId, campaignId: o.campaignId }) : {};
    return [r.tab, p.tab, p.panel || p.section || p.kind || ""].join(" ").trim();
  };
  const want = {
    "/app/publicpages": "communications made", "/app/publicpages?view=pages": "communications made",
    "/app/publicpages?view=templates": "communications templates", "/app/publicpages?view=templates&page=gp_1": "communications templates",
    "/app/publicpages?view=brand": "communications brand",
    "/app/communications": "communications made", "/app/communications?subtab=hub": "communications made",
    "/app/communications?subtab=campaigns": "communications sending", "/app/communications?subtab=milestones": "communications sending drafts",
    "/app/communications?subtab=templates": "communications templates", "/app/communications?subtab=emailtemplates": "communications templates",
    "/app/communications?subtab=letters": "communications made letters", "/app/communications?subtab=audience": "communications sending audience",
    "/app/communications?subtab=analytics": "communications sending analytics", "/app/communications?subtab=sequences": "communications sending sequences",
    "/app/communications?subtab=emailtool": "communications sending emailtool", "/app/communications?subtab=surveys": "communications sending surveys",
  };
  const wrong = Object.entries(want).map(([h, w]) => [h, w, lands(h)]).filter(([, w, got]) => w !== got);
  ok("§13 every old Public pages and Communications address lands on the right tab", wrong.length === 0, wrong);
  const rail = JSON.stringify(N.NAV_GROUPS || N.GROUPS || N.default || N);
  ok("§13 the rail has Communications and no Public pages", /communications/.test(rail) && !/publicpages/.test(rail), rail.slice(0, 300));
}

async function cards(tok) {
  const made = await api("GET", "/communications/made", tok), list = (await api("GET", "/public-pages", tok)).body || {};
  const row = (list.tabs || []).flatMap(t => t.rows).find(r => r.id === "gp_c4") || {};
  const own = ((await api("GET", "/giving-pages", tok)).body || []);
  const page = (Array.isArray(own) ? own : own.pages || []).find(p => p.id === "gp_c4") || {};
  ok("§14 Everything answers, and the page is Live on it", made.status === 200 && Array.isArray(made.body.emails) && row.status === "live", { made: made.status, row: row.status });
  const src = (row.figure && row.figure.source) || {}, own2 = page.raised_source || {};
  ok("§14 the card's figure is the page's own: the same amount, from the same source",
    row.figure && row.figure.value === 250 && Number(page.raised_amount) === 250 && src.key === own2.key && JSON.stringify(src.params) === JSON.stringify(own2.params), { card: row.figure, own: [page.raised_amount, own2] });
  const open = s => api("GET", `/figures/${s.key || "none"}/rows?${new URLSearchParams(s.params || {})}&pageSize=50`, tok);
  const rows = ((await open(src)).body || {}).rows || [];
  ok("§14 it opens the two gifts, and they add up to it to the cent", rows.length === 2 && rows.reduce((c, r) => c + Math.round(Number(r.amount) * 100), 0) === 25000, rows.map(r => [r.name, r.amount]));
  const uses = ((await api("GET", "/public-pages/brand", tok)).body || {}).uses || {};
  const brand = (await api("GET", "/figures/brand-uses/rows?pageSize=200", tok)).body || {};
  ok("§14 \"on N pages and emails\" opens N rows", uses.value > 0 && brand.totalRows === uses.value && brand.rows.length === uses.value, { says: uses.value, rows: brand.totalRows });
}

async function oneSwitch(tok) {
  const src = fs.existsSync(path.join(ROOT, "client/src/components/communications/SentForYou.jsx")) ? fs.readFileSync(path.join(ROOT, "client/src/components/communications/SentForYou.jsx"), "utf8") : "";
  ok("§15 the card's switch is Settings' own, and the card writes nothing itself", /<MailTypeSwitch typeKey=\{key\}/.test(src) && !/apiWrite|method:\s*"(POST|PUT|PATCH)"/.test(src));
  const got = [];
  const sink = await new Promise(done => {
    const s = http.createServer((rq, rs) => { let b = ""; rq.on("data", c => (b += c)); rq.on("end", () => { try { got.push(JSON.parse(b)); } catch { /* not json */ } rs.writeHead(200, { "Content-Type": "application/json" }); rs.end('{"id":"sink_c4"}'); }); });
    s.once("error", () => done(null)); s.listen(SINK_PORT, () => done(s));
  });
  ok("§15 fixture: the mail sink is listening", !!sink, SINK_PORT);
  const mine = () => got.filter(m => JSON.stringify(m.to || "").includes("isolde.marrack@comms4.test"));
  const stripe = require("stripe")("sk_test_dummy");
  const gift = async n => {
    const payload = JSON.stringify({ id: "evt_c4_" + n, type: "payment_intent.succeeded", account: ACCT, data: { object: { id: "pi_c4_" + n, amount_received: 4000 + n, receipt_email: "isolde.marrack@comms4.test", metadata: { donor_name: "Isolde Marrack" } } } });
    const r = await fetch(BASE + "/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": stripe.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest" }) }, body: payload });
    return r.status;
  };
  const held = async why => waitFor(async () => (await q(`SELECT 1 FROM mail_blocked WHERE org_id=$1 AND kind='receipt' AND held_reason=$2 AND sent_at IS NULL`, [ORG, why])).length > 0, { timeout: 15000 }).then(Boolean);
  const flip = on => api("POST", "/mail-types/gift_receipt", tok, on ? { on: true, audience: "everyone", confirm: true, from: "communications" } : { on: false });
  const settle = ms => new Promise(r => setTimeout(r, ms));
  try {
    // Hers on, Steward's off.
    await q(`UPDATE orgs SET emails_enabled=false WHERE id=$1`, [ORG]); await settle(5200);   // the organization gate keeps its answer 5 s
    const on = await flip(true);
    await gift(1);
    const h1 = await held("org_mail_off"); await settle(800);
    ok("§15 hers on, the organization's off: the gift's receipt is held and nothing goes out", on.status === 200 && h1 && mine().length === 0, { flip: on.status, held: h1, sent: mine().length });
    // Steward's on, hers off.
    await flip(false);
    await q(`UPDATE orgs SET emails_enabled=true WHERE id=$1`, [ORG]); await settle(5200);
    await gift(2);
    const h2 = await held("type_off"); await settle(800);
    ok("§15 the organization's on, hers off: held, and nothing goes out", h2 && mine().length === 0, { held: h2, sent: mine().length });
    // Both: it goes, so the two silences above mean something.
    await flip(true);
    await gift(3);
    await waitFor(async () => mine().length > 0, { timeout: 15000 });
    ok("§15 with both on, the next gift gets its one receipt", mine().length === 1, got.map(m => [m.to, m.subject]));
  } finally { if (sink) await new Promise(r => sink.close(r)); }
}

async function whoEdits(tok) {
  const P = await import(pathToFileURL(path.join(ROOT, "client/src/lib/pageEditor.js")).href).catch(() => null);
  const staff = await login("comms4s@test.local", PW), wrong = [];
  for (const [t, isAdmin] of [[tok, true], [staff, false]]) {
    const row = (((await api("GET", "/public-pages", t)).body || {}).tabs || []).flatMap(x => x.rows).find(r => r.id === "gp_c4") || {};
    const opens = (await api("GET", "/giving-pages/gp_c4/page", t)).status === 200;
    const makes = (await api("POST", "/giving-pages", t, { title: "Made by the walk" })).status !== 403;
    const drawn = P ? [P.mayEditPage(row.edit, isAdmin), P.mayMakePage({ kind: "look" }, isAdmin)] : [!!row.edit, true];
    if (drawn[0] !== opens || drawn[1] !== makes || opens !== isAdmin) wrong.push({ isAdmin, drawn, opens, makes });
  }
  ok("§16 Edit and Use this on a page are drawn for exactly the people the server lets in", wrong.length === 0, wrong);
  const src = f => fs.readFileSync(path.join(ROOT, "client/src/components", f), "utf8");
  ok("§16 …by the one rule, on every screen with a page card", ["communications/Everything.jsx", "publicPages/PageCard.jsx", "publicPages/TemplatesView.jsx"].every(f => /lib\/pageEditor/.test(src(f))));
}

module.exports = async function comms4() {
  await wipe();
  try {
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,emails_enabled,onboarded_at,stripe_account_id,stripe_connected,legal_name,ein,receipt_address,receipts_enabled)
             VALUES ($1,'Comms Four Trust (test)','comms4t',1,'active','team','America/New_York',true,NOW(),$2,true,'Comms Four Trust, Inc.','84-7654321','12 Pier Road, Salem, MA 01970',true)`, [ORG, ACCT]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_c4',$1,'comms4@test.local',$2,'Odile Varga','admin')`, [ORG, bcrypt.hashSync(PW, 4)]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_c4s',$1,'comms4s@test.local',$2,'Piet Lanver','staff')`, [ORG, bcrypt.hashSync(PW, 4)]);
    await q(`INSERT INTO giving_pages (id,org_id,slug,title,status,created_by,created_by_name) VALUES ('gp_c4',$1,'pier','Keep the pier open','active',${sys})`, [ORG]);
    for (const [id, name, amt] of [["d_c4_a", "Quill Ambrose", 100], ["d_c4_b", "Rhea Tolland", 150]]) {
      await q(`INSERT INTO donors (id,org_id,name,created_by,created_by_name) VALUES ($1,$2,$3,${sys})`, [id, ORG, name]);
      await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,giving_page_id,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'gp_c4',${sys})`, ["g_" + id, ORG, id, amt, civilToday()]);
    }
    await q(`INSERT INTO accounts (id,org_id,code,name,type,active) VALUES ('acc_c4',$1,'4010','Contributions','revenue',true)`, [ORG]);
    await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ('ff_c4',$1,'General Operating',false)`, [ORG]);
    const tok = await login("comms4@test.local", PW);
    await addresses();
    await cards(tok);
    await whoEdits(tok);
    await oneSwitch(tok);
  } finally { await wipe().catch(() => {}); }
};
