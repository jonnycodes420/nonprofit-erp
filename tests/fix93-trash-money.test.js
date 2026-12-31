// tests/fix93-trash-money.test.js · FIX-93. MONEY THAT ARRIVES ONLINE LANDS ON A PERSON SHE CAN SEE.
//
// A donor in the Trash gave $20 once and $15 a month with the same email, and neither gift showed anywhere: every
// webhook looked the person up by email without asking whether they were in the Trash. This drives the real webhook with
// the events Stripe sends (an invoice's payment carries no email, only a customer), and asks the screens.
//
// What would make it fail: a lookup by email that doesn't ask for a live person; ILIKE, where "_" matches any letter;
// a plan that keeps charging for somebody in the Trash; two events of one new plan each making a person. From the review:
// a new person made without the do-not marks of the one in the Trash; a canceled plan brought back by a late Stripe event;
// a renewing member joined again from today, and a merge refused because of it.
// FIX-161 (tests/lib/fix161Checks.js) adds who stays when the Trash is emptied.
const bcrypt = require("bcryptjs");
const http = require("http");
const Stripe = require("stripe");
const { BASE, ok, summary, q, api, login, closeDb, SINK_PORT, STRIPE_MOCK_PORT } = require("./helpers");
const { dayOffset } = require("./clock");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");
const { landed } = require("./lib/auditLanded");

const SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
const lib = new Stripe("sk_test_dummy");
const ORG = "org_fix93", ACCT = "acct_fix93", ADMIN = "fix93admin@example.org";

const CUSTOMERS = { cus_new: "gone@fix93.test", cus_both: "both@fix93.test", cus_plan: "plan@fix93.test", cus_er: "erased@fix93.test",
  cus_optp: "optplan@fix93.test", cus_opte: "opterased@fix93.test", cus_stop: "stopped@fix93.test", cus_mem: "member@fix93.test", cus_161late: "late@fix161.test" };
