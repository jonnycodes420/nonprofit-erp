// tests/lib/fix272Checks.js · FIX-272. A GIFT THAT GOES TAKES WHAT IT STARTED WITH IT, AND BRINGS IT BACK. Run by
// tests/flows9-truth.test.js, beside what a delete does to a thank-you.
//
// Every way a gift can go is tried the same way: it starts a journey and an email sequence, it goes, and the next three mornings
// run. The emails are read at a stand-in mail service. The organizations are fix270Checks.js's.
//
// Seen red: see docs/history/FIX-272.md (main, and each door's stop or giveBack taken out in turn).
"use strict";
const H = require("../helpers"), { api, q, ok } = H;
const { person, give, PASSWORD } = require("../fleet/lib/org");
const { dayOffset } = require("../clock");
const { assertSurfacesAgree } = require("./surfacesAgree");
const { breakable, sleep } = require("./fix255Checks");
const { emailKit, withMail, org, member, rows, dates, settle, said, same, slip, press, STARTED, BOTH } = require("./fix270Checks");

const typed = async (o, amount = 50, x = {}) => { const id = await give(o.tok, o.person, { amount, date: dayOffset(0), paymentMethod: "Check", fundId: o.fund, ...x }); await settle(o); return id; };
// "Not a gift" is refused while a thank-you task waits for the gift, and a typed one has one. One on a bank slip has none yet.
const onSlip = async o => { o.slips = (o.slips || 49) + 1; const r = await press(o, slip(o, [["Ada Lane", o.slips]])); if (r.status !== 201) throw new Error("the slip: " + r.text); return (await q("SELECT id FROM gifts WHERE org_id=$1 ORDER BY created_at DESC LIMIT 1", [o.id]))[0].id; };
const post = async (o, path, body = {}) => { const r = await api("POST", path, o.tok, body); await settle(o); return r; };
// The member's rows, to the millisecond: an Undo keeps a row's times as they travel.
const toMs = t => t.replace(/\d{4}-\d\d-\d\dT[\d:]+(\.\d+)?\+00:00/g, d => new Date(d).toISOString());   // ".680123" and the ".68" it travels back as are one time
const terms = async o => JSON.parse(toMs(JSON.stringify(await rows(o))));
const line = async (o, like) => ((await q("SELECT note FROM interactions WHERE org_id=$1 AND note LIKE $2 ORDER BY created_at DESC LIMIT 1", [o.id, like]))[0] || {}).note || null;
const agree = async (o, what) => { const a = await assertSurfacesAgree(o.id, { token: o.tok, q, soft: true, label: what }); ok(`${what}: every screen agrees on the money`, a.ok, a.diffs.slice(0, 4)); };
const fire = async (o, type, object) => {
  const payload = JSON.stringify({ id: `evt_${o.tag}_${type}`, type, account: `acct_${o.tag}`, data: { object } });
  const header = require("stripe").webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest" });
  const bank = /^charge\.dispute\./.test(type) ? await require("./disputeStand").start() : null;   // FIX-207: Steward asks Stripe what the dispute is
  if (bank) bank.put(object);
  const r = await fetch(`${H.BASE}/stripe/webhook`, { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": header }, body: payload }); if (bank) await bank.stop(); await settle(o); return { status: r.status, body: {} };
};
const refundOf = async (o, id) => (await q("SELECT id FROM gifts WHERE org_id=$1 AND refund_of=$2 ORDER BY created_at DESC LIMIT 1", [o.id, id]))[0].id;

// ── The doors ───────────────────────────────────────────────────────────────
// `go` takes the gift away, `back` is its Undo, `says` is what staff read after each.
const ARE = "The journey and email sequence it started are stopped.", ON = "Its journey and email sequence go on.";
const DOORS = {
  delete: { go: async (o, id) => { const r = await api("DELETE", `/gifts/${id}`, o.tok); await settle(o); return { ...r, words: ((await q("SELECT sentence FROM write_effects WHERE org_id=$1 AND parent_kind='gift_delete' AND parent_id=$2 AND kind='write'", [o.id, id]))[0] || {}).sentence }; },
    back: (o, id) => post(o, `/gifts/${id}/restore`), gone: /The journey it started \(New donor welcome\) was stopped\. It was taken out of the email sequence First gift emails\.( |$)/, here: ON },
  refund: { go: async (o, id) => { const r = await post(o, `/gifts/${id}/refund`, { amount: 50, reason: "Asked for it back" }); return { ...r, words: said(r) }; },
    back: async (o, id) => post(o, `/refunds/${await refundOf(o, id)}/undo`, { reason: "A mistake" }), gone: ARE, here: ON },
  "not a gift": { give: onSlip, go: async (o, id) => { const r = await post(o, `/insights/review/${id}`, { decision: "not_gift", as: "raffle" }); return { ...r, words: said(r) }; },
    back: (o, id) => post(o, `/insights/review/${id}/undo`), gone: ARE, here: ON },
};
const stripe = (what, type, object) => ({ gift: { paymentMethod: "Card" }, go: async (o, id) => {
  await q("UPDATE orgs SET stripe_account_id=$2, stripe_charges_enabled=true WHERE id=$1", [o.id, `acct_${o.tag}`]); await q("UPDATE gifts SET stripe_payment_id=$2 WHERE id=$1", [id, `pi_${o.tag}`]);
  const r = await fire(o, type, object(`pi_${o.tag}`, o)); return { ...r, words: await line(o, "%First gift emails%") }; }, gone: what });
// Undoing what brought the gift in, as a deposit's Undo: an import's id on the gift, and what each keeps of it.
const broughtBy = async (o, id, summary = {}) => {
  await q("DELETE FROM tasks WHERE org_id=$1 AND source_gift_id=$2", [o.id, id]);   // typed here; one that is read or imported opens no "Send thank-you note"
  await q("INSERT INTO imports (id,org_id,name,summary_json,gifts_created) VALUES ($1,$2,'made-up.csv',$3,1)", [`imp_${o.tag}`, o.id, JSON.stringify(summary)]); await q("UPDATE gifts SET import_id=$2 WHERE id=$1", [id, `imp_${o.tag}`]);
};
const ONE_WAY = {
  "a Stripe refund in full": stripe(/New donor welcome.*First gift emails/, "charge.refunded", (pi, o) => ({ id: `ch_${o.tag}`, payment_intent: pi, amount: 5000, amount_refunded: 5000 })),
  "a lost dispute": stripe(/New donor welcome.*First gift emails/, "charge.dispute.closed", (pi, o) => ({ id: `dp_${o.tag}`, object: "dispute", charge: `ch_${o.tag}`, payment_intent: pi, amount: 5000, status: "lost", reason: "fraudulent" })),
  "a void in QuickBooks": { go: async (o, id) => { require("../../server/outreach/handlers/giftRemoved"); await require("../../server/qbo/qboRead").reverseGift(o.id, id, { note: "Voided in QuickBooks", today: dayOffset(0), recalcDonorSummary: (donor, org) => require("../../server/effects/afterChange").recalcDonorSummaryBatch(require("../../db").query, [donor], org) }); await settle(o); return { status: 200, words: await line(o, "%First gift emails%") }; },
    gone: "The thank-you for this gift was cancelled: the gift was taken back in QuickBooks. The journey it started (New donor welcome) was stopped. The email sequence it started (First gift emails) was stopped." },
  "a QuickBooks read undone": { go: async (o, id) => { await broughtBy(o, id); await q("INSERT INTO qbo_read_runs (id,org_id,realm_id,status,import_id,created_by) VALUES ($1,$2,'1','saved',$3,'system:test')", [`qr_${o.tag}`, o.id, `imp_${o.tag}`]); await q("UPDATE orgs SET qbo_sync_enabled=true WHERE id=$1", [o.id]); await q("INSERT INTO bookkeeping_connections (id,org_id,vendor,status,realm_id,mapping,created_by) VALUES ($1,$2,'quickbooks','active','1','{}','system:test')", [`bk_${o.tag}`, o.id]);
    const r = await post(o, "/qbo/read/undo", { runId: `qr_${o.tag}` }); return { ...r, words: said(r) }; },
    gone: "1 journey and 1 email sequence they started are stopped.", fresh: true },
  "a set-aside row's fix undone": { go: async (o, id) => { await broughtBy(o, id, { fixedAside: [{ batchId: "b1", giftId: id, donorId: o.person, cents: 5000, line: 2 }] }); const r = await post(o, `/imports/imp_${o.tag}/set-aside/unfix`, { batchId: "b1" }); return { ...r, words: said(r) }; }, gone: "Undone.", fresh: true },
};
const good = s => s === 200 || s === 201, says = (words, want) => (want instanceof RegExp ? want.test(words || "") : String(words || "").includes(want));

async function doorChecks(w, mail) {
  const { journey, world, has, emails, mornings } = emailKit(w, mail);
  const running = async o => { const { journeys, sequences, steps, open } = await has(o); return { journeys, sequences, steps, open }; };
  const NO = { journeys: "", sequences: 0, steps: 0, open: 0 }, { gifts: _g, ...YES } = STARTED;
  const undoable = async (name, tag) => {
    const D = DOORS[name], o = await world(tag), id = await (D.give || typed)(o), was = await running(o), r = await D.go(o, id);
    same(`${name}: what it started stops, and she is told`, [was, r.status < 300, await running(o), says(r.words, D.gone) || r.body], [YES, true, NO, true]);
    same(`${name}: nobody is emailed on the next three mornings`, await mornings(o), "");
    const b = await D.back(o, id);
    same(`${name}, undone: both go on, and she is told`, [b.status, await running(o), says(said(b), D.here)], [200, YES, true]);
    same(`${name}, undone: each email goes once, though its day went by`, [await mornings(o), await mornings(o)], [BOTH, BOTH]);
    await agree(o, `${name}, undone`);
  };
  const again = async (name, tag) => {
    const D = DOORS[name], o = await world(tag); await D.go(o, await (D.give || typed)(o));
    const second = await (D.give || typed)(o);
    same(`${name}, typed again with nothing sent: both start once`, [await running(o), (await q("SELECT COUNT(*)::int AS n FROM cultivation_plans WHERE org_id=$1", [o.id]))[0].n], [YES, 1]);
    same(`${name}, typed again: each email goes once`, await mornings(o), BOTH);
    const r = await D.go(o, second);
    ok(`${name} after both emails went: she is told they did`, / 2 emails it started already went\./.test(r.words || ""), r.words);
    await (D.give || typed)(o);
    same(`${name}, and typed a third time: nobody is welcomed twice`, [await running(o), await mornings(o)], [NO, BOTH]);
  };
  const oneWay = async (name, tag) => {
    const D = ONE_WAY[name], o = await world(tag), id = await typed(o, 50, D.gift || {}), was = await running(o), r = await D.go(o, id);
    same(`${name}: what it started stops, and it is said`, [was, good(r.status), await running(o), says(r.words, D.gone) || r.words], [YES, true, NO, true]);
    same(`${name}: nobody is emailed`, await mornings(o), ""); await agree(o, name);
    if (D.fresh) { await typed(o); same(`${name}, and recorded again: both start once`, [await running(o), await mornings(o)], [YES, BOTH]); }
  };
  // What never stops anything: a part of it back, Partly, Keep. And what isn't this gift's: a journey by hand, another gift's, another organization's.
  const leftAlone = async () => {
    const o = await world("7l"), other = await world("7o"), id = await typed(o); await typed(other);
    await journey(o, "jh", "By hand", "by_hand", [{ type: "follow_up", label: "Lunch", offsetDays: 3 }]);
    const bea = await person(o.tok, "Bea Moss", { email: "bea7l@camp.test" }); await give(o.tok, bea, { amount: 40, date: dayOffset(0), paymentMethod: "Check", fundId: o.fund }); await settle(o);
    await api("POST", `/journeys/jh_${o.id}/apply`, o.tok, { donorIds: [bea] }); await settle(o);
    const was = [await running(o), await running(other)], r = [];
    r.push(await post(o, `/gifts/${id}/refund`, { amount: 10, reason: "Part" }), await post(o, `/insights/review/${id}`, { decision: "keep" }));
    const k = await world("7k"), kid = await onSlip(k), p = await post(k, `/insights/review/${kid}`, { decision: "partly", as: "raffle", value: 10 });
    same("part of it refunded, Keep and Partly a gift stop nothing and say nothing of it", [r.map(x => x.status), p.status, await running(k), [...r, p].some(x => /stopped/.test(said(x) || "")), await running(o)], [[201, 200], 200, YES, false, was[0]]);
    await post(o, `/gifts/${id}/refund`, { amount: 40, reason: "The rest" });
    const now = await running(o);
    same("the rest refunded: a journey by hand, another gift's and another organization's go on", [now.sequences, now.journeys, await running(other)], [1, "By hand active, New donor welcome active", was[1]]);
  };
  // A step somebody changed while the gift was away stays as they left it.
  const changedSince = async () => {
    const o = await world("7c"), id = await typed(o); await DOORS.delete.go(o, id);
    const [s] = await q("UPDATE cultivation_plan_steps SET status='done', skip_reason=NULL, closed_by_name='Ana' WHERE id=(SELECT id FROM cultivation_plan_steps WHERE org_id=$1 ORDER BY seq DESC LIMIT 1) RETURNING id", [o.id]);
    await DOORS.delete.back(o, id);
    same("a step somebody did since stays done when the gift comes back", [(await q("SELECT status FROM cultivation_plan_steps WHERE id=$1", [s.id]))[0].status, (await running(o)).steps], ["done", 1]);
  };
  // FIX-249's Undo, with a newer step open: the gift comes back, the newer step stays, and the older one is said to stay closed.
  const newerStep = async (name, tag) => {
    const D = DOORS[name], o = await world(tag), id = await (D.give || typed)(o); await D.go(o, id);
    await q("INSERT INTO threads (id,org_id,donor_id,opened_on,next_step_type,next_step_label,due_date) VALUES ($1,$2,$3,$4,'call','Call about the gala',$5) ON CONFLICT DO NOTHING", [`t_${o.tag}`, o.id, o.person, dayOffset(0), dayOffset(3)]);
    const b = await D.back(o, id);
    same(`${name}, undone with a newer step open: it works, and says the older one stays closed`, [b.status, /A newer next step is open, so the one this gift started stays closed\./.test(said(b) || ""), (await q("SELECT next_step_label AS l FROM threads WHERE org_id=$1 AND closed_at IS NULL", [o.id])).map(x => x.l)], [200, true, ["Call about the gala"]]);
  };
  // Two journeys that can't run together: the one she was put in since goes on, and she is told why the other doesn't.
  const alone = async () => {
    const o = await world("7j", { older: true }), id = await typed(o); await DOORS.delete.go(o, id);
    await post(o, `/journeys/jo_${o.id}/apply`, { donorIds: [o.person] });
    const b = await DOORS.delete.back(o, id);
    same("put in another journey since, and neither may run beside another: the first stays stopped, and she is told", [(await running(o)).journeys, says(said(b), "The New donor welcome journey stays stopped, because they are in Older journey now.") || said(b)], ["Older journey active", true]);
  };
  // A refund made in two parts: the second stops the emails, so undoing the first says they stay stopped.
  const inParts = async () => {
    const o = await world("7i"), id = await typed(o), part = async a => { const r = await post(o, `/gifts/${id}/refund`, { amount: a, reason: "Part" }); return r.body.refundId; };
    const one = await part(20), two = await part(30), undo = r => post(o, `/refunds/${r}/undo`, { reason: "A mistake" }), a = await undo(one), mid = await running(o), b = await undo(two);
    same("the first part of a refund undone: what it started stays stopped, and she is told; the second undone, it goes on", [a.status, mid, says(said(a), "What the gift started stays stopped until its other refund is undone too."), await running(o), await mornings(o)], [200, NO, true, YES, BOTH]);
  };
  // What it started can't be stopped: the refund is saved all the same (a card may be refunded already), and she is told.
  const cant = async () => {
    const o = await world("7q"), id = await typed(o);
    await q("CREATE OR REPLACE FUNCTION f272_no() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''planted''; END'");
    await q(`CREATE TRIGGER f272_no BEFORE UPDATE ON sequence_enrollments FOR EACH ROW WHEN (NEW.org_id = '${o.id}') EXECUTE FUNCTION f272_no()`);
    let r; try { r = await post(o, `/gifts/${id}/refund`, { amount: 50, reason: "Back" }); } finally { await q("DROP TRIGGER f272_no ON sequence_enrollments"); await q("DROP FUNCTION f272_no()"); }
    same("what it started can't be stopped: the refund is saved, and she is told to stop it", [r.status, r.body.full, says(said(r), "could not be stopped just now")], [201, true, true]);
  };
  // A file brings the whole refund of a gift already here. The import's Undo puts back what that stopped.
  const inAFile = async () => {
    const o = await world("7g"), d = dayOffset(0), { gridFromText } = await import("../../shared/sheetRead.js"); await typed(o);
    const row = `Name,Email,Amount,Date,Gift ID,Refund of\nAda Lane,${o.ada},50,${d},T-1,\n`, load = (at, name, text) => post(at, "/sheet-import/commit", { fileName: name, sheets: [{ name: "Sheet1", grid: gridFromText(text) }], answers: {} });
    // The gift on file carries the file's own ID for it, as one that came in by an earlier file does. Read off the same file in another organization.
    const t = await org("7h"); await load(t, "june.csv", row); const [{ e }] = await q("SELECT external_id AS e FROM gifts WHERE org_id=$1", [t.id]); await q("UPDATE gifts SET also_external_ids=$2::jsonb WHERE org_id=$1", [o.id, JSON.stringify([e])]);
    const was = await running(o), r = await load(o, "july.csv", `${row}Ada Lane,${o.ada},-50,${d},T-2,T-1\n`), [g] = await q("SELECT refunded_in_full AS f FROM gifts WHERE org_id=$1 AND refund_of IS NULL", [o.id]);
    same("refunded in full by an imported file: what it started stops, and its timeline says so", [was, r.status < 300 || r.body, g.f, await running(o), await line(o, "Stopped the%")], [YES, true, true, NO, "Stopped the journey and email sequence this gift started, because an imported file says it was refunded in full."]);
    same("refunded in full by an imported file: nobody is emailed", await mornings(o), "");
    const [imp] = await q("SELECT id FROM imports WHERE org_id=$1 ORDER BY created_at DESC LIMIT 1", [o.id]), u = await post(o, `/imports/${imp.id}/reverse`);
    same("that import undone: both go on, she is told, and each email goes once", [u.status, await running(o), /1 journey and 1 email sequence go on\./.test(said(u) || "") || u.body, await line(o, "Stopped the%"), await mornings(o), await mornings(o)], [200, YES, true, null, BOTH, BOTH]);
    await agree(o, "that import undone");
  };
  // ── THE UNDO COMES DAYS LATER. What came due meanwhile waits for a person, as a draft; what isn't due yet goes by itself, on its day.
  // `ago` makes the last thing that happened (the gift went) ten days older, with every day the journey and the sequence were counting to.
  const ago = async (o, days = 10) => {
    const back = `INTERVAL '${days} days'`, d = c => `${c} = to_char(${c}::date - ${days}, 'YYYY-MM-DD')`;
    await q(`UPDATE cultivation_plans SET closed_at = closed_at - ${back}, created_at = created_at - ${back}, ${d("applied_on")} WHERE org_id=$1`, [o.id]);
    await q(`UPDATE gifts SET ${d("date")} WHERE org_id=$1`, [o.id]);
    await q(`UPDATE cultivation_plan_steps SET ${d("due_date")} WHERE org_id=$1`, [o.id]); await q(`UPDATE journey_sends SET ${d("send_on")} WHERE org_id=$1`, [o.id]);
    await q(`UPDATE sequence_enrollments SET completed_at = completed_at - ${back}, enrolled_at = enrolled_at - ${back}, next_send_at = next_send_at - ${back} WHERE org_id=$1`, [o.id]);
  };
  const drafts = async o => (await q("SELECT subject, donor_id AS who FROM milestone_drafts WHERE org_id=$1 AND status='pending_review' ORDER BY subject", [o.id])).map(x => [x.subject, x.who]);
  const WAIT = "2 emails came due while the gift was away, so they wait as drafts for you to send.";
  const later = async (name, tag) => {
    const D = DOORS[name], o = await world(tag), id = await (D.give || typed)(o), [s] = await q("SELECT id FROM sequences WHERE org_id=$1", [o.id]);
    await q("INSERT INTO sequence_steps (id,sequence_id,step_order,subject,body,delay_days,track_key) SELECT 'st2_' || $2, sequence_id, step_order + 1, 'The third week', body, 30, track_key FROM sequence_steps WHERE sequence_id=$1", [s.id, o.id]);
    await D.go(o, id); await ago(o);
    const b = await D.back(o, id);
    same(`${name}, undone ten days later: both go on, and she is told what waits`, [b.status, await running(o), says(said(b), D.here), says(said(b), WAIT) || said(b)], [200, YES, true, true]);
    // (twice: two of the three days may be a weekend)
    same(`${name}, undone ten days later: what came due meanwhile is a draft, nobody is emailed it, and the one not due yet still goes by itself`, [(await mornings(o), await mornings(o)), await drafts(o)], ["The third week", [["From the journey", o.person], ["From the sequence", o.person]]]);
  };
  // The older kind of sequence, and a journey whose second email came due too: the first is a draft, and so is the next when its turn comes.
  const olderOn = async (o, id) => {
    const key = `_${o.id}`;
    await q("INSERT INTO sequences (id,org_id,name,trigger,status) VALUES ($1,$2,'Older emails','manual','active')", ["sqo" + key, o.id]);
    await q("INSERT INTO sequence_steps (id,sequence_id,step_order,subject,body,delay_days) VALUES ($1,$2,0,'From the older sequence','Hi',0)", ["sto" + key, "sqo" + key]);
    await q("INSERT INTO sequence_enrollments (id,org_id,donor_id,sequence_id,status,current_step,next_send_at,enrolled_by,source_gift_id) VALUES ($1,$2,$3,$4,'active',0,NOW()+INTERVAL '1 day','system:sequence',$5)", ["eno" + key, o.id, o.person, "sqo" + key, id]);
  };
  const older = async () => {
    const o = await world("7q"), id = await typed(o); await olderOn(o, id);
    const [t] = await q("SELECT id, steps FROM cultivation_templates WHERE org_id=$1", [o.id]), steps = [].concat(t.steps); steps.splice(1, 0, { ...steps[0], label: "Second note", offsetDays: 3 });
    await q("UPDATE cultivation_templates SET steps=$2 WHERE id=$1", [t.id, JSON.stringify(steps)]); await api("POST", `/journeys/${t.id}/steps/1/auto`, o.tok, { on: true, confirm: true });
    await q("UPDATE cultivation_plan_steps SET seq=3 WHERE org_id=$1 AND seq=2", [o.id]);
    await q("INSERT INTO cultivation_plan_steps (id,org_id,plan_id,seq,label,step_type,status,due_date,draft_kind) SELECT id || 'b', org_id, plan_id, 2, 'Second note', step_type, 'pending', to_char(due_date::date + 2, 'YYYY-MM-DD'), draft_kind FROM cultivation_plan_steps WHERE org_id=$1 AND seq=1", [o.id]);
    await DOORS.delete.go(o, id); await ago(o); const b = await DOORS.delete.back(o, id);
    await mornings(o); await post(o, "/sequences/process");
    same("an older sequence's email that came due is a draft too", [says(said(b), WAIT.replace("2 emails", "3 emails")) || said(b), (await drafts(o)).map(d => d[0])], [true, ["From the journey", "From the older sequence", "From the sequence"]]);
    const [s] = await q("SELECT thread_id FROM cultivation_plan_steps WHERE org_id=$1 AND status='open'", [o.id]); await post(o, `/threads/${s.thread_id}/done`, { note: "Sent it myself", thanks: "elsewhere" });
    same("…and when she is done with the first, the journey's next one that came due is a draft as well", [await mornings(o), (await drafts(o)).filter(d => d[0] === "From the journey").length], ["", 2]);
  };
  // The draft is refused once, as when the server stops there: the next day it is still a draft, and the email after it goes as usual.
  const tryAgain = async () => {
    const o = await world("7z2"), run = () => w.post("/sequences/process", {}, o.token), id = await typed(o), fn = `fix272_${o.id}`; await olderOn(o, id);
    await q("INSERT INTO sequence_steps (id,sequence_id,step_order,subject,body,delay_days) VALUES ($1,$2,1,'The older one after it','Hi',0)", [`stp_${o.id}`, `sqo_${o.id}`]);
    await DOORS.delete.go(o, id); await ago(o); await DOORS.delete.back(o, id);
    await q(`CREATE FUNCTION ${fn}() RETURNS trigger AS $f$ BEGIN IF NEW.org_id = '${o.id}' THEN RAISE EXCEPTION 'made up'; END IF; RETURN NEW; END $f$ LANGUAGE plpgsql`); await q(`CREATE TRIGGER ${fn} BEFORE INSERT ON milestone_drafts FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
    await run(); await q(`DROP TRIGGER ${fn} ON milestone_drafts`); await q(`DROP FUNCTION ${fn}`);
    const none = (await drafts(o)).length, day = () => q("UPDATE sequence_enrollments SET next_send_at = next_send_at - INTERVAL '1 day 1 minute', late_until = late_until - INTERVAL '1 day 1 minute' WHERE id=$1", [`eno_${o.id}`]);
    await day(); await run(); await sleep(150); const first = [emails(o), (await drafts(o)).map(d => d[0])];
    await run(); await sleep(150);
    same("an older sequence's late email whose draft failed once is a draft the next day, and the one after it goes by itself", [none, first, emails(o)], [0, ["", ["From the older sequence"]], "The older one after it"]);
  };
  // The sequence's only email became a draft, which ends the sequence. The gift goes again: the draft is put away, and back with it.
  const goneAgain = async () => {
    const o = await world("7z3"), id = await typed(o), n = async () => (await drafts(o)).map(d => d[0]), BOTH_WAIT = ["From the journey", "From the sequence"];
    await DOORS.delete.go(o, id); await ago(o); await DOORS.delete.back(o, id); await mornings(o);
    const was = await n(); await DOORS.delete.go(o, id); const gone = await n(); await DOORS.delete.back(o, id);
    same("deleted again after its emails became drafts: they are put away, and back with the gift", [was, gone, await n(), await mornings(o)], [BOTH_WAIT, [], BOTH_WAIT, ""]);
  };
  const { lastMorning } = require("../../server/outreach/dueWhileAway"), at = d => lastMorning("America/New_York", new Date(d));
  same("the last sending morning: today's once it is over, and never a weekend", [at("2027-03-03T15:59:00Z"), at("2027-03-03T16:00:00Z"), at("2027-03-06T20:00:00Z"), at("2027-03-08T13:00:00Z")], ["2027-03-02", "2027-03-03", "2027-03-05", "2027-03-05"]);
  // A merge is undone while the gift is away: its journey and emails go on for whoever gave it, never the other person.
  const unmerged = async (name, tag) => {
    const o = await world(tag), ada = o.person, bea = await person(o.tok, "Bea Moss", { email: `bea${tag}@camp.test` }), on = async () => [await running(o), (await q(`SELECT donor_id FROM cultivation_plans WHERE org_id=$1 AND status='active' UNION SELECT donor_id FROM sequence_enrollments WHERE org_id=$1 AND status='active'
      UNION SELECT donor_id FROM threads WHERE org_id=$1 AND closed_at IS NULL UNION SELECT donor_id FROM tasks WHERE org_id=$1 AND voided_at IS NULL AND COALESCE(done,0)=0 UNION SELECT donor_id FROM journey_sends WHERE org_id=$1`, [o.id])).map(r => r.donor_id === ada ? "Ada" : "Bea")];
    await api("PUT", "/settings/gift-check", o.tok, { over: "10000" });   // a gift over this waits for a yes, so it starts what it starts after the merge
    const id = await give(o.tok, ada, { amount: 60000, date: dayOffset(0), paymentMethod: "Check", fundId: o.fund, confirmFarOutside: true }); await settle(o);
    const m = await post(o, "/data-health/merge", { keptId: bea, mergedId: ada, choices: {} });
    await post(o, `/gifts/${id}/confirm-amount`); const was = await on(), d = name === "refund" ? await post(o, `/gifts/${id}/refund`, { amount: 60000, reason: "Asked for it back" }) : await DOORS.delete.go(o, id), u = await post(o, `/data-health/merges/${m.body.mergeId}/undo`), b = await DOORS[name].back(o, id);
    same(`${name}, its person's merge undone, then put back: its journey and emails go on for whoever gave it`, [m.status, was, d.status < 300, u.status, b.status, await on()], [201, [YES, ["Bea"]], true, 200, 200, [YES, ["Ada"]]]);
    same(`${name}, and only they are emailed`, [await mornings(o), mail.filter(x => String(x.to).includes(`bea${tag}`)).length], [BOTH, 0]);
    await agree(o, `${name}, put back after its person's merge was undone`);
  };
  const tried = f => f.catch(e => ok("threw " + String(e.stack || e).slice(0, 300), false));
  await Promise.all([...Object.keys(DOORS).flatMap((n, i) => [undoable(n, `7u${i}`), again(n, `7a${i}`), newerStep(n, `7n${i}`)]), leftAlone(), changedSince(), alone(), inParts(), inAFile(), ...Object.keys(DOORS).map((n, i) => later(n, `7r${i}`)), older(), unmerged("delete", "7v")].map(tried));
  await Promise.all([unmerged("refund", "7y2"), tryAgain(), goneAgain()].map(tried));
  await tried(cant());
  await Promise.all(Object.keys(ONE_WAY).map((n, i) => tried(oneWay(n, `7w${i}`))));
}

// ── A group of rows ─────────────────────────────────────────────────────────
const MANY = 200, MEMO = "raffle tickets";
async function groupOf(tag, n) {
  const o = await org("7g" + tag), I = `generate_series(1,${n}) i`; o.n = n;
  await q(`INSERT INTO donors (id,org_id,name,email,created_by) SELECT 'd${tag}'||i,$1,'Person '||i||' Hale','p'||i||'@camp.test','system:test' FROM ${I}`, [o.id]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,memo,created_by) SELECT 'g${tag}'||i,$1,'d${tag}'||i,20,$2,'one-time','${MEMO}','system:test' FROM ${I}`, [o.id, dayOffset(0)]);
  await q("INSERT INTO cultivation_templates (id,org_id,name,trigger_key,steps,journey_enabled,created_by) VALUES ($1,$2,'New donor welcome','first_gift','[]',true,'system:test')", [`jt${tag}`, o.id]);
  await q("INSERT INTO sequences (id,org_id,name,trigger,status) VALUES ($1,$2,'First gift emails','first_gift','active')", [`sq${tag}`, o.id]);
  await q(`INSERT INTO cultivation_plans (id,org_id,donor_id,template_id,template_name,applied_on,status,trigger_key,source_gift_id) SELECT 'p${tag}'||i,$1,'d${tag}'||i,$2,'New donor welcome',$3,'active','first_gift','g${tag}'||i FROM ${I}`, [o.id, `jt${tag}`, dayOffset(0)]);
  await q(`INSERT INTO threads (id,org_id,donor_id,opened_on,next_step_type,next_step_label,due_date) SELECT 't${tag}'||i,$1,'d${tag}'||i,$2,'call','Call',$3 FROM ${I}`, [o.id, dayOffset(0), dayOffset(1)]);
  await q(`INSERT INTO cultivation_plan_steps (id,org_id,plan_id,seq,label,step_type,status,due_date,thread_id) SELECT 's${tag}'||i,$1,'p${tag}'||i,1,'Call','call','open',$2,'t${tag}'||i FROM ${I}`, [o.id, dayOffset(1)]);
  await q(`INSERT INTO sequence_enrollments (id,org_id,donor_id,sequence_id,status,track_key,enrolled_by,source_gift_id) SELECT 'e${tag}'||i,$1,'d${tag}'||i,$2,'active','everyone','system:sequence','g${tag}'||i FROM ${I}`, [o.id, `sq${tag}`]);
  o.ids = Array.from({ length: n }, (_, i) => `g${tag}${i + 1}`);
  const NG = require("../../shared/numbers/notGiftGroups"), I2 = require("../../server/insights/insights"), sig = I2.notAGift(MEMO);
  o.body = { groupKey: NG.groupKey(sig.kind || "other", NG.patternOf(MEMO, ["Person 1 Hale"])), giftIds: o.ids, decision: "not_gift", as: "raffle" };
  return o;
}
const standing = async o => (await q(`SELECT (SELECT COUNT(*) FROM gifts WHERE org_id=$1)::int AS gifts, (SELECT COUNT(*) FROM cultivation_plans WHERE org_id=$1 AND status='active')::int AS journeys, (SELECT COUNT(*) FROM cultivation_plan_steps WHERE org_id=$1 AND status='open')::int AS steps,
    (SELECT COUNT(*) FROM threads WHERE org_id=$1 AND closed_at IS NULL)::int AS open, (SELECT COUNT(*) FROM tasks WHERE org_id=$1 AND voided_at IS NULL AND COALESCE(done,0)=0)::int AS tasks, (SELECT COUNT(*) FROM sequence_enrollments WHERE org_id=$1 AND status='active')::int AS sequences`, [o.id]))[0];
const NOTHING = { gifts: 0, journeys: 0, steps: 0, open: 0, tasks: 0, sequences: 0 };
async function groupChecks() {
  // Counted in this process: the same decision on 20 rows and on 200 asks the database as often.
  const [few, lots] = [await groupOf("f", 20), await groupOf("m", MANY)], { Client } = require("pg"), real = Client.prototype.query, asked = [];
  for (const o of [few, lots]) {
    let n = 0; Client.prototype.query = function (...a) { n++; return real.apply(this, a); };
    try { const r = await require("../../server/insights/reviewDecide").decideMany(o.id, { id: `u_${o.id}`, name: "Fenna" }, o.ids, { decision: "not_gift", as: "raffle", batchId: `b_${o.tag}` }); asked.push([n, r.done.length]); } finally { Client.prototype.query = real; }
  }
  ok(`a group of ${MANY} marked Not a gift asks the database as often as one of 20`, asked[1][0] <= asked[0][0] && asked[0][1] === 20 && asked[1][1] === MANY, asked);
  same("…and everything they started is stopped", await standing(lots), NOTHING);

  const o = await groupOf("c", MANY), was = await standing(o), d = await breakable("cut272");
  same("200 gifts and what they started (the fixture)", [was.gifts, was.journeys, was.steps, was.open, was.sequences], [MANY, MANY, MANY, MANY, MANY]);
  try {
    const { token } = (await d.post("/auth/login", { email: `${o.id}@fleet.test`, password: PASSWORD })).body;
    d.arm({ only: o.id, at: "UPDATE sequence_enrollments SET status = 'stopped'" });
    const r = await d.post("/insights/review-group", o.body, token);
    ok("the server stops partway through a group of 200: it was stopped there", r.status === "no answer" && await d.died(), [r, d.log().slice(-300)]);
  } finally { await d.end(); }
  same("…nothing of it is done", await standing(o), was);
  const r = await post(o, "/insights/review-group", o.body);
  same("…pressed again, all of it is, and she is told", [r.status, await standing(o), says(said(r), "200 journeys and 200 email sequences they started are stopped.") || said(r)], [200, NOTHING, true]);
  const u = await post(o, r.body.undo);
  same("…its Undo puts all of it back", [u.status, await standing(o), says(said(u), "200 journeys and 200 email sequences go on.") || said(u)], [200, was, true]);
}

// ── A membership the gift paid for ──────────────────────────────────────────
const day = n => require("../../server/memberships/cancel").dayWords(dayOffset(n));
async function memberChecks() {
  const now = async o => (await q("SELECT id, gift_id FROM memberships WHERE org_id=$1 AND status IN ('active','grace')", [o.id]))[0] || {};
  const renew = async o => { const r = await post(o, `/memberships/${(await now(o)).id}/renew`, { paymentMethod: "Check", paid: true }); return { status: r.status, gift: (await now(o)).gift_id, body: r.body }; };
  const del = async (o, id, answer, asked) => { const r = await api("DELETE", `/gifts/${id}${answer ? `?membership=${answer}${asked ? `&asked=${encodeURIComponent(asked)}` : ""}` : ""}`, o.tok); await settle(o); return r; };
  const refund = (o, id, membership, asked, amount = 100) => post(o, `/gifts/${id}/refund`, { amount, reason: "Asked for it back", ...(membership ? { membership, asked } : {}) });
  const DOOR = { delete: { take: del, back: (o, id) => post(o, `/gifts/${id}/restore`), buttons: ["Delete and undo the renewal", "Delete, keep the new date"], first: ["Delete and cancel the membership", "Delete, keep the membership"] },
    refund: { take: refund, back: async (o, id) => post(o, `/refunds/${await refundOf(o, id)}/undo`, { reason: "A mistake" }), buttons: ["Refund and undo the renewal", "Refund, keep the new date"], first: ["Refund and cancel the membership", "Refund, keep the membership"] } };
  // A renewal: asked first, undone with the gift, back with it, and typed again it renews once.
  const renewal = async (name, tag, what, ends, sweep) => {
    const D = DOOR[name], o = await member(tag, ends, sweep), before = await terms(o), { gift } = await renew(o), after = await terms(o), to = day(ends + 365), old = day(ends);
    const a = await D.take(o, gift), back = ends < 0 ? `and it goes back to its old end date, ${old}, which has passed.` : `and it ends on ${old} again.`;
    same(`${what}, ${name}: she is asked first, and nothing has changed`, [a.status, a.body.error, a.body.title, a.body.message, [a.body.cancelLabel, a.body.keepLabel], await terms(o)],
      [409, "membership_paid", "This gift renewed a membership", `This gift renewed Ada Lane's Friend membership to ${to}. Undo the renewal too, ${back} Or keep the new date.`, D.buttons, after]);
    const r = await D.take(o, gift, "cancel");
    same(`${what}, ${name} and undo the renewal: the member's rows are as they were before the gift`, [r.status < 300, await terms(o)], [true, before]);
    await agree(o, `${what}, ${name}`);
    const u = await D.back(o, gift);
    same(`${what}, ${name} undone: the new date is back, and she is told`, [u.status, await terms(o), says(said(u), `Ada Lane's Friend membership runs to ${to} again.`) || said(u)], [200, after, true]);
    await D.take(o, gift, "cancel"); const n = await renew(o);
    same(`${what}, ${name}, then renewed again: once, with what the benefits are worth`, [n.status < 300, (await dates(o)).split(", ").length, (await q("SELECT quid_pro_quo_value::float AS v FROM gifts WHERE id=$1", [n.gift]))[0].v], [true, 2, 30]);
    const k = await terms(o); await D.take(o, n.gift, "keep");
    same(`${what}, ${name} and keep the new date: it stays`, (await terms(o)).terms.map(t => [t.status, t.expires_on]), k.terms.map(t => [t.status, t.expires_on]));
  };
  const first = async (name, tag) => {
    const D = DOOR[name], o = await org("m" + tag), l = await api("POST", "/membership-levels", o.tok, { name: "Friend", price: 100, fmv: 30, term: "12_months", benefits: [] });
    o.person = await person(o.tok, "Ada Lane", { email: `adam${tag}@camp.test` });
    await post(o, `/donors/${o.person}/memberships`, { levelId: l.body.id || l.body.level.id, startsOn: dayOffset(0), paid: true, paymentMethod: "Check" });
    const { gift_id: gift, id } = await now(o), [{ to }] = await q("SELECT expires_on::text AS to FROM memberships WHERE id=$1", [id]), on = require("../../server/memberships/cancel").dayWords(to), a = await D.take(o, gift);
    same(`a first payment, ${name}: she is asked whether to cancel it`, [a.status, a.body.title, a.body.message, [a.body.cancelLabel, a.body.keepLabel]], [409, "This gift paid for a membership",
      name === "delete" ? `This gift paid for the Friend membership (current to ${on}). Cancel the membership too, or keep it?` : `This gift paid for Ada Lane's Friend membership, which runs to ${on}. Cancel the membership too, or keep it?`, D.first]);
    const r = await D.take(o, gift, "cancel"), gone = (await now(o)).id || null, u = await D.back(o, gift);
    same(`a first payment, ${name} and cancel it, then undone: canceled, and running again`, [r.status < 300, gone, u.status, (await now(o)).id], [true, null, 200, id]);
  };
  // Somebody changes the membership between the question and her answer. What she paid for before is never lost, and a yes is only to what she was asked.
  const between = async (name, tag) => {
    const D = DOOR[name], o = await member(tag, 10), { gift } = await renew(o), a = await D.take(o, gift), old = day(10), to = day(375);
    await post(o, `/memberships/${(await now(o)).id}/cancel`, { when: "term_end" }); const had = await terms(o);
    const b = await D.take(o, gift, "cancel", a.body.asked);
    same(`${name}, set to end at its term since she was asked: she is asked again, and nothing has changed`, [b.status, b.body.error, b.body.cancelLabel, / It stays set not to renew\.$/.test(b.body.message || ""), await terms(o)], [409, "membership_paid", D.buttons[0], true, had]);
    const r = await D.take(o, gift, "cancel", b.body.asked), t = (await terms(o)).terms.map(x => [x.status, day(Math.round((new Date(x.expires_on) - new Date(dayOffset(0))) / 864e5)), x.ends_at_term]);
    same(`${name} and undo the renewal: the days paid before it are kept, and it still won't renew`, [r.status < 300, t], [true, [["active", old, true]]]);
    const u = await D.back(o, gift);
    same(`${name} undone: the new date is back, and it still won't renew`, [u.status, await terms(o), says(said(u), `runs to ${to} again.`) || said(u)], [200, had, true]);
    // Charged by card, a renewal can't be undone by itself: she is asked about the whole, and an older yes isn't one to that.
    await q("UPDATE memberships SET ends_at_term=NULL, auto_renew_subscription_id='sub_made_up' WHERE org_id=$1 AND status='active'", [o.id]); const card = await terms(o);
    const c = await D.take(o, gift, "cancel", a.body.asked), bare = await D.take(o, gift, "cancel");
    same(`${name}, now renewed by card: she is asked about all of it, in words that say what is lost`, [c.status, bare.status, c.body.message, await terms(o)], [409, 409, `This gift renewed Ada Lane's Friend membership to ${to} by card, so the renewal can't be undone by itself. Canceling it takes away the days before this gift too, which were paid to ${old}. Cancel all of it, or keep it?`, card]);
    const all = await D.take(o, gift, "cancel", c.body.asked); same(`${name} and cancel all of it: canceled`, [all.status < 300, (await now(o)).id || null], [true, null]);
  };
  // A first payment set to end at its term, canceled with its gift: the Undo keeps "won't renew".
  const ending = async () => {
    const o = await member("7e", 10), { gift_id: gift, id } = await now(o);
    if (!gift) await q("UPDATE memberships SET gift_id=$2 WHERE id=$1", [id, await typed(o)]);
    const paid = (await now(o)).gift_id; await post(o, `/memberships/${id}/cancel`, { when: "term_end" }); await del(o, paid, "cancel"); await post(o, `/gifts/${paid}/restore`);
    same("a first payment that won't renew, deleted and canceled, then undone: it still won't renew", (await q("SELECT status, ends_at_term AS e FROM memberships WHERE id=$1", [id]))[0], { status: "active", e: true });
  };
  const others = async () => {
    const o = await member("7x", 10), { gift } = await renew(o), after = await terms(o), p = await refund(o, gift, null, null, 40);
    same("part of a renewal's gift refunded asks nothing and changes nothing", [p.status, await terms(o)], [201, after]);
    const c = await member("7y", 10), g = (await renew(c)).gift; await q("UPDATE gifts SET stripe_payment_id='pi_7y' WHERE id=$1", [g]);
    const q1 = await refund(c, g), q2 = await refund(c, g, "cancel");
    same("a card gift: she is asked about the membership first, then about the card, and nothing is refunded yet", [q1.status, q1.body.error, q2.status, q2.body.error, (await q("SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1", [c.id]))[0].n], [409, "membership_paid", 409, "stripe_confirm", 1]);
    await q("UPDATE gifts SET memo=$2, notes=NULL, stripe_payment_id=NULL WHERE id=$1", [g, MEMO]);
    const no = await post(c, `/insights/review/${g}`, { decision: "not_gift", as: "raffle" }), NG = require("../../shared/numbers/notGiftGroups"), sig = require("../../server/insights/insights").notAGift(MEMO);
    const many = await post(c, "/insights/review-group", { groupKey: NG.groupKey(sig.kind || "other", NG.patternOf(MEMO, ["Ada Lane"])), giftIds: [g], decision: "not_gift", as: "raffle" });
    same("Not a gift is refused for it, on its row and in a group", [no.status, said(no), many.body.done || 0, /membership/.test(said(many) || "") || said(many), (await now(c)).gift_id], [409, "This gift paid for a membership. Change it from the gift itself.", 0, true, g]);
    await q("UPDATE orgs SET stripe_account_id='acct_7y', stripe_charges_enabled=true WHERE id=$1", [c.id]); await q("UPDATE gifts SET stripe_payment_id='pi_7y' WHERE id=$1", [g]);
    const kept = (await terms(c)).terms.map(t => [t.status, t.expires_on]);
    await fire({ ...c, tag: "7y" }, "charge.refunded", { id: "ch_7y", payment_intent: "pi_7y", amount: 10000, amount_refunded: 10000 });
    same("refunded in Stripe, where nobody is asked: the membership stays, and the timeline says so", [(await terms(c)).terms.map(t => [t.status, t.expires_on]), await line(c, "%still runs%")], [kept, `The Friend membership it paid for still runs to ${day(375)}.`]);
    // Changed by staff since: the Undo leaves it alone and says so.
    const s = await member("7z", 10), sg = (await renew(s)).gift; await del(s, sg, "cancel");
    await post(s, `/memberships/${(await now(s)).id}/cancel`, { when: "today" }); const had = await terms(s), u = await post(s, `/gifts/${sg}/restore`);
    same("canceled by staff since: the gift comes back, the membership stays as it is, and she is told", [u.status, await terms(s), says(said(u), "Ada Lane's membership was changed since, so it stays as it is.") || said(u)], [200, had, true]);
  };
  const jobs = [...Object.keys(DOOR).flatMap((n, i) => [() => renewal(n, `7a${i}`, "a member due in ten days, with a reminder open", 10), () => renewal(n, `7b${i}`, "a member due in ten days, no reminder yet", 10, false), () => renewal(n, `7c${i}`, "a member five days into grace", -5), () => first(n, `7f${i}`), () => between(n, `7d${i}`)]), others, ending]; await Promise.all([0, 1, 2, 3].map(async () => { while (jobs.length) await jobs.shift()(); }));
}

// ── Two leftovers of FIX-270's review ───────────────────────────────────────
async function leftoverChecks() {
  // Two checks on one slip finish a pledge, the earlier is refunded in full, and that refund is undone: the one letter covers both again.
  const o = await org("7p"); o.person = await person(o.tok, "Ada Lane", { email: "ada7p@camp.test" });
  await api("POST", `/donors/${o.person}/pledges`, o.tok, { amount: 200, dueDate: dayOffset(-3), frequency: "monthly", installmentCount: 2 });
  const inst = (await q("SELECT id FROM pledge_installments WHERE org_id=$1 ORDER BY due_date, seq", [o.id])).map(i => i.id);
  await press(o, slip(o, [105, 95].map((a, i) => ["Ada Lane", a, { donorId: o.person, installmentId: inst[i] }])));
  const letter = async () => (await q("SELECT 1 + cardinality(also_gift_ids) AS n, body FROM thank_you_drafts WHERE org_id=$1", [o.id])).map(t => [t.n, /finishing your pledge/.test(t.body)]), was = await letter();
  const [early] = await q("SELECT id FROM gifts WHERE org_id=$1 AND amount=105", [o.id]), r = await post(o, `/gifts/${early.id}/refund`, { amount: 105, reason: "Asked for it back" }), u = await post(o, `/refunds/${await refundOf(o, early.id)}/undo`, { reason: "A mistake" });
  same("the earlier of two checks that finished a pledge refunded, and that undone: the one letter covers both again", [was, r.status, u.status, await letter()], [[[2, true]], 201, 200, [[2, true]]]);
  // A gift deleted in the moment its thank-you step is being written leaves no step and no task behind.
  const n = await org("7t"); n.person = await person(n.tok, "Ada Lane", { email: "ada7t@camp.test", phone: "617-555-0143" });
  const before = await standing(n), { Client } = require("pg"), hold = new Client({ connectionString: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest", ssl: false }); await hold.connect();
  let stood = 0, del;
  try {   // this connection has the one open step she may have, so the gift's stands still half written, and Delete is pressed. Then it lets go.
    await hold.query("BEGIN"); await hold.query("INSERT INTO threads (id,org_id,donor_id,opened_on,next_step_type,next_step_label,due_date) VALUES ('t_hold7t',$1,$2,$3,'call','Hold',$3)", [n.id, n.person, dayOffset(0)]);
    const giving = give(n.tok, n.person, { amount: 50, date: dayOffset(0), paymentMethod: "Check", fundId: n.fund }).then(() => settle(n));
    for (let i = 0; !stood && i < 200; i++) { await sleep(25); stood = (await q("SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ~ 'INSERT INTO threads'"))[0].n; }
    const [g] = await q("SELECT id FROM gifts WHERE org_id=$1 AND amount=50", [n.id]), pressed = api("DELETE", `/gifts/${g.id}`, n.tok); await sleep(900);
    await hold.query("ROLLBACK"); [del] = await Promise.all([pressed, giving]); await settle(n);
  } finally { await hold.end(); }
  const after = await standing(n);
  same("a gift deleted as its thank-you step is written: nothing asks anybody to thank for it", [stood, del.status, after.gifts, after.open, after.tasks], [1, 200, before.gifts, before.open, before.tasks]);
}

async function fix272Checks() {
  const only = process.env.FIX272_ONLY;   // doors, group, members or leftovers, while working on it
  if (!only || only === "doors") await withMail("mail272", doorChecks);
  if (!only || only === "group") await groupChecks();
  if (!only || only === "members") await memberChecks();
  if (!only || only === "leftovers") await leftoverChecks();
}
module.exports = { fix272Checks };
