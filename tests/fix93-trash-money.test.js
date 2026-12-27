// tests/fix93-trash-money.test.js · FIX-93. MONEY THAT ARRIVES ONLINE LANDS ON A PERSON SHE CAN SEE.
//
// A donor in the Trash gave $20 once and $15 a month with the same email, and neither gift showed anywhere: every
// webhook looked the person up by email without asking whether they were in the Trash. This drives the real webhook with
// the events Stripe sends (an invoice's payment carries no email, only a customer), and asks the screens.
//
// What would make it fail: a lookup by email that doesn't ask for a live person; ILIKE, where "_" matches any letter;
// a plan that keeps charging for somebody in the Trash; two events of one new plan each making a person.
const bcrypt = require("bcryptjs");
const http = require("http");
const Stripe = require("stripe");
const { BASE, ok, summary, q, api, login, closeDb, SINK_PORT, STRIPE_MOCK_PORT } = require("./helpers");
const { testNow } = require("./clock");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");

const SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
const lib = new Stripe("sk_test_dummy");
const ORG = "org_fix93", ACCT = "acct_fix93", ADMIN = "fix93admin@example.org";

const CUSTOMERS = { cus_new: "gone@fix93.test", cus_both: "both@fix93.test", cus_plan: "plan@fix93.test", cus_er: "erased@fix93.test" };
const json = (port, answer) => new Promise(done => {
  const srv = http.createServer((req, res) => {
    let b = ""; req.on("data", c => b += c);
    req.on("end", () => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(answer(req))); });
  });
  srv.on("error", () => done(null)); srv.listen(port, () => done(srv));
});
const stripeSays = req => {
  const cu = req.url.match(/^\/v1\/customers\/([^/?]+)/);
  if (cu) return { id: cu[1], object: "customer", email: CUSTOMERS[cu[1]] || null, name: "Card Holder" };
  const su = req.url.match(/^\/v1\/subscriptions\/([^/?]+)/);
  if (su) return { id: su[1], object: "subscription", status: "active", metadata: {}, items: { data: [] } };
  return { id: "obj_mock", object: "thing" };
};
async function fire(evt) {
  const payload = JSON.stringify({ account: ACCT, ...evt });
  const sig = lib.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  return (await fetch(BASE + "/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": sig }, body: payload })).status;
}
const paid = (id, o) => ({ id: "evt_" + id, type: "payment_intent.succeeded", data: { object: { id: "pi_" + id, object: "payment_intent", metadata: {}, ...o } } });
const once = (id, email, cents, name) => paid(id, { amount_received: cents, receipt_email: email, metadata: name ? { donor_name: name } : {} });
const charge = (id, customer, cents) => paid(id, { amount_received: cents, customer });   // a plan's charge: no email on it
const started = (id, email, customer, sub, cents, name) => ({ id: "evt_" + id, type: "checkout.session.completed", data: { object: {
  id: "cs_" + id, object: "checkout.session", mode: "subscription", customer_email: email, customer, subscription: sub, amount_total: cents, metadata: { donor_name: name, frequency: "monthly" } } } });
const settle = (ms = 150) => new Promise(r => setTimeout(r, ms));

const giftsOf = pi => q("SELECT g.id, g.donor_id, g.amount::text AS amount, d.deleted_at, d.erased_at, d.name, d.email FROM gifts g JOIN donors d ON d.id = g.donor_id WHERE g.org_id = $1 AND g.stripe_payment_id = $2", [ORG, "pi_" + pi]);
const live = e => q("SELECT id, name FROM donors WHERE org_id = $1 AND LOWER(email) = $2 AND deleted_at IS NULL AND erased_at IS NULL", [ORG, e]);
const planOf = s => q("SELECT s.id, s.donor_id, d.deleted_at, d.erased_at FROM recurring_subscriptions s JOIN donors d ON d.id = s.donor_id WHERE s.org_id = $1 AND s.stripe_subscription_id = $2", [ORG, s]).then(r => r[0] || {});
// The whole person as they lie in the Trash: their row, and what hangs from it.
const asTheyLie = async id => JSON.stringify([
  await q("SELECT to_jsonb(d.*) AS j FROM donors d WHERE id = $1", [id]),
  await q("SELECT id, amount::text FROM gifts WHERE donor_id = $1 ORDER BY id", [id]),
  await q("SELECT id FROM interactions WHERE donor_id = $1 ORDER BY id", [id]), await q("SELECT id FROM tasks WHERE donor_id = $1 ORDER BY id", [id])]);
const person = (id, name, email, more = "") => q(`INSERT INTO donors (id,org_id,name,email,status,stage,total_giving,gift_count,person_types${more && ",created_at"}) VALUES ($1,$2,$3,$4,'active','steward',0,0,'["donor"]'::jsonb${more && "," + more})`, [id, ORG, name, email]);

