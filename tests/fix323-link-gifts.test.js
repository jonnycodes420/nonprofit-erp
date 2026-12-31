// FIX-323 · A GIFT PAID THROUGH A LINK YOU SENT FROM STEWARD RECORDS ITSELF.
//
// §1 links already in donors' inboxes: a profile's and a campaign's, each one gift, on the payer, on the campaign as it is now
// §2 new links, made by the two buttons: the payment names the organization and who it was for, never their email
// §3 whose gift it is: a forwarded link's is the payer's; the one exception, by name; two people at one address
// §4 left alone: a link the organization made itself, another organization's, one with no payer, one marked Not a gift
// §5 The payment is told before its checkout is finished, or is only ever told by the finished checkout: one gift all the same
// §5 Stripe can't be asked: 500, nothing written, then one gift when it is told again. Told many times at once: one gift
// §6 "Same gift?", answered both ways while Stripe can't be reached
// §7 the automatic receipt goes to the payer, once
// §8 Finance's Record it keeps the campaign, and ignores one that isn't this organization's
// §9 the count of what was already dropped (scripts/ops/fix323-link-payments-readonly.js): one payment of every kind it tells
// apart, and beside them the ones it must leave out: a link the organization made itself, one never paid, one given back, one
// lost to a dispute. It writes nothing, asks Stripe only to list, follows every page, prints nobody, and names the
// organization it couldn't read.
//
// The stand-in for Stripe sends what Stripe sends: a payment made through a link carries no receipt_email and no donor_email.
// Those are on the Checkout Session only. Older stand-ins stamped one on the payment, which is how this stayed hidden.
//
// Proven able to fail: docs/history/FIX-323.md.
"use strict";
const http = require("http");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");
const { ok, summary, q, api, login, closeDb, STRIPE_MOCK_PORT, SINK_PORT, BASE } = require("./helpers");
const bcrypt = require("bcryptjs");
const { dayOffset, testNow } = require("./clock");
const stripeLib = require("stripe")("sk_test_dummy");
const SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
const sleep = ms => new Promise(r => setTimeout(r, ms));

const T = "f323" + crypto.randomBytes(4).toString("hex");

// ── the stand-in: accounts -> { links, sessions, disputes } ──
const accounts = new Map(), asked = [], PAGE = 2;   // two to a page, so every list has more than one
const stripe = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x"), acct = req.headers["stripe-account"], a = accounts.get(acct) || {};
  asked.push({ method: req.method, path: u.pathname, acct, expand: [...u.searchParams].filter(([k]) => k.startsWith("expand")).map(([, v]) => v) });
  const say = (code, body) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
  if (a.down) return say(500, { error: { type: "api_error", message: "down" } });
  if (req.method === "POST") return made(req, a, u.pathname, say);
  if (a.refuses) return say(403, { error: { type: "invalid_request_error", code: "account_invalid", message: "no access" } });
  const page = all => {
    const from = u.searchParams.get("starting_after"), i = from ? all.findIndex(x => x.id === from) + 1 : 0;
    say(200, { object: "list", data: all.slice(i, i + PAGE), has_more: all.length > i + PAGE, url: u.pathname });
  };
  const by = k => u.searchParams.get(k);
  if (u.pathname === "/v1/payment_links") return page(a.links || []);
  if (u.pathname === "/v1/checkout/sessions") {
    const whole = asked[asked.length - 1].expand.some(e => e.startsWith("data.payment_intent"));   // the payment is only its id unless it is asked for
    return page((a.sessions || []).filter(s => (!by("payment_link") || s.payment_link === by("payment_link"))
      && (!by("payment_intent") || s.payment_intent.id === by("payment_intent")) && (!by("status") || s.status === by("status"))).map(s => (whole ? s : { ...s, payment_intent: s.payment_intent.id })));
  }
  if (u.pathname.startsWith("/v1/payment_intents/")) {
    const s = (a.sessions || []).find(x => x.payment_intent.id === u.pathname.slice(20));
    if (s) return say(200, { ...s.payment_intent, latest_charge: s.payment_intent.latest_charge.id });
  }
  if (u.pathname.startsWith("/v1/charges/")) {
    const s = (a.sessions || []).find(x => x.payment_intent.latest_charge.id === u.pathname.slice(12));
    if (s) return say(200, { ...s.payment_intent.latest_charge, payment_intent: s.payment_intent.id, metadata: s.payment_intent.metadata, balance_transaction: { id: "txn_x", object: "balance_transaction", fee: 88 }, payment_method_details: { type: "card" } });
  }
  if (u.pathname === "/v1/disputes") return page((a.disputes || []).filter(d => d.payment_intent === by("payment_intent")));
  say(404, { error: { type: "invalid_request_error", code: "resource_missing", message: "No such object" } });
});
// What the two buttons ask Stripe to make: "a[b][c]=v" read back into the link Stripe would hand out.
function made(req, a, at, say) {
  let b = ""; req.on("data", c => { b += c; });
  req.on("end", () => {
    const o = {};
    for (const [k, v] of new URLSearchParams(b)) { const ks = k.split(/[[\]]+/).filter(Boolean); let x = o; ks.slice(0, -1).forEach(p => { x = x[p] = x[p] || {}; }); x[ks[ks.length - 1]] = v; }
    const id = `${at.split("/").pop()}_${T}_${++n}`;
    if (at !== "/v1/payment_links") return say(200, { id, object: "thing" });
    const link = { id: `plink_${T}_${n}`, object: "payment_link", metadata: o.metadata || {}, payment_intent_data: o.payment_intent_data || null, url: `https://buy.stripe.test/${n}` };
    (a.links = a.links || []).push(link);
    say(200, link);
  });
}
const DAY = s => Date.parse(`${s}T17:00:00Z`) / 1000;
let n = 0;
const profileLink = email => ({ id: `plink_${T}_${++n}`, object: "payment_link", metadata: { donor_email: email }, payment_intent_data: null });
const campaignLink = (orgId, campaignId) => ({ id: `plink_${T}_${++n}`, object: "payment_link", metadata: {}, payment_intent_data: { metadata: { campaign_id: campaignId, org_id: orgId } } });
const theirLink = () => ({ id: `plink_${T}_${++n}`, object: "payment_link", metadata: { poster: "spring" }, payment_intent_data: null });
// A payment on a link, as Stripe tells it.
function paidOn(link, { cents, day, email, name = "Payer Quillfeather", refunded = 0, disputed = false, unpaid = false }) {
  const id = `pi_${T}_${++n}`;
  return { id: `cs_${T}_${n}`, object: "checkout.session", payment_link: link.id, metadata: link.metadata, status: unpaid ? "open" : "complete", payment_status: unpaid ? "unpaid" : "paid",
    created: DAY(day), customer_details: { email, name },
    payment_intent: { id, object: "payment_intent", status: "succeeded", amount_received: cents, receipt_email: null, customer: null, metadata: (link.payment_intent_data && link.payment_intent_data.metadata) || {},
      latest_charge: { id: `ch_${id}`, object: "charge", status: "succeeded", created: DAY(day), amount: cents, amount_refunded: refunded, disputed } } };
}

