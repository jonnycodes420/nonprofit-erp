// tests/lib/fix277Checks.js · FIX-277. AN EMAIL WITH A FIELD NOBODY FILLED IS STOPPED BEFORE IT SENDS, HOWEVER IT IS SPELLED.
// Run by tests/send-gate.test.js (§9). The mail sink is what decides: a refused campaign reaches nobody at all.
//
// HOW IT GOES RED: on main (6b421364) every refusal below fails and the sink catches "Dear {first name},". Planted, each
// seen red: the never-giver's copy not read before the first person (the giver gets it, half a campaign), the tags of
// "<<First Name>>" taken out as if they were HTML, and the check left out of the save that schedules.
"use strict";
const U = () => require("../../shared/numbers/unfilled");
const PAST = "2020-01-02T14:00:00.000Z", LATER = () => new Date(require("../clock").testNow() + 9 * 864e5).toISOString();

// ── what counts, with no server ──
async function pure({ ok }) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  let u; try { u = U(); } catch { return ok("§9 shared/numbers/unfilled.js exists", false); }
  const FOUND = ["{first name}", "{first_name}", "{First Name}", "{{First Name}}", "{{ first name }}", "{{first-name}}", "{{contact.first_name}}", "{{first_name|friend}}", "{{first_name}", "{first_name}}", "{{{first_name}}}",
    "<<First Name>>", "*|FNAME|*", "*|IF:FNAME|*", "%FIRST_NAME%", "{Donor's Name}", "{Donor’s Name}", "{prénom}", "{gift 2}", "{!Contact.FirstName}", "%%First Name%%", "{First Name (or friend)}", "{First Name?}", "{first\u00a0name}", "{the name of the child your family has sponsored since the very first year}"];
  for (const f of FOUND) ok(`§9 found: ${f}`, same(u.unfilledIn(`Dear ${f}, thank you.`), [f.replace("\u00a0", " ")]), u.unfilledIn(`Dear ${f}, thank you.`));
  const FINE = ["{{first_name}}", "{{ first_name }}", "{}", "{ }", "{ color: red; }", "50% off_now", "%E2%80%99", "1 < 2 >> 3", "a -> b << c", "[sic]", "«Merci»", "{2026}", "$5 {", "} {", "{a\nb}", ":-{ hello", "Take 50%% off and 20%% more", "We are 100%% sure and 90%% done"];
  for (const f of FINE) ok(`§9 left alone: ${JSON.stringify(f)}`, same(u.unfilledIn(f), []), u.unfilledIn(f));
  ok("§9 a letter can ask for [Child Name] and «Child Name» too", same(u.unfilledIn("Dear [Child Name] and «Child Name», {{first_name}}", { square: true }), ["[Child Name]", "«Child Name»"]));
  const HTML = [
    ["<p>Dear {first name},</p>", ["{first name}"]], ["<p>Dear {first <b>name</b>},</p>", ["{first name}"]], ["<p>Dear {first&nbsp;name},</p>", ["{first name}"]],
    ["<p>Dear &lt;&lt;First Name&gt;&gt;,</p>", ["<<First Name>>"]], ["<p>Dear <<First Name>>,</p>", ["<<First Name>>"]], ["<p>Dear &#123;first name&#x7D;,</p>", ["{first name}"]],
    ["<style>p{color} .a{b}</style><!--[if mso]>{x}<![endif]--><p style=\"--a:{b}\">Hi</p>", []], ["<p>{one</p><p>two}</p>", []], ["<!-- <b>Dear {first name}", ["{first name}"]], ["<style>{a}</style><!-- {b} --><p>{first name}", ["{first name}"]], ["<p>Dear {{first_name}},</p>", []],
  ];
  for (const [h, want] of HTML) ok(`§9 an email is read as a person reads it: ${h}`, same(u.unfilledIn(u.wordsOfHtml(h)), want), u.unfilledIn(u.wordsOfHtml(h)));
  // A browser ends a comment at --!> too, and at <!-->, and a style sheet at </style x>: what follows is read by the donor.
  const HIDES = ["<!-- a --!>Dear {first name}<!-- b -->", "<!-->Dear {first name}<!-- b -->", "<!--->Dear {first name}<!-- b -->", "<style>p{}</style x>Dear {first name}<style>p{}</style>"];
  const AFTER = [...HIDES.map(h => [h, ["{first name}"]]), ["<p>Dear {first\nname},</p>", ["{first name}"]], ["Dear {first<br>name},", ["{first name}"]], ["<p>Dear {{first_<b>name</b>}},</p>", ["{{first_name}}"]], ["<p>Dear {{<span>first_name</span>}},</p>", ["{{first_name}}"]], ["<p>Dear {{first_name}},</p>", []], ["Dear {{{first_name}}},", ["{{{first_name}}}"]]];
  for (const [h, want] of AFTER) ok(`§9 what a send leaves behind: ${JSON.stringify(h)}`, same(u.unfilledAfter(h), want), u.unfilledAfter(h));
  // MUST NEVER HAPPEN: one of Steward's own starters is held.
  const M = await Promise.all(["emailTemplateLibrary", "emailTemplates", "brandKit", "ackLetter", "emailReadyBlocks"].map(f => import(`../../shared/${f}.js`)));
  const words = x => typeof x === "string" ? [x] : x && typeof x === "object" ? Object.values(x).flatMap(words) : [];
  const own = [...words(M[0].EMAIL_STARTERS), ...words(M[1].emailTemplates({})), ...words(M[2].TEMPLATE_KINDS), M[3].DEFAULT_ACK_TEMPLATE, ...words({ ...M[4] })];
  const caught = own.flatMap(w => [...u.unfilledIn(w), ...u.unfilledIn(u.wordsOfHtml(w))]);
  ok(`§9 none of Steward's own starter words are held (${own.length} read)`, own.length > 400 && !caught.length, [own.length, caught]);
}

