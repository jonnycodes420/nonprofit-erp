// tests/lib/fix161Checks.js · FIX-161. EMPTYING THE TRASH NEVER LOSES A PLAN THAT CAN STILL CHARGE A CARD.
//
//   stays      run by tests/fix93-trash-money.test.js. Both doors, Empty trash and the 30-day clear-out, over somebody with a plan in
//              every state, one whose plan is only on their own record, one with none and a sample; what each screen says about it;
//              and four people something happens to between the list being read and the delete.
//   comesBack  item 4: a renewal of a plan with no row, told in both orders, twice, at once, and when Stripe can't be read.
//   comesBackWhole   what review round 1 found: no welcome, the fee, another plan, a save that fails, a membership, a change in between, the marks.
//   settles    items 5 and 6: Cancel the plan, a plan at a time, and one only their record names.
//   said       items 5 and 6: the sentences, word for word, and an erasure refused, ticked and canceled first.
//
// RED ON MAIN (5612963): everybody goes, the plans' rows with them, the count says 9, and somebody restored in between is
// deleted for good. Proven able to fail: the hold taken out of purgePeople and left in the count; the still-in-the-Trash check
// dropped; "paused" taken for finished; the lock and the still-in-the-Trash check in one statement (the merge).
"use strict";
const path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const STATUSES = ["active", "past_due", "recovering", "recovered", "paused", "canceled"];
const NAMES = { active: "Rowena Tidewell", past_due: "Ansel Quarrie", recovering: "Bettina Holloway", recovered: "Corwin Pashley", paused: "Delphine Marrow",
  canceled: "Edmund Farrow", only: "Greta Lindqvist", none: "Hollis Brandt", sample: "Imogen Sample" };
const KEPT = ["active", "past_due", "recovering", "recovered", "paused", "only"], GO = ["canceled", "none", "sample"];

// The purge as the clear-out runs it, in this process.
function inProcess() {
  process.env.DISABLE_BACKGROUND_TICKS = "1";
  const db = require(path.join(ROOT, "db")), records = require(path.join(ROOT, "server/donors/records")), noop = () => noop;
  records.mount(new Proxy({ ...db }, { get: (t, k) => (k in t ? t[k] : (typeof k === "string" && /^[a-z]/.test(k) ? noop : undefined)) }));
  return { purgePeople: records.purgePeople, autoEmpty: require(path.join(ROOT, "server/donors/trashList")).autoEmpty };
}