const ORG = `org_${T}`, SHUT = `org_${T}shut`, NONE = `org_${T}none`;
async function org(id) {
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,org_kind,stripe_account_id,stripe_connected)
           VALUES ($1,'Link Test',$1,1,'active','team','America/New_York','fixture',$2,true)`, [id, `acct_${id}`]);
}

// ── §1 to §8, against the server under test ──
const G = `org_${T}g`, ELSE = `org_${T}else`, today = dayOffset(0);
const at = o => accounts.get(`acct_${o}`);
let tok;
const person = async (org_, k, name, email) => { await q("INSERT INTO donors (id,org_id,name,email,created_by,created_by_name) VALUES ($1,$2,$3,$4,'system:test','t')", [`d_${T}_${k}`, org_, name, email]); return `d_${T}_${k}`; };
const campaign = async (org_, k, retired = false) => { await q("INSERT INTO campaigns (id,org_id,name,retired_at,created_by,created_by_name) VALUES ($1,$2,$3,CASE WHEN $4 THEN NOW() END,'system:test','t')", [`c_${T}_${k}`, org_, `Campaign ${k}`, retired]); return `c_${T}_${k}`; };
// Somebody pays on a link: Stripe has the session now, and will tell the payment.
function pays(link, o) { const s = paidOn(link, { day: today, ...o }); s.payment_intent.latest_charge.created = Math.floor(testNow() / 1000); at(o.org || G).sessions.push(s); return s; }
async function tell(s, type = "payment_intent.succeeded", org_ = G) {
  const { latest_charge, ...pi } = s.payment_intent, object = type === "payment_intent.succeeded" ? { ...pi, latest_charge: latest_charge.id } : { ...s, payment_intent: pi.id, mode: "payment" };
  const payload = JSON.stringify({ id: `evt_${T}_${++n}`, object: "event", type, account: `acct_${org_}`, created: Math.floor(testNow() / 1000), data: { object } });
  const r = await fetch(`${BASE}/stripe/webhook`, { method: "POST", body: payload, headers: { "Content-Type": "application/json", "stripe-signature": stripeLib.webhooks.generateTestHeaderString({ payload, secret: SECRET }) } });
  return { status: r.status, body: await r.json().catch(() => null) };
}
const giftsOf = s => q(`SELECT g.id, g.org_id, g.donor_id, g.amount::float8 AS amount, g.campaign_id, LEFT(g.date::text, 10) AS day, g.processor_fee_amount::float8 AS fee, g.created_by, d.name, d.email,
    (SELECT COUNT(*)::int FROM fin_transactions f WHERE f.gift_id = g.id) AS ledger FROM gifts g JOIN donors d ON d.id = g.donor_id WHERE g.stripe_payment_id = $1`, [s.payment_intent.id]);
const gave = async (what, s, want, org_) => {
  const r = await tell(s, undefined, org_), gs = await giftsOf(s), g = gs[0] || {};
  ok(what, r.status === 200 && gs.length === 1 && Object.entries(want).every(([k, v]) => g[k] === v), { r, gs, want });
  return g;
};

async function setUp() {
  for (const o of [G, ELSE]) { await org(o); accounts.set(`acct_${o}`, { links: [], sessions: [], disputes: [] }); }
  await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rae Dunn','admin')", [`u_${T}`, G, `${T}@staff.link.test`, bcrypt.hashSync("loadtest1234", 4)]);
  tok = await login(`${T}@staff.link.test`);
}

async function olderLinks() {
  const wren = await person(G, "wren", "Wren Alder", "Wren@alder.test"), c = await campaign(G, "old"), kept = await campaign(G, "kept"), merged = await campaign(G, "merged", true), theirs = await campaign(ELSE, "theirs");
  const pl = profileLink("wren@alder.test");
  await gave("§1 a profile's link sent before: one gift, on the person who paid, on today's date, with its fee and its line in the books",
    pays(pl, { cents: 2500, email: "wren@alder.test", name: "Wren Alder" }), { donor_id: wren, amount: 25, org_id: G, day: today, fee: 0.88, ledger: 1, created_by: "system:stripe-webhook" });
  const g = await gave("§1 a campaign's link sent before: a new person with the name and email they paid with, and the gift is on the campaign",
    pays(campaignLink(G, c), { cents: 3000, email: "new.giver@link.test", name: "Ives Marlowe" }), { name: "Ives Marlowe", email: "new.giver@link.test", campaign_id: c, amount: 30 });
  const [line] = await q("SELECT note FROM interactions WHERE org_id=$1 AND gift_id=$2 ORDER BY created_at LIMIT 1", [G, g.id]);
  ok("§1 the timeline says how it came, not that it came by the giving page", !!line && /payment link/.test(line.note), line);
  await q("INSERT INTO campaign_merges (id,org_id,keep_id,merged_ids,detail,moved,created_by,created_by_name) VALUES ($1,$2,$3,$4,'{}','{}','system:test','t')", [`cm_${T}`, G, kept, JSON.stringify([merged])]);
  await gave("§1 a campaign merged into another since: the gift is on the one that was kept", pays(campaignLink(G, merged), { cents: 3100, email: "m@link.test" }), { campaign_id: kept });
  await gave("§1 a campaign that is gone: a gift on no campaign", pays(campaignLink(G, "c_gone"), { cents: 3200, email: "n@link.test" }), { campaign_id: null });
  await gave("§1 another organization's campaign: a gift on no campaign", pays(campaignLink(G, theirs), { cents: 3300, email: "o@link.test" }), { campaign_id: null });
}

async function newLinks() {
  const d = await person(G, "otto", "Otto Fenn", "otto@fenn.test"), other = await person(ELSE, "else", "Elsewhere Person", "e@else.test"), c = await campaign(G, "new");
  const r = await api("POST", "/stripe/donation-page", tok, { donorId: d, donorName: "Otto Fenn", donorEmail: "otto@fenn.test" }), link = at(G).links[at(G).links.length - 1];
  const md = link && link.payment_intent_data && link.payment_intent_data.metadata;
  ok("§2 a new profile link: the payment names the organization and who it was made for, and no email", r.status === 200 && !!md && md.org_id === G && md.link_donor_id === d && !/@/.test(JSON.stringify(md)), { r, link });
  await gave("§2 paid by them: their gift", pays(link, { cents: 4000, email: "OTTO@fenn.test", name: "Otto Fenn" }), { donor_id: d });
  const before = at(G).links.length, no = await api("POST", "/stripe/donation-page", tok, { donorId: other, donorName: "x", donorEmail: "x@link.test" });
  ok("§2 a link for somebody in another organization is refused, and none is made", no.status === 404 && at(G).links.length === before, no);
  await api("POST", "/stripe/campaign-link", tok, { campaignId: c, campaignName: "New" });
  await gave("§2 a new campaign link: the gift is on the campaign", pays(at(G).links[at(G).links.length - 1], { cents: 4100, email: "p@link.test" }), { campaign_id: c });
}

async function whose() {
  const ada = await person(G, "ada", "Ada Thorne", "ada@thorne.test"), ben = await person(G, "ben", "Ben Quist", "ben@quist.test");
  const to = (id, email) => { const l = profileLink(email); if (id) l.payment_intent_data = { metadata: { org_id: G, link_donor_id: id } }; return l; };
  for (const [kind, id] of [["an older", null], ["a new", ada]]) {
    const c0 = kind === "a new" ? 100 : 0;
    await gave(`§3 ${kind} link for one person, paid by another who is on file: the payer's gift`, pays(to(id, "ada@thorne.test"), { cents: 5000 + c0, email: "ben@quist.test", name: "Ben Quist" }), { donor_id: ben });
    await gave(`§3 ${kind} link paid by a stranger: a new person's gift, never hers`, pays(to(id, "ada@thorne.test"), { cents: 5001 + c0, email: `stranger${c0}@link.test`, name: "Cal Stranger" }), { name: "Cal Stranger", email: `stranger${c0}@link.test` });
    await gave(`§3 ${kind} link paid from an email nobody has, in her own name: hers`, pays(to(id, "ada@thorne.test"), { cents: 5002 + c0, email: `ada.work${c0}@link.test`, name: " ada  THORNE " }), { donor_id: ada, email: "ada@thorne.test" });
    const pair = `reeds${c0}@reed.test`; await q("UPDATE donors SET created_at = NOW() - INTERVAL '1 year' WHERE id = $1", [await person(G, `rsam${c0}`, "Sam Reed", pair)]);
    const joR = await person(G, `rjo${c0}`, "Jo Reed", pair);
    await gave(`§3 ${kind} link made for the second of two people at one address, paid from it in her name: hers`, pays(to(id && joR, pair), { cents: 5004 + c0, email: pair, name: "Jo Reed" }), { donor_id: joR });
    await gave(`§3 ${kind} link, her name, but the email is another person's: that person's`, pays(to(id, "ada@thorne.test"), { cents: 5003 + c0, email: "ben@quist.test", name: "Ada Thorne" }), { donor_id: ben });
  }
  await person(G, "sam", "Sam Pell", "pells@pell.test"); const jo = await person(G, "jo", "Jo Pell", "pells@pell.test");
  await gave("§3 two people share the address it was sent to: the one with the name on the payment", pays(profileLink("pells@pell.test"), { cents: 5200, email: "jo.new@link.test", name: "Jo Pell" }), { donor_id: jo });
  await person(G, "sam2", "Jo Pell", "pells@pell.test");
  await gave("§3 two of that name at that address: neither is guessed", pays(profileLink("pells@pell.test"), { cents: 5300, email: "jo.newer@link.test", name: "Jo Pell" }), { email: "jo.newer@link.test" });
  const gone = await person(G, "gone", "Gil Moss", "gil@moss.test"); await q("UPDATE donors SET deleted_at = NOW() WHERE id = $1", [gone]);
  const g = await gave("§3 it was made for somebody in the Trash: a person she can see", pays(to(gone, "gil@moss.test"), { cents: 5400, email: "gil.new@link.test", name: "Gil Moss" }), { email: "gil.new@link.test" });
  ok("§3 and the one in the Trash is untouched", g.donor_id !== gone, g);
}

