// tests/fix169-trash-no-mail.test.js · FIX-169. SOMEBODY IN THE TRASH GETS NO EMAIL FROM STEWARD, AND
// NOTHING WRITTEN FOR THEM IS LOST IF THEY'RE BROUGHT BACK.
// touches INV-1 and INV-12; changes no sentence in docs/INVARIANTS.md
//
// Boots server.js in-process with a local mail sink (nothing leaves). Made-up people.
//   §1 every door, for one person in six situations: on file, in the Trash (with and without a mark), pressed in the
//      Trash and then brought back, merged into somebody marked do not contact, merged and the kept one put in the Trash
//   §2 what a refusal says, and that it changes nothing that was waiting
//   §3 the mail decision itself: what still goes, nobody found, a lookup that fails, somebody merged since
//   §4 a failed-card count and a receipt number don't move; a receipt already made isn't sent again
//   §5 a campaign that loses somebody halfway sends to the others, and says why about them
//   §6 the lists: the review queue and Home name the same people; Send all, the volunteer drafts and Sending tomorrow
//   §7 an Earlier sequence, sent by the hourly job, stops with nothing written, and Restore doesn't start it again
//   §8 beside the doors: a journey step turned off, Skip all, a partner at the same address, days kept between failed-card emails
//
// HOW IT GOES RED: on main the marks are read by address among people on file, so somebody in the Trash has none and every
// door in §1 but the campaign sends. Planted: the lookup taken out of donorMailDecision (§3, §5); heldWho taken out of
// sendMilestoneDraft (§2); the Trash taken out of processDunning's query and its own no (§4);
// the Trash taken out of processSequences (§7).
"use strict";

const http = require("http"), fs = require("fs"), path = require("path");
const PORT = Number(process.env.MATRIX_PORT || 5697), SINK = Number(process.env.SINK_PORT || 5619);
if (/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL || "localhost")) process.env.DB_SSL = "disable";
Object.assign(process.env, { PORT: String(PORT), BASE: `http://localhost:${PORT}`, DATABASE_URL: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest",
  DISABLE_BACKGROUND_TICKS: "1", DISABLE_RATE_LIMIT: "1", SESSION_CACHE_TTL_MS: "0", TEST_MODE: "1", RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: `http://localhost:${SINK}`,
  JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", DEMO_SMTP_FROM: process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev", STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY || "sk_test_dummy",
  STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest", STRIPE_API_BASE: `http://localhost:${process.env.STRIPE_MOCK_PORT || 5603}`,
  STEWARD_CREDENTIAL_KEY: process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789" });

const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb, mailTypesOn, untilReady } = require("./helpers");
const { testNow, dayOffset } = require("./clock");
const run = require("crypto").randomBytes(4).toString("hex"), ORG = "org_f169" + run, sys = "'system:test','test'", PW = "loadtest1234";
const wait = ms => new Promise(r => setTimeout(r, ms));
const D = k => `d_${k}_${run}`, E = k => `${k}.${run}@f169-fixture.org`;
const TRASH_WHY = "They are in the Trash. Bring them back first if you want to write to them.";

const MAIL = [];
let onMail = null;
const sink = http.createServer((req, res) => {
  let b = ""; req.on("data", d => { b += d; });
  req.on("end", async () => { let j = {}; try { j = JSON.parse(b); } catch { /* not json */ }
    const to = [].concat(j.to || []).join(",").toLowerCase(); if (onMail) await onMail(to); MAIL.push(to);
    res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ id: "re_sink_" + MAIL.length })); });
});
const sentTo = (k, from = 0) => MAIL.slice(from).filter(t => t.includes(E(k)) || t.includes(E(k + "z"))).length;