async function stays({ ok, api, q, tok, ORG, landed, stripeWrites, mail, renew }) {
  await q("UPDATE donors SET deleted_at = NULL WHERE org_id = $1", [ORG]);   // whoever the parts above left in the Trash
  const id = k => `d161_${k}`, say = async days => (await api("GET", `/donors/purge-trash/preview${days ? `?olderThanDays=${days}` : ""}`, tok)).body;
  const empty = async () => (await api("POST", "/donors/purge-trash", tok, { confirm: "empty" })).body;
  const list = async () => (await api("GET", "/trash/people", tok)).body;
  const here = async () => (await q("SELECT id FROM donors WHERE org_id = $1 AND id LIKE 'd161\\_%' ORDER BY id", [ORG])).map(r => r.id.slice(5));
  const plan = (k, status, donor = id(k)) => q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,stripe_customer_id,amount,interval,status) VALUES ($1,$2,$3,$4,$5,15,'month',$6)`,
    [`rs161_${k}`, ORG, donor, `sub_161${k}`, `cus_161${k}`, status]);
  const add = async (k, days = 45) => {
    await q(`INSERT INTO donors (id,org_id,name,email,status,stage,total_giving,gift_count,do_not_email,is_sample,deleted_at) VALUES ($1,$2,$3,$4,'active','steward',0,0,true,$5,NOW() - make_interval(days => $6))`,
      [id(k), ORG, NAMES[k] || `Name ${k}`, `${k}@fix161.test`, k === "sample", days]);
    if (STATUSES.includes(k) || k === "sample") {
      await plan(k, k === "sample" ? "active" : k);
      await q("INSERT INTO recurring_change_log (id,org_id,subscription_id,donor_id,kind,new_amount,actor) VALUES ($1,$2,$3,$4,'created',15,'donor') ON CONFLICT (id) DO UPDATE SET donor_id = EXCLUDED.donor_id", [`cl161_${k}`, ORG, `rs161_${k}`, id(k)]);
    }
    if (k === "only") await q("UPDATE donors SET stripe_subscription_id = 'sub_161only', stripe_subscription_status = 'active' WHERE id = $1", [id(k)]);
  };
  const lies = async () => JSON.stringify(await q(`SELECT to_jsonb(d.*) AS d, (SELECT jsonb_agg(to_jsonb(s.*) ORDER BY s.id) FROM recurring_subscriptions s WHERE s.donor_id = d.id) AS plans,
      (SELECT jsonb_agg(to_jsonb(l.*) ORDER BY l.id) FROM recurring_change_log l WHERE l.donor_id = d.id) AS moves FROM donors d WHERE d.org_id = $1 AND d.id = ANY($2) ORDER BY d.id`, [ORG, KEPT.map(id)]));
  const SURE = "will be deleted for good. They will never match an import again, and this cannot be undone.";
  const SIX = "6 people stay in the Trash: they have plans that can still charge their cards. Restore them, or cancel the plans.";
  const ROWENA = "Rowena Tidewell stays in the Trash: they have a plan that can still charge their card. Restore them, or cancel the plan.";
  const sent = mail.length, asked = stripeWrites().length;
  const P = inProcess();

  // ── Empty trash
  for (const k of Object.keys(NAMES)) await add(k);
  const before = await lies(), c0 = await say(), c30 = await say(30), c90 = await say(90), l0 = await list();
  ok("FIX-161 the count is who will go, and it says who stays and what to do", c0.count === 3 && c0.sentence === `3 people deleted from Steward ${SURE} ${SIX}`
    && c30.count === 3 && c30.sentence === `3 people deleted more than 30 days ago ${SURE} ${SIX}` && c90.count === 0 && /^Nobody in the trash was deleted more than 90 days ago/.test(c90.sentence), { c0, c30, c90 });
  ok("FIX-161 the list says the exception, and whoever stays has no day; whoever is overdue leaves today, never on a day gone by",
    /^9 people are in the trash\. Each one leaves on their own 30 days after they went in, except anybody whose card can still be charged; Restore brings/.test(l0.sentence)
    && l0.people.every(p => KEPT.includes(p.id.slice(5)) ? p.leavesOn === null : Math.abs(Date.parse(p.leavesOn) - Date.parse(l0.people.find(x => x.id === id("none")).leavesOn)) < 1000 && Date.parse(p.leavesOn) > Date.parse(p.deletedAt) + 44 * 864e5), l0);
  const e1 = await empty();
  ok("FIX-161 Empty trash takes the canceled plan's person, the one with none and the sample, and nobody else", e1.purged === 3 && e1.sentence === "3 people were deleted for good."
    && JSON.stringify(await here()) === JSON.stringify([...KEPT].sort()), { e1, here: await here() });
  ok("FIX-161 whoever stays keeps everything: their record, their marks, the plan and its history", (await lies()) === before && JSON.parse(before).length === 6);
  const AUD = "SELECT entity_id, action, summary, record_count FROM fin_audit_log WHERE org_id = $1 AND summary LIKE 'Emptied the trash:%' ORDER BY created_at, id";
  await landed(q, "SELECT COUNT(*)::int AS n FROM fin_audit_log WHERE org_id = $1 AND summary LIKE 'Emptied the trash: 3 people%'", [ORG], 4);
  const a1 = await q(AUD, [ORG]), W = "Emptied the trash: 3 people deleted for good, 6 kept because a card can still be charged";
  ok("FIX-161 the audit log says both numbers, with one row for each person who went", a1.length === 4 && a1.every(r => r.summary === W)
    && JSON.stringify(a1.filter(r => r.action === "deleted for good").map(r => r.entity_id).sort()) === JSON.stringify(GO.map(id).sort()), a1);
  const c2 = await say(), e2 = await empty();
  ok("FIX-161 with only them left nobody can go, and it says so before and after", c2.count === 0 && c2.sentence === `Nobody can be deleted for good yet. ${SIX}` && e2.purged === 0 && e2.sentence === `Nobody was deleted. ${SIX}`, { c2, e2 });

  // ── the 30-day clear-out
  for (const k of GO) await add(k);
  const JOB = "SELECT entity_id, record_count, summary FROM fin_audit_log WHERE org_id = $1 AND request_path = 'trashAutoEmpty' ORDER BY created_at, id";
  const r1 = await P.autoEmpty({ orgId: ORG }), j1 = await q(JOB, [ORG]);
  ok("FIX-161 the clear-out leaves the same people, untouched", r1.purged === 3 && JSON.stringify(await here()) === JSON.stringify([...KEPT].sort()) && (await lies()) === before, { r1, here: await here() });
  ok("FIX-161 and logs only who went", j1.length === 4 && JSON.stringify(j1.map(r => r.entity_id).filter(Boolean).sort()) === JSON.stringify(GO.map(id).sort()), j1);
  const r2 = await P.autoEmpty({ orgId: ORG });
  ok("FIX-161 a clear-out that finds only people who stay writes nothing in the log", r2.purged === 0 && (await q(JOB, [ORG])).length === 4, await q(JOB, [ORG]));

  // ── one person; then the plan is canceled
  await q("DELETE FROM recurring_subscriptions WHERE org_id = $1 AND donor_id = ANY($2) AND donor_id <> $3", [ORG, KEPT.map(id), id("active")]);
  await q("UPDATE donors SET stripe_subscription_status = 'canceled' WHERE id = $1", [id("only")]);
  const c3 = await say();
  ok("FIX-161 one person who stays is named", c3.count === 5 && c3.sentence === `5 people deleted from Steward ${SURE} ${ROWENA}`, c3);
  await plan("second", "paused", id("active"));
  ok("FIX-161 and two plans are said as two", (await say()).sentence.endsWith("Rowena Tidewell stays in the Trash: they have plans that can still charge their card. Restore them, or cancel the plans."), await say());
  await q("UPDATE recurring_subscriptions SET status = 'canceled' WHERE donor_id = $1", [id("active")]);
  const l3 = await list(), e3 = await empty();
  ok("FIX-161 once the plans are canceled they have a day again and go with the others", l3.people.every(p => p.leavesOn) && !/except anybody/.test(l3.sentence) && e3.purged === 6 && !(await here()).length, { l3: l3.sentence, e3 });

  // ── something happens between the list being read and the delete
  for (const k of ["back", "backnow", "plannow", "goes"]) await add(k);
  await q("UPDATE donors SET deleted_at = NULL WHERE id = $1", [id("back")]);
  const c = await require(path.join(ROOT, "server/db/pool")).pool.connect();
  await c.query("BEGIN");
  await c.query("UPDATE donors SET deleted_at = NULL WHERE id = $1", [id("backnow")]);   // a Restore not finished yet
  await c.query("UPDATE donors SET stripe_subscription_id = 'sub_161now', stripe_subscription_status = 'active' WHERE id = $1", [id("plannow")]);   // a new plan's webhook
  const purge = P.purgePeople(ORG, ["back", "backnow", "plannow", "goes"].map(id));
  await new Promise(r => setTimeout(r, 400));
  await c.query("COMMIT"); c.release();
  const out = await purge;
  ok("FIX-161 somebody restored, or given a plan, after the list was read is still here", out.purged === 1 && JSON.stringify(out.ids) === JSON.stringify([id("goes")]) && JSON.stringify(await here()) === JSON.stringify(["back", "backnow", "plannow"])
    && JSON.stringify([...out.stay.keys()]) === JSON.stringify([id("plannow")]), { ids: out.ids, here: await here() });

  // ── "Bring them back and merge" is saving when the purge starts, and lands while it waits
  await add("merged"); await add("keeps"); await q("UPDATE donors SET deleted_at = NULL, email = 'merged@fix161.test', created_by = 'system:stripe-webhook' WHERE id = $1", [id("keeps")]);   // the record a new gift made
  const waits = async (like, n) => { for (let i = 0; i < 100; i++) {
    if ((await q("SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE $1", [like])).length >= n) return true;
    await new Promise(r => setTimeout(r, 50)); } return false; };
  const m = await require(path.join(ROOT, "server/db/pool")).pool.connect();
  await m.query("BEGIN"); await m.query("LOCK TABLE donor_merges IN SHARE MODE");   // holds the merge at its last step
  const merging = api("POST", "/data-health/merge", tok, { keptId: id("keeps"), mergedId: id("merged") }), w1 = await waits("%donor_merges%", 1);
  const purging = P.purgePeople(ORG, [id("merged")]), w2 = await waits("%FROM donors%FOR UPDATE%", 1);
  await m.query("COMMIT"); m.release();
  const [mr, pr] = [await merging, await purging];
  ok("FIX-161 somebody merged out of the Trash while it is emptied is still here", w1 && w2 && mr.status === 201 && pr.purged === 0 && (await here()).includes("merged"), { w1, w2, merge: mr.status, purged: pr.purged, here: await here() });
  const undo = await api("POST", `/data-health/merges/${mr.body.mergeId}/undo`, tok, {});
  ok("FIX-161 and the merge can be undone", undo.status === 200, { status: undo.status, body: undo.body });

  // ── a plan row written for somebody deleted a moment before: its next charge puts it on a living person
  await plan("late", "active", "d161_nobody");
  const late = await renew("161late");
  ok("FIX-161 a plan whose person is gone goes to a living one with its next charge, gift and all", late.gift && late.gift.donor_id === late.plan.donor_id && !late.gift.deleted_at && late.gift.email === "late@fix161.test", late);

  ok("FIX-161 nothing was asked of Stripe but reads, and nobody was written to", stripeWrites().length === asked && mail.length === sent, { stripe: stripeWrites(), mail: mail.length - sent });
}

// ── Item 4: a plan with no row comes back with its next charge.
async function comesBack({ ok, q, ORG, STRIPE_HAS, fire, stripeWrites, mail, settle }) {
  const asked = stripeWrites().length, sent = mail.length;
  await q("INSERT INTO orgs (id,name,org_slug) VALUES ('org_161other','Other Org','fix161other') ON CONFLICT DO NOTHING");
  await q("INSERT INTO campaigns (id,org_id,name) VALUES ('c161_mine',$1,'Spring'), ('c161_theirs','org_161other','Theirs') ON CONFLICT DO NOTHING", [ORG]);
  // The subscription as Stripe holds it, its customer, and the paid invoice of its renewal, whose payment the event leaves out.
  const holds = (k, sub = {}, cents = 1500) => {
    STRIPE_HAS[`sub_${k}`] = { id: `sub_${k}`, object: "subscription", status: "active", cancel_at_period_end: false, customer: `cus_${k}`, start_date: 1730462400, metadata: { org_id: ORG, campaign_id: "c161_mine", donor_name: `Giver ${k}` }, items: { data: [] }, ...sub };
    STRIPE_HAS[`cus_${k}`] = { id: `cus_${k}`, object: "customer", email: `${k}@fix161.test`, name: `Giver ${k}` };
    STRIPE_HAS[`in_${k}`] = { id: `in_${k}`, object: "invoice", payments: { data: [{ payment: { type: "payment_intent", payment_intent: `pi_${k}` } }] } };
    return { k, cents };
  };
  const invoice = ({ k, cents }, reason = "subscription_cycle", again = "") => fire({ id: `evt_in_${k}${again}`, type: "invoice.payment_succeeded", data: { object: { id: `in_${k}`, object: "invoice", billing_reason: reason,
    parent: { subscription_details: { subscription: `sub_${k}` } }, customer: `cus_${k}`, customer_email: `${k}@fix161.test`, customer_name: `Giver ${k}`, amount_due: cents, amount_paid: cents, lines: { data: [{ period: { end: 1893456000 }, plan: { interval: "month" } }] } } } });
  const payment = ({ k, cents }, again = "", metadata = {}) => fire({ id: `evt_pi_${k}${again}`, type: "payment_intent.succeeded", data: { object: { id: `pi_${k}`, object: "payment_intent", metadata, amount_received: cents, customer: `cus_${k}` } } });
  const plans = k => q("SELECT s.*, s.amount::float AS dollars, d.deleted_at, d.email, d.do_not_email FROM recurring_subscriptions s JOIN donors d ON d.id = s.donor_id WHERE s.stripe_subscription_id = $1", [`sub_${k}`]);
  const gifts = k => q("SELECT id, donor_id, recurring_subscription_id AS plan FROM gifts WHERE org_id = $1 AND stripe_payment_id = $2", [ORG, `pi_${k}`]);
  const lines = k => q("SELECT note, created_by FROM interactions WHERE org_id = $1 AND metadata->>'line_key' = $2", [ORG, `plan_back:sub_${k}`]);
  const whole = async k => { const p = await plans(k), g = await gifts(k), l = await lines(k);
    return { good: p.length === 1 && g.length === 1 && l.length === 1 && g[0].plan === p[0].id && g[0].donor_id === p[0].donor_id && !p[0].deleted_at && p[0].email === `${k}@fix161.test` && p[0].status === "active" && p[0].dollars === 15, p, g, l }; };

  const a = holds("161ip", { cancel_at: 1920000000, items: { data: [{ current_period_end: 1800000000 }] } });   // set to end years from now, so it charges until then
  await invoice(a); await payment(a); await invoice(a, undefined, "x"); await payment(a, "x"); await settle(300);
  const A = await whole("161ip");
  ok("FIX-161 a renewal with no plan row puts it back once, with its gift, however often it is told", A.good, A);
  ok("FIX-161 and says so once, by Stripe's own name; it began when Stripe says, for the campaign it was given to", A.l[0] && /^Gives \$15 a month\. Steward had lost track of this plan, so it was put back with this charge\.$/.test(A.l[0].note) && /^system:stripe/.test(A.l[0].created_by)
    && A.p[0].campaign_id === "c161_mine" && new Date(A.p[0].created_at).toISOString().startsWith("2024-11-01") && !!A.p[0].current_period_end, A);
  const b = holds("161pi", { metadata: { org_id: ORG, campaign_id: "c161_theirs" } }); await payment(b); await invoice(b); await payment(b, "x"); await invoice(b, undefined, "x"); await settle(300);
  const B = await whole("161pi");
  ok("FIX-161 the payment told first ends the same way, and another organization's campaign is never taken", B.good && B.p[0].campaign_id === null, B);
  const pairs = ["161s1", "161s2", "161s3", "161s4", "161s5", "161s6"].map(k => holds(k));
  await Promise.all(pairs.flatMap((x, i) => (i % 2 ? [payment(x), invoice(x)] : [invoice(x), payment(x)]))); await settle(400);
  const S = await Promise.all(pairs.map(x => whole(x.k)));
  ok("FIX-161 and both told at the same moment, six times over", S.every(x => x.good), S.filter(x => !x.good));

  const none = { "161first": [{}, "subscription_create"], "161other": [{ metadata: { org_id: "org_161other" } }], "161nomd": [{ metadata: {} }], "161ending": [{ cancel_at_period_end: true }], "161lastone": [{ cancel_at: 1800000000, items: { data: [{ current_period_end: 1800000000 }] } }], "161ended": [{ status: "canceled" }] };
  for (const [k, [sub, reason]] of Object.entries(none)) { const x = holds(k, sub); await invoice(x, reason); await payment(x); }
  await settle(300);
  const N = {}; for (const k of Object.keys(none)) N[k] = [(await plans(k)).length, (await gifts(k)).length];
  ok("FIX-161 a first charge, another organization's plan, one Steward didn't start, one that is ending and one that ended make no row; the gift is saved", Object.values(N).every(([p, g]) => p === 0 && g === 1), N);

  const d = holds("161down"), there = STRIPE_HAS.sub_161down; STRIPE_HAS.sub_161down = { error: { status: 400, type: "api_error", message: "not now" } };
  const s1 = await invoice(d), p1 = (await plans("161down")).length; STRIPE_HAS.sub_161down = there; const s2 = await invoice(d); await payment(d); await settle(300);
  ok("FIX-161 when Stripe can't be read it is asked to tell the event again, and then the plan is back", s1 === 500 && p1 === 0 && s2 === 200 && (await whole("161down")).good, { s1, p1, s2 });

  // Known only from the record of somebody in the Trash: it lands on a living person with their mark, and that record can leave.
  const t = holds("161bin");
  await q("INSERT INTO donors (id,org_id,name,email,status,stage,total_giving,gift_count,do_not_email,stripe_subscription_id,stripe_subscription_status,deleted_at) VALUES ('d161_bin',$1,'Bin Giver','161bin@fix161.test','active','steward',0,0,true,'sub_161bin','active',NOW())", [ORG]);
  await invoice(t); await payment(t); await settle(300);
  const T = await whole("161bin");
  ok("FIX-161 a plan known only from a record in the Trash goes to a living person with their do-not mark, never to the Trash", T.good && T.p[0].donor_id !== "d161_bin" && T.p[0].do_not_email === true, T);
  // A membership's own plan: the membership comes back, and nobody is welcomed for it. Somebody who joins afresh still is.
  await q("INSERT INTO membership_levels (id,org_id,name,price,fmv,term) VALUES ('ml161',$1,'Friend',15,0,'12_months') ON CONFLICT DO NOTHING", [ORG]);
  await q(`INSERT INTO cultivation_templates (id,org_id,name,steps,trigger_key,journey_enabled,ever_enabled) VALUES ('ct161',$1,'Welcome','[{"type":"thank","label":"Welcome them","offsetDays":0}]','became_member',true,true) ON CONFLICT DO NOTHING`, [ORG]);
  const mem = holds("161mem"); STRIPE_HAS.sub_161mem.metadata.membership_level_id = "ml161";
  await invoice(mem); await payment(mem); await payment(holds("161new"), "", { org_id: ORG, membership_level_id: "ml161", donor_email: "161new@fix161.test" });
  const joined = async k => (await q(`SELECT (SELECT COUNT(*) FROM memberships m JOIN donors d ON d.id = m.donor_id WHERE d.org_id = $1 AND d.email = $2)::int AS member,
      (SELECT COUNT(*) FROM cultivation_plans c JOIN donors d ON d.id = c.donor_id WHERE d.org_id = $1 AND d.email = $2)::int AS welcomed`, [ORG, `${k}@fix161.test`]))[0];
  for (let i = 0; i < 40 && !(await joined("161new")).welcomed; i++) await settle(100);
  await settle(300);
  const M = { back: await joined("161mem"), fresh: await joined("161new") };
  ok("FIX-161 a membership's plan put back is a membership again and starts no welcome; somebody new still gets theirs", M.back.member === 1 && M.back.welcomed === 0 && M.fresh.member === 1 && M.fresh.welcomed === 1 && (await whole("161mem")).good, M);

  ok("FIX-161 putting a plan back asked Stripe for nothing but reads, and welcomed nobody", stripeWrites().length === asked && !mail.slice(sent).some(m => /welcome|thank you for (joining|starting)/i.test(m)), { w: stripeWrites().slice(asked) });
}

// ── Review round 1 of item 4: what the plan that comes back brings with it, and what an error or a change in between leaves.
async function comesBackWhole({ ok, q, ORG, STRIPE_HAS, fire, stripeWrites, settle }) {
  const asked = stripeWrites().length;
  const holds = (k, { sub = {}, cents = 1500, email = `${k}@fix161.test` } = {}) => {
    STRIPE_HAS[`sub_${k}`] = { id: `sub_${k}`, object: "subscription", status: "active", cancel_at_period_end: false, customer: `cus_${k}`, start_date: 1730462400, items: { data: [] }, ...sub, metadata: { org_id: ORG, ...(sub.metadata || {}) } };
    STRIPE_HAS[`cus_${k}`] = { id: `cus_${k}`, object: "customer", email, name: `Giver ${k}` };
    STRIPE_HAS[`in_${k}`] = { id: `in_${k}`, object: "invoice", payments: { data: [{ payment: { type: "payment_intent", payment_intent: `pi_${k}` } }] } };
    return { k, cents, email };
  };
  const invoice = ({ k, cents, email }, again = "") => fire({ id: `evt_in_${k}${again}`, type: "invoice.payment_succeeded", data: { object: { id: `in_${k}`, object: "invoice", billing_reason: "subscription_cycle",
    parent: { subscription_details: { subscription: `sub_${k}` } }, customer: `cus_${k}`, customer_email: email, customer_name: `Giver ${k}`, amount_due: cents, amount_paid: cents, lines: { data: [{ period: { end: 1893456000 }, plan: { interval: "month" } }] } } } });
  const payment = ({ k, cents }, again = "") => fire({ id: `evt_pi_${k}${again}`, type: "payment_intent.succeeded", data: { object: { id: `pi_${k}`, object: "payment_intent", metadata: {}, amount_received: cents, customer: `cus_${k}` } } });
  const both = async (x, first) => { const r = first === "payment" ? [await payment(x), await invoice(x)] : [await invoice(x), await payment(x)]; await settle(200); return r; };
  const plan = async k => (await q("SELECT s.*, s.cover_fee_amount::float AS cover FROM recurring_subscriptions s WHERE s.stripe_subscription_id = $1", [`sub_${k}`]))[0] || {};
  const gift = async k => (await q("SELECT g.*, g.cover_fee_amount::float AS cover, d.email, d.do_not_email, d.do_not_solicit FROM gifts g JOIN donors d ON d.id = g.donor_id WHERE g.org_id = $1 AND g.stripe_payment_id = $2", [ORG, `pi_${k}`]))[0] || {};
  const linesOf = async k => (await q("SELECT 1 FROM interactions WHERE org_id = $1 AND metadata->>'line_key' = $2", [ORG, `plan_back:sub_${k}`])).length;
  const member = async k => (await q("SELECT COUNT(*)::int AS n FROM memberships m WHERE m.org_id = $1 AND m.gift_id = $2", [ORG, (await gift(k)).id]))[0].n;

  // 1. Nobody is welcomed: not as somebody new, and not as a new monthly giver. Somebody new still is.
  for (const t of ["first_gift", "first_recurring"]) await q(`INSERT INTO cultivation_templates (id,org_id,name,steps,trigger_key,journey_enabled,ever_enabled) VALUES ($2,$1,$2,'[{"type":"thank","label":"Welcome","offsetDays":0}]',$3,true,true) ON CONFLICT DO NOTHING`, [ORG, `ct161_${t}`, t]);
  await both(holds("162win"), "invoice"); const fresh = holds("162wnew"); await q("INSERT INTO donors (id,org_id,name,email,status,stage,total_giving,gift_count) VALUES ('d162_new',$1,'New Giver','162wnew@fix161.test','active','identified',0,0)", [ORG]);
  await q("INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,stripe_customer_id,amount,interval,status) VALUES ('rs162_new',$1,'d162_new','sub_162wnew','cus_162wnew',15,'month','active')", [ORG]); await payment(fresh);
  const started = async k => (await q("SELECT COUNT(*)::int AS n FROM cultivation_plans c JOIN gifts g ON g.donor_id = c.donor_id WHERE g.org_id = $1 AND g.stripe_payment_id = $2", [ORG, `pi_${k}`]))[0].n;
  for (let i = 0; i < 40 && !(await started("162wnew")); i++) await settle(100);
  await settle(300);
  const W = { back: await started("162win"), fresh: await started("162wnew") };
  ok("FIX-161 a plan put back starts no journey for a first gift or a new monthly giver; somebody new still gets theirs", W.back === 0 && W.fresh > 0, W);
  await q("UPDATE cultivation_templates SET journey_enabled = false WHERE org_id = $1 AND id LIKE 'ct161\\_first%'", [ORG]);

  // 2. The fee they covered: only while they still pay the first amount with its fee on top.
  const { grossUpCents, orgRates } = await import("../../shared/processingRates.js"), [org] = await q("SELECT * FROM orgs WHERE id = $1", [ORG]);
  const md = { cover_fees: "true", base_amount_cents: "2500" }, whole = grossUpCents(2500, orgRates(org).card);
  await both(holds("162fee", { sub: { metadata: md }, cents: whole }), "invoice"); await both(holds("162up", { sub: { metadata: md }, cents: 5000 }), "invoice");
  const C = { same: (await plan("162fee")).cover, raised: (await plan("162up")).cover, gift: (await gift("162up")).cover };
  ok("FIX-161 the fee they covered comes back while the amount is the first one, and a raised gift has none", Math.round(C.same * 100) === whole - 2500 && !C.raised && !C.gift, C);

  // 3. Somebody with another running plan, the payment told first.
  await q("INSERT INTO donors (id,org_id,name,email,status,stage,total_giving,gift_count) VALUES ('d162_two',$1,'Two Plans','162b@fix161.test','active','identified',0,0)", [ORG]);
  await q("INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,stripe_customer_id,amount,interval,status,campaign_id) VALUES ('rs162_a',$1,'d162_two','sub_162a','cus_162a',15,'month','active','c161_mine')", [ORG]);
  await both(holds("162b"), "payment");
  const G = await gift("162b"), B = await plan("162b");
  ok("FIX-161 a gift for the lost plan is never left on their other plan, or under its campaign", !!B.id && G.donor_id === "d162_two" && G.recurring_subscription_id === B.id && G.campaign_id === null, { G, B });

  // 4. One save fails, once. The message is asked for again, and the second telling leaves nothing undone.
  const failing = async (table, when, k) => {
    await q(`CREATE SEQUENCE IF NOT EXISTS fail161_seq`); await q(`ALTER SEQUENCE fail161_seq RESTART`);
    await q(`CREATE OR REPLACE FUNCTION fail161() RETURNS trigger AS $f$ BEGIN IF nextval('fail161_seq') = 1 THEN RAISE EXCEPTION 'busy, once'; END IF; RETURN NEW; END $f$ LANGUAGE plpgsql`);
    await q(`CREATE TRIGGER fail161 BEFORE ${when} FOR EACH ROW WHEN (${k}) EXECUTE FUNCTION fail161()`.replace("ON T", `ON ${table}`));
    return () => q(`DROP TRIGGER fail161 ON ${table}`);
  };
  const D = {};
  for (const [k, first, table, when, cond] of [["162f1", "invoice", "recurring_subscriptions", "INSERT ON T", "NEW.stripe_subscription_id = 'sub_162f1'"],
    ["162f2", "invoice", "interactions", "INSERT ON T", "NEW.metadata->>'line_key' = 'plan_back:sub_162f2'"],
    ["162f3", "payment", "gifts", "UPDATE OF recurring_subscription_id ON T", "NEW.stripe_payment_id = 'pi_162f3'"]]) {
    const x = holds(k), off = await failing(table, when, cond);
    if (first === "payment") await payment(x);
    const one = await invoice(x); await off(); const two = await invoice(x); if (first !== "payment") await payment(x);
    await settle(200); const p = await plan(k), g = await gift(k), [d] = await q("SELECT stripe_subscription_id AS s FROM donors WHERE id = $1", [p.donor_id]);
    D[k] = { one, two, plan: !!p.id, tied: !!p.id && g.recurring_subscription_id === p.id, own: !!d && d.s === `sub_${k}`, lines: await linesOf(k) };
  }
  ok("FIX-161 when a save fails the message is asked for again, and the second telling finishes the plan, the gift, the record and the line", Object.values(D).every(r => r.one === 500 && r.two === 200 && r.plan && r.tied && r.own && r.lines === 1), D);
  // The payment's own side: the plan came back while its gift was being saved, and tying them fails.
  const late = holds("162f4"), hold = await require(path.join(ROOT, "server/db/pool")).pool.connect(), off = await failing("gifts", "UPDATE OF recurring_subscription_id ON T", "NEW.stripe_payment_id = 'pi_162f4'");
  await hold.query("BEGIN"); await hold.query("LOCK TABLE gifts IN SHARE MODE");   // the gift has looked for its plan, and waits to be saved
  const paying = payment(late); for (let i = 0; i < 100 && !(await q("SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%INTO gifts%'")).length; i++) await settle(50);
  const inv = await invoice(late); await hold.query("COMMIT"); hold.release();
  const p1 = await paying; await off(); const p2 = await payment(late); await settle(200);
  const L = { inv, p1, p2, plan: (await plan("162f4")).id, gift: await gift("162f4"), n: (await q("SELECT COUNT(*)::int AS n FROM gifts WHERE stripe_payment_id = 'pi_162f4'"))[0].n };
  ok("FIX-161 and so is a payment whose gift couldn't be put on its plan; it is still one gift", L.inv === 200 && L.p1 === 500 && L.p2 === 200 && L.n === 1 && !!L.plan && L.gift.recurring_subscription_id === L.plan, L);

  // 5. A membership's plan, the payment told first: its gift was saved before anything said it was for one.
  await both(holds("162mem", { sub: { metadata: { membership_level_id: "ml161" } } }), "payment");
  ok("FIX-161 a membership's plan put back after its payment was saved makes the membership", (await member("162mem")) === 1 && (await gift("162mem")).recurring_subscription_id === (await plan("162mem")).id, { n: await member("162mem") });

  // 6. Stripe changes its mind between the first read and the row.
  const turns = (k, then) => { const x = holds(k), at = STRIPE_HAS[`sub_${k}`]; let n = 0; Object.defineProperty(STRIPE_HAS, `sub_${k}`, { configurable: true, enumerable: true, get: () => (n++ ? { ...at, ...then } : at) }); return x; };
  await both(turns("162end", { status: "canceled" }), "invoice"); await both(turns("162pau", { pause_collection: { behavior: "void" } }), "invoice"); await both(holds("162pa2", { sub: { status: "paused" } }), "invoice");
  const R = { end: (await plan("162end")).status, pau: (await plan("162pau")).status, pa2: (await plan("162pa2")).status };
  ok("FIX-161 a plan that ended or was paused in Stripe while it was being put back isn't left running", R.end === "canceled" && R.pau === "paused" && R.pa2 === "paused", R);

  // 7. The record in the Trash has another address than Stripe, in every order.
  const M = {};
  for (const [k, order] of [["162m1", "payment"], ["162m2", "invoice"], ["162m3", "at once"], ["162m4", "payment"]]) {
    await q("INSERT INTO donors (id,org_id,name,email,status,stage,total_giving,gift_count,do_not_email,do_not_solicit,stripe_subscription_id,stripe_customer_id,stripe_subscription_status,deleted_at) VALUES ($2,$1,'Bin Giver',$3,'active','steward',0,0,true,true,$4,$5,'active',NOW())", [ORG, `d_${k}`, `old${k}@fix161.test`, `sub_${k}`, k === "162m4" ? null : `cus_${k}`]);   // the last one's record names the plan and not its customer: Stripe says whose it is
    const x = holds(k); STRIPE_HAS[`cus_${k}`].subscriptions = { data: [{ id: `sub_${k}` }] }; if (order === "at once") { await Promise.all([payment(x), invoice(x)]); await settle(300); } else await both(x, order);
    const g = await gift(k), p = await plan(k); M[k] = { ok: g.email === `old${k}@fix161.test` && g.do_not_email === true && g.do_not_solicit === true && g.donor_id === p.donor_id && g.recurring_subscription_id === p.id && g.donor_id !== `d_${k}`, g: g.donor_id, p: p.donor_id, email: g.email };
  }
  ok("FIX-161 whichever is told first, whoever the record in the Trash names keeps their own address and their do-not marks", Object.values(M).every(m => m.ok), M);
  ok("FIX-161 and none of it asked Stripe for anything but reads", stripeWrites().length === asked, stripeWrites().slice(asked));
}

// ── Items 5 and 6: what the Trash row says, and what erasing says first.
async function said({ ok, api, q, tok, ORG, stripeWrites }) {
  const id = k => `d161w_${k}`;
  const add = (k, plans, own = null, trash = true) => q(`INSERT INTO donors (id,org_id,name,email,status,stage,total_giving,gift_count,stripe_subscription_id,stripe_subscription_status,deleted_at) VALUES ($1,$2,$3,$4,'active','steward',0,0,$5,$6,${trash ? "NOW()" : "NULL"})`,
    [id(k), ORG, `Word ${k}`, `w${k}@fix161.test`, own, own ? "active" : null]).then(async () => { for (const [i, [amount, status, interval]] of plans.entries())
    await q("INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,stripe_customer_id,amount,interval,status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [`rs161w_${k}${i}`, ORG, id(k), `sub_161w${k}${i}`, `cus_161w${k}`, amount, interval || "month", status]); });
  await add("one", [[15, "active"]]); await add("paused", [[40, "paused"]]); await add("two", [[15, "active"], [120, "active", "year"]]); await add("own", [], "sub_161wown"); await add("nobody", [[15, "canceled"]]);
  const row = Object.fromEntries((await api("GET", "/trash/people?q=Word", tok)).body.people.map(p => [p.id.slice(6), p.stays && p.stays.sentence]));
  const END = "They stay here until you restore them or cancel the plan";
  ok("FIX-161 a row in the Trash says its plan, word for word, and only when a card can be charged", row.one === `Has a plan of $15 a month, and the card can still be charged. ${END}.`
    && row.paused === `Has a plan of $40 a month, paused for now. It can start charging again. ${END}.` && row.two === `Has 2 recurring plans, and the card can still be charged. ${END}s.`
    && row.own === `Has a recurring plan, and the card can still be charged. ${END}.` && row.nobody === null, row);

  const asked = stripeWrites().length, erase = (k, more = {}) => api("POST", `/donors/${id(k)}/erase`, tok, { confirm: "ERASE", asked: "donor_email", ...more });
  await add("e1", [[40, "active"]], null, false); await add("e2", [], "sub_161we2", false); await add("e3", [], null, false);
  const SAYS = "They have a plan of $40 a month, and the card can still be charged. Erasing doesn't stop it, and the next charge would bring their name and email back into Steward. Cancel the plan first.";
  const c1 = await api("GET", `/donors/${id("e1")}/erase-check`, tok), c3 = await api("GET", `/donors/${id("e3")}/erase-check`, tok), r1 = await erase("e1"), r1b = await erase("e1", { planStays: "yes" }), r2 = await erase("e2");
  const still = await q("SELECT name, erased_at FROM donors WHERE id = ANY($1)", [[id("e1"), id("e2")]]);
  ok("FIX-161 erasing says the plan first and is refused, a plan on their record alone too, and nothing about them changed", c1.body.sentence === SAYS && c3.body.sentence === null && [r1, r1b, r2].every(r => r.status === 409 && r.body.error === "active_plan")
    && r1.body.message === SAYS && /^They have a recurring plan, /.test(r2.body.message) && still.length === 2 && still.every(d => /^Word/.test(d.name) && !d.erased_at), { c1: c1.body, c3: c3.body, r1: r1.body, r2: r2.body, still });
  const ok1 = await erase("e1", { planStays: true }), [p1] = await q("SELECT status, donor_id FROM recurring_subscriptions WHERE id = 'rs161w_e10'"), rec = ((await api("GET", "/privacy/erasures", tok)).body.rows || []).find(x => x.number === ok1.body.record) || {};
  ok("FIX-161 erased with the box ticked, the plan runs on, and the record keeps a count and no name", ok1.status === 200 && p1.status === "active" && p1.donor_id === id("e1") && /Their recurring plan runs on, with no name on it\./.test(ok1.body.sentence) && /1 recurring plan left running\./.test(rec.takenOut || "") && !/Word e1/.test(JSON.stringify(rec)), { ok1: ok1.body, p1, rec });
  ok("FIX-161 and erasing never asked Stripe for anything", stripeWrites().length === asked, stripeWrites().slice(asked));
  await add("e4", [[20, "active"]], null, false);
  const n4 = (await erase("e4")).status, stop = await api("POST", "/recurring/subs/rs161w_e40/cancel", tok, {}), y4 = await erase("e4"), rec4 = ((await api("GET", "/privacy/erasures", tok)).body.rows || []).find(x => x.number === y4.body.record) || {};
  ok("FIX-161 or she cancels the plan first, and then erases them as before", n4 === 409 && stop.status === 200 && y4.status === 200 && !/left running/.test(rec4.takenOut || ""), { n4, stop: stop.body, y4: y4.body, rec4 });
}

// ── Items 5 and 6: Cancel the plan. What the button reads, one press for one plan, and a plan only their record names.
async function settles({ ok, api, q, tok, ORG, STRIPE_HAS, stripeWrites, mail, settle }) {
  const id = k => `d161c_${k}`, to = k => `c${k}@fix161.test`;
  const add = async (k, plans, own = null, more = "") => { await q(`INSERT INTO donors (id,org_id,name,email,status,stage,total_giving,gift_count,stripe_subscription_id,stripe_subscription_status,deleted_at) VALUES ($1,$2,$3,$4,'active','identified',0,0,$5,$6,NOW())`,
    [id(k), ORG, `Settle ${k}`, to(k), own, own ? "active" : null]); if (more) await q(`UPDATE donors SET ${more} WHERE id = $1`, [id(k)]);
    for (const [i, [amount, status, interval]] of plans.entries()) await q("INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,stripe_customer_id,amount,interval,status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [`rs161c_${k}${i}`, ORG, id(k), `sub_161c${k}${i}`, `cus_161c${k}`, amount, interval || "month", status]); };
  const rows = async () => Object.fromEntries((await api("GET", "/trash/people?q=Settle&limit=100", tok)).body.people.map(p => [p.id.slice(6), p]));
  const cancel = p => api("POST", `/recurring/subs/${p.id}/cancel`, tok, { seen: { status: p.status, amount: p.amount } });
  const find = k => api("POST", `/donors/${id(k)}/find-plan`, tok, {});
  const told = k => mail.filter(m => JSON.stringify(m).includes(to(k))).length;

  await add("one", [[15, "active"]]); await add("two", [[15, "active"], [120, "active", "year"]]); await add("gone", [[20, "active"]], null, "deceased = true");
  const a = await rows();
  ok("FIX-161 the row in the Trash gives the button its plan, and whether Steward would email them", a.one.stays.plans.length === 1 && a.one.stays.plans[0].amount === 15 && a.one.stays.canTell === true && a.gone.stays.canTell === false && a.gone.stays.deceased === true && a.two.stays.plans.length === 2 && !a.one.leavesOn, a);
  const c1 = await cancel(a.one.stays.plans[0]), c2 = await cancel(a.two.stays.plans[0]), c3 = await cancel(a.gone.stays.plans[0]); await settle(300);
  const b = await rows();
  ok("FIX-161 canceled, the row loses its line and shows its day; of two plans, one press settles one", [c1, c2, c3].every(r => r.status === 200) && b.one.stays === null && !!b.one.leavesOn && b.two.stays.plans.length === 1 && / plan of \$120 a year,/.test(b.two.stays.sentence), { c1: c1.body, c2: c2.body, c3: c3.body, b });
  ok("FIX-161 and the email goes exactly when the confirm said so", c1.body.donorNotified === true && told("one") === 1 && c3.body.donorNotified === false && told("gone") === 0, { c1: c1.body, c3: c3.body, one: told("one"), gone: told("gone") });

  const has = (k, sub) => { STRIPE_HAS[`sub_161c${k}`] = { id: `sub_161c${k}`, object: "subscription", status: "active", customer: `cus_161c${k}`, start_date: 1730462400, metadata: { org_id: ORG }, items: { data: [{ current_period_end: 1800000000, price: { unit_amount: 2500, recurring: { interval: "month" } } }] }, ...sub }; };
  const own = { found: {}, pause: { pause_collection: { behavior: "void" } }, late: { status: "past_due" }, stop: { status: "paused" }, first: { status: "incomplete" }, over: { status: "canceled" }, last: { cancel_at_period_end: true }, them: { metadata: { org_id: "org_161other" } } };
  for (const [k, sub] of Object.entries(own)) { await add(k, [], `sub_161c${k}`); has(k, sub); }
  await add("none", [], "sub_161cnone"); STRIPE_HAS.sub_161cnone = { error: { status: 404, type: "invalid_request_error", code: "resource_missing", message: "No such subscription" } };
  await add("down", [], "sub_161cdown"); STRIPE_HAS.sub_161cdown = { error: { status: 400, type: "api_error", message: "not now" } };
  const asked = stripeWrites().length, sent = mail.length, F = {}; for (const k of [...Object.keys(own), "none", "down"]) F[k] = await find(k);
  const again = await find("found"), d = await rows(), saved = Object.fromEntries((await q("SELECT donor_id, status, amount::float AS amount FROM recurring_subscriptions WHERE donor_id LIKE 'd161c_%'")).map(r => [r.donor_id.slice(6), r]));
  const lines = await q("SELECT donor_id, note, created_by FROM interactions WHERE org_id = $1 AND metadata->>'line_key' LIKE 'plan_back:sub_161c%'", [ORG]);
  ok("FIX-161 a plan only their record names is read from Stripe, and its row is put back on that same record, once, as Stripe has it", F.found.status === 200 && F.found.body.plan.amount === 25 && F.found.body.plan.status === "active" && F.pause.body.plan.status === "paused" && F.late.body.plan.status === "past_due" && F.stop.body.plan.status === "paused" && F.first.body.plan.status === "past_due"
    && again.body.again === true && saved.found.amount === 25 && d.found.stays.plans.length === 1 && lines.length === 5 && lines.every(l => /^Gives \$25 a month\. Steward had lost track of this plan, so it was put back\.$/.test(l.note) && !/^system:/.test(l.created_by)), { F: F.found, again: again.body, saved, lines });
  ok("FIX-161 one that ended, or is in its last paid month, holds nobody any more, and makes no row", ["over", "last"].every(k => F[k].status === 200 && /nothing to cancel/.test(F[k].body.settled) && d[k].stays === null && !saved[k]), { over: F.over, last: F.last });
  ok("FIX-161 another organization's, one Stripe doesn't have, and no answer: nothing is settled and they stay", F.them.status === 409 && F.none.status === 409 && F.down.status === 502 && ["them", "none", "down"].every(k => !!d[k].stays && !saved[k]), { them: F.them, none: F.none, down: F.down });
  ok("FIX-161 and looking for it only read Stripe and wrote to nobody", stripeWrites().length === asked && mail.length === sent, stripeWrites().slice(asked));
  await add("noaddr", [[15, "active"]]); await q("UPDATE donors SET email = NULL WHERE id = $1", [id("noaddr")]);
  const n = await cancel((await rows()).noaddr.stays.plans[0]);
  await q("INSERT INTO donors (id,org_id,name,status,stage,total_giving,gift_count) VALUES ($1,$2,'No Address','active','identified',0,0)", [id("noaddr2"), ORG]); await q("INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,stripe_customer_id,amount,interval,status) VALUES ('rs161c_na',$1,$2,'sub_161cna','cus_161cna',15,'month','active')", [ORG, id("noaddr2")]);
  const n2 = await cancel({ id: "rs161c_na", status: "active", amount: 15 });
  ok("FIX-161 somebody with no address was not emailed, and it doesn't say they were, on file or in the Trash", [n, n2].every(r => r.status === 200 && r.body.donorNotified === false), { n: n.body, n2: n2.body });
  const e = await cancel(F.found.body.plan); await settle(200);
  ok("FIX-161 found, it is canceled like any other", e.status === 200 && (await rows()).found.stays === null, e.body);
}

module.exports = { stays, comesBack, comesBackWhole, said, settles };