async function leftAlone() {
  const none = async (what, s) => { const r = await tell(s), gs = await giftsOf(s); ok(what, r.status === 200 && !gs.length, { r, gs }); };
  await none("§4 a link the organization made in Stripe itself: no gift", pays(theirLink(), { cents: 6000, email: "q@link.test" }));
  await none("§4 a link that names another organization: no gift", pays(campaignLink(ELSE, "c"), { cents: 6100, email: "r@link.test" }));
  await none("§4 a link paid with no email: no gift, and nobody is made up", pays(campaignLink(G, ""), { cents: 6200, email: null }));
  const bare = pays(theirLink(), { cents: 6300, email: "s@link.test" }); at(G).sessions.pop();
  await none("§4 a payment with no Checkout Session (another company's): no gift", bare);
  const said = pays(campaignLink(G, ""), { cents: 6400, email: "t@link.test" });
  await q("INSERT INTO stripe_unrecorded (id,org_id,payment_intent,cents,charged_on,status,created_by,created_by_name) VALUES ($1,$2,$3,6400,$4,'not_a_gift','system:test','t')", [`sun_${T}n`, G, said.payment_intent.id, today]);
  await none("§4 one a person marked Not a gift while Stripe was still telling it: no gift", said);
}

async function toldTooEarly() {
  const done = "checkout.session.completed", links = [["a profile's", () => profileLink("nobody2@link.test")], ["a campaign's", () => campaignLink(G, "")]];
  for (const [i, [what, link]] of links.entries()) {
    const s = pays(link(), { cents: 7300 + i, email: `early${i}@link.test`, name: "Early Payer" }), finished = { status: s.status, payment_status: s.payment_status, customer_details: s.customer_details };
    Object.assign(s, { status: "open", payment_status: "unpaid", customer_details: null });
    const r = await tell(s), none = (await giftsOf(s)).length;
    ok(`§5 ${what} link, the payment told while its checkout is open: 500, nothing written`, r.status === 500 && none === 0, { r, none });
    Object.assign(s, finished);
    const c = await tell(s, done), gs = await giftsOf(s), again = await tell(s);
    ok(`§5 ${what} link: the finished checkout writes the gift, on the payer`, c.status === 200 && gs.length === 1 && gs[0].email === `early${i}@link.test` && gs[0].amount === (7300 + i) / 100 && gs[0].fee === 0.88, { c, gs });
    ok(`§5 ${what} link: the payment told again after that adds nothing`, again.status === 200 && again.body.duplicate === true && (await giftsOf(s)).length === 1, again);
  }
  const hid = pays(campaignLink(G, ""), { cents: 7310, email: "hid@link.test" }), kept = at(G).sessions.pop(), h = await tell(hid);
  at(G).sessions.push(kept);
  ok("§5 a payment that names this organization, its checkout not findable yet: 500", h.status === 500 && !(await giftsOf(hid)).length, h);
  const slow = pays(campaignLink(G, ""), { cents: 7320, email: "slow@link.test" });
  at(G).down = true; const f = await tell(slow, done); at(G).down = false;
  ok("§5 the finished checkout while Stripe can't be asked: 500, nothing written", f.status === 500 && !(await giftsOf(slow)).length, f);
  const own = pays(theirLink(), { cents: 7330, email: "own@link.test" }), o = await tell(own, done);
  ok("§5 a finished checkout on a link the organization made itself: no gift", o.status === 200 && !(await giftsOf(own)).length, o);
  const later = pays(campaignLink(G, ""), { cents: 7340, email: "bank@link.test" }); later.payment_status = "unpaid"; const u = await tell(later, done); later.payment_status = "paid";
  ok("§5 a finished checkout whose money hasn't come yet (a bank debit): no gift", u.status === 200 && !(await giftsOf(later)).length, u);
  await gave("§5 and one gift when it comes", later, { amount: 73.4 });
  const nan = await person(G, "nan", "Nan Early", "nan@early.test");
  await q("INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,73.50,$4,'cash','u_x','Rae Dunn')", [`g_${T}_nan`, G, nan, today]);
  const ask = pays(campaignLink(G, ""), { cents: 7350, email: "nan@early.test", name: "Nan Early" }); await tell(ask, done);
  const [x] = await q("SELECT id FROM gift_duplicate_questions WHERE org_id=$1 AND external_key=$2 AND status='open'", [G, `stripe:${ask.payment_intent.id}`]);
  const a = x && await api("POST", `/giving-sources/duplicates/${x.id}/keep-both`, tok, {}), ag = await giftsOf(ask);
  ok('§5 a "Same gift?" question the finished checkout asked, answered Two gifts: a second gift, hers', !!x && a.status === 200 && ag.length === 1 && ag[0].donor_id === nan, { x, a, ag });
}

