// tests/fix190-sent-once.test.js · FIX-190. AN EMAIL STEWARD SENDS BY ITSELF GOES ONCE, NEVER FOR AN ARCHIVED
// guards: INV-26 (docs/INVARIANTS.md)
// ORGANIZATION, AND STEWARD NEVER SAYS IT WENT WHEN IT ISN'T SURE.
// touches INV-12 and INV-15; changes no sentence in docs/INVARIANTS.md
//
// Boots server.js in-process with a local mail sink (nothing leaves). Made-up people. The hourly passes are called here.
//   §1 every background email (late pledge, failed card, card expiring, both sequences, journeys, scheduled campaigns, the
//      retry list) against each thing that can go wrong: how many reach the sink, and what Steward's own records then say
//   §2 an organization brought back: one email, from the same place, and its campaign is a draft
//   §3 a pledge paid, or a card that goes through, while the pass is running
//   §5 the first review's findings: a stop during the fourth failed-card email, Home and the pledge's line counting one
//      nobody confirmed, an organization archived partway through a pass, the trial reminder, the health count
//   §4 a person presses: what they read, on a pledge and on a year-end statement, and Send all doesn't send it again
//
// HOW IT GOES RED: on main, 40 of these fail (three sends where a save fails, two where nothing answers, a yes with no
// number logged as sent, every kind sent for an archived organization). Planted, each red: `archived_at` taken out of
// orgSendsSql (§1, 3 fail: the money emails look again in their own claim); the pledge's place saved after the send
// again (§1 to §3, 8 fail); a yes with no number let through the door in steps-1.js (§1 and §4);
// no hour left after the fourth failed-card email (§5). Nine of §5 fail on the version the first review read.
"use strict";

const http = require("http");
const PORT = Number(process.env.MATRIX_PORT || 5697), SINK = Number(process.env.SINK_PORT || 5619);
if (/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL || "localhost")) process.env.DB_SSL = "disable";
// A database of its own, set before helpers reads it. The shard's server runs the jobs of the database it is on, and sends to
// this same port with another web address in its links: now and then it took a campaign's second ask, in other words (PR 1257).
const SHARED = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest", OWN_DB = `steward_f190_${require("crypto").randomBytes(4).toString("hex")}`;
const admin = async sql => { const c = new (require("pg").Client)({ connectionString: SHARED, ssl: false }); await c.connect(); try { await c.query(sql); } finally { await c.end(); } };
Object.assign(process.env, { PORT: String(PORT), BASE: `http://localhost:${PORT}`, DATABASE_URL: SHARED.replace(/\/[^/?]+(\?|$)/, `/${OWN_DB}$1`),
  DISABLE_BACKGROUND_TICKS: "1", DISABLE_RATE_LIMIT: "1", SESSION_CACHE_TTL_MS: "0", LIVE_ORGS_TTL_MS: "0", TEST_MODE: "1", RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: `http://localhost:${SINK}`,
  JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", DEMO_SMTP_FROM: process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev", STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY || "sk_test_dummy",
  STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest", STRIPE_API_BASE: `http://localhost:${process.env.STRIPE_MOCK_PORT || 5603}`, YEAR_END_SEND_PACE_MS: "0",
  STEWARD_CREDENTIAL_KEY: process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789" });

const bcrypt = require("bcryptjs"), crypto = require("crypto");
const { ok, summary, login, api, q, closeDb, mailTypesOn, untilReady, waitFor } = require("./helpers");
const { testNow, civilDay, civilYear, dayOffset } = require("./clock");
const run = crypto.randomBytes(3).toString("hex"), sys = "'system:test','test'", PW = "loadtest1234", OWN = `org_f190${run}%`;
const UTC = civilDay(testNow(), "UTC");   // the card job reads its month in UTC
const wait = ms => new Promise(r => setTimeout(r, ms));
const now = () => testNow(), at = days => new Date(now() + days * 864e5).toISOString(), day = dayOffset;
// The journeys and the builder's sequences go mid-morning on a working day: the next Tuesday but one, 10 AM in New York.
const MORNING = [7, 8, 9, 10, 11, 12, 13].map(n => `${dayOffset(n)}T15:00:00Z`).find(t => new Date(t).getUTCDay() === 2);

// The mail service. "ok" answers with a number, "noid" says yes with no number, "drop" takes it and hangs up, "no" refuses.
// FIX-201: like Resend, the same key with the same words is the first answer again, and nothing is sent; with other words it is refused.
const KEYS = new Map(), AGAIN = [];
// Where two asks' words part, and both sides from there: a red that says only "not the same" can't be traced (PR 1257, Jan 2).
const apart = (was, is) => { let i = 0; while (i < was.length && was[i] === is[i]) i++; const cut = w => w.slice(Math.max(0, i - 60), i + 120); return { at: i, was: cut(was), now: cut(is) }; };
const MAIL = []; let mode = "ok", slow = 0, onMail = null, silent = null;   // silent: the one address that never gets an answer
const sink = http.createServer((req, res) => { let b = ""; req.on("data", d => { b += d; }); req.on("end", async () => {
  let j = {}; try { j = JSON.parse(b); } catch { /* not json */ }
  const to = [].concat(j.to || []).join(",").toLowerCase(), how = silent && to.includes(silent) ? "drop" : mode;
  const key = req.headers["idempotency-key"], asked = key && KEYS.has(key); if (asked) AGAIN.push({ to, how, same: KEYS.get(key) === b, ...(KEYS.get(key) === b ? {} : apart(KEYS.get(key), b)) });
  if (asked && KEYS.get(key) !== b) { res.writeHead(409, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ statusCode: 409, name: "invalid_idempotent_request", message: "Same key, other words" })); }
  if (key && how !== "no") KEYS.set(key, b); if (!asked) MAIL.push(to);
  if (onMail) await onMail(to); if (slow) await wait(slow);
  if (how === "drop") return req.socket.destroy();
  res.writeHead(how === "no" ? 500 : 200, { "Content-Type": "application/json" });
  res.end(JSON.stringify(how === "no" ? { statusCode: 500, name: "internal_server_error", message: "Something went wrong" } : how === "noid" ? {} : { id: "re_sink_" + MAIL.length })); }); });