(async () => {
  console.log("fix169-trash-no-mail (FIX-169)");
  await new Promise(r => sink.listen(SINK, r));
  require("../server.js"); await untilReady();
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,onboarded_at,emails_enabled,receipts_enabled,receipt_address,legal_name,ein,receipt_signature_name,receipt_signature_title)
    VALUES ($1,'Saltmarsh Arts',$2,1,'active','team','America/New_York',NOW(),NOW(),true,true,'4 Harbor St, Rockland, ME 04841','Saltmarsh Arts','12-3456789','Wren Hale','Director')`, [ORG, "f169" + run]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Dana Reyes','admin')`, ["u_" + run, ORG, E("admin"), bcrypt.hashSync(PW, 4)]);
  await mailTypesOn(ORG, "everyone");
  const tok = await login(E("admin"), PW);

  // ── the people, and what happens to them ───────────────────────────────────
  const NAMES = "Ada Ben Cal Dee Eve Finn Gia Hal Ida Jon Kit Lou Moe Nan Ola Pip Quin Ray Sue Tom Una Vic Wes Xan Yan Zoe".split(" ");
  let n = 0;
  const person = async (k, set = {}) => { const c = { do_not_email: false, ...set }, ks = Object.keys(c), name = `${NAMES[n++ % 26]} Test${k}`;
    await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,total_giving,gift_count,last_gift_amount,created_by,created_by_name,${ks.join(",")})
      VALUES ($1,$2,$3,$4,'active','["donor","volunteer"]',100,1,100,${sys},${ks.map((_, i) => "$" + (i + 5)).join(",")})`, [D(k), ORG, name, E(k), ...ks.map(x => c[x])]); return name; };
  const PT = require("../server/donors/personTrash.js");
  const trash = async k => { const g = await PT.trashPeople(ORG, [D(k)], { id: "u_" + run, name: "Dana Reyes" }, { why: { kind: "delete" }, voidReceipts: false });
    if (!g[0]) throw new Error("not moved to the Trash: " + k); await PT.afterTrashMove(ORG, [D(k)], { door: "person_trash" }); };
  const back = async k => { await api("POST", "/deleted-records/restore-people", tok, { ids: [D(k)] });
    const gone = async () => (await q("SELECT deleted_at FROM donors WHERE id=$1", [D(k)]))[0].deleted_at;
    if (await gone()) { const [t] = await q("SELECT id FROM deleted_records WHERE record_id=$1 ORDER BY 1 DESC LIMIT 1", [D(k)]); await api("POST", `/deleted-records/${t && t.id}/restore`, tok, {}); }
    if (await gone()) throw new Error("not brought back: " + k); };
  const merge = async (k, set) => { await person(k + "z", set); const r = await api("POST", "/data-health/merge", tok, { keptId: D(k + "z"), mergedId: D(k) }); if (r.status !== 201) throw new Error("not merged: " + JSON.stringify(r.body)); };

  // ── what waits, and the press that lets it go ──────────────────────────────
  const draft = async (k, x = {}) => { const id = `md_${k}_${run}${n++}`; await q(`INSERT INTO milestone_drafts (id,org_id,donor_id,milestone_key,subject,body,status,source,reviewed_at,created_by,created_by_name)
      VALUES ($1,$2,$3,$4,'A note','The garden opens in April.','pending_review',$5,$6,${sys})`, [id, ORG, D(k), `${x.key || "journey"}:${id}`, x.source || "journey", x.reviewed ? new Date(testNow()).toISOString() : null]); return id; };
  const planOf = async (kind, ids) => (await api("POST", "/send-plans", tok, { kind, ids })).body;
  const settle = async id => { for (let i = 0; i < 100; i++) { const [c] = await q(`SELECT status FROM campaigns WHERE id=$1`, [id]); if (["sent", "failed"].includes(c.status)) return c.status; await wait(50); } return "?"; };
  const commit = async p => { const r = await api("POST", `/send-plans/${p.planId}/commit`, tok, {}); await wait(150); return r; };
  const campaign = async ids => (await api("POST", "/campaigns", tok, { name: "News " + n++, subject: "News", segment: { mode: "manual", donorIds: ids.map(D) }, body: "",
    emailBlocks: [{ type: "header" }, { type: "richtext", blocks: [{ type: "p", text: "The garden opens in April." }] }, { type: "footer" }] })).body.id;
  const held = kind => ({ prep: async k => { const id = `mb_${k}_${run}`; await q(`INSERT INTO mail_blocked (id,org_id,donor_id,kind,what,subject,payload,dedupe_key) VALUES ($1,$2,$3,$4,'x','News',$5,$1)`,
      [id, ORG, D(k), kind, JSON.stringify({ from: "Saltmarsh Arts <noreply@stewardapp.dev>", to: E(k), subject: "News", html: "<p>The garden opens in April.</p>" })]); return id; },
    go: (k, id) => api("POST", `/going-out/held/${id}/send`, tok, { confirm: true }) });
  const pledge = async k => { const id = `pl_${k}_${run}`; await q(`INSERT INTO pledges (id,org_id,donor_id,amount,due_date,status,created_at,created_by,created_by_name) VALUES ($1,$2,$3,500,$4,'open',NOW() - INTERVAL '40 days',${sys})`, [id, ORG, D(k), dayOffset(-10)]); return id; };
  const plan = async k => { const id = `rs_${k}_${run}`; await q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,amount,interval,status,first_failed_at,last_failed_at,next_dunning_at,dunning_step)
      VALUES ($1,$2,$3,$4,25,'month','past_due',NOW(),NOW(),NOW()-INTERVAL '1 minute',0)`, [id, ORG, D(k), `sub_${k}_${run}`]); return id; };
  const gift = async k => { const id = `g_${k}_${run}`; await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,100,$4,'cash',${sys})`, [id, ORG, D(k), dayOffset(-3)]); return id; };
  const task = async k => { const id = `t_${k}_${run}`; await q(`INSERT INTO tasks (id,org_id,title,donor_id,done,created_by,created_by_name) VALUES ($1,$2,'Write to them',$3,0,${sys})`, [id, ORG, D(k)]); return id; };

  // `money`: a message about their own payment, or a bid they made. Do not contact doesn't stop it, today or after this.
  const DOORS = {
    "the review queue, Send": { prep: k => draft(k), go: (k, id) => api("POST", `/milestone-drafts/${id}/send`, tok, {}) },
    "Send all reviewed": { prep: k => draft(k, { reviewed: true }), go: async (k, id) => { const p = await planOf("milestone_reviewed", [id]); return p.planId ? commit(p) : p; } },
    "a volunteer note": { prep: k => draft(k, { source: "volunteer_thanks", key: "vol" }), go: (k, id) => api("POST", "/volunteer-hub/drafts/send", tok, { ids: [id] }) },
    "an auction winner's pay link": { money: true, prep: k => draft(k, { source: "auction-winner", key: "auction-winner" }), go: (k, id) => api("POST", `/milestone-drafts/${id}/send`, tok, {}) },
    "a task's own email": { prep: task, go: (k, id) => api("POST", `/tasks/${id}/email`, tok, { subject: "Hello", body: "The garden opens in April." }) },
    "a pledge reminder, Send now": { prep: pledge, go: (k, id) => api("POST", `/pledges/${id}/resend`, tok, {}) },
    "a failed card, Resend": { moves: true, prep: plan, go: k => api("POST", `/recurring/${D(k)}/resend`, tok, {}) },
    "a failed card, by itself": { money: true, prep: plan, go: () => api("POST", "/recurring/process-dunning", tok, {}) },
    "a gift's first receipt": { money: true, prep: gift, go: (k, id) => api("POST", `/gifts/${id}/receipt`, tok, {}) },
    ...Object.fromEntries(["campaign", "sequence", "milestone", "workflow", "pledge_reminder"].map(k => [`waiting in Going out: ${k}`, held(k)])),
    ...Object.fromEntries(["receipt", "year_end", "dunning", "card_expiring", "recurring_change", "recovered_thankyou", "event_ticket", "volunteer_reminder"].map(k => [`waiting in Going out: ${k}`, { ...held(k), money: true }])),
  };
  const mark = (k, col) => q(`UPDATE donors SET ${col}=true WHERE id=$1`, [D(k)]);
  const SITUATIONS = {
    "on file": { want: () => 1, now: async () => {} },
    "in the Trash": { want: () => 0, now: trash },
    "in the Trash, marked do not contact": { want: () => 0, now: async k => { await mark(k, "do_not_contact"); await trash(k); } },
    "in the Trash, marked do not email": { want: () => 0, now: async k => { await mark(k, "do_not_email"); await trash(k); } },
    "pressed in the Trash, then brought back": { want: () => 1, now: async (k, ref, d) => { await trash(k); await d.go(k, ref); await wait(20); await back(k); } },
    "merged into somebody marked do not contact": { want: d => (d.money ? 1 : 0), skip: d => d.moves, now: k => merge(k, { do_not_contact: true }) },
    "merged, then the kept one put in the Trash": { want: () => 0, skip: d => d.moves, now: async k => { await merge(k); await trash(k + "z"); } },
  };
  console.log("\n§1 every door, in every situation");
  for (const [door, d] of Object.entries(DOORS)) {
    const wrong = []; let tried = 0;
    for (const [name, s] of Object.entries(SITUATIONS)) {
      if (s.skip && s.skip(d)) continue;
      const k = "p" + n++; let out = null, got = "?"; tried++;
      try { await person(k); const ref = await d.prep(k); await s.now(k, ref, d); const from = MAIL.length; out = await d.go(k, ref); await wait(20); got = sentTo(k, from); } catch (e) { out = e.message; }
      if (got !== s.want(d)) wrong.push({ situation: name, sent: got, want: s.want(d), answer: (out && out.body) || out });
    }
    ok(`§1 ${door}: right in all ${tried} situations`, !wrong.length, wrong);
  }

  // ── §2 what a refusal says, and what it leaves alone ───────────────────────
  console.log("\n§2 a refusal changes nothing that was waiting");
  const row = async (t, id) => (await q(`SELECT * FROM ${t} WHERE id=$1`, [id]))[0];
  {
    const name = await person("w1"), sentence = `${name} is in the Trash, so Steward didn't send this.`;
    const ids = { queue: await draft("w1"), note: await draft("w1", { source: "volunteer_thanks", key: "vol" }), held: await held("receipt").prep("w1") };
    await trash("w1");
    const was = { queue: await row("milestone_drafts", ids.queue), note: await row("milestone_drafts", ids.note), held: await row("mail_blocked", ids.held) };
    const a = await api("POST", `/milestone-drafts/${ids.queue}/send`, tok, {}), b = await api("POST", "/volunteer-hub/drafts/send", tok, { ids: [ids.note] }), c = await held("receipt").go("w1", ids.held);
    ok("§2 the review queue says who is in the Trash", a.status === 409 && a.body.error === sentence, a);
    ok("§2 the volunteer note says it once, with one full stop", b.body.sent === 0 && b.body.message === `0 sent. 1 not sent: ${sentence}`, b);
    ok("§2 Going out says it too", c.status === 409 && c.body.sentence === sentence, c);
    ok("§2 the draft, the note and the waiting email are exactly as they were", JSON.stringify(was) === JSON.stringify({ queue: await row("milestone_drafts", ids.queue), note: await row("milestone_drafts", ids.note), held: await row("mail_blocked", ids.held) }));
    const [{ c: left }] = await q(`SELECT COUNT(*)::int AS c FROM interactions WHERE donor_id=$1 AND type='email'`, [D("w1")]);
    ok("§2 and no timeline line says an email went", left === 0, left);
    await person("w2"); await plan("w2"); const pl = await pledge("w2"); await trash("w2");
    const r1 = await api("POST", `/recurring/${D("w2")}/resend`, tok, {}), r2 = await api("POST", `/pledges/${pl}/resend`, tok, {});
    ok("§2 Resend on a failed card says why", r1.status === 400 && r1.body.error === `${TRASH_WHY} The notice was not sent.`, r1);
    ok("§2 Send now on a pledge says why", r2.status === 400 && r2.body.error === `${TRASH_WHY} The reminder was not sent.`, r2);
    const g = held("receipt"), gid = await g.prep("nobody"); await q(`UPDATE mail_blocked SET donor_id=NULL, kind='event_ticket' WHERE id=$1`, [gid]);
    const f = MAIL.length; await g.go("nobody", gid);
    ok("§2 an event guest who isn't on file still gets theirs", sentTo("nobody", f) === 1);
  }

  // ── §3 the decision ────────────────────────────────────────────────────────
  console.log("\n§3 the one mail decision");
  {
    const { donorMailDecision: decide } = require("../server/boot/share").ctx;
    const ask = async (kind, k, to = k, more = {}) => { const r = await decide(kind, E(to), ORG, { donorId: D(k), ...more }).catch(() => ({ reason: "could not be read" })); return r.send ? "goes" : r.reason; };
    await person("dx"); await trash("dx");
    const GO = ["receipt", "recurring_change", "express_link", "auction_signin"], KINDS = [...fs.readFileSync(path.join(__dirname, "../routes/email.js"), "utf8").split("const DONOR_MAIL_POLICY = {")[1].split("\n};")[0].matchAll(/^\s*([a-z_]+):\s*"/gm)].map(m => m[1]);
    const said = {}; for (const k of KINDS) said[k] = await ask(k, "dx");
    ok(`§3 of ${KINDS.length} kinds of email, only the four about their own payment or a link they asked for still go`, KINDS.length > 15 && KINDS.every(k => said[k] === (GO.includes(k) ? "goes" : "in_trash")), said);
    ok("§3 somebody Steward can't find gets nothing", await ask("milestone", "neverwas") === "nobody_found", await ask("milestone", "neverwas"));
    const odd = await decide("milestone", E("dx"), ORG, { donorId: "d_\u0000" }).then(r => (r.send ? "goes" : "refused"), () => "could not be read");
    ok("§3 when the person can't be read, nothing goes", odd === "could not be read", odd);
    await person("m1"); await merge("m1", { do_not_contact: true });
    ok("§3 merged since: the kept person's marks decide, even for the old address", await ask("milestone", "m1") === "do_not_contact" && await ask("receipt", "m1") === "goes", [await ask("milestone", "m1"), await ask("receipt", "m1")]);
    await person("m2"); await merge("m2", { do_not_solicit: true });
    ok("§3 merged since into somebody marked do not ask: an ask stops and news goes", await ask("campaign", "m2", "m2", { asks: true }) === "do_not_ask" && await ask("campaign", "m2", "m2", { asks: false }) === "goes");
    await person("m3"); await merge("m3"); await trash("m3z");
    ok("§3 merged since, and the kept person is in the Trash: nothing goes", await ask("dunning", "m3") === "in_trash", await ask("dunning", "m3"));
    const W = require("../server/core/whyNotSent"), { reasonWord } = require("../server/mail/campaignDelivery");
    ok("§3 both reasons have their own words", W.whyNotSent({ reason: "in_trash" }).why === TRASH_WHY && /can't find/.test(W.whyNotSent({ reason: "nobody_found" }).why) && reasonWord("suppressed: in_trash") === "In the Trash" && reasonWord("suppressed: nobody_found") !== "Left out");
    ok("§3 a reminder job that meets it waits, and never marks the reminder failed", require("../server/mail/mailRefusal").classifyDecision("in_trash") === "wait");
  }

  // ── §4 what must not move ──────────────────────────────────────────────────
  console.log("\n§4 the failed-card count and the receipt number");
  {
    await person("c1"); const rs = await plan("c1"); await trash("c1");
    const was = JSON.stringify(await row("recurring_subscriptions", rs)), events = async () => (await q(`SELECT COUNT(*)::int AS c FROM payment_recovery_events WHERE donor_id=$1`, [D("c1")]))[0].c;
    for (let i = 0; i < 5; i++) await api("POST", "/recurring/process-dunning", tok, {});
    ok("§4 five runs of the job leave the plan and its history as they were", JSON.stringify(await row("recurring_subscriptions", rs)) === was && await events() === 0, await events());
    await back("c1"); const f = MAIL.length; await api("POST", "/recurring/process-dunning", tok, {});
    ok("§4 brought back, the first notice goes and the count starts from there", sentTo("c1", f) === 1 && (await row("recurring_subscriptions", rs)).dunning_step === 1);
    await person("c2"); const g = await gift("c2"); await trash("c2");
    const count = async () => (await q(`SELECT receipt_counter FROM orgs WHERE id=$1`, [ORG]))[0].receipt_counter, before = await count();
    const r = await api("POST", `/gifts/${g}/receipt`, tok, {});
    ok("§4 a first receipt is refused before a number is used, and says why", r.status === 409 && r.body.message === `${TRASH_WHY} The receipt was not sent.` && await count() === before
      && !(await q(`SELECT 1 FROM receipts WHERE gift_id=$1`, [g])).length, r);
    await person("c3"); const g3 = await gift("c3"); await api("POST", `/gifts/${g3}/receipt`, tok, {}); await trash("c3");
    const f3 = MAIL.length, again = await api("POST", `/gifts/${g3}/receipt?resend=1`, tok, {});
    ok("§4 a receipt already made isn't sent to them again either", sentTo("c3", f3) === 0 && again.status === 409 && again.body.message === `${TRASH_WHY} The receipt was not sent.`, again);
  }

  // ── §5 a campaign under way ────────────────────────────────────────────────
  console.log("\n§5 moved to the Trash while a campaign is going out");
  {
    for (const k of ["ma", "mb", "mc"]) await person(k);
    const id = await campaign(["ma", "mb", "mc"]); let gone = null;
    onMail = async to => { if (gone) return; gone = "held"; gone = ["ma", "mb", "mc"].filter(k => !to.includes(E(k))).pop(); await trash(gone); };
    const f = MAIL.length; await api("POST", `/campaigns/${id}/send`, tok, {}); await settle(id); await wait(150); onMail = null;
    ok("§5 the other two get it and that person doesn't", MAIL.length - f === 2 && gone && sentTo(gone, f) === 0, MAIL.slice(f));
    const [rec] = await q(`SELECT failure_reason, sent_at FROM campaign_recipients WHERE campaign_id=$1 AND donor_id=$2`, [id, D(gone)]);
    ok("§5 and the campaign says they were in the Trash", rec && !rec.sent_at && rec.failure_reason === "suppressed: in_trash", rec);
  }

  // ── §6 the lists ───────────────────────────────────────────────────────────
  console.log("\n§6 the lists agree");
  {
    for (const t of ["milestone_drafts", "recurring_subscriptions", "tasks"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]);   // Home lists ten, the most pressing first
    const la = await person("la"), lb = await person("lb"), one = await draft("la", { reviewed: true }), two = await draft("lb", { reviewed: true });
    const queue = async () => (await api("GET", "/milestone-drafts", tok)).body.map(r => r.id).sort().join();
    const home = async () => [...new Set([...JSON.stringify((await api("GET", "/dashboard/today?scope=all", tok)).body).matchAll(/"draftId":"([^"]+)"/g)].map(m => m[1]))].sort().join();
    const both = [one, two].sort().join();
    ok("§6 before: the queue and Home list both", await queue() === both && await home() === both, [await queue(), await home()]);
    const early = await planOf("milestone_reviewed", []);
    await trash("lb");
    ok("§6 in the Trash: the queue and Home list the same one", await queue() === one && await home() === one, [await queue(), await home()]);
    const p = await planOf("milestone_reviewed", []), p2 = await planOf("milestone", [one, two]);
    for (const [what, x] of [["Send all reviewed", p], ["the auction's Send all", p2]])
      ok(`§6 ${what} lists ${lb.split(" ")[0]} under who won't get it`, x.count === 1 && (x.refused || []).length === 1 && x.refused[0].name === lb && x.refused[0].why === "They are in the Trash.", x);
    const v = await draft("lb", { source: "volunteer_thanks", key: "vol" }), v1 = await draft("la", { source: "volunteer_thanks", key: "vol" });
    const vp = await planOf("volunteer", [v, v1]);
    ok("§6 the volunteer list does the same", vp.count === 1 && (vp.refused || []).length === 1 && vp.refused[0].why === "They are in the Trash.", vp);
    const vols = async () => (await api("GET", "/volunteer-hub/drafts", tok)).body.drafts.map(r => r.id).sort().join();
    ok("§6 their volunteer draft isn't listed", await vols() === v1, await vols());
    const f = MAIL.length, c = await commit(early);
    ok("§6 a list made before they went sends the other, and says why about them", sentTo("la", f) === 1 && sentTo("lb", f) === 0 && JSON.stringify(c.body).includes("They are in the Trash."), c.body);

    const ct = `ct_${run}`, day = dayOffset(1);
    await q(`INSERT INTO cultivation_templates (id,org_id,name,steps,trigger_key,journey_enabled,ever_enabled,created_by,created_by_name) VALUES ($1,$2,'Spring notes','[]'::jsonb,'by_hand',true,true,${sys})`, [ct, ORG]);
    const JS = `INSERT INTO journey_sends (id,org_id,template_id,donor_id,seq,send_on,status,plan_id,step_id,email_template_id,auto_step_id,created_by,created_by_name) VALUES ($1,$2,$3,$4,0,$5,'scheduled',$1,$1,'none','a',${sys})`;
    for (const k of ["la", "lb"]) await q(JS, [`js_${k}_${run}`, ORG, ct, D(k), day]);
    const next = async () => (await api("GET", `/journeys/${ct}/sending-tomorrow`, tok)).body.sends.map(s => s.name).join();
    ok("§6 Sending tomorrow leaves them out", await next() === la, await next());

    await back("lb");
    ok("§6 brought back: the queue, the volunteer drafts and Sending tomorrow list them again", (await queue()).includes(two) && (await vols()).includes(v) && (await next()).includes(lb), [await queue(), await vols(), await next()]);
  }

  // ── §7 an Earlier sequence, which nobody presses ───────────────────────────
  console.log("\n§7 an Earlier sequence stops, and Restore doesn't start it again");
  {
    const enroll = async (k, trigger, meta) => { const id = `sq_${k}_${run}`;
      await q(`INSERT INTO sequences (id,org_id,name,trigger,status) VALUES ($1,$2,$3,$4,'active')`, [id, ORG, "Welcome " + k, trigger]);
      for (const i of [0, 1]) await q(`INSERT INTO sequence_steps (id,sequence_id,step_order,delay_days,subject,body) VALUES ($1,$2,$3,0,$4,'The garden opens in April.')`, [`st_${k}${i}_${run}`, id, i, "Hello " + i]);
      await q(`INSERT INTO sequence_enrollments (id,sequence_id,org_id,donor_id,current_step,status,next_send_at,enrolled_at,metadata) VALUES ($1,$2,$3,$4,0,'active',NOW()-INTERVAL '1 minute',NOW()-INTERVAL '1 hour',$5)`, ["se_" + k + run, id, ORG, D(k), meta ? JSON.stringify(meta) : null]); };
    const job = () => api("POST", "/sequences/process", tok, {});
    const at = async k => { const [e] = await q(`SELECT status, stop_reason, current_step FROM sequence_enrollments WHERE id=$1`, ["se_" + k + run]); return `${e.status} ${e.stop_reason} ${e.current_step}`; };
    const written = async k => Number((await q(`SELECT (SELECT COUNT(*) FROM milestone_drafts WHERE donor_id=$1) + (SELECT COUNT(*) FROM note_reminders WHERE donor_id=$1) AS n`, [D(k)]))[0].n);
    const kinds = [["qa", "manual"], ["qb", "manual"], ["qc", "manual", null, { do_not_contact: true }], ["qd", "milestone", { milestone_key: "lifetime_1000" }], ["qe", "milestone", { milestone_key: "anniversary_5" }], ["qf", "at_risk"]];
    for (const [k, trigger, meta, set] of kinds) { await person(k, set); await enroll(k, trigger, meta); if (k !== "qa") await trash(k); }
    const f = MAIL.length; await job();
    ok("§7 on file: the email goes and they move on", sentTo("qa", f) === 1 && await at("qa") === "active null 1", [sentTo("qa", f), await at("qa")]);
    for (const [k, what] of [["qb", "an email"], ["qc", "an email, marked do not contact"], ["qd", "a milestone draft"], ["qe", "a note reminder"], ["qf", "a check-in draft"]])
      ok(`§7 in the Trash, ${what}: nothing sent or written, and the place says removed`, sentTo(k, f) === 0 && await written(k) === 0 && await at(k) === "stopped removed 0", [sentTo(k, f), await written(k), await at(k)]);
    await back("qb"); const g = MAIL.length; await job();
    ok("§7 brought back: it doesn't start again by itself", sentTo("qb", g) === 0 && await at("qb") === "stopped removed 0", [sentTo("qb", g), await at("qb")]);
  }

  // ── §8 beside the doors (found in review) ──────────────────────────────────
  console.log("\n§8 a journey step turned off, Skip all, two people at one address, a card that failed weeks ago");
  {
    const ct = `cv_${run}`, js = k => `jv_${k}_${run}`, status = async k => (await q(`SELECT status, reason FROM journey_sends WHERE id=$1`, [js(k)])).map(r => `${r.status} ${r.reason}`)[0];
    await q(`INSERT INTO cultivation_templates (id,org_id,name,steps,trigger_key,journey_enabled,ever_enabled,created_by,created_by_name) VALUES ($1,$2,'Summer notes',$3::jsonb,'by_hand',true,true,${sys})`, [ct, ORG, JSON.stringify([{ label: "Write", draft: "template:et_" + run }])]);
    await q(`INSERT INTO journey_auto_steps (id,org_id,template_id,seq,email_template_id,words_hash,turned_on_by,turned_on_by_name,created_by,created_by_name) VALUES ($1,$2,$3,0,'et','h','u','Dana',${sys})`, ["ja_" + run, ORG, ct]);
    const wait1 = k => q(`INSERT INTO journey_sends (id,org_id,template_id,donor_id,seq,send_on,status,plan_id,step_id,email_template_id,auto_step_id,created_by,created_by_name) VALUES ($1,$2,$3,$4,0,$5,'scheduled',$1,$1,'none','a',${sys})`, [js(k), ORG, ct, D(k), dayOffset(1)]);
    await person("ra"); await wait1("ra");
    const off = await api("POST", `/journeys/${ct}/steps/0/auto`, tok, { on: false });
    ok("§8 a journey step's automatic sending turned off: what was waiting is skipped at once", off.status === 200 && await status("ra") === "skipped switched_off", [off.status, off.body, await status("ra")]);
    for (const k of ["rb", "rc"]) { await person(k); await wait1(k); }
    await trash("rb"); const all = await api("POST", `/journeys/${ct}/sending-tomorrow/skip-all`, tok, {}); await back("rb");
    ok("§8 Skip all skips somebody in the Trash too, and counts the ones on the list", all.body.skipped === 1 && await status("rb") === "skipped skipped_by_person" && await status("rc") === "skipped skipped_by_person", [all.body, await status("rb"), await status("rc")]);

    // Two people at one address; the plan is the second one's, and every notice waits.
    const rows = async (k, kind) => q(`SELECT id, donor_id FROM mail_blocked WHERE org_id=$1 AND kind=$2 AND payload->>'to' = $3`, [ORG, kind, E(k)]);
    const couple = async (a, b) => { await person(a); await person(b); await q("UPDATE donors SET email=$1 WHERE id=$2", [E(a), D(b)]); };
    const type = on => q("UPDATE org_mail_types SET is_on=$2 WHERE org_id=$1", [ORG, on]);
    const go = async id => { const f = MAIL.length, r = await api("POST", `/going-out/held/${id}/send`, tok, { confirm: true }); return [r.status, MAIL.length - f, (r.body || {}).error]; };
    await q("DELETE FROM recurring_subscriptions WHERE org_id=$1", [ORG]);
    await couple("sa", "sb"); await couple("sc", "sd"); await type(false);
    await plan("sb"); await plan("sc"); await api("POST", "/recurring/process-dunning", tok, {});
    const [h1] = await rows("sa", "dunning"), [h2] = await rows("sc", "dunning");
    ok("§8 a failed-card email that waits is put down to the person whose card it is", h1 && h1.donor_id === D("sb") && h2 && h2.donor_id === D("sc"), [h1, h2]);
    await trash("sa"); await trash("sc");
    ok("§8 their partner in the Trash doesn't stop it, and their own does", String(await go(h1.id)) === "200,1," && String(await go(h2.id)) === "409,0,in_trash", [h1, h2]);
    // Written before the notice said whose it is: put down to the one in the Trash, with somebody else on file at that address.
    const old = async (k, kind) => { const id = `mo_${k}_${kind}_${run}`; await q(`INSERT INTO mail_blocked (id,org_id,donor_id,kind,what,subject,payload,dedupe_key) VALUES ($1,$2,$3,$4,'x','A notice',$5,$1)`,
      [id, ORG, D(k), kind, JSON.stringify({ from: "Saltmarsh Arts <noreply@stewardapp.dev>", to: E(k), subject: "A notice", html: "<p>About your monthly gift.</p>" })]); return id; };
    await person("se"); await trash("se");
    for (const kind of ["dunning", "card_expiring", "recurring_change", "recovered_thankyou"]) {
      const both = await go(await old("sa", kind)), alone = await go(await old("se", kind));
      ok(`§8 an older waiting ${kind}: goes when somebody on file is at that address, and not when nobody is`, both.join() === "200,1," && alone.join() === "409,0,in_trash", [both, alone]);
    }
    const receipt = await go(await old("sa", "receipt"));
    ok("§8 a receipt always said whose it is, so theirs doesn't go", receipt.join() === "409,0,in_trash", receipt);
    const line = await q(`SELECT DISTINCT donor_id FROM interactions WHERE org_id=$1 AND note LIKE 'Email: A notice%'`, [ORG]);
    ok("§8 and those are on the timeline of the one on file", line.length === 1 && line[0].donor_id === D("sb"), line);
    // Tickets, waitlist offers and page links, for two people at one address (review, round 2).
    const C = require("../server/boot/share").ctx, body = "<p>About your place.</p>";
    const wrote = async (k, kind, ...who) => { await C.sendDonorLifecycleEmail(kind, E(k), `A ${kind}`, body, null, ORG, null, {}, ...who); return (await rows(k, kind))[0]; };
    await couple("wa", "wb"); await couple("wc", "wd");
    const ticket = await wrote("wa", "event_ticket", D("wb")), offer = await wrote("wa", "event_waitlist_offer"), theirs = await wrote("wc", "event_ticket", D("wc"));
    await C.run(`INSERT INTO notification_failures (id,org_id,event_key,recipient_user_id,recipient_email,channel,subject,body_html,attempts,last_error,next_retry_at) VALUES (?,?,?,'donor',?,'donor_fundraiser_manage_link','Your page',?,1,'x',NOW())`,
      ["nf_" + run, C.DONOR_EMAIL_ORG, `fundraiser_manage_link@${ORG}:1:${D("wb")}`, E("wa"), body]);
    await C.retryFailedNotifications({ force: true }); const [again] = await rows("wa", "fundraiser_manage_link");
    ok("§8 a ticket that waits is put down to whose it is, and so is a page link tried again", ticket && ticket.donor_id === D("wb") && again && again.donor_id === D("wb"), [ticket, again]);
    await trash("wa"); await trash("wc");
    ok("§8 a partner in the Trash stops neither the ticket nor the waitlist offer", String(await go(ticket.id)) === "200,1," && String(await go(offer.id)) === "200,1,", [ticket, offer]);
    ok("§8 a ticket that is theirs doesn't go", String(await go(theirs.id)) === "409,0,in_trash", theirs);
    for (const kind of ["event_ticket", "fundraiser_manage"]) {
      const both = await go(await old("wa", kind)), alone = await go(await old("se", kind));
      ok(`§8 an older waiting ${kind}: the same rule`, both.join() === "200,1," && alone.join() === "409,0,in_trash", [both, alone]);
    }
    const marked = await go(await old("wa", "workflow")); await q("UPDATE donors SET do_not_contact=true WHERE id=$1", [D("wb")]);
    const marked2 = await old("wa", "milestone"), no = await go(marked2);
    ok("§8 an older waiting recipe email: goes to the one on file, unless they are marked", marked.join() === "200,1," && no.join() === "409,0,do_not_contact", [marked, no]);
    await type(true);

    // A card that failed weeks ago: one email a run at most, with the days between them kept.
    await q("DELETE FROM recurring_subscriptions WHERE org_id=$1", [ORG]);
    const ago = (k, step, days) => q("UPDATE recurring_subscriptions SET dunning_step=$2, first_failed_at=NOW()-make_interval(mins => $3), next_dunning_at=NOW()-INTERVAL '1 minute' WHERE id=$1", [`rs_${k}_${run}`, step, Math.round(days * 1440)]);
    const next = async k => { const [r] = await q("SELECT dunning_step AS s, ROUND(EXTRACT(EPOCH FROM next_dunning_at - NOW())/3600)::int AS h, ROUND(EXTRACT(EPOCH FROM next_dunning_at - first_failed_at)/3600)::int AS own FROM recurring_subscriptions WHERE id=$1", [`rs_${k}_${run}`]); return r; };
    for (const k of ["ta", "tb", "tc"]) { await person(k); await plan(k); }
    await ago("ta", 1, 20); await trash("ta"); await ago("tb", 0, 20); await ago("tc", 1, 3.02);
    await api("POST", "/recurring/process-dunning", tok, {}); await back("ta");
    const f = MAIL.length; for (let i = 0; i < 3; i++) await api("POST", "/recurring/process-dunning", tok, {});
    const a = await next("ta"), b = await next("tb"), c = await next("tc");
    ok("§8 brought back 20 days after the card failed: one email in three hourly runs, the next four days on", sentTo("ta", f) === 1 && a.s === 2 && a.h === 92, [sentTo("ta", f), a]);
    ok("§8 first email 20 days late: the next is three days on", sentTo("tb") === 1 && b.s === 1 && b.h === 68, [sentTo("tb"), b]);
    ok("§8 an on-time plan keeps its days: the third email is on day 7", sentTo("tc") === 1 && c.s === 2 && c.own === 168, [sentTo("tc"), c]);

    // The four kinds that still go read their own address and whether they are made up, in the Trash as on file.
    const { donorMailDecision: decide } = require("../server/boot/share").ctx;
    for (const [col, want] of [["email_unreachable", "bounced"], ["is_sample", "sample_donor"], ["deceased", "deceased"]]) {
      const k = "u" + col.slice(0, 2); await person(k, { [col]: true }); const said = [];
      for (const gone of [false, true]) { if (gone) await q("UPDATE donors SET deleted_at=NOW() WHERE id=$1", [D(k)]); said.push((await decide("receipt", E(k), ORG, { donorId: D(k) })).reason); }
      ok(`§8 a receipt to somebody marked ${col}: ${want}, on file and in the Trash`, said.join() === `${want},${want}`, said);
    }
    ok("§8 an address that bounced doesn't stop a receipt to another one", (await decide("receipt", "other." + E("uem"), ORG, { donorId: D("uem") })).send === true);
  }

  await closeDb(); sink.close();
  summary();
})().catch(e => { console.error(e); process.exit(1); });