async function toldAgain() {
  const gone = pays(campaignLink(G, ""), { cents: 7360, email: "gone@link.test" }), late = "checkout.session.completed"; await tell(gone);
  const [g0] = await giftsOf(gone), del = await api("DELETE", `/gifts/${g0.id}`, tok), l = await tell(gone, late), l2 = await tell(gone), left = await giftsOf(gone);
  ok("§5 a gift somebody deleted stays deleted when Stripe tells it again, either way", del.status === 200 && l.status === 200 && l2.status === 200 && !left.length, { del, l, l2, left });
  const un = await api("POST", `/gifts/${g0.id}/restore`, tok, {}), l3 = await tell(gone, late), l4 = await tell(gone), back2 = await giftsOf(gone);
  ok("§5 the delete undone, then told again: the same one gift", un.status === 200 && l3.status === 200 && l4.body.duplicate === true && back2.length === 1 && back2[0].id === g0.id, { un, l3, l4, back2 });
  const back = pays(campaignLink(G, ""), { cents: 7400, email: "back@link.test" });
  at(G).down = true; await tell(back); at(G).down = false; back.payment_intent.latest_charge.amount_refunded = 7400;
  const b = await tell(back), b2 = await tell(back, "checkout.session.completed");
  ok("§5 all of it given back while Stripe couldn't be asked, then told again: no gift, and nobody made up", b.status === 200 && b2.status === 200 && !(await giftsOf(back)).length && !(await q("SELECT 1 FROM donors WHERE org_id=$1 AND email='back@link.test'", [G])).length, { b, b2 });
  const s = pays(campaignLink(G, ""), { cents: 7000, email: "u@link.test" });
  at(G).down = true; const r = await tell(s), none = (await giftsOf(s)).length; at(G).down = false;
  ok("§5 Stripe can't be asked: 500, and nothing is written", r.status === 500 && none === 0, { r, none });
  await gave("§5 told again when it can: one gift", s, { amount: 70 });
  const again = await tell(s); ok("§5 and once more: a duplicate", again.status === 200 && again.body.duplicate === true && (await giftsOf(s)).length === 1, again);
  const many = pays(profileLink("nobody@link.test"), { cents: 7100, email: "v@link.test", name: "Vi Lund" });
  const rs = await Promise.all([tell(many), tell(many, "checkout.session.completed"), tell(many), tell(many, "checkout.session.completed"), tell(many)]);
  const people = await q("SELECT id FROM donors WHERE org_id=$1 AND email='v@link.test'", [G]);
  ok("§5 both kinds of message, five at once: one gift, one person", rs.every(x => x.status === 200) && (await giftsOf(many)).length === 1 && people.length === 1, { rs, people });
}