const sentTo = (e, from = 0) => MAIL.slice(from).filter(t => t.includes(e)).length;

(async () => {
  console.log("fix190-sent-once (FIX-190)");
  await new Promise(r => sink.listen(SINK, r));
  await admin(`CREATE DATABASE ${OWN_DB}`);
  require("../server.js"); await untilReady();
  const C = require("../server/boot/share").ctx, J = require("../routes/jobs"), { orgSendsSql } = require("../server/mail/mailPolicy");

  // A save that fails after the send, for the organizations named here and nobody else.
  await q(`CREATE TABLE IF NOT EXISTS f190_fail (org_id TEXT PRIMARY KEY)`);
  await q(`CREATE OR REPLACE FUNCTION f190_no() RETURNS trigger AS $$ BEGIN IF EXISTS (SELECT 1 FROM f190_fail WHERE org_id = NEW.org_id) THEN RAISE EXCEPTION 'made to fail'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
  for (const t of ["interactions", "payment_recovery_events"]) { await q(`DROP TRIGGER IF EXISTS f190_t ON ${t}`); await q(`CREATE TRIGGER f190_t BEFORE INSERT ON ${t} FOR EACH ROW EXECUTE FUNCTION f190_no()`); }

  let n = 0; const TOK = {};
  const org = async () => { const id = `org_f190${run}${++n}`;
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,onboarded_at,emails_enabled,staff_mail_enabled,receipts_enabled,receipt_address,legal_name,ein,receipt_signature_name,receipt_signature_title)
      VALUES ($1,'Saltmarsh Arts',$2,1,'active','team','America/New_York',NOW(),NOW(),true,true,true,'4 Harbor St, Rockland, ME 04841','Saltmarsh Arts','00-5193820','Wren Hale','Director')`, [id, "f190" + run + n]);
    await mailTypesOn(id, "everyone"); return id; };
  const person = async (o, k = "") => { const id = `d${k}_${o}`, e = `p${k}${n}.${run}@f190-fixture.org`;
    await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,total_giving,gift_count,last_gift_amount,created_by,created_by_name) VALUES ($1,$2,'Pat Merrow',$3,'active','["donor"]',100,1,100,${sys})`, [id, o, e]); return { id, e }; };
  const staff = async o => { if (TOK[o]) return TOK[o]; const e = `j.${o}@f190-fixture.org`;
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Dana Reyes','admin')`, ["uj_" + o, o, e, bcrypt.hashSync(PW, 4)]); return (TOK[o] = await login(e, PW)); };
  const archive = o => q(`UPDATE orgs SET archived_at=NOW() WHERE id=$1`, [o]), restore = o => q(`UPDATE orgs SET archived_at=NULL WHERE id=$1`, [o]);
  const quiet = () => q(`UPDATE orgs SET org_kind='demo' WHERE id LIKE $1`, [OWN]);   // what an earlier case left is never picked again
  const lines = async (t, o) => (await q(`SELECT type FROM ${t} WHERE org_id=$1 ORDER BY 1`, [o])).map(r => r.type).join(" ") || "nothing";
  const inDays = d => d ? Math.round((new Date(d) - now()) / 864e5) + " days" : "never";

  const pledge = (o, p, k = "") => q(`INSERT INTO pledges (id,org_id,donor_id,amount,due_date,status,first_overdue_at,next_reminder_at,reminder_step,created_at,created_by,created_by_name) VALUES ($1,$2,$3,500,$4,'open',$5,$5,0,$5,${sys})`, [`pl${k}_${o}`, o, p.id, day(-31), at(-30)]);
  const pledgeSays = async o => { const [r] = await q(`SELECT reminder_step AS s, next_reminder_at AS n, reminder_error AS e FROM pledges WHERE org_id=$1`, [o]);
    return `${r.s} counted, timeline: ${await lines("interactions", o)}, next in ${inDays(r.n)}${r.e ? ", " + r.e : ""}`; };
  const sub = (o, p, x) => q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,amount,interval,status,first_failed_at,last_failed_at,next_dunning_at,dunning_step,card_exp_year,card_exp_month,card_last4,card_checked_at)
      VALUES ($1,$2,$3,$4,25,'month',$5,$6,NOW(),$7,0,$8,$9,'4242',NOW())`, ["rs_" + o, o, p.id, "sub_" + o, x.card ? "active" : "past_due", at(-30), x.card ? null : at(-0.001), x.card ? Number(UTC.slice(0, 4)) : null, x.card ? Number(UTC.slice(5, 7)) : null]);
  const subSays = async o => { const [r] = await q(`SELECT dunning_step AS s, next_dunning_at AS n, card_expiry_notified_for AS t, status FROM recurring_subscriptions WHERE org_id=$1`, [o]);
    return `${r.s} counted, told: ${r.t ? "yes" : "no"}, log: ${await lines("payment_recovery_events", o)}, next in ${inDays(r.n)}`; };
  const seq = async (o, p, tracks) => { const id = "sq_" + o;
    await q(`INSERT INTO sequences (id,org_id,name,trigger,status,tracks) VALUES ($1,$2,'Welcome','manual','active',$3)`, [id, o, tracks ? JSON.stringify([{ key: "everyone", label: "Everyone", rule: "everyone_else", value: "" }]) : null]);
    for (const i of [0, 1, 2]) await q(`INSERT INTO sequence_steps (id,sequence_id,step_order,delay_days,subject,body,track_key) VALUES ($1,$2,$3,$4,$5,'The garden opens in April.',$6)`, [`ss_${o}${i}`, id, i, i * 7, "Hello " + i, tracks ? "everyone" : null]);
    await q(`INSERT INTO sequence_enrollments (id,sequence_id,org_id,donor_id,current_step,status,next_send_at,track_key,enrolled_at) VALUES ($1,$2,$3,$4,0,'active',$5,$6,$7)`, ["se_" + o, id, o, p.id, at(-0.001), tracks ? "everyone" : null, at(-40)]); };
  const seqSays = async o => { const [e] = await q(`SELECT status, current_step AS s FROM sequence_enrollments WHERE org_id=$1`, [o]); return `${e.status}, ${e.s} counted, timeline: ${await lines("interactions", o)}`; };
  const nextDay = o => q(`UPDATE sequence_enrollments SET next_send_at=next_send_at-INTERVAL '1 day' WHERE org_id=$1`, [o]);
  const BLOCKS = JSON.stringify([{ type: "header" }, { type: "richtext", blocks: [{ type: "p", text: "The garden opens in April." }] }, { type: "footer" }]);
  const journey = async (o, p) => {
    await q(`INSERT INTO email_templates (id,org_id,name,subject,blocks,created_by,created_by_name) VALUES ($1,$2,'Note','The garden',$3,${sys})`, ["et_" + o, o, BLOCKS]);
    const t = await require("../server/mail/emailCompose").templateFor(o, "et_" + o), h = crypto.createHash("sha256").update(String(t.subject || "") + "\u0000" + JSON.stringify(t.blocks || [])).digest("hex").slice(0, 32);
    await q(`INSERT INTO cultivation_templates (id,org_id,name,steps,trigger_key,created_by,created_by_name) VALUES ($1,$2,'First year',$3::jsonb,'by_hand',${sys})`, ["ct_" + o, o, JSON.stringify([{ type: "send", label: "Send it", offsetDays: 0, draft: "template:et_" + o }])]);
    await q(`INSERT INTO cultivation_plans (id,org_id,donor_id,template_id,template_name,applied_on,status,created_by,created_by_name) VALUES ($1,$2,$3,$4,'First year',$5,'active',${sys})`, ["cp_" + o, o, p.id, "ct_" + o, day(-1)]);
    await q(`INSERT INTO cultivation_plan_steps (id,plan_id,org_id,seq,step_type,label,due_date,status) VALUES ($1,$2,$3,0,'send','Send it',$4,'open')`, ["cs_" + o, "cp_" + o, o, day(-1)]);
    await q(`INSERT INTO journey_auto_steps (id,org_id,template_id,seq,email_template_id,words_hash,turned_on_by,turned_on_by_name,created_by,created_by_name) VALUES ($1,$2,$3,0,$4,$5,'u','Dana Reyes',${sys})`, ["ja_" + o, o, "ct_" + o, "et_" + o, h]);
    await q(`INSERT INTO journey_sends (id,org_id,template_id,plan_id,step_id,seq,donor_id,email_template_id,auto_step_id,send_on,status,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,0,$6,$7,$8,$9,'scheduled',${sys})`, ["js_" + o, o, "ct_" + o, "cp_" + o, "cs_" + o, p.id, "et_" + o, "ja_" + o, day(-1)]);
    await staff(o); };
  const campaign = (o, p) => q(`INSERT INTO campaigns (id,org_id,name,type,status,subject,body,segment,email_blocks,scheduled_at,created_by,created_by_name) VALUES ($1,$2,'News','email','scheduled','News','',$3,$4,$5,${sys})`,
    ["c_" + o, o, JSON.stringify({ mode: "manual", donorIds: [p.id] }), BLOCKS, at(-0.001)]);
  const cards = async () => { for (const o of await q(`SELECT o.id, o.name, o.recurring_dunning_enabled FROM orgs o WHERE o.id LIKE $1 AND ${orgSendsSql("o")}`, [OWN])) await C.notifyExpiringCards(o, {}).catch(() => {}); };   // what the 6-hour job does

  // Each email: how it is set up, one pass of its job, how the next is made due, and Steward's own words after.
  // went / none / maybe / logfail: the words when it went, when nothing did, when nobody can tell, and when it went but its line couldn't be saved.
  const JOBS = {
    "late-pledge reminder": { prep: pledge, pass: () => C.processPledgeReminders(), says: pledgeSays,
      went: /^1 counted, timeline: pledge_reminder, next in 3 days$/, none: /^0 counted, timeline: nothing/, maybe: /^1 counted, timeline: nothing, next in 3 days, unsure:/, logfail: /^1 counted, timeline: nothing, next in 3 days$/ },
    "failed-card email": { prep: (o, p) => sub(o, p, {}), pass: () => C.processDunning(), says: subSays,
      went: /^1 counted, told: no, log: dunning_sent, next in 3 days$/, none: /^0 counted, told: no, log: nothing/, maybe: /^1 counted, told: no, log: dunning_unsure, next in 3 days$/, logfail: /^1 counted, told: no, log: nothing, next in 3 days$/ },
    "card about to expire": { prep: (o, p) => sub(o, p, { card: true }), pass: cards, says: subSays,
      went: /told: yes, log: card_expiring_notice/, none: /told: no, log: nothing/, maybe: /told: yes, log: nothing/, logfail: /told: yes, log: nothing/ },
    "Earlier sequence": { prep: (o, p) => seq(o, p, false), pass: () => C.processSequences(), later: nextDay, says: seqSays,
      went: /^active, 1 counted, timeline: email$/, none: /^active, 0 counted, timeline: nothing$/, maybe: /^active, 1 counted, timeline: nothing$/, logfail: /^active, 1 counted, timeline: nothing$/ },
    "builder's sequence": { prep: (o, p) => seq(o, p, true), pass: () => C.processTrackedSequences({ now: new Date(MORNING) }), later: nextDay, says: seqSays,
      went: /^active, 1 counted, timeline: email$/, none: /^active, 0 counted, timeline: nothing$/, maybe: /^active, 1 counted, timeline: nothing$/, logfail: /^active, 1 counted, timeline: nothing$/ },
    "journey step": { prep: journey, pass: async o => { await api("POST", "/journey-sends/run", TOK[o], { now: MORNING }); },
      says: async o => { const [r] = await q(`SELECT js.status, js.error, s.status AS step FROM journey_sends js JOIN cultivation_plan_steps s ON s.id=js.step_id WHERE js.org_id=$1`, [o]); return `${r.status}, step ${r.step}${r.error ? ", " + r.error : ""}`; },
      went: /^sent, step done$/, none: /^scheduled, step open$/, maybe: /^failed, step open, unsure:/, logfail: /^sent, step done$/ },
    "scheduled campaign": { prep: campaign, pass: async o => { await J.processScheduledCampaigns(); await waitFor(async () => !/^(sending|scheduled)/.test(await JOBS["scheduled campaign"].says(o)), { timeout: 60000 }).catch(() => {}); },
      says: async o => { const [r] = await q(`SELECT status FROM campaigns WHERE org_id=$1`, [o]); const t = await q(`SELECT sent_at, failure_reason AS e FROM campaign_recipients WHERE campaign_id=$1`, ["c_" + o]); return [r.status, ...t.map(x => (x.sent_at ? "went" : "not known") + (x.e ? ", " + x.e : ""))].join(", "); },
      went: /^sent, went$/, none: /^draft$/, maybe: /^failed, not known, unsure:/, logfail: /^sent, went$/ },
    // An email they asked for (their ticket) still goes from an archived organization, once.
    "ticket tried again": { asked: true, prep: (o, p) => q(`INSERT INTO notification_failures (id,org_id,event_key,recipient_user_id,recipient_email,channel,subject,body_html,attempts,last_error,next_retry_at) VALUES ($1,$2,$3,'donor',$4,'donor_event_ticket','Your ticket','<p>See you there.</p>',1,'send_rejected',NOW())`, ["nf_" + o, C.DONOR_EMAIL_ORG, `event_ticket@${o}:1`, p.e]),
      pass: () => C.retryFailedNotifications({ force: true }), says: async o => { const [r] = await q(`SELECT last_error AS e FROM notification_failures WHERE id=$1`, ["nf_" + o]); return r ? "waiting, " + r.e : "gone from the list"; },
      went: /^gone from the list$/, maybe: /^waiting, unsure:/, logfail: /^gone from the list$/ },
  };
  const start = async (job, setUp) => { await quiet(); const o = await org(), p = await person(o); await JOBS[job].prep(o, p); if (setUp) await setUp(o); return { o, p, j: JOBS[job], from: MAIL.length }; };
  const passes = async ({ o, j }, times) => { for (let i = 0; i < times; i++) { await j.pass(o); if (j.later && i < times - 1) await j.later(o); } mode = "ok"; slow = 0; };

  // ── §1 every email, every way it can go wrong ──────────────────────────────
  const failing = o => q(`INSERT INTO f190_fail VALUES ($1)`, [o]);
  const CASES = [
    ["as usual", null, 2, 1, "went"], ["for an archived organization", archive, 2, 0, "none"], ["when the save after it fails", failing, 3, 1, "logfail"],
    ["when the service gives no number", async () => { mode = "noid"; }, 2, 1, "maybe"], ["when the service never answers", async () => { mode = "drop"; }, 2, 1, "maybe"],
  ];
  for (const [name, j] of Object.entries(JOBS)) {
    console.log(`\n§1 ${name}`);
    for (const [what, setUp, times, sends, words] of CASES) {
      const c = await start(name, setUp), want = words === "none" && j.asked ? 1 : sends, w = words === "none" && j.asked ? "went" : words;
      await passes(c, times);
      const got = sentTo(c.p.e, c.from), says = await j.says(c.o);
      ok(`§1 ${name}, ${what}: ${want} sent in ${times} passes, and the record says so`, got === want && j[w].test(says), { got, says });
      if (words !== "none" || j.asked) continue;
      // ── §2 brought back
      await restore(c.o); await j.pass(c.o); await j.pass(c.o);
      const back = sentTo(c.p.e, c.from), after = await j.says(c.o), draft = name === "scheduled campaign";
      ok(`§2 ${name}, brought back: ${draft ? "a draft, and nothing goes until a person sends it" : "one, from the same place"}`, back === (draft ? 0 : 1) && j[draft ? "none" : "went"].test(after), { back, after });
    }
    const two = await start(name); slow = 250; await Promise.all([j.pass(two.o), j.pass(two.o)]); slow = 0;
    if (name === "scheduled campaign") await waitFor(async () => /^sent/.test(await j.says(two.o)), { timeout: 8000 }).catch(() => {});
    ok(`§1 ${name}, two passes at the same moment: one`, sentTo(two.p.e, two.from) === 1 && j.went.test(await j.says(two.o)), { got: sentTo(two.p.e, two.from), says: await j.says(two.o) });
  }
  ok("§1 a campaign's email with no clear answer is asked for twice more, each time with the same key and the same words", AGAIN.length === 4 && AGAIN.every(a => a.same), AGAIN);
  console.log("\n§1 held for a month, and a clear no");
  for (const name of ["late-pledge reminder", "failed-card email"]) {
    const c = await start(name); await passes(c, 5);
    ok(`§1 ${name}, a month late: one now, and the next in days, not four in four hours`, sentTo(c.p.e, c.from) === 1 && JOBS[name].went.test(await JOBS[name].says(c.o)), { got: sentTo(c.p.e, c.from), says: await JOBS[name].says(c.o) });
    const no = await start(name, async () => { mode = "no"; }); await passes(no, 1);
    ok(`§1 ${name}, a clear no: its place is where it was, and nothing says it went`, sentTo(no.p.e, no.from) >= 1 && JOBS[name].none.test(await JOBS[name].says(no.o)), await JOBS[name].says(no.o));
  }

  // ── §3 while the pass is running ───────────────────────────────────────────
  console.log("\n§3 paid while the pass is running");
  await quiet(); const o3 = await org(), a = await person(o3, "a"), b = await person(o3, "b"); await pledge(o3, a, "a"); await pledge(o3, b, "b");
  let from = MAIL.length, second = null;
  onMail = async to => { if (second || !(to.includes(a.e) || to.includes(b.e))) return; second = to.includes(a.e) ? b : a; await q(`UPDATE pledges SET status='fulfilled' WHERE org_id=$1 AND donor_id=$2`, [o3, second.id]); };
  await C.processPledgeReminders(); onMail = null;
  const [paid] = await q(`SELECT status, reminder_step AS s, reminder_error AS e FROM pledges WHERE org_id=$1 AND donor_id=$2`, [o3, second && second.id]);
  ok("§3 a pledge paid after the list was read gets nothing, and nothing is counted", second && sentTo(second.e, from) === 0 && sentTo(second === a ? b.e : a.e, from) === 1 && paid.status === "fulfilled" && !Number(paid.s) && !paid.e, paid);
  for (const how of ["ok", "no", "drop"]) {
    const c = await start("failed-card email"); mode = how;
    onMail = async to => { if (to.includes(c.p.e)) await q(`UPDATE recurring_subscriptions SET status='active', dunning_step=0, next_dunning_at=NULL WHERE org_id=$1`, [c.o]); };
    await C.processDunning(); onMail = null; mode = "ok";
    const [s] = await q(`SELECT status, dunning_step AS s, next_dunning_at AS n FROM recurring_subscriptions WHERE org_id=$1`, [c.o]);
    ok(`§3 a card that goes through while the email is on its way stays active (the service ${{ ok: "says yes", no: "says no", drop: "never answers" }[how]})`, sentTo(c.p.e, c.from) >= 1 && s.status === "active" && Number(s.s) === 0 && s.n === null, s);
  }

  // ── §5 what the first review found ─────────────────────────────────────────
  console.log("\n§5 the fourth failed-card email, and the call after it");
  const fourth = async () => { const c = await start("failed-card email"); await q(`UPDATE recurring_subscriptions SET dunning_step=3 WHERE org_id=$1`, [c.o]); return c; };
  const steps4 = async o => { const [r] = await q(`SELECT dunning_step AS s, next_dunning_at AS n FROM recurring_subscriptions WHERE org_id=$1`, [o]);
    return { step: Number(r.s), next: inDays(r.n), said: (await lines("payment_recovery_events", o)).split(" ").filter(x => x === "dunning_exhausted").length, calls: (await q(`SELECT id FROM threads WHERE org_id=$1`, [o])).length }; };
  const hour = o => q(`UPDATE recurring_subscriptions SET next_dunning_at=next_dunning_at-INTERVAL '61 minutes' WHERE org_id=$1`, [o]);
  for (const how of ["ok", "drop"]) {
    const c = await fourth(); mode = how; await passes(c, 3); const r = await steps4(c.o);
    ok(`§5 the fourth email (${how === "ok" ? "confirmed" : "no answer"}): one email, one call to make, and nothing more is due`, sentTo(c.p.e, c.from) === 1 && r.step === 4 && r.next === "never" && r.said === 1 && r.calls === 1, { sent: sentTo(c.p.e, c.from), r });
  }
  { // Steward stops with the fourth email in hand: the pass never comes back from the mail service.
    const c = await fourth(); let stopped; const inHand = new Promise(r => { stopped = r; });
    onMail = to => to.includes(c.p.e) ? (stopped(), new Promise(() => {})) : null;
    C.processDunning(); await inHand; onMail = null;
    await C.processDunning(); const early = await steps4(c.o);
    ok("§5 while the fourth may still be going out on another worker, no call is opened", early.calls === 0 && early.said === 0 && early.step === 4, early);
    await hour(c.o); await Promise.all([C.processDunning(), C.processDunning()]); await C.processDunning(); const late = await steps4(c.o);
    ok("§5 a stop during the fourth email: a later pass opens the call, once, and sends nothing", late.calls === 1 && late.said === 1 && late.next === "never" && sentTo(c.p.e, c.from) === 1, late);
    const old = await fourth(); await q(`UPDATE recurring_subscriptions SET dunning_step=4, next_dunning_at=NULL WHERE org_id=$1`, [old.o]); await C.processDunning(); const o4 = await steps4(old.o);
    ok("§5 a plan that finished its four emails before this has no call opened by it", o4.calls === 0 && o4.said === 0 && sentTo(old.p.e, old.from) === 0, o4);
    const paidUp = await fourth(); await q(`UPDATE recurring_subscriptions SET dunning_step=4, status='recovered' WHERE org_id=$1`, [paidUp.o]); await C.processDunning();
    ok("§5 nor one whose card went through", (await steps4(paidUp.o)).calls === 0, await steps4(paidUp.o));
    const no = await fourth(); mode = "no"; await passes(no, 1); const r = await steps4(no.o);
    ok("§5 a clear no to the fourth: its place is back, and no call yet", r.step === 3 && r.calls === 0 && r.said === 0, r);
  }
  console.log("\n§5 only an email that went is counted as gone");
  for (const how of ["drop", "ok"]) {
    const c = await start("failed-card email"); mode = how; await C.processDunning(); await q(`UPDATE recurring_subscriptions SET next_dunning_at=NOW()-INTERVAL '1 minute' WHERE org_id=$1`, [c.o]); await C.processDunning(); mode = "ok";
    const lead = JSON.stringify((await api("GET", "/home/lead", await staff(c.o))).body);
    ok(`§5 Home, after two failed-card emails ${how === "ok" ? "that went: says 2 have gone" : "nobody confirmed: doesn't say any went"}`, sentTo(c.p.e, c.from) === 2 && /failed/i.test(lead) && /2 reminders have already gone/.test(lead) === (how === "ok"), lead.slice(0, 600));
  }
  { const c = await start("late-pledge reminder"), CAVEAT = /1 of 4 reminders sent; the email service didn't confirm the last one/;
    const row = async () => (await q(`SELECT * FROM pledges WHERE org_id=$1`, [c.o]))[0], due = () => q(`UPDATE pledges SET next_reminder_at=NOW()-INTERVAL '1 minute' WHERE org_id=$1`, [c.o]);
    const line = async () => { const r = await api("GET", `/donors/${c.p.id}/pledges`, await staff(c.o)); return JSON.stringify(r.body); };
    mode = "drop"; await C.processPledgeReminders(); mode = "ok";
    await q(`UPDATE orgs SET pledge_reminder_enabled=false WHERE id=$1`, [c.o]); const off = await line();
    ok("§5 the pledge's line keeps \"didn't confirm\" with reminders turned off", CAVEAT.test(off) && /off/.test(off), off.slice(0, 700)); await q(`UPDATE orgs SET pledge_reminder_enabled=true WHERE id=$1`, [c.o]);
    await due(); mode = "no"; await C.processPledgeReminders(); mode = "ok"; const no = await line();
    ok("§5 and after a clear no to the next one", CAVEAT.test(no) && Number((await row()).reminder_step) === 1, no.slice(0, 700));
    await due(); await C.processPledgeReminders(); const yes = await line();
    ok("§5 and it goes once one is confirmed", /2 of 4 reminders sent/.test(yes) && !/didn't confirm/.test(yes) && !(await row()).reminder_error, yes.slice(0, 700)); }

  console.log("\n§5 archived partway through a pass");
  for (const name of ["Earlier sequence", "builder's sequence"]) {
    const c = await start(name), p2 = await person(c.o, "2");
    await q(`INSERT INTO sequence_enrollments (id,sequence_id,org_id,donor_id,current_step,status,next_send_at,track_key,enrolled_at) SELECT id||'2',sequence_id,org_id,$2,0,'active',next_send_at,track_key,enrolled_at FROM sequence_enrollments WHERE org_id=$1`, [c.o, p2.id]);
    onMail = () => archive(c.o); await c.j.pass(c.o); onMail = null; const mid = sentTo(c.p.e, c.from) + sentTo(p2.e, c.from);
    ok(`§5 ${name}: the next person gets nothing, and their place waits`, mid === 1 && (await q(`SELECT 1 FROM sequence_enrollments WHERE org_id=$1 AND status='active' AND current_step=0`, [c.o])).length === 1, mid);
  }

  { const c = await start("journey step"), p2 = await person(c.o, "2"), o = c.o;
    await q(`INSERT INTO cultivation_plans (id,org_id,donor_id,template_id,template_name,applied_on,status,created_by,created_by_name) SELECT id||'2',org_id,$2,template_id,template_name,applied_on,status,created_by,created_by_name FROM cultivation_plans WHERE org_id=$1`, [o, p2.id]);
    await q(`INSERT INTO cultivation_plan_steps (id,plan_id,org_id,seq,step_type,label,due_date,status) SELECT id||'2',plan_id||'2',org_id,seq,step_type,label,due_date,status FROM cultivation_plan_steps WHERE org_id=$1`, [o]);
    await q(`INSERT INTO journey_sends (id,org_id,template_id,plan_id,step_id,seq,donor_id,email_template_id,auto_step_id,send_on,status,created_by,created_by_name) SELECT id||'2',org_id,template_id,plan_id||'2',step_id||'2',seq,$2,email_template_id,auto_step_id,send_on,status,created_by,created_by_name FROM journey_sends WHERE org_id=$1`, [o, p2.id]);
    onMail = () => archive(o); await c.j.pass(o); onMail = null; const mid = sentTo(c.p.e, c.from) + sentTo(p2.e, c.from);
    const left = (await q(`SELECT status FROM journey_sends WHERE org_id=$1 ORDER BY 1`, [o])).map(r => r.status).join(" ");
    ok("§5 journey step: the next person gets nothing, and their step waits", mid === 1 && left === "scheduled sent", { mid, left }); }

  console.log("\n§5 the trial reminder, and the health count");
  { const trial = async () => { await quiet(); const o = await org(); await staff(o); await q(`UPDATE orgs SET subscription_status='trialing', trial_ends_at=$2, trial_reminder_sent_at=NULL, stripe_subscription_id='sub_trial_'||id, custom_price_cents=4900 WHERE id=$1`, [o, at(1)]); return o; };
    const stamped = async o => !!(await q(`SELECT trial_reminder_sent_at AS t FROM orgs WHERE id=$1`, [o]))[0].t;
    const o = await trial();
    mode = "drop"; const r = await C.processTrialReminders().catch(e => ({ e: e.message })); mode = "ok";
    ok("§5 a trial reminder nobody confirmed isn't sent again, and isn't said to be sent", (await stamped(o)) && !(r.sent || []).some(x => x.id === o) && (r.skipped || []).some(x => x.id === o && x.reason === "may_have_gone"), r);
    const o2 = await trial(), words = C.trialReminderEmailHtml, SHARE = require("../server/boot/share").share, from = MAIL.length;
    SHARE({ trialReminderEmailHtml: () => { throw new Error("made to fail"); } }); await C.processTrialReminders(); SHARE({ trialReminderEmailHtml: words }); const early = await stamped(o2);
    const r2 = await C.processTrialReminders();
    ok("§5 one that couldn't be written isn't counted as gone: the next pass warns them", !early && (r2.sent || []).some(x => x.id === o2) && MAIL.length === from + 1 && await stamped(o2), { early, r2 });
    await C.refreshNotifyFailedCount(); const base = C.notifyFailedPending;
    await q(`INSERT INTO notification_failures (id,org_id,event_key,recipient_user_id,recipient_email,channel,subject,body_html,attempts,last_error,next_retry_at) VALUES ($1,$2,'x','donor','x@f190-fixture.org','donor_event_ticket','T','<p>T</p>',1,'unsure: no answer',NOW())`, ["nfh_" + run, o]);
    await C.refreshNotifyFailedCount();
    ok("§5 one that may have gone isn't counted as waiting on /health", C.notifyFailedPending === base, { base, after: C.notifyFailedPending }); }

  // ── §4 a person presses ────────────────────────────────────────────────────
  console.log("\n§4 a person presses");
  const MAYBE = "The email service didn't confirm it. The reminder may have gone, so check with them before you send it again.";
  for (const how of ["ok", "noid", "drop"]) {
    const c = await start("late-pledge reminder"), tok = await staff(c.o); mode = how;
    const r = await api("POST", `/pledges/pl_${c.o}/resend`, tok, {}); mode = "ok";
    ok(`§4 Resend reminder, ${{ ok: "confirmed", noid: "no number", drop: "no answer" }[how]}: ${how === "ok" ? "said sent" : "said it may have gone, never sent and never not sent"}`,
      sentTo(c.p.e, c.from) === 1 && (how === "ok" ? r.status === 200 && r.body.sent === true : r.status === 502 && r.body.sent === false && r.body.error === MAYBE), r.body);
  }
  const Y = civilYear() - 1, o4 = await org(), tok = await staff(o4), s1 = await person(o4, "s"), s2 = await person(o4, "t"), s3 = await person(o4, "u");
  for (const p of [s1, s2, s3]) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,100,$4,'cash',${sys})`, ["g_" + p.id, o4, p.id, `${Y}-05-04`]);
  const made = await api("POST", "/receipts/year-end-run", tok, { year: Y }), runId = made.body && made.body.runId;
  ok("§4 the statements are being made", !!runId, made.body);
  const theRun = async () => ((await api("GET", `/receipts/year-end/runs/${runId}`, tok)).body || {}).run || {};
  await waitFor(async () => (await theRun()).status === "done", { timeout: 30000 }).catch(() => {});
  const paper = async p => (await q(`SELECT id, sent_at FROM receipts WHERE org_id=$1 AND donor_id=$2 AND type='year_end'`, [o4, p.id]))[0] || {};
  const list = async () => (await api("POST", "/send-plans", tok, { kind: "year_end", ids: [runId] })).body || {};
  const sendAll = async l => { await api("POST", `/send-plans/${l.planId}/commit`, tok, {}); await waitFor(async () => { const [r] = await q(`SELECT send_state FROM statement_runs WHERE id=$1`, [runId]); return r.send_state && r.send_state.planId === l.planId && r.send_state.status === "sent"; }, { timeout: 30000 }).catch(() => {}); return (await q(`SELECT send_state FROM statement_runs WHERE id=$1`, [runId]))[0].send_state || {}; };
  const UNSURE = "The email service didn't confirm it, so it may have gone. Ask them, or email it from their profile.";
  from = MAIL.length; mode = "drop";
  const one = await api("POST", `/receipts/${(await paper(s3)).id}/email`, tok, {}); mode = "ok";
  ok("§4 \"Email it\" with no answer says it may have gone", sentTo(s3.e, from) === 1 && one.status >= 400 && /may have gone/.test(JSON.stringify(one.body)) && !(await paper(s3)).sent_at, one.body);
  const first = await list(), whyOf = (l, p) => ((l.refused || []).find(r => r.email === p.e) || {}).why;
  ok("§4 and the list leaves that one out, saying why", first.count === 2 && whyOf(first, s3) === UNSURE, first);
  silent = s1.e; const st = await sendAll(first); silent = null;
  const no1 = (st.notSent || []).find(x => x.receiptId) || {};
  ok("§4 Send all: the one with no answer is said to maybe have gone, the other is sent, and the counts are those", st.sent === 1 && (st.notSent || []).length === 1 && no1.why === UNSURE && !(await paper(s1)).sent_at && !!(await paper(s2)).sent_at, st);
  const again = await list();
  ok("§4 Send all again has nobody left to send to, and nothing goes twice", again.count === 0 && whyOf(again, s1) === UNSURE && [s1, s2, s3].every(p => sentTo(p.e, from) === 1), { again, sent: [s1, s2, s3].map(p => sentTo(p.e, from)) });

  // FIX-308: a list of statements meets one whose own Send was never answered (Steward was stopped), and one somebody is sending now.
  { const o = await org(), t = await staff(o), a = await person(o, "a"), b = await person(o, "b"), c = await person(o, "c"); from = MAIL.length;
    for (const p of [a, b, c]) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,100,$4,'cash',${sys})`, ["g_" + p.id, o, p.id, `${Y}-05-04`]);
    const run2 = ((await api("POST", "/receipts/year-end-run", t, { year: Y })).body || {}).runId, stateOf = async () => (await q(`SELECT status, send_state FROM statement_runs WHERE id=$1`, [run2]))[0] || {};
    await waitFor(async () => (await stateOf()).status === "done", { timeout: 30000 }).catch(() => {});
    const of = async p => (await q(`SELECT id, sent_at, send_claim FROM receipts WHERE org_id=$1 AND donor_id=$2 AND type='year_end'`, [o, p.id]))[0] || {}, A = await of(a), B = await of(b);
    const yes = (r, p, secs) => q(`INSERT INTO send_confirms (id,org_id,recipient,created_by,about,created_at,used_at) VALUES ($1,$2,$3,'u_x',$4,NOW()-make_interval(secs=>$5),NOW()-make_interval(secs=>$5))`, ["sc_" + r.id, o, p.e, "receipt:" + r.id, secs]);
    await yes(A, a, 180); await yes(B, b, 5);
    const l = (await api("POST", "/send-plans", t, { kind: "year_end", ids: [run2] })).body || {}; await api("POST", `/send-plans/${l.planId}/commit`, t, {});
    await waitFor(async () => { const s = (await stateOf()).send_state; return s && s.planId === l.planId && s.status === "sent"; }, { timeout: 30000 }).catch(() => {});
    const s = (await stateOf()).send_state || {}, why = r => ((s.notSent || []).find(x => x.receiptId === r.id) || {}).why, A2 = await of(a), B2 = await of(b);
    ok("§4 a list meets a statement that may have gone: it says so and doesn't send it, nor one being sent right now; the third goes", s.sent === 1 && sentTo(a.e, from) === 0 && sentTo(b.e, from) === 0 && sentTo(c.e, from) === 1
      && /^Steward stopped while this one was being sent, so it may have gone\./.test(why(A)) && why(B) === "This is being sent right now, so nothing was sent twice." && !!A2.send_claim && !A2.sent_at && !B2.send_claim, { s, A2, B2 });
    const hand = await api("POST", `/receipts/${A.id}/email`, t, {});
    ok("§4 …and her own press on that one sends it", hand.status === 200 && sentTo(a.e, from) === 1, hand.body); }

  for (const t of ["interactions", "payment_recovery_events"]) await q(`DROP TRIGGER IF EXISTS f190_t ON ${t}`);
  await q(`DROP FUNCTION IF EXISTS f190_no()`); await q(`DROP TABLE IF EXISTS f190_fail`); await q(`DELETE FROM notification_failures WHERE recipient_email LIKE $1`, [`%.${run}@f190-fixture.org`]); await quiet();
  sink.close(); await closeDb();
  await admin(`DROP DATABASE IF EXISTS ${OWN_DB} WITH (FORCE)`).catch(e => console.error("drop", e.message));
  summary();
})().catch(async e => { console.error(e); await admin(`DROP DATABASE IF EXISTS ${OWN_DB} WITH (FORCE)`).catch(() => {}); process.exit(1); });
