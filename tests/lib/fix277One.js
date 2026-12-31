// tests/lib/fix277One.js · FIX-277 item 3. ONE EMAIL TO ONE PERSON WITH A FIELD NOBODY FILLED IS STOPPED, AND SAYS WHICH WORDS.
// `gate` and `one` are run by tests/send-gate.test.js (§10), `journey` by tests/auto1-send.test.js (§3b). The mail sink decides.
//
// HOW IT GOES RED: before item 3 the draft, the running sequence and the journey email below reach the sink as "Dear {first name},",
// the journey step turns on, and a pressed draft with "Dear ," says "auto_email_off". Planted, each seen red: the check put before the
// gate (nothing on Going out), and the journey's check left to the gate (it fails three times and nobody is told).
"use strict";
const { testNow } = require("../clock");
const STOPPED = ["{first name}", "{{First Name}}", "<<First Name>>", "*|FNAME|*", "{Gift Amount $}", "{1st Name}", "<<1st Name>>", "{#name}", "[first_name]", "[ First Name ]", "[First Name]", "[Donor Name]", "[Donor's Name]", "[Donor’s Name]", "[Gift Amount]", "«First Name»", "{{first_name}}", "{{address2}}"];
const GOES = ["{ color: red; }", "{2026}", "{ }", "[sic]", "[enclosed]", "[our site]", "«Merci»", "« Donation »", "50% off_now", "Dear Gus,"];

// ── what the send gate stops, with no server ──
async function gate({ ok }) {
  let left; try { left = require("../../server/shared/emailLeft").leftInEmail; } catch { return ok("§10 the send gate has one reader of its own", false); }
  const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  for (const t of STOPPED) for (const [how, w] of [["as text", `Thank you, ${t}.`], ["as an email", `<p>Thank you, ${esc(t)}.</p>`], ["half in bold", `<p>Thank you, ${esc(t.slice(0, 3))}<b>${esc(t.slice(3))}</b>.</p>`]]) {
    if (how === "half in bold" && /&/.test(esc(t))) continue;
    const got = await left(w); ok(`§10 stopped, ${how}: ${t}`, got.length === 1 && got[0] === t, got);
  }
  for (const t of GOES) { const got = [...await left(`Thank you. ${t}`), ...await left(`<style>p{color:red}</style><p>Thank you. ${esc(t)}</p>`)]; ok(`§10 goes: ${JSON.stringify(t)}`, !got.length, got); }
}