(async () => {
  const stripe = await json(STRIPE_MOCK_PORT, stripeSays), sink = await json(SINK_PORT, () => ({ id: "sunk" }));
  // Every row of the org, whatever holds what, so a second run starts as the first did.
  const cols = await q("SELECT DISTINCT table_name AS t FROM information_schema.columns WHERE column_name='org_id' AND table_schema='public' AND table_name <> 'audit_log'");
  for (let pass = 0; pass < 5; pass++) {
    for (const { t } of cols) await q(`DELETE FROM "${t}" WHERE org_id = $1`, [ORG]).catch(() => {});
    if (await q("DELETE FROM orgs WHERE id = $1", [ORG]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,stripe_account_id,emails_enabled,onboarded_at) VALUES ($1,'Trash Money Org','fix93',1,'active','growth',$2,false,NOW())`, [ORG, ACCT]);
  await q(`INSERT INTO users (id,org_id,name,email,password_hash,role) VALUES ('u_fix93',$1,'Test Admin',$2,$3,'admin')`, [ORG, ADMIN, await bcrypt.hash("loadtest1234", 8)]);
  const tok = await login(ADMIN);
  const toTrash = async id => { const r = await api("DELETE", `/donors/${id}`, tok, {}); if (r.status !== 200) throw new Error("trash " + id + ": " + JSON.stringify(r.body)); };

  await person("d93_gone", "Gone Giver", "gone@fix93.test");
  await person("d93_plan", "Plan Giver", "plan@fix93.test");
  const planRow = () => q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,stripe_customer_id,amount,interval,status) VALUES ('rs93',$1,'d93_plan','sub_plan','cus_plan',15,'month','active')`, [ORG]);
  await planRow();
  await person("d93_er", "Erased Giver", "erased@fix93.test");
  await q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,stripe_customer_id,amount,interval,status) VALUES ('rs93e',$1,'d93_er','sub_er','cus_er',12,'month','active')`, [ORG]);

  // ── item 3: the confirm says the card keeps being charged, before she presses it
  const check = (await api("POST", "/donors/trash-check", tok, { ids: ["d93_plan"] })).body;
  ok("the Trash confirm says the running plan and that the card keeps being charged", check.plans && check.plans.length === 1 && /gives \$15 a month\. .*will keep being charged unless you stop the plan\./.test(check.planSentence || ""), check);

  const no = await api("DELETE", "/donors/d93_plan", tok, {});
  ok("and the Trash still refuses while the plan runs, and never stops it (THREAD-3)", no.status === 409 && no.body.error === "active_plan" && (await q("SELECT status FROM recurring_subscriptions WHERE id = 'rs93'"))[0].status === "active", no.body);
  // The plan the fleet found: started with the email of somebody already in the Trash, so it sits on their record.
  await q("DELETE FROM recurring_subscriptions WHERE id = 'rs93'");
  await toTrash("d93_gone"); await toTrash("d93_plan");
  await planRow();
  const er = await api("POST", "/donors/d93_er/erase", tok, { confirm: "ERASE" });
  ok("fixture: a person was erased", er.status === 200 && (await q("SELECT erased_at FROM donors WHERE id = 'd93_er'"))[0].erased_at, er.body);
  const goneBefore = await asTheyLie("d93_gone"), planBefore = await asTheyLie("d93_plan"), erBefore = await asTheyLie("d93_er");

  // ── item 1: once, a new plan, a renewal
  await fire(once("once", "gone@fix93.test", 2000, "Gone Giver")); await settle();
  let [g] = await giftsOf("once");
  ok("a $20 gift with that email is on a live person", g && !g.deleted_at && g.donor_id !== "d93_gone" && g.amount.startsWith("20"), g);
  await fire(once("once", "gone@fix93.test", 2000, "Gone Giver")); await settle();
  ok("the same payment told again is still one gift, one person", (await giftsOf("once")).length === 1 && (await live("gone@fix93.test")).length === 1);

  await Promise.all([fire(charge("new", "cus_new", 1500)), fire(started("new", "gone@fix93.test", "cus_new", "sub_new", 1500, "Gone Giver"))]); await settle();
  const [n] = await giftsOf("new"), np = await planOf("sub_new");
  ok("a new $15 plan and its first gift are on that same live person", n && !n.deleted_at && n.donor_id === (g || {}).donor_id && np.donor_id === n.donor_id, { n, np });

  await fire(charge("renew", "cus_plan", 1500)); await settle();
  const [r1] = await giftsOf("renew"), rp = await planOf("sub_plan");
  ok("a renewal of a trashed person's plan is on a live person, and the plan moved there with it", r1 && !r1.deleted_at && r1.donor_id !== "d93_plan" && rp.donor_id === r1.donor_id, { r1, rp });
  await fire(charge("renew2", "cus_plan", 1500)); await settle();
  ok("the next month lands on the same person", (await giftsOf("renew2"))[0]?.donor_id === (r1 || {}).donor_id && (await live("plan@fix93.test")).length === 1);

  // ── the two events of a new plan together, for somebody nobody has on file
  await Promise.all([fire(started("both", "both@fix93.test", "cus_both", "sub_both", 1000, "Both Events")), fire(charge("both", "cus_both", 1000))]); await settle();
  ok("the two events of a new plan arriving together make one person", (await live("both@fix93.test")).length === 1 && (await giftsOf("both")).length === 1);

  // ── a person somebody deleted after their gift: Stripe telling the old payment again makes nobody
  await fire(once("late", "late@fix93.test", 700, "Late Teller")); await settle();
  const [late] = await live("late@fix93.test"); await toTrash(late.id);
  await fire(once("late", "late@fix93.test", 700, "Late Teller")); await settle();
  ok("an old payment told again after the Trash makes no second person and no second gift", (await live("late@fix93.test")).length === 0 && (await giftsOf("late")).length === 1);

  // ── erased: a new person, and nothing said about the old one
  await fire(once("er", "erased@fix93.test", 900, "Erased Giver")); await fire(charge("er2", "cus_er", 1200)); await settle();
  const [e1] = await giftsOf("er"), [e2] = await giftsOf("er2");
  ok("an erased person's email and plan land on one new person", e1 && e2 && e1.donor_id !== "d93_er" && e1.donor_id === e2.donor_id && !e1.erased_at && (await planOf("sub_er")).donor_id === e1.donor_id, { e1, e2 });

  // ── item 2: an underscore is a letter; the oldest of two wins; a nameless gift is still a gift
  await person("d93_look", "Look Alike", "joxlee@fix93.test");
  await fire(once("us", "Jo_Lee@fix93.test ", 1100, "Jo Lee")); await settle();
  ok("jo_lee@ doesn't land on joxlee@", (await giftsOf("us"))[0]?.email === "jo_lee@fix93.test", await giftsOf("us"));
  await person("d93_young", "Shared Two", "shared@fix93.test", "NOW()"); await person("d93_old", "Shared One", "shared@fix93.test", "NOW() - INTERVAL '3 years'");
  await fire(once("sh", "shared@fix93.test", 1300, "Shared")); await settle();
  ok("two live people share an email: the oldest record has the gift", (await giftsOf("sh"))[0]?.donor_id === "d93_old");
  await fire(once("nameless", "noname@fix93.test", 400)); await settle();
  ok("a payment with an email and no name is a gift, not a dropped one", (await giftsOf("nameless"))[0]?.email === "noname@fix93.test");

  // ── the people in the Trash are exactly as they were
  ok("nothing about the people in the Trash changed", (await asTheyLie("d93_gone")) === goneBefore && (await asTheyLie("d93_plan")) === planBefore && (await asTheyLie("d93_er")) === erBefore);
  const [{ hidden }] = await q("SELECT COUNT(*)::int AS hidden FROM gifts g JOIN donors d ON d.id = g.donor_id WHERE g.org_id = $1 AND g.donor_id <> $2 AND (d.deleted_at IS NOT NULL OR d.erased_at IS NOT NULL)", [ORG, late.id]);
  ok("no gift that came in is on a person she can't see", hidden === 0, hidden);

  // ── she is told, on the new person's page and on Home; never about an erased person
  const page = async id => (await api("GET", `/people/${id}`, tok)).body.inTrash || null;
  const said = await page(g.donor_id);
  ok("the new person's page asks to bring them back and merge", said && said.sentence === "Someone with this email is in Trash. Bring them back and merge?" && said.trashedId === "d93_gone", said);
  ok("an erased person is never offered", (await page(e1.donor_id)) === null);
  const home = (await api("GET", "/home/cards", tok)).body.trashTwins;
  ok("Home says the same two people, and not the erased one", home && home.rows.length === 2 && home.rows.every(x => [g.donor_id, r1.donor_id].includes(x.donorId)) && !JSON.stringify(home).includes("Erased"), home);

  // ── one count everywhere, and she can cancel the plan
  const ros = (await api("GET", "/recurring/roster", tok)).body, moved = (ros.subs || []).find(s => s.id === "rs93");
  ok("Recurring lists the moved plan as running, on the live person", moved && moved.counted && moved.donorId === r1.donor_id, moved);
  await assertSurfacesAgree(ORG, { token: tok, label: "after money for people in the Trash", skip: ["atlas"] }).then(() => ok("Donors, Finance and Reports count every gift once", true), e => ok("Donors, Finance and Reports count every gift once", false, e.message));
  const stop = await api("POST", "/recurring/subs/rs93/cancel", tok, {});
  ok("she can cancel the moved plan", stop.status === 200 && stop.body.status === "canceled", stop.body);

  // ── the step: bring them back, then the merge tool takes the two records
  const back = await api("POST", "/trash/people/restore", tok, { ids: ["d93_gone"] });
  const pair = await api("GET", `/data-health/pair?a=${g.donor_id}&b=d93_gone`, tok);
  ok("brought back, the merge tool opens on the two of them, and the notice is gone", back.body.restored === 1 && pair.status === 200 && (await page(g.donor_id)) === null, { back: back.body, pair: pair.status });

  if (stripe) stripe.close(); if (sink) sink.close();
  await closeDb(); summary();
})().catch(e => { console.error(e); process.exit(1); });