// The scheduler, run once in a server of its own on the same database, as the worker runs it. It stops as soon as it has,
// so it takes no job itself (FIX-201): the battery's server sends the email.
function tick() {
  const src = `const s = require("http").createServer().listen(0, () => { const port = s.address().port; s.close(() => { process.env.PORT = String(port); process.env.BASE = "http://localhost:" + port;
    require("./server.js"); require("./tests/helpers").untilReady({ base: process.env.BASE }).then(() => require("./routes/jobs").processScheduledCampaigns()).then(() => process.exit(0), e => { console.error(e); process.exit(1); }); }); });`;
  const { SINK_PORT } = require("../helpers");
  return new Promise((yes, no) => require("child_process").execFile(process.execPath, ["-e", src], { cwd: require("path").join(__dirname, "../.."), timeout: 90000,
    env: { ...process.env, WORKER: "off", DISABLE_BACKGROUND_TICKS: "1", TEST_MODE: "1", JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: `http://localhost:${SINK_PORT}`,
      DEMO_SMTP_FROM: process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev", STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY || "sk_test_dummy", STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest",
      STEWARD_CREDENTIAL_KEY: process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789" } }, (e, out, err) => (e ? no(new Error(`the scheduler didn't run: ${err || e.message}`)) : yes(out))));
}

async function server({ ok, api, q, waitFor, captured, tok, org, giver, never }) {
  const WOULD = "would reach people as it is written.";
  const block = t => [{ type: "header" }, { type: "richtext", blocks: [{ type: "p", text: t }, { type: "p", text: "News from the river." }] }, { type: "signature", name: "Dana Reyes", title: "Director" }, { type: "footer" }];
  const esc = s => s.replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const seg = { mode: "manual", donorIds: [giver.id, never.id], asks: undefined };
  let n = 0;
  const make = async (kind, words, x = {}) => {
    const r = await api("POST", "/campaigns", tok, { name: `s9 ${++n}`, subject: x.subject || "A note", segment: seg, body: kind === "plain" ? `<p>${esc(words)}</p><p>News.</p>` : "", ...(kind === "blocks" ? { emailBlocks: x.blocks || block(words), preheader: x.preheader } : {}), ...(x.save || {}) });
    return r;
  };
  const row = async id => (await q(`SELECT * FROM campaigns WHERE id=$1`, [id]))[0];
  const over = id => waitFor(async () => ["sent", "failed"].includes((await row(id)).status), { timeout: 15000 });
  const refused = async (what, id, ...says) => {
    const at = captured.length, r = await api("POST", `/campaigns/${id}/send`, tok, {});
    if (r.status === 200) await over(id);
    const rows = await q(`SELECT id FROM campaign_recipients WHERE campaign_id=$1`, [id]);
    ok(`§9 ${what}: refused whole, nobody was mailed`, r.status === 400 && captured.length === at && !rows.length && (await row(id)).status === "draft", { s: r.status, b: r.body, mail: captured.slice(at).map(m => [m.to, m.subject]) });
    for (const s of says) ok(`§9 ${what}: it says which words`, String(r.body && r.body.message).includes(s) || (r.body.problems || []).includes(s), r.body);
  };

  console.log("\n§9 a campaign with a field nobody filled");
  const BLOCK = f => `Block 2 (Letter): ${f} ${WOULD} Take it out and choose the field from Personal fields.${f[0] === "{" ? " If these are your own words, take the braces out." : ""}`;
  const PLAIN = f => `${f} ${WOULD} Replace it with a field or take it out.`;
  for (const f of ["{first name}", "{{First Name}}", "<<First Name>>"]) {
    await refused(`blocks, ${f}`, (await make("blocks", `Dear ${f},`)).body.id, BLOCK(f));
    await refused(`plain, ${f}`, (await make("plain", `Dear ${f},`)).body.id, PLAIN(f));
  }
  await refused("plain, [First Name]", (await make("plain", "Dear [First Name],")).body.id, PLAIN("[First Name]"));
  await refused("blocks, the subject", (await make("blocks", "Dear {{first_name}},", { subject: "For {first name}" })).body.id, `Subject: {first name} ${WOULD} Take it out and choose the field from Personal fields.`);
  await refused("blocks, the preview line", (await make("blocks", "Dear {{first_name}},", { preheader: "Hello {first name}" })).body.id, `Preview line: {first name} ${WOULD} Take it out and choose the field from Personal fields.`);
  await refused("plain, the subject", (await make("plain", "Dear {{first_name}},", { subject: "For {first name}" })).body.id, PLAIN("{first name}"));
  // Only some people read these words. Every reader's copy is checked before the first person.
  const forNever = block("Hi {{first_name}},"); forNever[1].blocks[1].text = "Thank you for your gift of {{last_gift_amount}}."; forNever[1].firstGift = "We would love {first name} to join us.";
  await refused("words only a person who never gave reads", (await make("blocks", "", { blocks: forNever })).body.id, BLOCK("{first name}"));
  await refused("words in a Code block", (await make("blocks", "", { blocks: [{ type: "header" }, { type: "code", html: "<p style=\"color:#111\">Dear {first <b>name</b>},</p>" }, { type: "footer" }] })).body.id, `{first name} ${WOULD}`);
  await refused("words that describe a photo", (await make("blocks", "", { blocks: [{ type: "header" }, { type: "image", image: "https://example.org/a.jpg", alt: "{child name} rowing" }, { type: "footer" }] })).body.id, `{child name} ${WOULD}`);

  const code = html => ({ blocks: [{ type: "header" }, { type: "code", html }, { type: "footer" }] }), photo = alt => ({ blocks: [{ type: "header" }, { type: "image", image: "https://example.org/a.jpg", alt }, { type: "footer" }] });
  for (const f of ["{{address2}}", "{{first_name}}", "[Child Name]", "[First Name]"]) {
    await refused(`${f} in a Code block, where nothing is filled`, (await make("blocks", "", code(`<p>Dear ${f},</p>`))).body.id, `Block 2 (Code): ${f} ${WOULD} Fields aren't filled in here, so write the words instead.`);
    await refused(`${f} in a photo's description`, (await make("blocks", "", photo(`For ${f}`))).body.id, `${f} ${WOULD} Fields aren't filled in here`);
  }
  for (const [b, f] of [["<p>Dear {first\nname},</p>", "{first name}"], ["<p>Dear {{first_<b>name</b>}},</p>", "{{first_name}}"], ["<p>Dear {{address2}},</p>", "{{address2}}"]])
    await refused(`plain, ${JSON.stringify(b)}`, (await make("plain", "", { save: { body: b } })).body.id, PLAIN(f));
  // Every field the plain send fills goes, filled, in the subject and the body. The send and the check read one list.
  const SENDS = /{{[a-z_]+}}/g, all = require("../../server/mail/emailCompose").PLAIN_FIELDS, src = require("fs").readFileSync(require("path").join(__dirname, "../../server/boot/helpers-4.js"), "utf8");
  ok("§9 the plain send fills from that list and from nowhere else", all.includes("last_name") && !(src.slice(src.indexOf("async function legacyCampaignBody"), src.indexOf("async function runCampaignSend")).match(SENDS) || []).length);
  const every = all.map(f => `{{${f}}}`).join(" / "), at = captured.length, id = (await make("plain", every, { subject: every })).body.id, sentAll = await api("POST", `/campaigns/${id}/send`, tok, {});
  if (sentAll.status === 200) await over(id);
  const mail = captured.slice(at);
  ok("§9 plain: every field the send fills is let through and filled", sentAll.status === 200 && mail.length === 2 && mail.every(m => !/[{}]/.test(m.subject + U().wordsOfHtml(m.html))), [sentAll.status, sentAll.body, mail.map(m => m.subject)]);
  for (const g of ["Dear {{name}},", "Hi {{full_name}},", "Dear {{ donor_name }},", "Good morning {{Name}},"]) {
    const from = captured.length, c = (await make("plain", g, { subject: g })).body.id, r = await api("POST", `/campaigns/${c}/send`, tok, {});
    if (r.status === 200) await over(c);
    const got = captured.slice(from);
    ok(`§9 plain: "${g}" goes, filled`, r.status === 200 && got.length === 2 && got.every(m => !/[{}]/.test(m.subject + U().wordsOfHtml(m.html))), [r.status, r.body, got.map(m => m.subject)]);
  }
  await refused("plain, {{name}} away from a greeting, which nothing fills", (await make("plain", "{{name}} gave.")).body.id, PLAIN("{{name}}"));
  await refused("plain, {{ first_name }} with spaces, which that send doesn't fill", (await make("plain", "Dear {{ first_name }},")).body.id, `{{ first_name }} ${WOULD}`);
  ok("§9 a field Steward doesn't have can't be scheduled either", (await make("blocks", "Dear {{address2}},", { save: { scheduledAt: LATER(), status: "scheduled" } })).status === 400);

  console.log("\n§9 …and it can't be scheduled or approved");
  const sch = { scheduledAt: LATER(), status: "scheduled" };
  for (const kind of ["blocks", "plain"]) {
    const no = await make(kind, "Dear {first name},", { save: sch }), left = await q(`SELECT id FROM campaigns WHERE org_id=$1 AND status='scheduled'`, [org]);
    ok(`§9 ${kind}: a new one can't be scheduled`, no.status === 400 && no.body.message.includes(`{first name} ${WOULD}`) && !left.length, [no.status, no.body]);
    const d = (await make(kind, "Dear {first name},")).body, words = { name: d.name, subject: d.subject, body: d.body, segment: seg, ...(kind === "blocks" ? { emailBlocks: d.email_blocks } : {}) };
    const put = await api("PUT", `/campaigns/${d.id}`, tok, { ...words, ...sch });
    ok(`§9 ${kind}: a draft can't be scheduled`, put.status === 400 && put.body.message.includes(`{first name} ${WOULD}`) && (await row(d.id)).status === "draft", [put.status, put.body]);
    const keep = await api("PUT", `/campaigns/${d.id}`, tok, { ...words, status: "draft" });
    ok(`§9 ${kind}: it can still be saved as a draft`, keep.status === 200, [keep.status, keep.body]);
    const ask = await api("POST", `/campaigns/${d.id}/request-approval`, tok, {});
    ok(`§9 ${kind}: nor sent for approval`, ask.status === 400 && ask.body.message.includes(`{first name} ${WOULD}`), [ask.status, ask.body]);
    const good = (await make(kind, "Dear {{first_name}},", { save: sch }));
    ok(`§9 ${kind}: spelled as the list shows it, it schedules`, good.status === 201 && good.body.status === "scheduled", [good.status, good.body]);
    await q(`UPDATE campaigns SET status='draft' WHERE id=$1`, [good.body.id]);
  }

  console.log("\n§9 one scheduled before this shipped");
  // A template whose words changed since: a scheduled email doesn't take a field nobody filled from it.
  const tpl = "tpl_s9", taken = (await make("blocks", "Dear {{first_name}},")).body.id;
  await q(`INSERT INTO email_templates (id,org_id,name,subject,blocks,created_by,created_by_name) VALUES ($1,$2,'s9','Hello',$3::jsonb,'system:test','test')`, [tpl, org, JSON.stringify(block("Dear {first name},"))]);
  await q(`UPDATE campaigns SET template_id=$2, status='scheduled', scheduled_at=$3 WHERE id=$1`, [taken, tpl, LATER()]);
  const take = await api("POST", `/campaigns/${taken}/take-template`, tok, {}), still = await row(taken);
  ok("§9 a scheduled one doesn't take {first name} from its template, and stays as it was", take.status === 400 && (take.body.sentence || "").includes(`{first name} ${WOULD}`) && still.status === "scheduled" && !JSON.stringify(still.email_blocks).includes("{first name}"), [take.status, take.body]);
  await q(`UPDATE campaigns SET status='draft' WHERE id=$1`, [taken]);
  const waiting = {};
  for (const [what, kind, w] of [["blocks", "blocks", "Dear {first name},"], ["plain", "plain", "Dear {first name},"], ["the right spelling", "blocks", "Dear {{first_name}},"]]) {
    waiting[what] = (await make(kind, w)).body.id;
    await q(`UPDATE campaigns SET status='scheduled', scheduled_at=$2 WHERE id=$1`, [waiting[what], PAST]);
  }
  const before = captured.length;
  await tick();
  for (let i = 0; i < 300 && (await row(waiting["the right spelling"])).status !== "sent"; i++) await new Promise(r => setTimeout(r, 100));   // FIX-201: the worker sends it, just after
  for (const what of ["blocks", "plain"]) {
    const id = waiting[what], open = (await api("GET", `/campaigns/${id}`, tok)).body;
    ok(`§9 ${what}: it is a draft again, and nobody has a row`, open.status === "draft" && !open.recipients.length, [open.status, open.recipients]);
    ok(`§9 ${what}: opening it says why`, open.missedTime === `This didn't go out at its time. {first name} ${WOULD}`, open.missedTime);
    const [task] = await q(`SELECT title, notes, assigned_to FROM tasks WHERE org_id=$1 AND title LIKE $2`, [org, `%"${open.name}"%`]);
    ok(`§9 ${what}: an admin has a task that says why`, !!task && !!task.assigned_to && task.notes.includes(`{first name} ${WOULD}`), task);
    ok(`§9 ${what}: its row in the list says why`, ((await api("GET", "/campaigns", tok)).body.find(c => c.id === id) || {}).missedTime === open.missedTime);
    const fixed = await api("PUT", `/campaigns/${id}`, tok, { name: open.name, subject: open.subject, segment: seg, status: "draft", scheduledAt: open.scheduled_at, body: "<p>Dear {{first_name}},</p>", ...(what === "blocks" ? { emailBlocks: block("Dear {{first_name}},") } : {}) });
    ok(`§9 ${what}: once the words are right, the save says nothing is wrong`, fixed.status === 200 && !fixed.body.missedTime, [fixed.status, fixed.body.missedTime]);
  }
  // Undo of "Ask an admin to approve" doesn't schedule one that can't go.
  await q(`UPDATE campaigns SET status='awaiting_approval', scheduled_at=$2, email_blocks=$3::jsonb WHERE id=$1`, [waiting.blocks, LATER(), JSON.stringify(block("Dear {first name},"))]);
  const undo = await api("POST", `/campaigns/${waiting.blocks}/withdraw-approval`, tok, { status: "scheduled" });
  ok("§9 taking back a request leaves it a draft, and says why", undo.body.status === "draft" && undo.body.sentence.includes(`{first name} ${WOULD}`) && (await row(waiting.blocks)).status === "draft", undo.body);
  // One that went before this shipped still opens as it went.
  await q(`UPDATE campaigns SET email_blocks=$2::jsonb WHERE id=$1`, [waiting["the right spelling"], JSON.stringify(block("Dear {first name},"))]);
  const went = (await api("GET", `/campaigns/${waiting["the right spelling"]}/as-sent`, tok)).body;
  ok("§9 one that already went with {first name} opens as it went, never blank", !!went.example && went.example.body.includes("Dear {first name},"), went.example && went.example.body.length);
  ok("§9 the one spelled right went at its time, and only that one", (await row(waiting["the right spelling"])).status === "sent" && captured.length === before + 2 && captured.slice(before).every(m => !/\{first/.test(m.html)), captured.slice(before).map(m => [m.to, m.subject]));
  const fresh = (await make("blocks", "Dear {first name},")).body;
  ok("§9 a draft that had no time says nothing about one", !(await api("GET", `/campaigns/${fresh.id}`, tok)).body.missedTime);

  console.log("\n§9 the right spelling arrives with the name");
  for (const kind of ["blocks", "plain"]) {
    const d = (await make(kind, "Dear {{first_name}},", { subject: "For {{first_name}}" })).body, at = captured.length;
    const r = await api("POST", `/campaigns/${d.id}/send`, tok, {}); await over(d.id);
    const got = captured.slice(at).find(m => m.to.includes(giver.email));
    ok(`§9 ${kind}: it goes, greeting them by name`, r.status === 200 && !!got && got.subject === `For ${giver.first}` && got.html.includes(`Dear ${giver.first},`), { b: r.body, s: got && got.subject });
  }

  console.log("\n§9 a sequence");
  const tracked = (subject, body) => ({ name: `s9 seq ${++n}`, trigger: "first_gift", tracks: [{ key: "everyone", label: "Everyone else", rule: "everyone_else", value: "" }], steps: [{ trackKey: "everyone", dayOffset: 0, subject, body, sendEvenAfterGift: true }] });
  for (const [s, b, f] of [["Welcome", "Dear {first name},", "{first name}"], ["Hi {First Name}", "Welcome.", "{First Name}"], ["Welcome", "Dear <<First Name>>,", "<<First Name>>"], ["Welcome", "<p>Dear {{fir<b>st</b>}},</p>", "{{first}}"]]) {
    const r = await api("POST", "/sequences/tracked", tok, tracked(s, b));
    ok(`§9 a step with ${f} isn't saved`, r.status === 400 && (r.body.problems || []).includes(`“${f}” ${WOULD} Choose the field from the list instead.`), [r.status, r.body]);
  }
  const fine = await api("POST", "/sequences/tracked", tok, tracked("Hi {{first}}", "Dear {{first}},"));
  ok("§9 a step with {{first}}, as the list has it, is saved", fine.status === 201, [fine.status, fine.body]);
  await q(`UPDATE sequence_steps SET subject='Hi {first name}' WHERE sequence_id=$1`, [fine.body.id]);
  const pv = await api("GET", `/sequences/tracked/${fine.body.id}/turn-on-preview`, tok), on = await api("POST", `/sequences/tracked/${fine.body.id}/turn-on`, tok, {});
  const CANT = `Step 1 has {first name} in it, which would reach people as it is written. Choose the field from the list instead, then turn it on.`;
  ok("§9 one saved before can't be turned on, and says which step", pv.body.canTurnOn === false && pv.body.blockedReason === CANT && on.status === 409 && on.body.message === CANT
    && (await q(`SELECT status FROM sequences WHERE id=$1`, [fine.body.id]))[0].status === "draft", [pv.body, on.status, on.body]);
  // The older list: saved Paused with the reason, and refused at Resume.
  const old = await api("POST", "/sequences", tok, { name: `s9 old ${++n}`, trigger: "manual", steps: [{ delayDays: 0, subject: "Hi", body: "Dear {first name}," }] });
  const resume = await api("PATCH", `/sequences/${old.body.id}/status`, tok, { status: "active" }), save = await api("PUT", `/sequences/${old.body.id}`, tok, { name: "s9 old", trigger: "manual", status: "active", steps: [{ delayDays: 0, subject: "Hi {first name}", body: "Dear friend," }] });
  const listed = (await api("GET", "/sequences", tok)).body.find(s => s.id === old.body.id);
  ok("§9 the older sequences: saved Paused, and can't be turned on", old.body.status === "paused" && old.body.notActive === CANT && resume.status === 409 && resume.body.error === CANT && save.status === 409 && listed.not_ready === CANT, [old.body, resume.body, save.body, listed.not_ready]);
}
module.exports = { pure, server };
