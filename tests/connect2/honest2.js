// tests/connect2/honest2.js: HONEST-2. BADGES, PUBLIC PAGES AND SETTINGS ONLY CLAIM WHAT'S TRUE,
// AND NO BUTTON LOOPS OR DIES. A part of connect2-sources (the integrations suite), no new suite.
//
//   §1  The census: every client surface that names a connection's state reads the one status
//       (server/connections/status.js, through flowParts.jsx). A new file drawing "Connected" or
//       "Healthy" on its own fails here. In a demo org a connection's badge is "Example" and its line
//       opens "Example: connecting is off in the demo."; a statement import says when it came in.
//   §3  Choose a plan / Upgrade land on Settings → Billing: no in-app link to the public pricing page,
//       the Billing section exists, and GET /billing/invoices answers with a sentence.
//   §4  Giving levels: blank and over-long values are refused with a message for the field (no 500);
//       the Atlas AI pointer names Your Data only when the switch is there; the Major gifts copy is a
//       full sentence; a revoked invite leaves the list at once.
//   §5  Suggested amounts typed 25, 50, 999, 250, 500 are saved and shown ascending.
//   §6  A draft carrying a note's label ("QA", "TEST", "About:") or naming nobody is refused, and a
//       draft built from an About note carries its meaning without the label, and the person's name.
//
//   §7  FIX-254. A demonstration organization connects no outside company, and its screens say so: Stripe, every
//       company in PROVIDERS that takes a key and one she adds herself are refused with one sentence before anything
//       is asked of them. A connection from before goes on. A demo takes no card on any way in. Every other kind of
//       organization connects and takes a card as before.
//
// HOW IT GOES RED (run against main first): Finance, the Stripe payments panel, the source tile and
// the setup steps said "Connected" on their own (§1 census); a demo card said Working (§1); the
// statement card said "brought in ." (§1); Choose a plan was <a href="/pricing"> and there was no
// Billing section (§3); a 40-digit level answered 500 (§4); the ladder kept 25, 50, 999, 250, 500
// (§5); guardDraft passed "QA A1 About:" and a draft to nobody (§6). A way in that stops asking the one rule (server/orgs/mayConnect.js,
// takesGifts.js) turns its own line of §7 red.

const fs = require("fs");
const http = require("http");
const crypto = require("crypto");
const path = require("path");
const bcrypt = require("bcryptjs");
const { testNow } = require("../clock");

const ORG = "org_c2hon2";
const ADMIN = "admin@c2hon2-fixture.org";
const ROOT = path.join(__dirname, "..", "..");
const read = p => { try { return fs.readFileSync(path.join(ROOT, p), "utf8"); } catch { return ""; } };   // a missing file reads empty, so its check is red, not a crash
const TABLES = ["gifts", "giving_sources", "imports", "donors", "portal_settings", "users"];
const DAY = 86400000;

async function reset(q) {
  for (let i = 0; i < 6; i++) {
    for (const t of TABLES) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).then(() => true).catch(() => false)) return;
    await new Promise(r => setTimeout(r, 300));
  }
}