async function sameGift() {
  const nell = await person(G, "nell", "Nell Ware", "nell@ware.test"), c = await campaign(G, "ask");
  const typed = async (k, cents) => { await q("INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'cash','u_x','Rae Dunn')", [`g_${T}_${k}`, G, nell, cents / 100, today]); return `g_${T}_${k}`; };
  const asks = async (link, k, cents, o) => {
    const g = await typed(k, cents), s = pays(link, { cents, ...o }), r = await tell(s);
    const [x] = await q("SELECT id, status FROM gift_duplicate_questions WHERE org_id=$1 AND external_key=$2", [G, `stripe:${s.payment_intent.id}`]);
    ok(`§6 a gift like one already typed is a question and no gift (${k})`, r.body && r.body.question === true && !!x && !(await giftsOf(s)).length, { r, x });
    return { g, s, id: x && x.id };
  };
  const answer = async (id, how) => { at(G).down = true; const r = await api("POST", `/giving-sources/duplicates/${id}/${how === "same" ? "same-gift" : "keep-both"}`, tok, {}); at(G).down = false; return r; };
  const one = await asks(campaignLink(G, c), "same", 8100, { email: "nell@ware.test", name: "Nell Ware" }), r1 = await answer(one.id, "same"), g1 = await giftsOf(one.s);
  ok("§6 Same gift, with Stripe out of reach: the payment and the campaign go on the gift she typed", r1.status === 200 && g1.length === 1 && g1[0].id === one.g && g1[0].campaign_id === c, { r1, g1 });
  const two = await asks(campaignLink(G, c), "two", 8200, { email: "nell@ware.test", name: "Nell Ware" }), r2 = await answer(two.id, "two"), g2 = await giftsOf(two.s);
  ok("§6 Two gifts, with Stripe out of reach: a second gift, hers, on the campaign", r2.status === 200 && g2.length === 1 && g2[0].id !== two.g && g2[0].donor_id === nell && g2[0].campaign_id === c, { r2, g2 });
  const three = await asks(profileLink("nell@ware.test"), "name", 8300, { email: "nell.work@link.test", name: "Nell Ware" }), r3 = await answer(three.id, "two"), g3 = await giftsOf(three.s);
  ok("§6 Two gifts, for the one known by her name alone: still hers, and nobody new", r3.status === 200 && g3.length === 1 && g3[0].donor_id === nell && !(await q("SELECT 1 FROM donors WHERE org_id=$1 AND email='nell.work@link.test'", [G])).length, { r3, g3 });
}