async function one({ ok, api, q, captured, tok, org, giver }) {
  const settle = ms => new Promise(r => setTimeout(r, ms)), sys = "'system:test','test'";
  console.log("\n§10 a draft she presses Send on");
  const draft = async (id, subject, body) => { await q(`INSERT INTO milestone_drafts (id,org_id,donor_id,milestone_key,subject,body,status,created_by,created_by_name) VALUES ($1,$2,$3,$1,$4,$5,'pending_review',${sys})`, [id, org, giver.id, subject, body]); return id; };
  const send = async id => { const at = captured.length, r = await api("POST", `/milestone-drafts/${id}/send`, tok, {}); await settle(300); return { r, mail: captured.slice(at), st: (await q(`SELECT status FROM milestone_drafts WHERE id=$1`, [id]))[0].status }; };
  const HAS = (w, them = "it") => `This email still has ${w} in it. Fill ${them} in or take ${them} out, then send it.`;
  const CASES = [["A note", "Dear {first name},\n\nThank you.", HAS("{first name}")], ["For {First Name}", "Thank you.", HAS("{First Name}")], ["A note", "Dear {{first_name}},\n\nThank you.", HAS("{{first_name}}")], ["A note", "Dear {1st Name}, your {Gift Amount $} came.", HAS("{1st Name} and {Gift Amount $}", "them")],
    ["A note", "Dear [Donor Name],\n\nThank you.", HAS("[Donor Name]")], ["A note", "Dear ,\n\nThank you.", "This email still has “Dear ,” with no name in it. Fill it in, then send it."]];
  for (const [i, [name, body, want]] of CASES.entries()) {
    const subject = `${name} ${i}`;
    const id = await draft(`md_s10_${i}`, subject, body), { r, mail, st } = await send(id);
    ok(`§10 ${JSON.stringify(subject + " / " + body.slice(0, 24))}: nobody is mailed, it still waits, and she is told which words`, r.status === 409 && !mail.length && st === "pending_review" && r.body.error === want, [r.status, r.body, mail.length, st]);
    const [held] = await q(`SELECT held_reason FROM mail_blocked WHERE org_id=$1 AND subject=$2 AND held_reason='placeholder' AND created_at > NOW() - INTERVAL '1 minute'`, [org, subject]);
    ok("§10 …and it is held on Going out", !!held, held);
  }
  await q(`UPDATE milestone_drafts SET body='Dear Owen, thank you [sic] for 2026.' WHERE id='md_s10_0'`);
  const good = await send("md_s10_0");
  ok("§10 once the words are right it goes, once", good.r.status === 200 && good.mail.length === 1 && good.st === "sent", [good.r.status, good.r.body, good.mail.length]);

  // A name on file with braces in it is a name. And a receipt, whose words Steward writes, always goes.
  console.log("\n§10 names on file with braces in them");
  const put = async (id, name) => { await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,auto_email,created_by,created_by_name) VALUES ($1,$2,$3,$4,'active','["donor"]'::jsonb,true,${sys})`, [id, org, name, `${id}@sendgate.example`]); return id; };
  const blue = await put("d_s10_blue", "The {Blue} Fund"), ann = await put("d_s10_ann", "Ann Able");
  const CAMPS = [["Spring", "Help us raise {goal} by [date]."], ["Gala [Event]", "Doors open at six."], ["Coats", "Every coat, <<new or old>>. {50 coats so far}"], ["Names", "For [Donor Name]."]];
  for (const [i, [who, camp]] of [[blue, null], ...CAMPS.map(c => [ann, c])].entries()) {
    if (camp) await q(`INSERT INTO campaigns (id,org_id,name,type,subject,body,status,segment,donor_description) VALUES ($1,$2,$3,'appeal','','','draft','{}',$4)`, [`cmp_s10_${i}`, org, ...camp]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,campaign_id,created_by,created_by_name) VALUES ($1,$2,$3,50,'2026-12-20','cash','check',$4,${sys})`, [`g_s10_${i}`, org, who, camp ? `cmp_s10_${i}` : null]);
    const made = await api("POST", `/gifts/g_s10_${i}/receipt`, tok, { send: false }), from = captured.length, r = await api("POST", `/receipts/${made.body.id}/email`, tok, {});
    await settle(300);
    ok(`§10 the receipt goes: ${camp ? camp.join(", ") : "The {Blue} Fund"}`, r.status < 300 && captured.slice(from).filter(m => m.to.includes(who === blue ? "d_s10_blue" : "d_s10_ann")).length === 1, [r.status, r.body, captured.length - from]);
  }
  const named = async (id, who, body) => { await q(`INSERT INTO milestone_drafts (id,org_id,donor_id,milestone_key,subject,body,status,created_by,created_by_name) VALUES ($1,$2,$3,$1,$1,$4,'pending_review',${sys})`, [id, org, who, body]); return send(id); };
  const toBlue = await named("md_s10_blue", blue, "Dear The {Blue} Fund,\n\nThank you for Gala [Event]."), typed = await named("md_s10_typed", blue, "Dear The {Blue} Fund,\n\nThank you, {first name}.");
  ok("§10 a draft that names The {Blue} Fund and Gala [Event] goes", toBlue.r.status === 200 && toBlue.mail.length === 1, [toBlue.r.status, toBlue.r.body]);
  ok("§10 …and one with {first name} beside the name names only that", typed.r.status === 409 && !typed.mail.length && typed.r.body.error === HAS("{first name}"), [typed.r.status, typed.r.body]);
  // Funds are in fin_funds. And a campaign named after its subject, field and all, doesn't make the field a name.
  for (const [i, f] of ["Roof {Phase 2}", "Travel [Event]"].entries()) {
    await q(`INSERT INTO fin_funds (id,org_id,name) VALUES ($1,$2,$3)`, [`f_s10_${i}`, org, f]);
    const to = await named(`md_s10_fund${i}`, ann, `Dear Ann,\n\nThank you for your gift to ${f}.`);
    ok(`§10 a draft that names the fund ${f} goes`, to.r.status === 200 && to.mail.length === 1, [to.r.status, to.r.body]);
  }
  for (const [i, c] of ["{first name}, we miss you", "Dear [Donor Name]", "{{first_name}}, thank you", "{{last_gift_date}} is a good day", "A note for {child name}", "Your {Gift Amount}"].entries()) {
    await q(`INSERT INTO campaigns (id,org_id,name,type,subject,body,status,segment) VALUES ($1,$2,$3,'appeal','','','draft','{}')`, [`cmp_s10_f${i}`, org, c]);
    const to = await named(`md_s10_camp${i}`, ann, `${c}\n\nCome by.`);
    ok(`§10 a draft that says ${c} is refused, with a campaign of that name on file`, to.r.status === 409 && !to.mail.length, [to.r.status, to.r.body]);
  }
  await put("d_s10_raw", "{first name}");   // a file whose own fields were never filled
  const rawName = await named("md_s10_raw", "d_s10_raw", "Dear {first name},\n\nThank you.");
  ok("§10 …but a person whose whole name is {first name} isn't written to", rawName.r.status === 409 && !rawName.mail.length, [rawName.r.status, rawName.r.body]);

  console.log("\n§10 a plain campaign with the odder spellings");
  for (const f of ["{Gift Amount $}", "{1st Name}", "[Donor Name]", "[first_name]"]) {
    const c = await api("POST", "/campaigns", tok, { name: `s10 ${f}`, subject: "A note", segment: { mode: "manual", donorIds: [giver.id] }, body: `<p>Dear ${f},</p>` }), at = captured.length;
    const r = await api("POST", `/campaigns/${c.body.id}/send`, tok, {});
    ok(`§10 plain, ${f}: refused whole, and it says so`, r.status === 400 && captured.length === at && (r.body.problems || []).includes(`${f} would reach people as it is written. Replace it with a field or take it out.`), [r.status, r.body]);
  }

  console.log("\n§10 a sequence already running");
  const old = await api("POST", "/sequences", tok, { name: "s10 named", trigger: "manual", steps: [{ delayDays: 0, subject: "Hi", body: "Dear [Donor Name], welcome." }] });
  ok("§10 one with [Donor Name] is saved Paused, and says so", old.body.status === "paused" && /^Step 1 has \[Donor Name\] in it, /.test(old.body.notActive || ""), old.body);
  await q(`INSERT INTO sequences (id,org_id,name,trigger,status) VALUES ('seq_s10',$1,'s10 running','manual','active')`, [org]);
  await q(`INSERT INTO sequence_steps (id,sequence_id,step_order,delay_days,subject,body) VALUES ('ss_s10','seq_s10',0,0,'Hello from s10','Dear {first name}, the garden opens in April.')`);
  await q(`INSERT INTO sequence_enrollments (id,sequence_id,org_id,donor_id,current_step,status,next_send_at,enrolled_at) VALUES ('se_s10','seq_s10',$1,$2,0,'active',NOW() - INTERVAL '1 minute',NOW() - INTERVAL '1 day')`, [org, giver.id]);
  const enr = async () => (await q(`SELECT status, current_step, last_error, next_send_at > NOW() AS later FROM sequence_enrollments WHERE id='se_s10'`))[0], at = captured.length;
  await api("POST", "/sequences/process", tok, {}); await settle(300);
  const kept = await enr(), [heldSeq] = await q(`SELECT held_reason FROM mail_blocked WHERE org_id=$1 AND subject='Hello from s10'`, [org]);
  ok("§10 its email doesn't go, the person keeps their place, and it is held on Going out", captured.length === at && kept.status === "active" && kept.current_step === 0 && !!kept.last_error && kept.later && heldSeq?.held_reason === "placeholder", { mail: captured.slice(at), kept, heldSeq });
  await q(`UPDATE sequence_steps SET body='Dear {{first_name}}, the garden opens in April.' WHERE id='ss_s10'`);
  await q(`UPDATE sequence_enrollments SET next_send_at=NOW() - INTERVAL '1 minute' WHERE id='se_s10'`);
  await api("POST", "/sequences/process", tok, {}); await settle(300);
  const got = captured.slice(at).filter(m => m.subject === "Hello from s10");
  ok("§10 with the field chosen from the list, the next run sends it, greeting them by name", got.length === 1 && got[0].html.includes(`Dear ${giver.first},`), got.map(m => m.html));
}

