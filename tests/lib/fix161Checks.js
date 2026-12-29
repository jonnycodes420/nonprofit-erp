// tests/lib/fix161Checks.js · FIX-161. EMPTYING THE TRASH NEVER LOSES A PLAN THAT CAN STILL CHARGE A CARD.
//
//   stays      run by tests/fix93-trash-money.test.js. Both doors, Empty trash and the 30-day clear-out, over somebody with a plan in
//              every state, one whose plan is only on their own record, one with none and a sample; what each screen says about it;
//              and four people something happens to between the list being read and the delete.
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

module.exports = { stays };
