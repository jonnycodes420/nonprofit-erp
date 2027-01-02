// tests/lib/fix308Once.js · FIX-308. AN EMAIL A PERSON SENDS GOES TO THE DONOR ONCE (sends2, §5 to §8).
//
// Emails are counted where they arrive, at the mail sink, never by what the server says it did. Every door a person sends one
// email from is a row in DOORS; a new door is one more row.
"use strict";
const crypto = require("crypto");
const sha = t => crypto.createHash("sha256").update(String(t)).digest("hex");

const GOING = "This is being sent right now, so nothing was sent twice.";
const JUST = "This just went, so nothing was sent twice. To send it again, wait a minute.";
const ALREADY = "This already went, so nothing was sent twice.";
const STOPPED = "Steward stopped while this was going, so it may have gone. Ask them, or press Send again to send it anyway.";
const PROPOSAL = "A proposal can be resent once. Create a fresh proposal instead.";

module.exports = async function once({ ok, api, q, tok, tokB, ORG, RUN, state, tomorrow, yesterday }) {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  let n = 0;
  const NAMES = ["Ada Lane", "Ben Moss", "Cal Reed", "Dot Vane", "Eli Frost", "Fay Bell", "Gus Hart", "Hal Ives", "Ida Knox", "Jon Kerr"];
  const person = async (email = null) => {
    const k = ++n, e = email || `o${k}-${RUN}@sends2.invalid`, name = `${NAMES[k % NAMES.length]}${k}`, id = `d_o${k}_${RUN}`;
    await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,created_by,created_by_name) VALUES ($1,$2,$3,$4,'active','["donor"]','system:test','test')`, [id, ORG, name, e]);
    return { id, e, name };
  };
  const mail = e => state.captured.filter(m => [].concat(m.to || []).some(x => String(x).toLowerCase() === e));
  const post = (path, body = {}, t = tok) => () => api("POST", path, t, body);
  const said = r => (r.body && (r.body.sentence || r.body.message || r.body.error)) || "";
  const lines = async p => (await q(`SELECT logged_by_name, note FROM interactions WHERE org_id=$1 AND donor_id=$2 AND type='email'`, [ORG, p.id]));
  const draft = async (p, x = {}) => {
    const id = `md_o${++n}_${RUN}`;
    await q(`INSERT INTO milestone_drafts (id,org_id,donor_id,milestone_key,subject,body,status,source,created_by,created_by_name,created_at)
             VALUES ($1,$2,$3,$1,'Hello','Thank you for being here.','pending_review',$4,'system:test','test',NOW()-make_interval(mins=>$5))`, [id, ORG, p.id, x.source || "task", x.minutes || 0]);
    return id;
  };
  const plan = async (kind, ids, t = tok) => {
    const r = await api("POST", "/send-plans", t, { kind, ids });
    if (r.status !== 201 || r.body.count !== ids.length) throw new Error(`plan: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
    return post(`/send-plans/${r.body.planId}/commit`, {}, t);
  };
  const made = (r, what) => { if (r.status >= 300) throw new Error(`fixture ${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`); return r.body; };
  const gift = async (p, date = yesterday, amount = "50") => made(await api("POST", `/donors/${p.id}/gifts`, tok, { amount, date, type: "Check" }), "gift");
  const task = async (p, title) => { const b = made(await api("POST", "/tasks", tok, { title, donorId: p.id, due: tomorrow }), "task"); return b.id || b.task.id; };
  const pledge = async p => { const b = made(await api("POST", `/donors/${p.id}/pledges`, tok, { amount: "100", dueDate: yesterday }), "pledge"); return b.id || b.pledge.id; };
  const receipt = async p => { const g = await gift(p); return made(await api("POST", `/gifts/${g.id || g.gift.id}/receipt`, tok, { send: false }), "receipt"); };
  const offerOf = async p => made(await api("POST", "/recurring/proposals", tok, { donorId: p.id, kind: "create", amountCents: 2500, interval: "month" }), "offer").id;
  const past = (about, sql) => q(`UPDATE send_confirms SET ${sql} WHERE org_id=$1 AND about=$2`, [ORG, about]);
  const yes = (about, p, x = {}) => q(`INSERT INTO send_confirms (id,org_id,recipient,created_by,created_by_name,about,created_at,used_at,outcome,outcome_at)
     VALUES ($1,$2,$3,'u_x','Teodor Vane',$4,NOW()-make_interval(secs=>$5),CASE WHEN $6 THEN NOW()-make_interval(secs=>$5) END,$7,CASE WHEN $7::text IS NOT NULL THEN NOW()-make_interval(secs=>$5) END)`,
    [`sc_o${++n}_${RUN}`, ORG, p.e, about, x.ago, x.used !== false, x.outcome || null]);

  await q(`UPDATE orgs SET receipts_enabled=true, receipt_address='12 Quay Street, Saltmarsh, ME 04101', legal_name='Lanternfield Commons Inc', ein='00-3456789', receipt_signature_name='Odile Marchbank' WHERE id=$1`, [ORG]);
  await require("../helpers").mailTypesOn(ORG, "everyone");

  // ── §5 every door, two presses at once ───────────────────────────────────
  console.log("\n§5 every place a person sends one email: two presses at once, one email");
  state.slow = 700;   // so the first is still with the mail service when the second arrives
  // Each: what she presses → [person, the press, a different second press].
  const DOORS = {
    "a waiting draft": async p => post(`/milestone-drafts/${await draft(p)}/send`),
    "a draft, by itself and in a list": async p => { const d = await draft(p); return [post(`/milestone-drafts/${d}/send`), await plan("milestone", [d])]; },
    "a draft in two people's lists": async p => { const d = await draft(p); return [await plan("milestone", [d]), await plan("milestone", [d], tokB)]; },
    "a volunteer draft": async p => post("/volunteer-hub/drafts/send", { ids: [await draft(p, { source: "volunteer_message" })] }),
    "a volunteer draft, by itself and in a list": async p => { const d = await draft(p, { source: "volunteer_message" }); return [post("/volunteer-hub/drafts/send", { ids: [d] }), await plan("volunteer", [d], tokB)]; },
    "a task's thank-you": async p => { await gift(p); return post(`/tasks/${await task(p, "Thank them")}/thank`, { mode: "send", subject: "Thank you", body: "Thank you so much." }); },
    "a task's email": async p => post(`/tasks/${await task(p, "Write to them")}/email`, { subject: "Hello", body: "I hope you are well." }),
    "a pledge reminder": async p => post(`/pledges/${await pledge(p)}/resend`),
    "a gift's first receipt": async p => { const g = await gift(p); return post(`/gifts/${g.id || g.gift.id}/receipt`); },
    "a receipt sent again": async p => post(`/gifts/${(await receipt(p)).gift_id}/receipt?resend`),
    "a receipt, from the gift and from the list of receipts": async p => { const r = await receipt(p); return [post(`/gifts/${r.gift_id}/receipt?resend`), post(`/receipts/${r.id}/email`)]; },
    "a year-end statement": async p => { await gift(p); return post(`/receipts/${made(await api("POST", `/donors/${p.id}/year-end-statement`, tok, { year: yesterday.slice(0, 4) }), "statement").id}/email`); },
    "a reconnect note": async p => { await q(`UPDATE donors SET imported_sustainer=true, imported_sustainer_amount=25 WHERE id=$1`, [p.id]); return post("/recurring/unlinked/send-reconnect", { donorIds: [p.id] }); },
    "a failed-card notice": async p => { await q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,amount,interval,status,stripe_subscription_id,last_failed_at) VALUES ($1,$2,$3,25,'month','past_due',$1,NOW())`, [`rs_${p.id}`, ORG, p.id]); return post(`/recurring/${p.id}/resend`); },
    "a monthly gift offer": async p => post("/recurring/proposals", { donorId: p.id, kind: "create", amountCents: 2500, interval: "month" }),
    "a volunteer's page link": async p => post("/volunteer-hub/magic-link", { personId: p.id, send: true }),
    "a link to their own page": async p => post(`/donors/${p.id}/your-page-link`),
    "an offer from an event's waiting list": async p => {
      const ev = `ev_${p.id}`, lv = `lv_${p.id}`;
      await q(`INSERT INTO events (id,org_id,name,public_slug,date,event_type) VALUES ($1,$2,'Free Supper',$1,$3,'dinner')`, [ev, ORG, tomorrow]);
      await q(`INSERT INTO event_levels (id,org_id,event_id,name,price) VALUES ($1,$2,$3,'Seat',0)`, [lv, ORG, ev]);
      await q(`INSERT INTO event_waitlist (id,org_id,event_id,level_id,name,email,position,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$6,1,'system:test','test')`, [`ew_${p.id}`, ORG, ev, lv, p.name, p.e]);
      return post(`/events/${ev}/waitlist/ew_${p.id}/offer`);
    },
    "a held email": async p => {
      await q(`INSERT INTO mail_blocked (id,org_id,donor_id,kind,what,subject,payload,dedupe_key) VALUES ($1,$2,$3,'supporter','Email','The garden',$4,$1)`,
        [`mb_${p.id}`, ORG, p.id, JSON.stringify({ to: p.e, subject: "The garden", html: "<p>The garden is open.</p>", from: "noreply@stewardapp.dev" })]);
      return post(`/going-out/held/mb_${p.id}/send`, { confirm: true });
    },
    "a note about a gift that didn't finish": async p => {
      await q(`INSERT INTO gift_starts (id,org_id,form_name,form_path,amount,frequency,email,first_name,started_at,created_by,created_by_name) VALUES ($1,$2,'Year-End',$1,100,'once',$3,'Ada',NOW()-INTERVAL '2 days','system:test','test')`, [`gs_${p.id}`, ORG, p.e]);
      return post(`/gift-starts/gs_${p.id}/send`, { subject: "Your gift", body: "It looks like your gift didn't finish." });
    },
  };
  // What the second press may be told besides "being sent right now": the doors that answer before a yes is asked for.
  const OTHER = [JUST, ALREADY, "This gift already has an active receipt.", "Already sent by Odile Marchbank.", "A note about this form already went to this person.",
    "A note about this form already went to this person. Steward sends one at most."];   // the press that comes a moment after the first has claimed the note
  const inList = r => r.status === 200 && r.body.sent === 0 && (r.body.failed || []).length === 0 && r.body.skipped.length === 1
    && new RegExp(`^0 emails sent\\. 1 skipped: ${r.body.skipped[0].name}: (this is being sent right now|this just went|this already went)\\.$`).test(r.body.message);
  const run = async ([what, make]) => {
    const p = await person(); let made2;
    try { made2 = await make(p); } catch (e) { return ok(`§5 ${what}`, false, e.message); }
    const [a, b] = Array.isArray(made2) ? made2 : [made2, made2];
    const rs = await Promise.all([a(), b()]); await wait(300);
    const no = rs.filter(r => r.status === 409 || (r.body && r.body.sent === 0 && r.body.skipped));
    ok(`§5 ${what}: one email`, mail(p.e).length === 1, { emails: mail(p.e).length, rs: rs.map(r => [r.status, said(r)]) });
    ok(`§5 ${what}: the other press is told so`, no.length === 1 && (no[0].status === 409 ? [GOING, ...OTHER].includes(said(no[0])) : inList(no[0])), rs.map(r => [r.status, r.body]));
    const l = (await lines(p)).length;
    ok(`§5 ${what}: never two lines on the timeline`, l <= 1 && (!/draft|task/.test(what) || l === 1), l);
  };
  const doors = Object.entries(DOORS);
  for (let i = 0; i < doors.length; i += 5) await Promise.all(doors.slice(i, i + 5).map(run));

  // ── §6 what must still go ────────────────────────────────────────────────
  console.log("\n§6 what must still go, goes");
  { const p = await person(), d = await draft(p), all = await Promise.all(Array.from({ length: 10 }, (_, i) => api("POST", `/milestone-drafts/${d}/send`, i % 2 ? tok : tokB, {})));
    ok("§6 ten presses at once send one, and nine are told", mail(p.e).length === 1 && all.filter(r => r.status === 200).length === 1 && all.filter(r => r.status === 409).length === 9, all.map(r => r.status)); }
  { const p = await person(), two = await person(p.e), [a, b] = [await draft(p), await draft(two)];
    const rs = await Promise.all([a, b].map(d => api("POST", `/milestone-drafts/${d}/send`, tok, {})));
    ok("§6 two people at one address each get theirs, at the same moment", mail(p.e).length === 2 && rs.every(r => r.status === 200), rs.map(r => [r.status, said(r)])); }
  { const p = await person(), r = await receipt(p), d = await draft(p), t = await task(p, "Write to them");
    const rs = await Promise.all([post(`/receipts/${r.id}/email`)(), post(`/milestone-drafts/${d}/send`)(), post(`/tasks/${t}/email`, { subject: "Hello", body: "Hello there." })()]);
    ok("§6 three different emails to one person don't hold each other up", mail(p.e).length === 3 && rs.every(x => x.status === 200), rs.map(x => [x.status, said(x)])); }
  { const ps = [await person(), await person(), await person()], ds = []; for (const p of ps) ds.push(await draft(p));
    const r = await (await plan("milestone", ds))();
    ok("§6 a list of three sends three, one each", r.body.sent === 3 && ps.every(p => mail(p.e).length === 1) && r.body.message === "3 emails sent.", r.body); }
  for (const [kind, x] of [["milestone", {}], ["volunteer", { source: "volunteer_message" }]]) {
    // Everybody on the list is accounted for: who it went to, who it didn't, and who nobody can tell about.
    const [good, no, lost] = [await person(), await person(), await person()], ds = []; for (const p of [good, no, lost]) ds.push(await draft(p, x));
    const commit = await plan(kind, ds); state.how.set(no.e, "no"); state.how.set(lost.e, "drop");
    const r = await commit(); state.how.delete(no.e); state.how.delete(lost.e);
    const f = r.body.failed || [], of = p => (f.find(y => y.name === p.name) || {}).why || "";
    ok(`§6 a ${kind} list with one good, one refused and one unanswered names the other two, and says which may have gone`,
      r.body.sent === 1 && f.length === 2 && r.body.skipped.length === 0 && of(no) && !/may have gone/.test(of(no)) && /may have gone/.test(of(lost))
        && /^1 email sent\. 2 not sent: /.test(r.body.message) && r.body.message.includes(no.name) && r.body.message.includes(lost.name), r.body); }
  { // One press holds no lock while the mail service is asked: anybody can take it meanwhile.
    const p = await person(), d = await draft(p), going = api("POST", `/milestone-drafts/${d}/send`, tok, {});
    for (let i = 0; i < 40 && !mail(p.e).length; i++) await wait(15);
    const [k] = await q(`SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS free`, [`send:${ORG}:draft:${d}`]);
    const r = await going;
    ok("§6 nothing is locked while the mail service is asked", k.free === true && mail(p.e).length === 1 && r.status === 200, k); }
  state.slow = 0;
  { const p = await person(), d = await draft(p); state.how.set(p.e, "no");
    const a = await api("POST", `/milestone-drafts/${d}/send`, tok, {}); state.how.delete(p.e);
    const b = await api("POST", `/milestone-drafts/${d}/send`, tok, {});
    ok("§6 a refused email goes on the very next press", a.status === 502 && b.status === 200 && mail(p.e).length === 2 && (await lines(p)).length === 1, [a.body, b.body]); }
  { const p = await person(), id = await pledge(p), press = post(`/pledges/${id}/resend`), a = await press(), b = await press();
    await past(`pledge:${id}`, `outcome_at = outcome_at - INTERVAL '61 seconds', created_at = created_at - INTERVAL '61 seconds'`);
    const c = await press();
    ok("§6 a pledge reminder pressed again straight away says it just went; after a minute it goes again", a.status === 200 && b.status === 409 && b.body.error === JUST && c.status === 200 && mail(p.e).length === 2, [a, b, c].map(r => [r.status, said(r)])); }

  // ── §7 when it can't be told, she is told ────────────────────────────────
  console.log("\n§7 an email nobody can vouch for is never said to have gone, and never goes again by itself");
  { const p = await person(), d = await draft(p), press = post(`/milestone-drafts/${d}/send`);
    await yes(`draft:${d}`, p, { ago: 180 });
    const a = await press(), none = mail(p.e).length, b = await press();
    ok("§7 Steward was stopped halfway: said once, then her next press sends it", a.status === 409 && a.body.error === STOPPED && none === 0 && b.status === 200 && mail(p.e).length === 1, [a.body, b.body]); }
  { const p = await person(), d = await draft(p); await yes(`draft:${d}`, p, { ago: 180, used: false });
    const r = await post(`/milestone-drafts/${d}/send`)();
    ok("§7 stopped before the mail service had it: it goes on the first press", r.status === 200 && mail(p.e).length === 1, r.body); }
  { const p = await person(), d = await draft(p), press = post(`/milestone-drafts/${d}/send`); await yes(`draft:${d}`, p, { ago: 100 });
    const a = await press(); await past(`draft:${d}`, `created_at = created_at - INTERVAL '21 seconds'`); const b = await press(), c = await press();
    ok("§7 a draft is \"being sent\" for two minutes at the most", a.status === 409 && a.body.error === GOING && b.body.error === STOPPED && c.status === 200 && mail(p.e).length === 1, [a.body, b.body, c.body]); }
  { const p = await person(), d = await draft(p), press = post(`/milestone-drafts/${d}/send`); state.how.set(p.e, "drop");
    const a = await press(); state.how.delete(p.e); const [m] = await q(`SELECT status FROM milestone_drafts WHERE id=$1`, [d]), l = (await lines(p)).length, b = await press();
    ok("§7 no answer: \"may have gone\", still waiting, no line; the next press is her choice and goes", a.status === 502 && /may have gone/.test(a.body.error) && !/^Send failed/.test(a.body.error) && m.status === "pending_review" && l === 0 && b.status === 200, [a.body, m, b.body]); }
  { const p = await person(), d = await draft(p, { minutes: 10 }); await yes(`draft:${d}`, p, { ago: 300, outcome: "sent" });
    await q(`UPDATE milestone_drafts SET body='You have given {{total_giving}} in all.' WHERE id=$1`, [d]);
    const r = await post(`/milestone-drafts/${d}/send`)(), [m] = await q(`SELECT status, body, EXTRACT(EPOCH FROM NOW()-sent_at)::int AS ago FROM milestone_drafts WHERE id=$1`, [d]), l = await lines(p);
    ok("§7 it went, and Steward stopped before marking it: not sent again, marked sent, with one line in the sender's name", r.status === 409 && r.body.error === ALREADY && mail(p.e).length === 0
      && m.status === "sent" && m.ago > 200 && m.body === "You have given … in all." && l.length === 1 && l[0].logged_by_name === "Teodor Vane", [r.body, m, l]); }
  // A task's Send writes its words down as a draft, so the one it leaves behind is how the task knows that email went.
  for (const [what, key, press] of [["thank-you", "thanks", t => post(`/tasks/${t}/thank`, { mode: "send", subject: "Thank you", body: "Thank you so much." })],
    ["email", "email", t => post(`/tasks/${t}/email`, { subject: "Hello again", body: "I hope you are well." })]]) {
    const p = await person(); await gift(p); const t = await task(p, "Write to them"), left = await draft(p, { minutes: 5 }), about = `task:${t}:${key}`;
    await q(`UPDATE milestone_drafts SET milestone_key=$2 WHERE id=$1`, [left, `task-${key}:${t}:1`]);
    await yes(about, p, { ago: 200, outcome: "sent" }); await past(about, `what='The words that went'`);
    const a = await press(t)(), [m] = await q(`SELECT status, body, EXTRACT(EPOCH FROM NOW()-sent_at)::int AS ago FROM milestone_drafts WHERE id=$1`, [left]), l = await lines(p), none = mail(p.e).length;
    ok(`§7 a task's ${what} went, and Steward stopped before marking it: the task says so, and marks the one that went`, a.status === 409 && said(a) === ALREADY && none === 0
      && m.status === "sent" && m.ago > 150 && m.body === "Thank you for being here." && l.length === 1 && l[0].logged_by_name === "Teodor Vane" && /The words that went$/.test(l[0].note), [a.body, m, l]);
    const b = await press(t)(), n2 = (await q(`SELECT status FROM milestone_drafts WHERE donor_id=$1`, [p.id])).map(r => r.status);
    ok(`§7 …and the press after that is hers`, b.status === 200 && mail(p.e).length === 1 && (await lines(p)).length === 2 && n2.join() === "sent,sent", [b.body, n2]);
  }
  { // One nobody could vouch for, sent again by her: the draft the first press left is gone, so it is never taken for a third email.
    const p = await person(), t = await task(p, "Write to them"), left = await draft(p, { minutes: 5 }), press = post(`/tasks/${t}/email`, { subject: "Hello", body: "Hello there." }), about = `task:${t}:email`;
    await q(`UPDATE milestone_drafts SET milestone_key=$2 WHERE id=$1`, [left, `task-email:${t}:1`]); await yes(about, p, { ago: 180 });
    const a = await press(), b = await press(), n3 = await q(`SELECT status FROM milestone_drafts WHERE donor_id=$1`, [p.id]);
    await past(about, `created_at = created_at - INTERVAL '61 seconds', outcome_at = outcome_at - INTERVAL '61 seconds'`); const c = await press();
    ok("§7 a task's email that may have gone, sent again by her: one line for each that went, and a later one goes", said(a) === STOPPED && b.status === 200 && n3.length === 1 && n3[0].status === "sent"
      && c.status === 200 && mail(p.e).length === 2 && (await lines(p)).length === 2, [said(a), b.body, n3, c.body]); }
  { const p = await person(), d = await draft(p, { source: "volunteer_message" }); await yes(`draft:${d}`, p, { ago: 180 });
    const press = post("/volunteer-hub/drafts/send", { ids: [d] }), a = await press(), b = await press();
    ok("§7 a volunteer's draft is not set aside by it: said once, then it goes", a.status === 409 && a.body.message === STOPPED && b.status === 200 && b.body.sent === 1 && mail(p.e).length === 1, [a.body, b.body]); }

  // ── §8 the links in the emails that went still work ──────────────────────
  console.log("\n§8 the link in the email that went is the one that works");
  const token = (p, re) => (JSON.stringify(mail(p.e).slice(-1)[0] || {}).match(re) || [])[1] || "none", PROP = /proposal\?token=([\w-]+)/;
  const row = async id => (await q(`SELECT token_hash, resend_count, status, expires_at FROM recurring_proposals WHERE id=$1`, [id]))[0];
  { const p = await person(), id = await offerOf(p), press = post(`/recurring/proposals/${id}/resend`); state.slow = 500;
    const rs = await Promise.all([press(), press()]); state.slow = 0; const no = rs.find(r => r.status === 409) || {};
    ok("§8 a monthly gift offer sent again by two people: one more email, and its link works", mail(p.e).length === 2 && no.body && no.body.error === "already_resent" && no.body.message === PROPOSAL
      && (await row(id)).token_hash === sha(token(p, PROP)), rs.map(r => [r.status, r.body])); }
  { const p = await person(), id = await offerOf(p), was = await row(id); state.how.set(p.e, "no");
    const a = await post(`/recurring/proposals/${id}/resend`)(); state.how.delete(p.e); const mid = await row(id), b = await post(`/recurring/proposals/${id}/resend`)();
    ok("§8 a reminder that was refused: the first link still works, and the resend isn't spent", a.status === 502 && mid.token_hash === was.token_hash && +mid.expires_at === +was.expires_at && mid.resend_count === 0 && b.status === 200, [a.body, mid, b.body]); }
  { const p = await person(), id = await offerOf(p); state.how.set(p.e, "drop");
    const a = await post(`/recurring/proposals/${id}/resend`)(); state.how.delete(p.e);
    ok("§8 a reminder with no answer: the link in it works, in case it went", a.status === 502 && /may have gone/.test(said(a)) && (await row(id)).token_hash === sha(token(p, PROP)), a.body); }
  { const p = await person(); await post(`/donors/${p.id}/your-page-link`)(); const again = await post(`/donors/${p.id}/your-page-link`)();
    const live = await q(`SELECT token_hash FROM supporter_links WHERE org_id=$1 AND person_id=$2 AND superseded_at IS NULL`, [ORG, p.id]);
    ok("§8 a page link pressed twice: the second says it just went, and the one in their inbox works", again.status === 409 && said(again) === JUST && mail(p.e).length === 1 && live.length === 1 && live[0].token_hash === sha(token(p, /enter#t=([\w-]+)/)), [again.body, live.length]); }
  { const p = await person(); state.how.set(p.e, "no"); const a = await post(`/donors/${p.id}/your-page-link`)(); state.how.delete(p.e); const b = await post(`/donors/${p.id}/your-page-link`)();
    const queued = await q(`SELECT id FROM notification_failures WHERE recipient_email=$1`, [p.e]);
    ok("§8 a press that was refused isn't also tried again later by Steward, so the next press is the only one", a.body.sent === false && !/few minutes/.test(said(a)) && b.body.sent === true && queued.length === 0, [a.body, b.body, queued.length]); }
  await require("./cardThanksOnce")({ ok, api, q, tok, tokB, ORG, RUN, state, yesterday, person, mail, post, said, gift, task, lines });
};