// Every client file outside the public site that writes a connection-state word of its own.
function censusHits() {
  const files = [];
  (function walk(d) {
    for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) { if (!/marketing|node_modules/.test(f)) walk(f); }
      else if (/\.jsx?$/.test(e.name)) files.push(f);
    }
  })("client/src");
  const RE = /(?:^|[^\w])(?:>\s*(?:Stripe\s+)?(?:Connected|Healthy)\s*<|["'`](?:Stripe )?(?:Connected|Healthy)["'`]|<Status>Connected|>\s*Connected as\b)/;
  // A FlowWord's fallback (shown only until the card's flow has loaded) is the flow's own reader, not a word of its own.
  return files.filter(f => read(f).split("\n").some(l => RE.test(l.replace(/fallback=(["'])Connected\1/g, "")) && !/^\s*\/\//.test(l)));
}
// Files allowed to carry the word, and why. Anything else is a surface drawing a state of its own.
const CENSUS_OK = {
  "client/src/components/connections/flowParts.jsx": "the one place the flow words live",
  "client/src/components/ProfileRail.jsx": "the profile's 'Connected' section is related people, not a connection",
  "client/src/components/settings/GivingSourcesManager.jsx": "STATE_LABEL.connected is FlowWord's fallback and the tile's aria words",
  "client/src/components/InboxConnect.jsx": "a person's own mailbox address ('Connected as ada@…'), not a status.js connection",
  "client/src/pages/setup/ui.jsx": "the setup Email step's 'Connected as <mailbox>' (a person's inbox); QuickBooks there reads FlowWord",
};

// ── §7 · FIX-254 ─────────────────────────────────────────────────────────────
// Reads of the Stripe columns that don't choose the demo rule, because they speak of the connection itself (or of an
// organization asking to be listed) and never decide whether a card is taken: how many each file may have.
const LINK_ONLY = {
  "server/billing/adminOps.js": 2, "server/boot/helpers-8.js": 1, "server/connections/checkNow.js": 1,
  "server/connections/firstConnection.js": 1, "server/give/accounts.js": 1, "server/give/pageLive.js": 1 /* askStripe */, "server/give/recurring.js": 1 /* which methods the account has */,
  "server/onboard/guided.js": 1, "server/onboard/setupData.js": 2, "server/webhooks/stripe/connect.js": 3, "routes/support.js": 1, "routes/supporter.js": 1,
};
function kindlessReads() {
  const n = {};
  (function walk(d) {
    for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      const f = `${d}/${e.name}`;
      if (e.isDirectory()) { walk(f); continue; }
      if (!f.endsWith(".js")) continue;
      for (const m of read(f).matchAll(/SELECT\b(?:(?!\bFROM\b)[\s\S]){0,1500}?\bstripe_connected\b(?:(?!\bFROM\b)[\s\S]){0,1500}?\bFROM\b/g))
        if (!/org_kind/.test(m[0])) n[f] = (n[f] || 0) + 1;
    }
    if (d === "server") walk("routes");
  })("server");
  return Object.entries(n).filter(([f, c]) => c > (LINK_ONLY[f] || 0)).map(([f, c]) => `${f}: ${c}`);
}

const KINDS7 = ["demo", "customer", "prospect_trial", "internal_test"], id7 = k => `org_c2hon7_${k}`, slug7 = k => `honest-seven-${k.replace("_", "-")}`;
const TABLES7 = ["auction_bids", "auction_bidders", "auction_items", "auctions", "recurring_proposals", "gift_starts", "peer_fundraisers", "event_levels", "events", "membership_levels", "gift_page_links",
  "giving_pages", "connection_firsts", "giving_source_messages", "giving_sources", "tasks", "threads", "gifts", "donors", "portal_settings", "users"];
async function reset7(q) {
  for (const k of KINDS7) for (let i = 0; i < 4; i++) {
    for (const t of TABLES7) await q(`DELETE FROM ${t} WHERE org_id=$1`, [id7(k)]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [id7(k)]).then(() => true).catch(() => false)) break;
    await new Promise(r => setTimeout(r, 300));
  }
}

async function demoConnectsNothing({ BASE, ok, login, api, q, mockPort }) {
  const { PROVIDERS } = await import(path.join(ROOT, "shared", "givingSources.js"));
  const { openBag } = await import(path.join(ROOT, "shared", "secretBox.js"));
  process.env.STEWARD_CREDENTIAL_KEY = process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789";
  const EXP = require("../../server/give/examplePage"), WORDS = label => `In the demo, connecting is turned off. In your own account this connects ${label}.`;
  // The stand-ins: every call is kept. `asked()` says how many since the last time it was asked.
  const calls = []; let read7 = 0;
  const asked = () => { const n = calls.slice(read7); read7 = calls.length; return n; };
  const answer = (rq, rs) => { let b = ""; rq.on("data", c => { b += c; }).on("end", () => {
    const p = new URL(rq.url, "http://x").pathname; calls.push(`${rq.method} ${p}`); let o = { id: `x_${calls.length}`, object: "list", data: [], has_more: false, meta: { last_page: 1 }, links: { next: null } };
    if (p === "/v1/accounts") o = { id: `acct_hon7_${calls.length}`, object: "account", charges_enabled: false };
    else if (p === "/v1/account_links") o = { object: "account_link", url: "https://connect.stripe.test/setup" };
    else if (/^\/v1\/accounts?\b/.test(p)) o = { id: "acct_hon7", object: "account", charges_enabled: true, payouts_enabled: true, details_submitted: true, capabilities: { card_payments: "active" } };
    else if (rq.method === "POST" && p === "/v1/checkout/sessions") o = { id: `cs_hon7_${calls.length}`, object: "checkout.session", status: "open", url: "https://checkout.stripe.test/pay" };
    else if (rq.method === "POST" && p === "/v1/payment_links") o = { id: "plink_hon7", object: "payment_link", url: "https://buy.stripe.test/x" };
    else if (rq.method === "POST" && p === "/v1/payment_intents") o = { id: "pi_hon7", object: "payment_intent", status: "succeeded" };
    else if (/oauth2\/token$/.test(p)) o = { access_token: "t", token_type: "Bearer" };
    else if (/reporting\/transactions$/.test(p)) o = { total_pages: 1, transaction_details: [] };
    else if (/^\/square\//.test(p)) o = { payments: [], locations: [] };
    rs.writeHead(200, { "Content-Type": "application/json" }); rs.end(JSON.stringify(o)); }); };
  const servers = [];
  for (const port of [...new Set([mockPort, Number(process.env.STRIPE_MOCK_PORT || 5603)])]) {
    const s = http.createServer(answer); await new Promise((r, j) => s.once("error", j).listen(port, r)); servers.push(s);
  }
  const by = `'system:test','honest2 suite'`, soon = new Date(testNow() + 40 * DAY).toISOString().slice(0, 10), sha = t => crypto.createHash("sha256").update(t).digest("hex");
  // A plain form post, not followed: where it was sent, and the words it was sent there with.
  const form = async (p, body, json) => { const r = await fetch(BASE + p, { method: "POST", redirect: "manual", headers: { "Content-Type": json ? "application/json" : "application/x-www-form-urlencoded" }, body: json ? JSON.stringify(body) : new URLSearchParams(body) });
    const to = r.headers.get("location") || "", text = await r.text(); let j = {}; try { j = JSON.parse(text); } catch { /* a page */ }
    return { status: r.status, to: to || j.url || "", said: j.error || (/[?&]problem=/.test(to) ? new URL(to, "http://x").searchParams.get("problem") : text) }; };
  await reset7(q);
  try {
    const toks = {};
    for (const k of KINDS7) {
      const o = id7(k), u = n => `${n}_h7${k.replace("_", "")}`;
      await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,org_kind,timezone) VALUES ($1,'Rowan Test Trust',$2,1,'active','team',$3,'UTC')`, [o, slug7(k), k]);
      await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rowan Test','admin')`, [u("u"), o, `${k}@c2hon7-fixture.org`, bcrypt.hashSync("loadtest1234", 4)]);
      toks[k] = await login(`${k}@c2hon7-fixture.org`);
    }
    const rows = o => q(`SELECT id, provider, status FROM giving_sources WHERE org_id=$1 ORDER BY id`, [o]);
    const account = async o => (await q(`SELECT stripe_account_id FROM orgs WHERE id=$1`, [o]))[0].stripe_account_id;
    const D = id7("demo"), keys = p => Object.fromEntries(p.credentialFields.map(f => [f.name, "made-up-value"]));
    const refused = (r, label) => r.status === 409 && r.body.error === "demo_org" && r.body.sentence === WORDS(label) && r.body.message === WORDS(label);

    // Nothing starts in a demo, whichever company it is.
    asked();
    const st = await api("POST", "/stripe/connect", toks.demo, {});
    ok("§7 Stripe: refused in a demo, in one sentence", refused(st, "Stripe"), st);
    ok("§7 Stripe: nothing was asked of it and no account is on file", asked().length === 0 && !await account(D));
    const offered = await api("GET", "/giving-sources/providers", toks.demo);
    for (const p of Object.values(PROVIDERS).filter(x => x.mode === "api")) {
      const t = await api("POST", "/giving-sources/test", toks.demo, { provider: p.key, credentials: keys(p) });
      const r = await api("POST", "/giving-sources", toks.demo, { provider: p.key, credentials: keys(p) });
      ok(`§7 ${p.key}: refused in a demo before its key is tried, and nothing is saved`, refused(t, p.label) && refused(r, p.label) && asked().length === 0 && (await rows(D)).length === 0, { t, r });
      const says = (offered.body.providers || []).find(x => x.key === p.key);
      ok(`§7 ${p.key}: the screen has the same sentence before a key is asked for`, !!says && says.demoSentence === WORDS(p.label), says);
    }
    const own = await api("POST", "/giving-sources/custom", toks.demo, { name: "Harbor Pay" });
    ok("§7 a company she adds herself: refused in a demo, and nothing is saved", refused(own, "Harbor Pay") && (await rows(D)).length === 0, own);
    const file = await api("POST", "/giving-sources", toks.demo, { provider: "venmo", credentials: {} });
    ok("§7 a file is not a connection: a demo may still say it uses Venmo", file.status < 300, file);
    const listed = (await api("GET", "/connections", toks.demo)).body;
    ok("§7 GET /connections says this is a demo, so the cards answer before anything is pressed through", listed.demo === true, listed.demo);

    // Everybody else connects as before.
    for (const k of KINDS7.slice(1)) {
      asked();
      const s = await api("POST", "/stripe/connect", toks[k], {});
      ok(`§7 ${k}: Stripe's page opens and its account is on file`, s.status === 200 && /connect\.stripe\.test/.test(s.body.url || "") && /^acct_/.test(await account(id7(k)) || "") && asked().length >= 2, s);
      const p = await api("POST", "/giving-sources", toks[k], { provider: "paypal", credentials: { clientId: "own-client", clientSecret: "s" } });
      ok(`§7 ${k}: PayPal connects with its key`, p.status < 300 && asked().length > 0 && (await rows(id7(k))).some(r => r.provider === "paypal" && r.status === "active"), p);
    }
    ok("§7 nobody else is told connecting is off", ((await api("GET", "/giving-sources/providers", toks.customer)).body.providers || []).every(p => !p.demoSentence));

    // A connection from before it was a demo goes on: read, given a new key for the same account, disconnected.
    const C = id7("internal_test"), T = toks.internal_test, pp = (await rows(C)).find(r => r.provider === "paypal").id;
    await q(`UPDATE orgs SET org_kind='demo' WHERE id=$1`, [C]);
    asked();
    const chk = await api("POST", `/giving-sources/${pp}/sync`, T, {});
    ok("§7 a connection from before still reads", chk.status < 300 && asked().length > 0, chk);
    const again = await api("POST", "/giving-sources", T, { provider: "paypal", credentials: { clientId: "own-client", clientSecret: "new-secret" } });
    const bag = openBag((await q(`SELECT credentials_sealed FROM giving_sources WHERE id=$1`, [pp]))[0].credentials_sealed, { aad: C });
    ok("§7 …takes a new key for the same account, on the same row", again.status === 200 && again.body.id === pp && bag.clientSecret === "new-secret" && (await rows(C)).length === 1, again);
    asked();
    const other = await api("POST", "/giving-sources", T, { provider: "paypal", credentials: { clientId: "another-client", clientSecret: "x" } });
    ok("§7 …and refuses somebody else's account in its place", refused(other, "PayPal") && asked().length === 0 && openBag((await q(`SELECT credentials_sealed FROM giving_sources WHERE id=$1`, [pp]))[0].credentials_sealed, { aad: C }).clientId === "own-client", other);
    const off = await api("DELETE", `/giving-sources/${pp}`, T);
    ok("§7 …and can be disconnected", off.status < 300 && (await rows(C)).every(r => r.status === "disconnected"), off);
    const back = await api("POST", "/giving-sources", T, { provider: "paypal", credentials: { clientId: "own-client", clientSecret: "x" } });
    ok("§7 once disconnected, connecting it again is a new connection", refused(back, "PayPal"), back);

    // A demo takes no card, whatever it was connected to before. The same rows in a real organization do.
    const ways = {};
    for (const k of ["customer", "demo"]) {
      const o = id7(k), s = slug7(k), x = n => `${n}_h7${k}`, tok = toks[k];
      await q(`UPDATE orgs SET stripe_connected=true, stripe_account_id=$2, stripe_charges_enabled=NULL, stripe_refused_at=NULL WHERE id=$1`, [o, `acct_hon7_${k}`]);
      await q(`INSERT INTO portal_settings (org_id,enabled) VALUES ($1,true) ON CONFLICT (org_id) DO UPDATE SET enabled=true`, [o]);
      await q(`INSERT INTO donors (id,org_id,name,email,status,stripe_customer_id,express_pm_id,created_by,created_by_name) VALUES ($1,$2,'Mara Fixture',$3,'active','cus_h7','pm_h7',${by})`, [x("d"), o, `mara.${k}@c2hon7-fixture.org`]);
      await q(`INSERT INTO giving_pages (id,org_id,title,slug,status) VALUES ($1,$2,'Harbor Fund',$3,'active')`, [x("gp"), o, x("gp").replace(/_/g, "-")]);
      await q(`INSERT INTO peer_fundraisers (id,org_id,giving_page_id,name,email,slug,edit_token,status) VALUES ($1,$2,$3,'Pia Fixture',$4,$5,$5,'active')`, [x("pf"), o, x("gp"), `pia.${k}@c2hon7-fixture.org`, x("pf").replace(/_/g, "-")]);
      await q(`INSERT INTO membership_levels (id,org_id,name,price,term,active) VALUES ($1,$2,'Friend',25,'12_months',true)`, [x("ml"), o]);
      await q(`INSERT INTO events (id,org_id,name,event_type,date,status,public_slug,created_by,created_by_name) VALUES ($1,$2,'Shore Run','other',$3,'upcoming',$4,${by})`, [x("ev"), o, soon, x("ev").replace(/_/g, "-")]);
      await q(`INSERT INTO event_levels (id,org_id,event_id,kind,name,price,fmv,position,created_by,created_by_name) VALUES ($1,$2,$3,'ticket','Adult entry',40,10,0,${by})`, [x("el"), o, x("ev")]);
      const item = `aui_h7${k}00`, bid = x("bid");
      await q(`INSERT INTO auctions (id,org_id,title,public_slug,opens_at,closes_at,created_by) VALUES ($1,$2,'Harbor Auction',$3,NOW()-interval '9 days',NOW()-interval '1 day','system:test')`, [x("au"), o, x("au").replace(/_/g, "-")]);
      await q(`INSERT INTO auction_items (id,org_id,auction_id,title,starting_bid,bid_increment,closed_at,created_by) VALUES ($1,$2,$3,'Sail lesson',10,5,NOW()-interval '1 day','system:test')`, [item, o, x("au")]);
      await q(`INSERT INTO auction_bidders (id,org_id,auction_id,donor_id,name,email,bidder_number,token_hash,created_by) VALUES ($1,$2,$3,$4,'Mara Fixture',$5,1,$1,'system:test')`, [x("bdr"), o, x("au"), x("d"), `mara.${k}@c2hon7-fixture.org`]);
      await q(`INSERT INTO auction_bids (id,org_id,auction_id,item_id,bidder_id,amount,created_at,created_by) VALUES ($1,$2,$3,$4,$5,20,NOW()-interval '2 days','system:test')`, [bid, o, x("au"), item, x("bdr")]);
      await q(`INSERT INTO recurring_proposals (id,org_id,donor_id,kind,proposed_amount,proposed_interval,token_hash,expires_at,created_by,created_by_name) VALUES ($1,$2,$3,'create',30,'month',$4,NOW()+interval '7 days',${by})`, [x("rp"), o, x("d"), sha(x("rp"))]);
      const secret = process.env.JWT_SECRET || "local-test-secret", mac = crypto.createHmac("sha256", secret).update(`auction-pay|${item}|${bid}`).digest("base64url").slice(0, 32);
      const who = { firstName: "Mara", lastName: "Fixture", email: `mara.${k}@c2hon7-fixture.org`, amount: "25", frequency: "once" }, guest = { name: "Mara Fixture", email: who.email, amount: "25" };
      const pay = Buffer.from(JSON.stringify({ donorId: x("d"), orgId: o, k: "express", exp: Math.floor(testNow() / 1000) + 540 })).toString("base64url");
      const express = `${pay}.${crypto.createHmac("sha256", secret).update(pay).digest("base64url")}`;
      ways[k] = {};
      const go = async (name, f) => { asked(); const r = await f(); ways[k][name] = { ...r, charged: asked().filter(c => /^POST \/v1\/(checkout\/sessions|payment_links|payment_intents)$/.test(c)).length }; };
      await go("the giving page", () => form(`/donate/${s}`, { ...who, givingPageId: x("gp") }, true));
      await go("a monthly gift", () => form(`/donate/${s}`, { ...who, frequency: "monthly" }, true));
      await go("a peer page", () => form(`/donate/${s}`, { ...who, givingPageId: x("gp"), peerFundraiserId: x("pf") }, true));
      await go("a membership", () => form(`/donate/${s}`, { ...who, membershipLevelId: x("ml") }, true));
      await go("a ticket", () => form(`/e/${x("ev").replace(/_/g, "-")}/checkout`, { ...guest, levelId: x("el"), quantity: "1" }));
      await go("a gift on an event page", () => form(`/e/${x("ev").replace(/_/g, "-")}/give`, guest));
      await go("a won auction item", () => form(`/auction/pay/${item}.${mac}`, {}));
      await go("an invitation to give monthly", () => form("/recurring/proposal/confirm", { token: x("rp") }));
      await go("one tap with a saved card", () => form(`/express/${s}/charge`, { session: express, amount: 25 }, true));
      const staff = async (p, b) => { const r = await api("POST", p, tok, b); return { status: r.status, to: r.body.url || "", said: r.body.error || r.body.message || "" }; };
      await go("a payment link for one donor", () => staff("/stripe/donation-page", { donorName: "Mara Fixture", donorEmail: who.email, amount: 25 }));
      await go("a campaign's payment link", () => staff("/stripe/campaign-link", { campaignName: "Harbor Fund" }));
    }
    const said = { "a ticket": EXP.EXAMPLE_EVENT, "a gift on an event page": EXP.EXAMPLE_EVENT, "a won auction item": "", "one tap with a saved card": "" };
    for (const [name, real] of Object.entries(ways.customer)) {
      const demo = ways.demo[name], words = name in said ? said[name] : EXP.EXAMPLE;
      ok(`§7 ${name}: a real organization's reaches Stripe`, real.charged >= 1, real);
      ok(`§7 ${name}: a demo's never does${words ? ", and says it is an example" : ""}`, demo.charged === 0 && !/stripe\.test/.test(demo.to) && (!words || String(demo.said).includes(words.slice(0, 150))), demo);
    }
    const page = await api("GET", `/org/${slug7("demo")}/public`, null);
    ok("§7 a demo's giving page is an example even with an account on file", page.status === 200 && page.body.example === EXP.EXAMPLE, page.body && page.body.example);
    const half = (((await api("GET", "/connections", toks.demo)).body.cards || []).find(c => c.id === "own_stripe") || {}).parts?.find(p => p.key === "pages");
    ok("§7 a demo's Stripe card doesn't say its pages take gifts", !!half && half.connected === true && /take no gifts/.test(half.sentence), half);
    ok("§7 nothing a demo already had was changed: its account is still on file", await account(D) === "acct_hon7_demo");
    ok("§7 every read that decides whether a card is taken reads what kind of organization it is", kindlessReads().length === 0, kindlessReads());
  } finally {
    await reset7(q);
    for (const s of servers) { s.closeAllConnections?.(); await new Promise(r => s.close(r)); }
  }
}

async function run({ BASE, ok, login, api, q, mockPort }) {
  const now = testNow();
  await reset(q);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,org_kind,timezone,mission)
           VALUES ($1,'Honest Two Demo','honest-two-demo',1,'active','team','demo','UTC','We teach sailing to kids on the harbor. Every summer, free.')`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_c2hon2',$1,$2,$3,'Hon Two','admin')`,
    [ORG, ADMIN, bcrypt.hashSync("loadtest1234", 10)]);
  await q(`INSERT INTO donors (id,org_id,name,status,created_by,created_by_name) VALUES ('d_hon2',$1,'Ada Ferris','active','system:test','honest2 suite')`, [ORG]);
  await q(`INSERT INTO giving_sources (id,org_id,provider,display_name,status,last_synced_at,created_by,created_by_name)
           VALUES ('gs_hon2_gb',$1,'givebutter','Givebutter','active',$2,'system:test','honest2 suite')`, [ORG, new Date(now - DAY)]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,giving_source_id,created_by,created_by_name)
           VALUES ('g_hon2',$1,'d_hon2',30,$2,'online','gs_hon2_gb','system:test','honest2 suite')`, [ORG, new Date(now - 3 * DAY).toISOString().slice(0, 10)]);
  await q(`INSERT INTO imports (id,org_id,name,shape,committed_at) VALUES ('imp_hon2',$1,'bank.csv','statement',$2)`, [ORG, new Date(now - 2 * DAY)])
    .catch(e => ok("§1 fixture import", false, e.message));
  const tok = await login(ADMIN);

  // ── §1 · the census, the demo example, the statement line ─────────────────
  const hits = censusHits().map(f => f.split(path.sep).join("/"));
  const strays = hits.filter(f => !CENSUS_OK[f]);
  ok("§1 census: no client surface draws a connection state of its own (it reads the flow)", strays.length === 0, strays);
  ok("§1 census: Finance, the Stripe payments panel, the source tile and the setup steps read FlowWord",
    /<FlowWord kind="own_stripe"/.test(read("client/src/components/Finance.jsx")) && /<FlowWord kind="own_stripe"/.test(read("client/src/components/Settings.jsx"))
    && /<FlowWord provider=\{logoKey\}/.test(read("client/src/components/settings/GivingSourcesManager.jsx"))
    && /<FlowWord provider=\{p\.key\}/.test(read("client/src/pages/setup/StepsConnect.jsx")) && /<FlowWord provider=\{flowProvider\}/.test(read("client/src/pages/setup/ui.jsx")));
  ok("§1 census: the help assistant says a connection's state from the flow", /connectionsFor\(/.test(read("routes/support.js")) && /c\.flow\.label/.test(read("support/engine.js")));
  const r = await api("GET", "/connections", tok);
  const cards = (r.body && r.body.cards) || [];
  const gb = cards.find(c => c.provider === "givebutter" && c.connected);
  ok("§1 a demo org's connection says Example, connecting is off in the demo, never Connected or Working",
    // HONEST-5 item 1: one word for an example everywhere, the badge's "Example data".
    !!gb && gb.flow && gb.flow.label === "Example data" && gb.flow.example === true && /^Example data: connecting is off in the demo\./.test(gb.flow.sentence), gb && gb.flow);
  const st = cards.find(c => c.kind === "statements");
  ok("§1 a statement import says when the last file came in (never \"brought in .\")",
    !!st && st.flow && /^The last file was brought in (today|yesterday|\d+ days ago)\.$/.test(st.flow.sentence) && st.flow.label !== "Example", st && st.flow);
  const start = await api("POST", "/oauth/mailchimp/start", tok, {});
  ok("§1 connecting really is off in a demo org (any provider), so the Example line is true",
    start.status === 409 && start.body.error === "demo_org", start);

  // ── §3 · Choose a plan lands on Billing ───────────────────────────────────
  const inApp = [];
  (function walk(d) {
    for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) { if (!/marketing|node_modules/.test(f)) walk(f); }
      else if (/\.jsx?$/.test(e.name) && /(href=|navigate\(|to=)\s*["'{`]*\/pricing\b/.test(read(f)) && !/LostAndFound\.jsx$/.test(f)) inApp.push(f);
    }
  })("client/src");
  ok("§3 no Choose a plan or Upgrade in the app links to the public pricing page", inApp.length === 0, inApp);
  ok("§3 Settings has a Billing section, and Upgrade, the trial banner and Team's plan link land on it",
    /\{id:"billing",label:"Billing"/.test(read("client/src/components/settings/settingsTabs.js"))
    && /section==="billing"&&/.test(read("client/src/components/Settings.jsx"))
    && /tabHref\("settings", \{ section: "billing" \}\)/.test(read("client/src/components/UpgradeModal.jsx"))
    && (read("client/src/App.jsx").match(/navigateTo\("settings",\{section:"billing"\}\)/g) || []).length >= 3
    && /setSection\("billing"\)/.test(read("client/src/components/Settings.jsx")));
  ok("§3 Billing offers 'Talk to Steward about changing plans', since there are no public prices",
    /Talk to Steward about changing plans/.test(read("client/src/components/settings/BillingMore.jsx")) && /<PlanTalkLink\/>/.test(read("client/src/components/Settings.jsx")));
  const inv = await api("GET", "/billing/invoices", tok);
  ok("§3 GET /billing/invoices answers the admin with a list and, when empty, a sentence", inv.status === 200 && Array.isArray(inv.body.invoices) && (inv.body.invoices.length || !!inv.body.sentence), inv);

  // ── §4 · Settings has no dead ends ─────────────────────────────────────────
  const blank = await api("PUT", "/settings/giving-levels", tok, { mid: "", major: "10000" });
  ok("§4 a blank giving level is refused with a message for its field",
    blank.status === 400 && Array.isArray(blank.body.errors) && blank.body.errors.some(e => e.field === "mid" && /blank/.test(e.message)), blank.body);
  const long = await api("PUT", "/settings/giving-levels", tok, { mid: "1000", major: "9".repeat(40) });
  ok("§4 an over-long giving level is refused with a message, never a 500",
    long.status === 400 && long.body.errors && long.body.errors.some(e => e.field === "major"), { status: long.status, body: long.body });
  const good = await api("PUT", "/settings/giving-levels", tok, { mid: "1,000", major: "$10,000" });
  ok("§4 …and good values still save", good.status === 200 && good.body.midCents === 100000 && good.body.majorCents === 1000000, good.body);
  ok("§4 the levels card shows each refusal under its field",
    /giving-level-error-/.test(read("client/src/components/settings/GivingLevelsCard.jsx")) && /e\.errors/.test(read("client/src/components/settings/GivingLevelsCard.jsx")));
  const atlas = read("client/src/components/AtlasSettings.jsx");
  ok("§4 Settings › Atlas points at Your Data only when the AI switch is there (AI turned off), and says there is no switch with no key",
    /status\.reason === "ai_disabled"/.test(atlas) && /status\.reason === "agent_unavailable"/.test(atlas) && !/The AI switch is in Your Data/.test(atlas));
  ok("§4 the Major gifts tab copy is a full sentence", !/>The tabs on the Major Gifts page\./.test(read("client/src/components/settings/OrgMenuEditor.jsx")));
  ok("§4 a revoked invite leaves the list the moment the revoke answers, and a late read can't bring it back",
    /gone\.current\.add\(i\.id\); setInvites\(list =>/.test(read("client/src/components/settings/InvitedList.jsx")) && /n === seq\.current/.test(read("client/src/components/settings/InvitedList.jsx")));

  // ── §5 · suggested amounts ascending ───────────────────────────────────────
  const put = await api("PUT", "/org-form/page/settings", tok, { settings: { onetimeAmounts: [25, 50, 999, 250, 500] } });
  ok("§5 one-time amounts typed 25, 50, 999, 250, 500 are saved ascending",
    put.status === 200 && JSON.stringify(put.body.draftSettings && put.body.draftSettings.onetimeAmounts) === "[25,50,250,500,999]", put.body);
  const page = await api("GET", "/org-form/page", tok);
  ok("§5 …and shown that way when the editor reads them back", JSON.stringify(page.body.draftSettings && page.body.draftSettings.onetimeAmounts) === "[25,50,250,500,999]", page.body.draftSettings);

  // ── §6 · no test text reaches a donor draft ───────────────────────────────
  const SG = await import(path.join(ROOT, "shared", "suggestionGuard.js"));
  const DA = await import(path.join(ROOT, "shared", "draftAbout.js"));
  const qa = SG.guardDraft("Thank you, Ada\nDear Ada,\n\nQA A1 About: loves the harbor boats.", { donor: { name: "Ada Ferris" } });
  ok("§6 suggestionGuard refuses a draft carrying a note's label (QA, About:)", !qa.ok && qa.reasons.some(x => /label/.test(x)), qa);
  ok("§6 …and TEST, and a label after a sentence", !SG.guardDraft("Dear Ada,\nTEST thanks.", { donor: { name: "Ada Ferris" } }).ok
    && !SG.guardDraft("Dear Ada, thank you. About: retired teacher.", { donor: { name: "Ada Ferris" } }).ok);
  const nobody = SG.guardDraft("Thank you\nDear friend,\n\nThank you so much for your gift.", { donor: { name: "Ada Ferris" } });
  ok("§6 a draft to a person that names nobody is refused", !nobody.ok && nobody.reasons.some(x => /who it is to/.test(x)), nobody);
  ok("§6 a merge tag names them at send, so it passes", SG.guardDraft("Dear {{first_name}},\n\nThank you so much.", { donor: { name: "Ada Ferris" } }).ok);
  const t = DA.draftTemplate({ firstName: "", fullName: "Ada Ferris", thanks: true, aboutThem: "QA A1 About: Her grandson Milo sails with Harbor Crew." });
  const tg = SG.guardDraft(`${t.subject}\n${t.body}`, { donor: { name: "Ada Ferris" } });
  ok("§6 a draft built from an About note names the person, carries the note's detail and no label, and passes the guard",
    /^Dear Ada,/.test(t.body) && /Milo/.test(t.body) && /Harbor Crew/.test(t.body) && !/QA|A1|About:/.test(t.body) && tg.ok, { body: t.body, tg });
  ok("§6 the model is never handed the label either", !/QA A1|About:/.test(DA.aboutInstruction("QA A1 About: Her grandson Milo sails.")));

  // ── §2 (public giving page) · Not open yet shows whose page it is ─────────
  const pub = await api("GET", "/org/honest-two-demo/public", null);
  // HONEST-3 item 4: a DEMO org's page is drawn whole as an example (a real org's closed page: honest3 §4).
  ok("§2 a demo org's giving page carries the org's name and its mission, marked an example",
    pub.status === 200 && /^This is an example page/.test(pub.body.example || "") && /Honest Two Demo/.test(pub.body.org.name || "")
    && /^We teach sailing to kids on the harbor\./.test(pub.body.org.mission || ""), pub.body);
  ok("§2 no placeholder video ships in the seed or default content",
    !/aqz-KE-bpKQ|eRsGyueVLvQ|R6MlUcmOul8/.test(read("scripts/ci/seed-demo.js") + read("scripts/seed/email1-demo.js")));
  await reset(q);
  await demoConnectsNothing({ BASE, ok, login, api, q, mockPort });
}

module.exports = { run };