async function receipt(mail) {
  await q("UPDATE orgs SET receipts_enabled=true, legal_name='Link Test', ein='84-2917365', receipt_address='1 Main St, Town, NY 10001', emails_enabled=true, onboarded_at=NOW() WHERE id=$1", [G]);
  await q("INSERT INTO org_mail_types (org_id,type_key,is_on,audience,set_at,created_by) SELECT $1,k,true,'everyone',NOW(),'system:test' FROM unnest($2::text[]) k", [G, require("../server/mail/mailTypes").TYPES.map(t => t.key)]);
  const s = pays(campaignLink(G, ""), { cents: 9100, email: "w@link.test", name: "Wim Oakes" });
  const g = await gave("§7 a gift with receipts on", s, { amount: 91 }); await tell(s);
  let rows = []; for (let i = 0; i < 60 && !(rows = await q("SELECT id, sent_at FROM receipts WHERE org_id=$1 AND gift_id=$2", [G, g.id])).some(r => r.sent_at); i++) await sleep(100);
  const to = mail.filter(m => [].concat(m.to).includes("w@link.test"));
  ok("§7 its receipt went to the payer, once", rows.length === 1 && !!rows[0].sent_at && to.length === 1, { rows, to: to.map(m => m.subject) });
  await q("UPDATE orgs SET receipts_enabled=false WHERE id=$1", [G]);
}

async function recordIt() {
  const c = await campaign(G, "record"), theirs = await campaign(ELSE, "record2");
  const list = async (s, k) => { await q("INSERT INTO stripe_unrecorded (id,org_id,payment_intent,charge_id,cents,charged_on,payer_name,payer_email,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$6,'Xan Ruiz',$7,'system:test','t')",
    [`sun_${T}${k}`, G, s.payment_intent.id, s.payment_intent.latest_charge.id, s.payment_intent.amount_received, today, `${k}@xan.test`]); return `sun_${T}${k}`; };
  for (const [k, named, want, what] of [["a", c, c, "is on the campaign its link names"], ["b", theirs, null, "ignores a campaign that is another organization's"], ["c", "c_gone", null, "ignores a campaign that is gone"]]) {
    const s = pays(campaignLink(G, named), { cents: 9200 + k.charCodeAt(0), email: `${k}@xan.test` }), r = await api("POST", `/finance/unrecorded-charges/${await list(s, k)}/record`, tok, {}), gs = await giftsOf(s);
    ok(`§8 Record it ${what}`, r.status === 201 && gs.length === 1 && gs[0].campaign_id === want, { r, gs });
  }
  const xan = (await giftsOf(at(G).sessions[at(G).sessions.length - 3]))[0].donor_id, s = pays(campaignLink(G, c), { cents: 9900, email: "a@xan.test" });
  await q("INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,99,$4,'cash','u_x','Rae Dunn')", [`g_${T}_xan`, G, xan, today]);
  const r = await api("POST", `/finance/unrecorded-charges/${await list(s, "d")}/record`, tok, { donorId: xan, sameAs: `g_${T}_xan` }), gs = await giftsOf(s);
  ok("§8 matched to the gift she typed: that gift takes the campaign", r.status === 200 && gs.length === 1 && gs[0].id === `g_${T}_xan` && gs[0].campaign_id === c, { r, gs });
}