// A journey step turned on before this shipped, its words saved with a field nobody fills. Two people are due.
async function journey({ ok, api, q, captured, tok, org, sys, sendDay, at, addDays }) {
  console.log("\n§3b a journey email with a field nobody filled");
  const mk = await api("POST", "/email-templates", tok, { starterKey: "first_gift_welcome" }), T = mk.body.template;
  const blocks = JSON.parse(JSON.stringify(T.blocks).replaceAll("{{first_name}}", "{first name}"));
  const saved = await api("PUT", `/email-templates/${T.id}`, tok, { subject: "Welcome aboard", blocks, publish: true });
  if (saved.status !== 200) await q(`UPDATE email_templates SET subject='Welcome aboard', blocks=$2::jsonb, words_saved_by='u_a1_admin', words_saved_by_name='Dana Reyes', words_saved_at=NOW() WHERE id=$1`, [T.id, JSON.stringify(blocks)]);
  await q(`INSERT INTO cultivation_templates (id,org_id,name,steps,trigger_key,journey_enabled,ever_enabled,created_by,created_by_name) VALUES ('ct_a1_f',$1,'A warm welcome',$2::jsonb,'by_hand',true,true,${sys})`, [org, JSON.stringify([{ type: "send", label: "Send the welcome", offsetDays: 0, draft: `template:${T.id}` }])]);
  const no = await api("POST", "/journeys/ct_a1_f/steps/0/auto", tok, { on: true, confirm: true });
  const WHY = `This email has {first name} in it, which would reach people as it is written. Open "${T.name}", choose the field from Personal fields, and save it.`;
  ok("§3b it can't be turned on, and says which words", no.status === 409 && no.body.sentence === WHY, no.body);

  // Turned on before: good words go on, then the row is made to match the words as they are.
  await q(`UPDATE email_templates SET blocks=$2::jsonb WHERE id=$1`, [T.id, JSON.stringify(T.blocks)]);
  const on = await api("POST", "/journeys/ct_a1_f/steps/0/auto", tok, { on: true, confirm: true });
  await q(`UPDATE email_templates SET blocks=$2::jsonb WHERE id=$1`, [T.id, JSON.stringify(blocks)]);
  const [t] = await q(`SELECT subject, blocks FROM email_templates WHERE id=$1`, [T.id]);
  const SB = require("../../server/core/signedBy"), run = (sql, p) => q(sql.replace(/\?/g, (() => { let n = 0; return () => `$${++n}`; })()), p);
  const words = SB.signBlocks(t.blocks, await SB.signerFor(run, org));
  await q(`UPDATE journey_auto_steps SET words_hash=$2 WHERE org_id=$1 AND template_id='ct_a1_f'`, [org, require("crypto").createHash("sha256").update(String(t.subject || "") + "\u0000" + JSON.stringify(words)).digest("hex").slice(0, 32)]);
  const who = ["d_a1_f1", "d_a1_f2"];
  for (const id of who) {
    await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,created_by,created_by_name,auto_email) VALUES ($1,$2,$3,$4,'active','["donor"]'::jsonb,${sys},true)`, [id, org, `Finn ${id.slice(-2)}`, `${id}@auto1.example`]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,100,$4,'cash',${sys})`, ["g_" + id, org, id, addDays(sendDay, -365)]);
  }
  const ap = await api("POST", "/journeys/ct_a1_f/apply", tok, { donorIds: who });
  const rows = () => q(`SELECT donor_id, status, reason, attempts FROM journey_sends WHERE org_id=$1 AND template_id='ct_a1_f' ORDER BY donor_id`, [org]);
  const due = await rows(), from = captured.length;
  for (let i = 0; i < 4; i++) await api("POST", "/journey-sends/run", tok, { now: at });
  const after = await rows();
  ok("§3b nobody is mailed, however often it runs, and nothing is left failed", on.status === 200 && ap.status < 300 && due.length === 2 && due.every(r => r.status === "scheduled") && captured.length === from
    && after.every(r => r.status === "skipped" && r.reason === "unfilled" && r.attempts === 0), { on: on.body, due, after, mail: captured.slice(from) });
  const drafts = await q(`SELECT donor_id, body FROM milestone_drafts WHERE org_id=$1 AND template_id=$2 AND status='pending_review'`, [org, T.id]);
  ok("§3b each waits as a draft for a person to finish", drafts.length === 2 && drafts.every(d => /\{first name\}/i.test(d.body)), drafts);
  const tasks = await q(`SELECT title, notes, assigned_to FROM tasks WHERE org_id=$1 AND title LIKE '%A warm welcome%'`, [org]);
  ok("§3b an admin has one task, naming the words and the template", tasks.length === 1 && tasks[0].title === `Fix the "${T.name}" email: "A warm welcome" stopped sending it` && !!tasks[0].assigned_to
    && tasks[0].notes === `${WHY} Until then, each one waits as a draft for you to finish and send.`, tasks);
  const notes = await q(`SELECT note FROM interactions WHERE org_id=$1 AND donor_id = ANY($2) AND note LIKE 'Journey email not sent automatically:%'`, [org, who]);
  // An organization's own name isn't a field, and a task always names something.
  await q(`UPDATE orgs SET name='The {Blue} Fund' WHERE id=$1`, [org]);
  await q(`UPDATE email_templates SET blocks=$2::jsonb WHERE id=$1`, [T.id, JSON.stringify(T.blocks)]);
  const state = (await api("GET", "/journeys/ct_a1_f/auto", tok)).body.steps[0], again = await api("POST", "/journeys/ct_a1_f/steps/0/auto", tok, { on: true, confirm: true });
  for (const [id, name] of [["d_a1_f3", "Fern Hill"], ["d_a1_f4", "{FirstName} Smith"]]) {
    await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,created_by,created_by_name,auto_email) VALUES ($1,$2,$3,$4,'active','["donor"]'::jsonb,${sys},true)`, [id, org, name, `${id}@auto1.example`]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,100,$4,'cash',${sys})`, ["g_" + id, org, id, addDays(sendDay, -365)]);
  }
  await api("POST", "/journeys/ct_a1_f/apply", tok, { donorIds: ["d_a1_f3", "d_a1_f4"] });
  const was = captured.length;
  for (let i = 0; i < 4; i++) await api("POST", "/journey-sends/run", tok, { now: at });
  const two = (await rows()).filter(r => /f[34]$/.test(r.donor_id));
  ok("§3b The {Blue} Fund's own name stops nothing", state.canTurnOn === true && again.status === 200 && captured.length === was + 1 && captured[was].to.includes("d_a1_f3") && two[0].status === "sent", { state, two, mail: captured.slice(was) });
  const byHand = await q(`SELECT title FROM tasks WHERE org_id=$1 AND donor_id='d_a1_f4' AND title LIKE 'Write to %'`, [org]);
  ok("§3b somebody whose name on file is {FirstName} is held once, with a task that names it", two[1].status === "held" && two[1].reason === "unfilled" && byHand.length === 1 && /would have said \{firstname\}$/i.test(byHand[0].title), { two, byHand });
  ok("§3b and each timeline says why", notes.length === 2 && notes.every(n => /a field nobody filled/.test(n.note)), notes);
}
module.exports = { gate, one, journey };
