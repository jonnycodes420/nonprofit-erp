// FIX-323 · A GIFT PAID THROUGH A LINK YOU SENT FROM STEWARD.
//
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
const { ok, summary, q, closeDb } = require("./helpers");

const T = "f323" + crypto.randomBytes(4).toString("hex");

// ── the stand-in: accounts -> { links, sessions, disputes } ──
const accounts = new Map(), asked = [], PAGE = 2;   // two to a page, so every list has more than one
const stripe = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x"), acct = req.headers["stripe-account"], a = accounts.get(acct) || {};
  asked.push({ method: req.method, path: u.pathname, acct, expand: [...u.searchParams].filter(([k]) => k.startsWith("expand")).map(([, v]) => v) });
  const say = (code, body) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
  if (a.refuses) return say(403, { error: { type: "invalid_request_error", code: "account_invalid", message: "no access" } });
  const page = all => {
    const from = u.searchParams.get("starting_after"), i = from ? all.findIndex(x => x.id === from) + 1 : 0;
    say(200, { object: "list", data: all.slice(i, i + PAGE), has_more: all.length > i + PAGE, url: u.pathname });
  };
  const by = k => u.searchParams.get(k);
  if (u.pathname === "/v1/payment_links") return page(a.links || []);
  if (u.pathname === "/v1/checkout/sessions") return page((a.sessions || []).filter(s => (!by("payment_link") || s.payment_link === by("payment_link"))
    && (!by("payment_intent") || s.payment_intent.id === by("payment_intent")) && (!by("status") || s.status === by("status"))));
  if (u.pathname === "/v1/disputes") return page((a.disputes || []).filter(d => d.payment_intent === by("payment_intent")));
  say(404, { error: { type: "invalid_request_error", code: "resource_missing", message: "No such object" } });
});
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
      latest_charge: { id: `ch_${id}`, object: "charge", created: DAY(day), amount: cents, amount_refunded: refunded, disputed } } };
}

const ORG = `org_${T}`, SHUT = `org_${T}shut`, NONE = `org_${T}none`;
async function org(id) {
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,org_kind,stripe_account_id,stripe_connected)
           VALUES ($1,'Link Test',$1,1,'active','team','America/New_York','fixture',$2,true)`, [id, `acct_${id}`]);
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
  await new Promise(r => stripe.listen(0, r));
  try { await theCount(`http://localhost:${stripe.address().port}`); }
  finally {
    stripe.close();
    for (const t of ["gift_duplicate_questions", "write_effects", "stripe_unrecorded", "fin_transactions", "interactions", "gifts", "donors"]) await q(`DELETE FROM ${t} WHERE org_id = ANY($1)`, [[ORG, SHUT, NONE]]).catch(() => {});
    await q("DELETE FROM orgs WHERE id = ANY($1)", [[ORG, SHUT, NONE]]).catch(() => {});
    await closeDb();
  }
  summary();
})().catch(e => { console.error(e); process.exit(1); });