async function theCount(base) {
  for (const o of [ORG, SHUT, NONE]) await org(o);
  const P = "wrenna.quillfeather", at = k => `${P}.${k}@link.test`;
  const person = async (k, email) => { await q("INSERT INTO donors (id,org_id,name,email,created_by,created_by_name) VALUES ($1,$2,'Wrenna Quillfeather',$3,'system:test','t')", [`d_${T}_${k}`, ORG, email]); return `d_${T}_${k}`; };
  const gift = (k, donor, cents, day, pi = null) => q("INSERT INTO gifts (id,org_id,donor_id,amount,date,type,stripe_payment_id,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'cash',$6,'system:test','t')", [`g_${T}_${k}`, ORG, donor, cents / 100, day, pi]);
  const pl = profileLink(at("typed")), cl = campaignLink(ORG, "c_any"), own = theirLink(), elsewhere = campaignLink("org_somebody_else", "c_x"), pay = (link, o) => paidOn(link, { email: at("nobody"), ...o });
  const s = {
    gift: pay(cl, { cents: 1100, day: "2026-05-01" }),
    finance: pay(cl, { cents: 1200, day: "2026-05-02" }),
    notAGift: pay(cl, { cents: 1300, day: "2026-05-03" }),
    removed: pay(cl, { cents: 1400, day: "2026-05-04" }),
    asked: pay(cl, { cents: 1500, day: "2026-05-05" }),
    typed: pay(pl, { cents: 2500, day: "2026-05-06" }),               // for the person the link was made for, two days later
    typedTwice: pay(pl, { cents: 2500, day: "2026-05-07" }),          // the one typed gift can't account for this too
    tooFar: pay(pl, { cents: 2600, day: "2026-05-08" }),              // typed eight days later: another gift
    lastYear: pay(cl, { cents: 1007, day: "2025-12-31" }),
    evening: { ...pay(cl, { cents: 1010, day: "2026-01-01" }) },      // 10 PM in New York on December 31, 2025
    part: pay(cl, { cents: 5000, day: "2026-06-01", refunded: 2000 }),
    back: pay(cl, { cents: 6100, day: "2026-06-02", refunded: 6100 }),
    lost: pay(cl, { cents: 6200, day: "2026-06-03", disputed: true }),
    won: pay(cl, { cents: 6300, day: "2026-06-04", disputed: true }),
    unpaid: pay(cl, { cents: 6400, day: "2026-06-05", unpaid: true }),
    theirs: pay(own, { cents: 6500, day: "2026-06-06" }),
    elsewhere: pay(elsewhere, { cents: 6600, day: "2026-06-07" }),
  };
  s.evening.payment_intent.latest_charge.created = Date.parse("2026-01-01T03:00:00Z") / 1000;
  const pi = k => s[k].payment_intent.id;
  accounts.set(`acct_${ORG}`, { links: [own, pl, elsewhere, cl], sessions: Object.values(s),
    disputes: [{ id: `dp_${T}a`, object: "dispute", payment_intent: pi("lost"), status: "lost", amount: 6200 }, { id: `dp_${T}b`, object: "dispute", payment_intent: pi("won"), status: "won", amount: 6300 }] });
  accounts.set(`acct_${SHUT}`, { refuses: true });

  const D = await person("typed", at("typed").toUpperCase()), O = await person("other", at("other"));
  await gift("web", O, 1100, "2026-05-01", pi("gift"));
  await gift("hand", D, 2500, "2026-05-08"); await gift("far", D, 2600, "2026-05-16");
  await gift("someoneelse", O, 1200, "2026-05-02");                   // the same money from somebody else says nothing
  const unrec = (k, status) => q(`INSERT INTO stripe_unrecorded (id,org_id,payment_intent,cents,charged_on,status,created_by,created_by_name) VALUES ($1,$2,$3,1,'2026-05-01',$4,'system:test','t')`, [`sun_${T}_${k}`, ORG, pi(k), status]);
  await unrec("finance", "open"); await unrec("notAGift", "not_a_gift");
  await q(`INSERT INTO write_effects (id,org_id,parent_kind,parent_id,kind,after,created_by,created_by_name) VALUES ($1,$2,'gift_delete','x','write',$3,'system:test','t')`, [`we_${T}`, ORG, JSON.stringify({ gift: { stripe_payment_id: pi("removed") } })]);
  await q(`INSERT INTO gift_duplicate_questions (id,org_id,door,external_key,amount_cents,occurred_at,sentence,candidate,created_by,created_by_name) VALUES ($1,$2,'stripe',$3,1500,'2026-05-05','?','{}','system:test','t')`, [`gdq_${T}`, ORG, `stripe:${pi("asked")}`]);

  const TABLES = ["orgs", "donors", "gifts", "stripe_unrecorded", "write_effects", "gift_duplicate_questions", "fin_transactions", "interactions"];
  const held = async () => JSON.stringify(await Promise.all(TABLES.map(t => q(`SELECT COUNT(*)::int n, MD5(STRING_AGG(x::text, '|' ORDER BY x.id)) h FROM ${t} x WHERE ${t === "orgs" ? "id" : "org_id"} = ANY($1)`, [[ORG, SHUT, NONE]]))));
  const before = await held(); asked.length = 0;
  const out = await new Promise((yes, no) => execFile(process.execPath, [path.join(__dirname, "../scripts/ops/fix323-link-payments-readonly.js")],
    { env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest", STRIPE_SECRET_KEY: "sk_test_dummy", STRIPE_API_BASE: base } }, (e, so, se) => (e ? no(new Error(so + se)) : yes(so))));
  const at0 = out.split("\n").findIndex(l => l.startsWith(`${ORG} `)), block = out.split("\n").slice(at0 + 1), end = block.findIndex(l => !l.startsWith("    "));
  const said = Object.fromEntries(block.slice(0, end).map(l => l.trim().split(/: (.*)/)));
  const is = (what, words, want) => ok(`§9 ${what}`, said[words] === want, { want, got: said[words] });
  ok("§9 the organization's own line", out.split("\n")[at0] === `${ORG} (fixture): 2 links, 14 payments, 1 already a gift, 2 given back, 11 with no gift`, out.split("\n")[at0]);
  is("one on Finance's list", "on Finance's list", "1 payment, $12.00, 2026-05-02 to 2026-05-02, 1 in 2026");
  is("one marked Not a gift", "marked Not a gift", "1 payment, $13.00, 2026-05-03 to 2026-05-03, 1 in 2026");
  is("one a person removed", "removed by a person", "1 payment, $14.00, 2026-05-04 to 2026-05-04, 1 in 2026");
  is("one waiting on a question", 'waiting on "Same gift?"', "1 payment, $15.00, 2026-05-05 to 2026-05-05, 1 in 2026");
  is("one typed gift accounts for one payment", "maybe typed by hand", "1 payment, $25.00, 2026-05-06 to 2026-05-06, 1 in 2026");
  // $25 twice over, $26, $10.07, $10.10, the $30 kept of $50, and the $63 won back
  is("the rest are nowhere, by the organization's own days, with what was kept of each", "nowhere in Steward", "6 payments, $164.17, 2025-12-31 to 2026-06-04, 4 in 2026");
  ok("§9 the one Stripe won't let it read is named, not counted as clean", new RegExp(`Couldn't be read, so not counted: \\d+\\n(    .*\\n)*    ${SHUT}  account_invalid`).test(out) && !out.includes(`${SHUT} (`), out.slice(-600));
  ok("§9 nobody is named", !/quillfeather|@|pi_|Link Test/i.test(out.replace(/^Target DB.*$/m, "")), out);
  ok("§9 it wrote nothing in Steward", (await held()) === before);
  ok("§9 and only listed in Stripe", asked.length > 6 && asked.every(a => a.method === "GET"), asked.filter(a => a.method !== "GET"));
}

(async () => {
  const mail = [], sink = http.createServer((req, res) => { let b = ""; req.on("data", c => { b += c; }); req.on("end", () => { try { mail.push(JSON.parse(b)); } catch { /* not a send */ } res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ id: `em_${mail.length}` })); }); });
  await new Promise((r, no) => stripe.on("error", no).listen(STRIPE_MOCK_PORT, r));
  await new Promise((r, no) => sink.on("error", no).listen(SINK_PORT, r));
  try {
    await setUp();
    for (const part of [olderLinks, newLinks, whose, leftAlone, toldTooEarly, toldAgain, sameGift, () => receipt(mail), recordIt]) await part();
    await theCount(`http://localhost:${STRIPE_MOCK_PORT}`);
  } finally {
    stripe.close(); sink.close();
    await q("UPDATE orgs SET stripe_account_id = NULL, stripe_connected = false WHERE id = ANY($1)", [[ORG, SHUT, NONE, G, ELSE]]).catch(() => {});   // no other suite's look at Stripe asks about these
    await closeDb();
  }
  summary();
})().catch(e => { console.error(e); process.exit(1); });