const json = (port, answer) => new Promise(done => {
  const srv = http.createServer((req, res) => {
    let b = ""; req.on("data", c => b += c);
    req.on("end", () => { const a = answer(req, b); if (a.error) res.statusCode = a.error.status || 400; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(a)); });
  });
  srv.on("error", () => done(null)); srv.listen(port, () => done(srv));
});
const STRIPE_WRITES = [];   // FIX-161: what was asked of Stripe that isn't a read
const STRIPE_HAS = {};   // FIX-161: what Stripe holds under an id, when a check says so; { error } answers with one
const ENDED = new Set();
const stripeSays = req => {
  if (req.method !== "GET") STRIPE_WRITES.push(`${req.method} ${req.url}`);
  const held = STRIPE_HAS[(req.url.match(/^\/v1\/[a-z_]+\/([^/?]+)/) || [])[1]];
  if (held) return held;
  const cu = req.url.match(/^\/v1\/customers\/([^/?]+)/);
  if (cu) return { id: cu[1], object: "customer", email: CUSTOMERS[cu[1]] || null, name: "Card Holder" };
  const inv = req.url.match(/^\/v1\/invoices\/in_([^/?]+)/);
  if (inv) return { id: "in_" + inv[1], object: "invoice", subscription: inv[1] };
  const su = req.url.match(/^\/v1\/subscriptions\/([^/?]+)/);
  if (su && req.method === "DELETE") ENDED.add(su[1]);   // a cancel is saved once Stripe says it ended (FIX-199)
  if (su) return { id: su[1], object: "subscription", status: ENDED.has(su[1]) ? "canceled" : "active", metadata: {}, items: { data: [] } };
  return { id: "obj_mock", object: "thing", data: [] };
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
const invoice = (id, type, sub, customer, cents) => ({ id: "evt_" + id, type: "invoice." + type, data: { object: {
  id: "in_" + id, object: "invoice", subscription: sub, customer, amount_due: cents, amount_paid: cents, customer_email: CUSTOMERS[customer], customer_name: "Card Holder", lines: { data: [] } } } });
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
  const stripe = await json(STRIPE_MOCK_PORT, stripeSays), mail = [], sink = await json(SINK_PORT, (req, b) => { mail.push(b); return { id: "sunk" }; });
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
  const er = await api("POST", "/donors/d93_er/erase", tok, { confirm: "ERASE", planStays: true });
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

  // ══ THE REVIEW, 27 Dec ══════════════════════════════════════════════════════
  const row = async (t, id) => JSON.stringify((await q(`SELECT to_jsonb(x.*) AS j FROM ${t} x WHERE id = $1`, [id]))[0] || null);
  const plan = (id, donor, sub, cus, status = "active", level = null) => q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,stripe_customer_id,amount,interval,status,canceled_at,membership_level_id)
    VALUES ($1,$2,$3,$4,$5,15,'month',$6,CASE WHEN $6='canceled' THEN NOW() - INTERVAL '9 days' END,$7)`, [id, ORG, donor, sub, cus, status, level]);

  // ── review 1: what she marked on the person in the Trash holds on the new one
  const MARKS = ["do_not_contact", "do_not_solicit", "do_not_mail", "do_not_email", "do_not_call", "email_unreachable", "auto_email_never", "is_client"];
  const marked = id => q(`UPDATE donors SET ${MARKS.map(m => m + "=true").join(", ")}, deceased=true, deceased_date='2026-11-02', email_unreachable_reason='bounced' WHERE id=$1`, [id]);
  const marksOf = async id => (await q(`SELECT ${MARKS.join(", ")}, deceased, deceased_date, email_unreachable_reason FROM donors WHERE id=$1`, [id]))[0] || {};
  await person("d93_opt", "Opted Out", "opt@fix93.test"); await person("d93_ok", "Still Mailed", "mailed@fix93.test");
  await person("d93_optp", "Opted Plan", "optplan@fix93.test"); await person("d93_opte", "Opted Erased", "opterased@fix93.test");
  for (const id of ["d93_opt", "d93_optp", "d93_opte"]) { await marked(id); await toTrash(id); }
  await q("UPDATE donors SET email=NULL WHERE id='d93_optp'");   // only the plan says who this is
  await q("UPDATE donors SET erased_at=NOW() WHERE id='d93_opte'");
  await plan("rs93o", "d93_optp", "sub_optp", "cus_optp"); await plan("rs93oe", "d93_opte", "sub_opte", "cus_opte");
  const optBefore = await asTheyLie("d93_opt");
  await fire(once("opt", "Opt@fix93.test", 1500, "Opted Out")); await fire(charge("optp", "cus_optp", 1500)); await fire(charge("opte", "cus_opte", 1500)); await settle();
  const [o1] = await giftsOf("opt"), [o2] = await giftsOf("optp"), [o3] = await giftsOf("opte");
  const m1 = await marksOf(o1.donor_id), m2 = await marksOf(o2.donor_id), m3 = await marksOf(o3.donor_id);
  ok("every do-not mark on the person in the Trash is on the new person", o1.donor_id !== "d93_opt" && MARKS.every(m => m1[m] === true) && m1.deceased === true && m1.deceased_date === "2026-11-02" && m1.email_unreachable_reason === "bounced", m1);
  ok("and on the person a plan moves to, when only the plan says who it was", o2.donor_id !== "d93_optp" && MARKS.filter(m => m !== "email_unreachable").every(m => m2[m] === true) && m2.deceased === true, m2);
  const linesOf = async id => (await q("SELECT note FROM interactions WHERE donor_id=$1", [id])).map(r => r.note).join(" | ");
  ok("the new person's timeline says which, and where from", /do not email/.test(await linesOf(o1.donor_id)) && /record in the Trash/.test(await linesOf(o1.donor_id)), await linesOf(o1.donor_id));
  ok("an erased person's marks aren't copied, and nothing is said of them", o3.donor_id !== "d93_opte" && [...MARKS, "deceased"].every(m => !m3[m]) && !/Trash|do not/i.test(await linesOf(o3.donor_id)), { m3, l: await linesOf(o3.donor_id) });
  // Campaign emails are off for this org, so whoever would get one once they are on is the group that waits for the switch.
  const aud = (await api("POST", "/campaigns/segment-preview", tok, { segment: { mode: "everyone" } })).body, would = ((aud.leftOut || []).find(x => x.reason === "type_off") || {}).people || [];
  ok("an email to everyone would reach the others and never them", would.some(p => p.id === "d93_ok") && !would.some(p => [o1.donor_id, o2.donor_id].includes(p.id)), aud.leftOut);
  await person("d93_wid", "Late Husband", "house@fix93.test"); await marked("d93_wid"); await toTrash("d93_wid");
  await fire(once("wid", "house@fix93.test", 1500, "Living Wife")); await settle();
  const m4 = await marksOf((await giftsOf("wid"))[0].donor_id);
  ok("a different name on a shared email keeps the do-nots and is never marked deceased", m4.do_not_email === true && m4.do_not_mail === true && !m4.deceased, m4);
  ok("the person in the Trash with the marks didn't change", (await asTheyLie("d93_opt")) === optBefore);

  // ── review 2: a canceled plan stays canceled
  await person("d93_stop", "Stopped Giver", "stopped@fix93.test"); await toTrash("d93_stop"); await plan("rs93s", "d93_stop", "sub_stop", "cus_stop", "canceled");
  await person("d93_old2", "Older Stop", "oldstop@fix93.test"); await q("UPDATE donors SET stripe_subscription_id='sub_oldstop', stripe_subscription_status='canceled' WHERE id='d93_old2'"); await toTrash("d93_old2");
  const stopRow = await row("recurring_subscriptions", "rs93s"), stopLies = await asTheyLie("d93_stop"), tasks0 = (await q("SELECT COUNT(*)::int AS n FROM tasks WHERE org_id=$1", [ORG]))[0].n;
  await fire(invoice("sf", "payment_failed", "sub_stop", "cus_stop", 1500)); await fire(invoice("sp", "payment_succeeded", "sub_stop", "cus_stop", 1500));
  await fire(invoice("so", "payment_failed", "sub_oldstop", "cus_none", 1500)); await settle();
  ok("a late event for a canceled plan of somebody in the Trash makes nobody, opens no task and leaves the plan canceled",
    (await live("stopped@fix93.test")).length === 0 && (await live("oldstop@fix93.test")).length === 0 && (await row("recurring_subscriptions", "rs93s")) === stopRow
    && !(await q("SELECT 1 FROM recurring_subscriptions WHERE stripe_subscription_id='sub_oldstop'")).length && (await q("SELECT COUNT(*)::int AS n FROM tasks WHERE org_id=$1", [ORG]))[0].n === tasks0, [stopRow, await row("recurring_subscriptions", "rs93s")]);
  await fire(paid("stopaid", { amount_received: 1500, customer: "cus_stop", invoice: "in_sub_stop" })); await settle();
  const [s1] = await giftsOf("stopaid");
  await fire(invoice("sf2", "payment_failed", "sub_stop", "cus_stop", 1500)); await settle();
  ok("a payment that really went through on it is a gift on a live person, and the plan still doesn't move", s1 && !s1.deleted_at && s1.donor_id !== "d93_stop" && s1.email === "stopped@fix93.test"
    && (await row("recurring_subscriptions", "rs93s")) === stopRow && (await asTheyLie("d93_stop")) === stopLies, { s1, now: await row("recurring_subscriptions", "rs93s") });

  // ── review 3: a renewing member goes on being one, and the merge she is offered works
  await q(`INSERT INTO membership_levels (id,org_id,name,price,fmv,term) VALUES ('ml93',$1,'Friend',15,0,'12_months') ON CONFLICT (id) DO NOTHING`, [ORG]);
  const member = (id, donor, exp) => q(`INSERT INTO memberships (id,org_id,donor_id,level_id,joined_on,starts_on,expires_on,status,source) VALUES ($1,$2,$3,'ml93','2024-03-01',$4,$5,'active','online')`, [id, ORG, donor, dayOffset(-345), exp]);
  const termsOf = d => q("SELECT id, status, joined_on, starts_on, expires_on, renewed_from FROM memberships WHERE org_id=$1 AND donor_id=$2 ORDER BY starts_on", [ORG, d]);
  const ends = dayOffset(20), next = dayOffset(21);
  await person("d93_mem", "Renewing Member", "member@fix93.test"); await member("mb93", "d93_mem", ends); await toTrash("d93_mem"); await plan("rs93m", "d93_mem", "sub_mem", "cus_mem", "active", "ml93");
  const oldTerm = await row("memberships", "mb93"), memLies = await asTheyLie("d93_mem");
  await fire(charge("mem", "cus_mem", 1500)); await settle();
  const [mg] = await giftsOf("mem"), [t1, ...more1] = await termsOf(mg.donor_id);
  ok("the renewal goes on from the old term's last day, as the same membership", t1 && !more1.length && t1.starts_on === next && t1.joined_on === "2024-03-01" && t1.renewed_from === "mb93" && t1.status === "active", t1);
  ok("and nothing in the Trash changed, the old term too", (await row("memberships", "mb93")) === oldTerm && (await asTheyLie("d93_mem")) === memLies);
  await fire(charge("mem2", "cus_mem", 1500)); await settle();
  ok("the renewal after that follows the new term", (await termsOf(mg.donor_id)).filter(t => t.status === "active").length === 1 && (await termsOf(mg.donor_id)).length === 2 && (await giftsOf("mem2"))[0].donor_id === mg.donor_id, await termsOf(mg.donor_id));
  const up = await api("POST", "/trash/people/restore", tok, { ids: ["d93_mem"] });
  const both = async () => JSON.stringify([await termsOf("d93_mem"), await termsOf(mg.donor_id)]), apart = await both();
  for (const [kept, gone] of [[mg.donor_id, "d93_mem"], ["d93_mem", mg.donor_id]]) {
    const mr = await api("POST", "/data-health/merge", tok, { keptId: kept, mergedId: gone }), after = await termsOf(kept);
    ok(`brought back, the merge goes through with one current membership (${kept === "d93_mem" ? "keeping the old record" : "keeping the new one"})`, up.body.restored === 1 && mr.status === 201 && after.length === 3 && after.filter(t => ["active", "grace"].includes(t.status)).length === 1 && after.find(t => t.id === "mb93").status === "renewed", [mr.body, after]);
    const un = await api("POST", `/data-health/merges/${mr.body.mergeId}/undo`, tok, {});
    ok("and its Undo puts both memberships back as they were", un.status === 200 && (await both()) === apart, [un.body, await both()]);
  }
  await person("d93_ma", "Two Members", "ma@fix93.test"); await person("d93_mc", "Two Members", "mc@fix93.test"); await member("mb93a", "d93_ma", ends); await member("mb93c", "d93_mc", ends);
  const refused = await api("POST", "/data-health/merge", tok, { keptId: "d93_ma", mergedId: "d93_mc" });
  ok("two memberships that aren't one renewed are still hers to settle", refused.status === 409 && /Both people have a current membership/.test(refused.body.sentence || ""), refused.body);

  // ── review 5: a Stripe history she disconnected. The line said 1 and its list held 5; both are one set now.
  await q("INSERT INTO giving_sources (id,org_id,provider,display_name,status) VALUES ('gs93',$1,'stripe','Stripe','disconnected')", [ORG]);
  await person("d93_hist", "History Giver", "hist@fix93.test"); await toTrash("d93_hist");
  await q("INSERT INTO gifts (id,org_id,donor_id,amount,date,type,giving_source_id) SELECT 'g93h' || n, $1, 'd93_hist', 10, $2, 'cash', 'gs93' FROM generate_series(1,4) n", [ORG, dayOffset(-2)]);
  await q("UPDATE orgs SET stripe_connected = true WHERE id = $1", [ORG]);   // the pages half is on, so the card has its lines
  const line = (((await api("GET", "/connections", tok)).body.cards || []).find(c => c.id === "own_stripe") || {}).proof || {}, list = (await api("GET", "/connections/own_stripe/removed-gifts", tok)).body;
  ok("the Stripe line and the list it opens are the same gifts, a disconnected history's too", list.count >= 5 && list.rows.filter(r => r.donorId === "d93_hist").length === 4 && Number((/^\d+/.exec(line.removedWords || "") || [])[0]) === list.count, { line: line.removedWords, count: list.count });

  await assertSurfacesAgree(ORG, { token: tok, label: "after the review's cases", skip: ["atlas"] }).then(() => ok("and every gift is still counted once", true), e => ok("and every gift is still counted once", false, e.message));

  // ── FIX-151 item 2: a plan that was there before the Trash refused one. Canceling it from Recurring stops the card, tells
  // the donor once, says where they were, and brings nobody back. RED ON MAIN: the note said "at their request", and a
  // person set to Never is written to, because the send gate reads only people on file.
  await q("UPDATE orgs SET emails_enabled = true WHERE id = $1", [ORG]); await require("./helpers").mailTypesOn(ORG, "everyone");
  await settle(5200);   // the server remembers an organization's mail switch for 5 seconds (routes/email.js ORG_MAIL_GATE_TTL_MS)
  // What the confirm says before the press (canTell), what the answer says after it and what went are one rule, for every reason
  // not to write: set to Never, deceased, a dead address, or somebody on file at the same address set to Never.
  await person("d151_partner", "Partner on file", "shared151@fix93.test"); await q("UPDATE donors SET auto_email_never = true WHERE id = 'd151_partner'");
  for (const [k, never, set] of [["tell", false, ""], ["never", true, ", auto_email_never = true"], ["dead", true, ", deceased = true"], ["bounced", true, ", email_unreachable = true"], ["shared", true, ""]]) {
    await person(`d151_${k}`, `Trash ${k}`, `${k}151@fix93.test`); await plan(`rs151_${k}`, `d151_${k}`, `sub_151${k}`, `cus_151${k}`);
    await q("UPDATE donors SET deleted_at = NOW()" + set + " WHERE id = $1", [`d151_${k}`]);
    const row = ((await api("GET", "/recurring/roster", tok)).body.subs || []).find(s => s.id === `rs151_${k}`) || {};   // what the confirm says before the press
    const c = await api("POST", `/recurring/subs/rs151_${k}/cancel`, tok, {}); await settle(400);
    const [p] = await q("SELECT s.status, d.deleted_at FROM recurring_subscriptions s JOIN donors d ON d.id = s.donor_id WHERE s.id = $1", [`rs151_${k}`]);
    const sent = mail.filter(b => b.includes(`${k}151@fix93.test`)), note = await linesOf(`d151_${k}`);
    ok(`FIX-151 a plan canceled for somebody in the Trash (${k}) ${never ? "writes to nobody" : "tells them once"}, says so before and after, and leaves them there`,
      c.status === 200 && row.trashLive === true && row.canTell === !never && p.status === "canceled" && !!p.deleted_at && c.body.donorNotified === !never && sent.length === (never ? 0 : 1) && (never || /is canceled/.test(sent[0]))
        && note === "Canceled their $15/month recurring gift while they were in the Trash", { c: c.body, canTell: row.canTell, p, sent: sent.length, note });
  }

  // FIX-271: staff cancel a gift of somebody on file. Nobody recorded that the donor asked, so the line doesn't say it; the "?"
  // on Change this month says whose stops Canceled counts; and the count, the amount and the kind saved are what they were.
  // Red on main: "Canceled their $15/month recurring gift at their request", and a "?" that doesn't say.
  const change271 = async () => (await api("GET", "/recurring/movement", tok)).body.waterfall || {};
  await person("d271_on", "On File", "on271@fix93.test"); await plan("rs271_on", "d271_on", "sub_271on", "cus_271on");
  const w0 = await change271(), c271 = await api("POST", "/recurring/subs/rs271_on/cancel", tok, {}); await settle(400);
  const w1 = await change271(), line271 = await linesOf("d271_on"), kinds271 = (await q("SELECT kind FROM recurring_change_log WHERE subscription_id = 'rs271_on'")).map(r => r.kind).join();
  ok("FIX-271 a gift staff cancel says it was canceled, and never that the donor asked", c271.status === 200 && line271 === "Canceled their $15/month recurring gift", line271);
  ok("FIX-271 Canceled counts it, one more and $15 more, and Net drops by the same; the kind saved is unchanged", w1.voluntaryChurn.count === w0.voluntaryChurn.count + 1
    && Math.round(100 * (w1.voluntaryChurn.amount - w0.voluntaryChurn.amount)) === 1500 && Math.round(100 * (w0.net - w1.net)) === 1500 && w1.involuntaryChurn.count === w0.involuntaryChurn.count && kinds271 === "canceled_voluntary", { w0, w1, kinds271 });
  ok("FIX-271 the ? says whose stops Canceled counts", /in both New and Canceled\. Canceled is every plan stopped on purpose, by the donor, by your staff or in Stripe\. Plans of people/.test(w1.definition || ""), w1.definition);

  // ── FIX-161: emptying the Trash, by hand or after 30 days, never loses a plan that can still charge a card
  await require("./lib/fix161Checks").stays({ ok, api, q, tok, ORG, landed, stripeWrites: () => STRIPE_WRITES, mail,
    renew: async k => { await fire(charge(k, `cus_${k}`, 1500)); await settle(); return { gift: (await giftsOf(k))[0], plan: await planOf(`sub_${k}`) }; } });

  await require("./lib/fix161Checks").comesBack({ ok, q, ORG, ACCT, STRIPE_HAS, fire, stripeWrites: () => STRIPE_WRITES, mail, settle });
  await require("./lib/fix161Checks").comesBackWhole({ ok, q, ORG, STRIPE_HAS, fire, stripeWrites: () => STRIPE_WRITES, settle });
  await require("./lib/fix161Checks").said({ ok, api, q, tok, ORG, stripeWrites: () => STRIPE_WRITES });
  await require("./lib/fix161Checks").settles({ ok, api, q, tok, ORG, STRIPE_HAS, stripeWrites: () => STRIPE_WRITES, mail, settle });

  if (stripe) stripe.close(); if (sink) sink.close();
  await closeDb(); summary();
})().catch(e => { console.error(e); process.exit(1); });
