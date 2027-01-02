// tests/fix135-admin-yes.test.js · FIX-135. A CAMPAIGN GOES OUT ONLY WHEN AN ADMIN SENT IT, SCHEDULED IT
// OR APPROVED IT, AND ANY LATER CHANGE BY SOMEONE ELSE WAITS FOR AN ADMIN AGAIN.
// touches INV-1 and INV-2; changes no sentence in docs/INVARIANTS.md
//
// Boots server.js in-process with a local mail sink (nothing leaves). Made-up people. Every row runs the
// scheduled send and counts the emails that arrive.
//   §1 staff can't schedule: a new one with a time, a draft saved as scheduled, an approved one given a time
//   §2 a yes covers the words, the people and the time, approved or scheduled, and a template's words too
//   §3 no change, a new name, the same people in another order: it keeps its yes and goes, once
//   §4 while it waits it holds staff's words, people and time, and after Approve goes to exactly those
//   §5 an admin schedules, edits, approves and unschedules with nothing in the way
//   §6 a person who is an admin elsewhere and staff here is staff here, the other way round too; support is an admin
//   §7 Ask an admin to approve never leaves one scheduled, and works after a save that already sent it back
//   §8 two saves at once can't put back a yes
//   §9 back from the trash before and after its time
//   §11 the scheduled send takes each campaign as it is at its own turn
//   §12 /removals: a scheduled or waiting campaign goes out and comes back only for an admin here
//   §13 a rename from Fundraising   §14 an odd list of people is a change
//   §15 a report's old mailing draft (FIX-154), scheduled while the screens said nobody gets it, goes back to a draft
//   §16 FIX-134: an admin's Schedule on one that waits schedules it, staff's doesn't, and a test of it leaves it waiting
//   §17 FIX-222: a time is read on the clock the screen was showing, one that doesn't exist is refused, and an untouched one stays
//   §18 to §24 FIX-181: a yes covers the people its group had then (tests/lib/fix181Checks.js)
//   §26 to §29 FIX-134: every admin's bell has one that waits, and a yes covers what was on screen (tests/lib/fix134Checks.js)
//   §30 to §32 FIX-322: approval is a setting, off until an admin turns it on, and Send can turn Campaign emails on
//       (tests/lib/fix322Checks.js). Every other check here is an organization that has it on.
//   §10 one place says "scheduled", and the read-only list finds the ones from before
//
// HOW IT GOES RED: on main §1, §2, §6 and §9 mail people nobody said yes to. Planted: statusFor's "create"
// scheduling whoever asks (§1, §7), and changed() not reading the segment (§2). §16: a save of a waiting one that an admin
// asks to schedule stays waiting (main before FIX-134), and the same line letting staff through it.
"use strict";

const http = require("http");
const path = require("path");
const fs = require("fs");

const PORT = Number(process.env.MATRIX_PORT || 5698), run = require("crypto").randomBytes(4).toString("hex");
const SINK = Number(process.env.SINK_PORT || 5617);
process.env.PORT = String(PORT);
process.env.BASE = `http://localhost:${PORT}`;
// A database of its own, set before helpers reads it. The scheduled send works for every organization in the database it is on, so
// another suite's email, left to be asked for again, came out here and was counted as this suite's (PR 1267, Jan 2).
const SHARED = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest", OWN_DB = `steward_f135_${run}`;
const server = async sql => { const c = new (require("pg").Client)({ connectionString: SHARED, ssl: false }); await c.connect(); try { await c.query(sql); } finally { await c.end(); } };
if (/localhost|127\.0\.0\.1/.test(SHARED)) process.env.DB_SSL = "disable";
process.env.DATABASE_URL = SHARED.replace(/\/[^/?]+(\?|$)/, `/${OWN_DB}$1`);
process.env.DISABLE_BACKGROUND_TICKS = "1";
const { testNow } = require("./clock");
process.env.DISABLE_RATE_LIMIT = "1";
process.env.SESSION_CACHE_TTL_MS = "0";
process.env.TEST_MODE = "1";
process.env.JWT_SECRET = process.env.JWT_SECRET || "local-test-secret";
process.env.RESEND_API_KEY = "re_dummy_local";
process.env.RESEND_BASE_URL = `http://localhost:${SINK}`;
process.env.DEMO_SMTP_FROM = process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev";
process.env.STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || "sk_test_dummy";
process.env.STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
process.env.STEWARD_CREDENTIAL_KEY = process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789";

const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { ok, summary, login, api, q, closeDb, mailTypesOn } = require("./helpers");
const ROOT = path.join(__dirname, "..");
const sys = "'system:test','test'";
const PW = "loadtest1234";

const MAIL = []; let onMail = null;   // onMail runs before the sink answers, so while a send is in the middle
const sink = http.createServer((req, res) => {
  let b = ""; req.on("data", d => { b += d; });
  req.on("end", async () => { let j = {}; try { j = JSON.parse(b); } catch { /* not json */ } MAIL.push({ to: [].concat(j.to || []).join(",").toLowerCase(), subject: j.subject || "" });
    if (onMail) await onMail(j.subject);
    res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ id: "re_sink_" + MAIL.length })); });
});
const wait = ms => new Promise(r => setTimeout(r, ms));

const words = (...t) => ({ type: "richtext", blocks: t.map(text => ({ type: "p", text })) });
const frame = (...b) => [{ type: "header" }, ...b, { type: "signature", name: "Wren Halloway", title: "Director" }, { type: "footer" }];
const NEWS = frame(words("Hello {{first_name}},", "The garden opens in April."));
const HOLE = frame(words("Hello {{first_name}},", "[your news here]"));

(async () => {
  console.log("fix135-admin-yes (FIX-135)");
  await new Promise(r => sink.listen(SINK, r));
  await server(`CREATE DATABASE ${OWN_DB}`);
  require("../server.js");
  await require("./helpers").untilReady();
  const jobs = require("../routes/jobs");

  const ORG = `org_fix135_${run}`, HOME = `org_fix135h_${run}`;
  for (const [id, name] of [[ORG, "Fix One Three Five Arts"], [HOME, "Fix One Three Five Home"]])
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,emails_enabled,onboarded_at,receipt_address,legal_name,ein,org_kind)
             VALUES ($1,$2,$1,1,'active','team','America/New_York',NOW(),true,NOW(),'12 Quay Street, Saltmarsh, ME 04101','Saltmarsh Arts Inc','12-3456781','fixture')`, [id, name]);
  await q(`UPDATE orgs SET campaign_approval_first=true WHERE id=ANY($1::text[])`, [[ORG, HOME]]);   // FIX-322: an admin approves first
  const mail = who => `${who}-${run}@fix135.invalid`;
  const user = async (who, role, org = ORG) => { await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,$5,$6)`, [who + run, org, mail(who), bcrypt.hashSync(PW, 4), who, role]); return login(mail(who), PW); };
  const admin = await user("wren", "admin"), staff = await user("nat", "staff"), member = await user("priya", "member");
  // An admin at home who is staff here, and the other way round: the same token, in this org.
  const visiting = async (who, homeRole, roleHere) => { const t = await user(who, homeRole, HOME);
    await q(`INSERT INTO org_memberships (id,user_id,org_id,role,created_by,created_by_name) VALUES ($1,$2,$3,$4,${sys})`, ["mb" + who + run, who + run, ORG, roleHere]);
    const { exp, iat, ...p } = jwt.decode(t); return jwt.sign({ ...p, orgId: ORG }, process.env.JWT_SECRET, { expiresIn: "1h" }); };
  const staffHere = await visiting("tova", "admin", "staff"), adminHere = await visiting("umi", "staff", "admin");
  await q(`UPDATE users SET is_super_admin=true WHERE id=$1`, ["umi" + run]);
  await q(`INSERT INTO support_sessions (id,org_id,user_id,support_name,created_by,created_by_name,expires_at,write_enabled_at) VALUES ($1,$2,$3,'Steward support',$3,'test',NOW()+INTERVAL '1 hour',NOW())`, ["sup" + run, ORG, "umi" + run]);
  const support = require("../server/auth/auth").signSupportToken({ userId: "umi" + run, orgId: ORG, email: mail("umi"), role: "admin", isSuperAdmin: true, supportSid: "sup" + run });

  const D = id => `d_f135_${run}_${id}`;
  for (const [id, name] of [["ada", "Ada Okafor"], ["bo", "Bo Reed"], ["cy", "Cy Dunn"]])
    await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,total_giving,gift_count,created_at,created_by,created_by_name)
             VALUES ($1,$2,$3,$4,'active','["donor"]'::jsonb,100,1,NOW(),${sys})`, [D(id), ORG, name, mail(id)]);
  await mailTypesOn(ORG, "everyone");
  const to = (...ids) => ({ mode: "manual", donorIds: ids.map(D) });
  const ONE = to("ada"), ALL = to("ada", "bo", "cy");
  const inHours = h => new Date(testNow() + h * 36e5).toISOString().slice(0, 16) + "Z";
  const T = inHours(24), T2 = inHours(30);

  const mk = (name, x = {}) => ({ name, subject: name, body: "", segment: ONE, emailBlocks: NEWS, ...x });
  const post = async (tok, body) => (await api("POST", "/campaigns", tok, body)).body;
  const put = async (tok, id, body) => (await api("PUT", `/campaigns/${id}`, tok, body)).body;
  const act = (tok, id, what, body = {}) => api("POST", `/campaigns/${id}/${what}`, tok, body);
  const row = async id => (await q(`SELECT * FROM campaigns WHERE id=$1`, [id]))[0];
  const approved = async (name, x = {}) => { const c = await post(staff, mk(name, x)); await act(staff, c.id, "request-approval"); await act(admin, c.id, "approve"); return c; };
  // Its time comes: the scheduled send runs, and these are the people it mailed.
  const due = async id => {
    const from = MAIL.length, was = await row(id);
    await q(`UPDATE campaigns SET scheduled_at=NOW() - INTERVAL '1 minute' WHERE id=$1 AND scheduled_at IS NOT NULL`, [id]);
    await jobs.processScheduledCampaigns();
    if (was.status === "scheduled") for (let i = 0; i < 80 && !["sent", "failed"].includes((await row(id)).status); i++) await wait(50);
    await jobs.processScheduledCampaigns();   // and the next tick sends nothing twice
    await wait(60);
    const got = MAIL.slice(from);
    return { status: was.status, yes: !!was.approved_at, time: !!was.scheduled_at, who: got.map(m => m.to.split("-")[0]).sort().join(","), subject: got[0] && got[0].subject, n: got.length };
  };
  const waits = async (label, id) => { const r = await due(id); ok(`${label}: it waits, with its time, and nobody is mailed`, r.status === "awaiting_approval" && !r.yes && r.time && r.n === 0, r); };
  const goes = async (label, id, who, subject) => { const r = await due(id); ok(`${label}: it goes, once`, r.status === "scheduled" && r.who === who && (!subject || r.subject === subject), r); };

  // ── §1 ─────────────────────────────────────────────────────────────────────
  console.log("\n§1 only an admin schedules");
  for (const [who, tok] of [["staff", staff], ["member", member]]) {
    const s = await post(tok, mk(`s-${who}`));
    ok(`§1 ${who} can't press Send`, (await act(tok, s.id, "send")).status === 403);
    for (const status of [undefined, "scheduled", "draft"]) {
      const c = await post(tok, mk(`new-${who}-${status}`, { scheduledAt: T, status }));
      const r = await due(c.id);
      ok(`§1 a new one with a time, by ${who}, status ${status || "not said"}: a draft that keeps its time, nobody mailed`, r.status === "draft" && r.time && r.n === 0, r);
    }
    const d = await post(tok, mk(`draft-${who}`));
    await put(tok, d.id, mk(`draft-${who}`, { status: "scheduled", scheduledAt: T }));
    await waits(`§1 a draft ${who} saves as scheduled`, d.id);
  }
  const noTime = await approved("approved, no time");
  ok("§1 (an approved one with no time is a draft with a yes)", (await row(noTime.id)).status === "draft" && !!(await row(noTime.id)).approved_at);
  await put(staff, noTime.id, mk("approved, no time", { status: "scheduled", scheduledAt: T }));
  await waits("§1 staff pick a time for one approved without one", noTime.id);

  // ── §2 ─────────────────────────────────────────────────────────────────────
  console.log("\n§2 a yes covers the words, the people and the time");
  const CHANGES = {
    subject: { subject: "Other words" }, "the words": { emailBlocks: frame(words("Hello {{first_name}},", "The garden opens in May.")) }, "the preview line": { preheader: "Come and see" },
    "the people": { segment: ALL }, "everyone instead": { segment: { mode: "all" } }, "the people who never gave": { segment: { ...ONE, includeNeverGiven: true } }, "the ask answer": { segment: { ...ONE, asks: { says: "no", found: [] } } },
    "the time": { scheduledAt: T2 }, "back to plain words": { emailBlocks: null, body: "<p>Plain</p>" },
  };
  for (const how of ["scheduled by an admin", "approved"]) for (const [what, x] of Object.entries(CHANGES)) for (const status of ["scheduled", "draft"]) {
    if (status === "draft" && !["the words", "the people"].includes(what)) continue;   // Save draft and an API save take the one path
    const name = `${how}, ${what}, ${status}`;
    const c = how === "approved" ? await approved(name, { scheduledAt: T }) : await post(admin, mk(name, { scheduledAt: T }));
    const before = (await row(c.id)).status;
    await put(staff, c.id, mk(name, { status, scheduledAt: T, ...x }));
    ok(`§2 (${name} was scheduled)`, before === "scheduled", before);
    await waits(`§2 ${how}, staff change ${what} (${status === "draft" ? "Save draft" : "saved as scheduled"})`, c.id);
  }
  const cleared = await approved("time cleared", { scheduledAt: T });
  await put(staff, cleared.id, mk("time cleared", { status: "draft" }));
  ok("§2 staff take the time off an approved one: it waits", (await row(cleared.id)).status === "awaiting_approval" && !(await row(cleared.id)).approved_at);
  const t = await api("POST", "/email-templates", admin, { starterKey: "event_invitation" }), tpl = (t.body.template || t.body).id;
  for (const [who, tok, want] of [["staff", staff, "awaiting_approval"], ["an admin", admin, "scheduled"]]) {
    const c = await post(admin, mk(`template ${who}`, { scheduledAt: T }));
    await q(`UPDATE campaigns SET template_id=$2 WHERE id=$1`, [c.id, tpl]);
    const r = await act(tok, c.id, "take-template"), again = await act(tok, c.id, "take-template");
    ok(`§2 ${who} take the template's words into a scheduled one: ${want}`, r.body.changed === true && r.body.campaign.status === want && again.body.changed === false && again.body.campaign.status === want, [r.body.changed, r.body.campaign && r.body.campaign.status, again.body.changed]);
    await q(`UPDATE campaigns SET status='draft' WHERE id=$1`, [c.id]);
  }

  // ── §3 ─────────────────────────────────────────────────────────────────────
  console.log("\n§3 nothing donors see changed");
  const flip = o => Object.fromEntries(Object.entries(o).reverse());
  const SAMES = {
    "nothing": {}, "only the name": { name: "Another name" },
    "the same people, keys and order turned round, with the group's name": { segment: { audienceName: "Friends", donorIds: [D("bo"), D("ada")], mode: "manual" }, emailBlocks: NEWS.map(flip) },
    "the plain copy of the same blocks": { body: "<p>Hello</p>" }, "seconds on the time": { scheduledAt: T.replace("Z", ":30Z") },
  };
  for (const how of ["scheduled by an admin", "approved"]) for (const [what, x] of Object.entries(SAMES)) for (const status of ["scheduled", "draft"]) {
    const name = `same ${how} ${what} ${status}`, base = { segment: to("ada", "bo"), scheduledAt: T };
    const c = how === "approved" ? await approved(name, base) : await post(admin, mk(name, base));
    await put(staff, c.id, mk(name, { ...base, status, ...x }));
    ok(`§3 (${how}, ${what}, ${status}: the approval on it is as it was)`, !!(await row(c.id)).approved_at === (how === "approved"));
    await goes(`§3 ${how}, staff save ${what} (${status})`, c.id, "ada,bo", name);
  }
  // A campaign started from a template holds the template's own shape until its first save tidies it (the walk found it).
  const made = (await api("POST", "/campaigns/from-template", admin, { templateId: tpl, name: "From a template", segment: ONE })).body;
  await q(`UPDATE campaigns SET email_blocks=$2::jsonb WHERE id=$1`, [made.id, JSON.stringify(NEWS.map(b => (b.type === "signature" ? { ...b, unsigned: true } : b)))]);
  await put(admin, made.id, { name: made.name, subject: "Come", body: "", segment: ONE, status: "scheduled", scheduledAt: T });
  await put(staff, made.id, { name: made.name, subject: "Come", body: "<p>x</p>", segment: ONE, status: "draft", scheduledAt: T, emailBlocks: NEWS });
  await goes("§3 one from a template, opened and saved by staff", made.id, "ada", "Come");
  const made2 = (await api("POST", "/campaigns/from-template", admin, { templateId: tpl, name: "From a template too", segment: ONE })).body;
  await q(`UPDATE campaigns SET email_blocks=$2::jsonb WHERE id=$1`, [made2.id, JSON.stringify(NEWS.map(b => (b.type === "signature" ? { ...b, unsigned: true } : b)))]);
  await put(admin, made2.id, { name: made2.name, subject: "Come", body: "", segment: ONE, status: "scheduled", scheduledAt: T });
  await put(staff, made2.id, { name: made2.name, subject: "Come", body: "<p>x</p>", segment: ONE, status: "draft", scheduledAt: T, emailBlocks: frame(words("Hello {{first_name}},", "The garden opens in May.")) });
  await waits("§3 one from a template, its words changed by staff", made2.id);
  const named = await post(admin, mk("The spring drive", { scheduledAt: T, emailBlocks: frame(words("Hello {{first_name}},", "News of {{campaign}}.")) }));
  await put(staff, named.id, mk("Another drive", { subject: "The spring drive", scheduledAt: T, status: "scheduled", emailBlocks: frame(words("Hello {{first_name}},", "News of {{campaign}}.")) }));
  await waits("§3 but where the email says the campaign's name, a new name is new words", named.id);

  // ── §4 ─────────────────────────────────────────────────────────────────────
  console.log("\n§4 nothing is thrown away");
  const kept = await post(admin, mk("first words", { scheduledAt: T }));
  await put(staff, kept.id, mk("staff words", { segment: to("bo", "cy"), scheduledAt: T2, status: "scheduled" }));
  const k = await row(kept.id);
  ok("§4 while it waits it has staff's words, people and time", k.status === "awaiting_approval" && k.subject === "staff words" && JSON.stringify(JSON.parse(k.segment).donorIds) === JSON.stringify([D("bo"), D("cy")]) && k.scheduled_at.toISOString().slice(0, 16) + "Z" === T2, k);
  await put(staff, kept.id, mk("staff words", { segment: to("bo", "cy"), scheduledAt: T2, status: "draft" }));
  ok("§4 and staff can't approve it, or save it back to scheduled", (await act(staff, kept.id, "approve")).status === 403 && (await row(kept.id)).status === "awaiting_approval");
  ok("§4 an admin approves", (await act(admin, kept.id, "approve")).body.status === "scheduled");
  await goes("§4 after Approve, exactly those", kept.id, "bo,cy", "staff words");

  // ── §5 ─────────────────────────────────────────────────────────────────────
  console.log("\n§5 an admin has nothing in the way");
  const a1 = await post(admin, mk("admin new", { scheduledAt: T }));
  await goes("§5 a new one with a time", a1.id, "ada", "admin new");
  const a2 = await post(admin, mk("admin draft", { scheduledAt: T, status: "draft" }));
  ok("§5 a new one saved as a draft is a draft, with its time", (await row(a2.id)).status === "draft" && !!(await row(a2.id)).scheduled_at);
  await put(admin, a2.id, mk("admin draft", { scheduledAt: T, status: "scheduled" }));
  await put(admin, a2.id, mk("admin edit", { scheduledAt: T, status: "scheduled", segment: ALL }));
  await goes("§5 scheduled, then edited", a2.id, "ada,bo,cy", "admin edit");
  const a3 = await approved("admin edits approved", { scheduledAt: T });
  await put(admin, a3.id, mk("admin edits approved too", { scheduledAt: T, status: "scheduled" }));
  await goes("§5 an approved one an admin edits", a3.id, "ada", "admin edits approved too");
  const a4 = await post(admin, mk("off", { scheduledAt: T }));
  await put(admin, a4.id, mk("off", { scheduledAt: T, status: "draft" }));
  const off = await due(a4.id);
  ok("§5 saved as a draft it comes off the schedule and keeps its time", off.status === "draft" && off.time && off.n === 0, off);

  // ── §6 ─────────────────────────────────────────────────────────────────────
  console.log("\n§6 an admin here");
  const h1 = await approved("home admin", { scheduledAt: T });
  ok("§6 an admin at home and staff here can't press Send", (await act(staffHere, h1.id, "send")).status === 403);
  await put(staffHere, h1.id, mk("home admin CHANGED", { scheduledAt: T, status: "scheduled" }));
  await waits("§6 and their change waits", h1.id);
  await act(admin, h1.id, "unapprove");
  await act(staffHere, h1.id, "withdraw-approval", { status: "scheduled" });
  ok("§6 and withdrawing puts it back to a draft, never scheduled", (await row(h1.id)).status === "draft", (await row(h1.id)).status);
  ok("§6 their new one is a draft", (await post(staffHere, mk("theirs", { scheduledAt: T }))).status === "draft");
  for (const [who, tok] of [["staff at home and an admin here", adminHere], ["a support session with changes allowed", support]]) {
    const c = await post(admin, mk(`by ${who}`, { scheduledAt: T }));
    const r = await put(tok, c.id, mk(`by ${who}, changed`, { scheduledAt: T, status: "scheduled" }));
    ok(`§6 ${who}: an edit needs nobody's yes`, r.status === "scheduled", r);
    await goes(`§6 ${who}`, c.id, "ada", `by ${who}, changed`);
  }

  // ── §7 ─────────────────────────────────────────────────────────────────────
  console.log("\n§7 Ask an admin to approve");
  const u = await post(staff, mk("unfinished", { status: "draft", scheduledAt: T, emailBlocks: HOLE })), refused = await act(staff, u.id, "request-approval");
  const un = await due(u.id);
  ok("§7 refused for an unfinished line, it stays a draft with its time", refused.status === 400 && un.status === "draft" && un.time && un.n === 0, { said: refused.status, un });
  const g = await approved("ask again", { scheduledAt: T });
  await put(staff, g.id, mk("ask again, changed", { status: "draft", scheduledAt: T }));
  const asked = await act(staff, g.id, "request-approval");
  ok("§7 on a scheduled one with a change, the ask is taken", asked.status === 200 && asked.body.status === "awaiting_approval", asked.body);
  await waits("§7 and", g.id);

  // ── §8 ─────────────────────────────────────────────────────────────────────
  console.log("\n§8 two saves at once");
  let slipped = 0;
  for (let i = 0; i < 12; i++) {
    const c = await post(admin, mk("race" + i, { scheduledAt: T }));
    await Promise.all([put(staff, c.id, mk("race" + i, { scheduledAt: T, status: "scheduled", segment: ALL })), put(member, c.id, mk("race" + i, { scheduledAt: T, status: "scheduled" }))]);
    const r = await row(c.id);
    if (r.status === "scheduled" && r.segment.includes(D("bo"))) slipped++;
    if (r.status === "scheduled") await q(`UPDATE campaigns SET status='draft' WHERE id=$1`, [c.id]);
  }
  ok("§8 a save that changed nothing never puts back a yes another save took away", slipped === 0, slipped);

  // ── §9 ─────────────────────────────────────────────────────────────────────
  console.log("\n§9 back from the trash");
  const back = async (name, sql, approve) => { const c = approve ? await approved(name, { scheduledAt: T }) : await post(admin, mk(name, { scheduledAt: T })); const d = await api("DELETE", `/campaigns/${c.id}`, admin);
    if (sql) await q(`UPDATE deleted_records SET row_data = jsonb_set(row_data, '{scheduled_at}', to_jsonb(NOW() - INTERVAL '3 days')) WHERE id=$1`, [d.body.undoId]);
    return { id: c.id, r: await api("POST", `/deleted-records/${d.body.undoId}/restore`, admin, {}) }; };
  for (const approve of [false, true]) {
    const late = await back(`late ${approve}`, true, approve), l = await due(late.id);
    ok(`§9 after its time (${approve ? "approved" : "scheduled"}): a draft, it says so, and nobody is mailed`, late.r.body.sentence === "Its send time has passed, so it came back as a draft." && late.r.body.record.status === "draft" && l.status === "draft" && l.n === 0, { l, body: late.r.body });
  }
  const early = await back("early", false, false);
  ok("§9 before its time it says nothing", early.r.status === 200 && early.r.body.sentence === undefined && early.r.body.record.status === "scheduled", early.r.body);
  await goes("§9 before its time, as it was", early.id, "ada", "early");

  // ── §11 ────────────────────────────────────────────────────────────────────
  console.log("\n§11 the scheduled send takes each one as it is at its own turn");
  const five = [];
  for (const n of ["q0", "q1", "q2", "q3", "q4"]) { const c = await post(admin, mk(`${n} OLD`, { scheduledAt: T })); five.push(c); await q(`UPDATE campaigns SET scheduled_at=NOW() - INTERVAL '1 minute' WHERE id=$1`, [c.id]); }
  const was0 = MAIL.length; let first = null; const hold = {};
  // FIX-201: the run only takes each one and leaves the mailing to the worker, so the change is made between two of its turns.
  const CP = require("../server/outreach/campaignPeople"), turn = CP.oneMoment;
  const between = async () => {   // after the first is taken: moved by an admin, new words by an admin, changed by staff, new words with a hole
    const [took] = await q(`SELECT subject FROM campaigns WHERE id = ANY($1) AND status <> 'scheduled'`, [five.map(c => c.id)]);
    if (first || !took) return; first = took.subject;
    const [mv, wd, st, hl] = five.filter(c => c.subject !== first); Object.assign(hold, { mv, wd, st, hl });
    await put(admin, mv.id, mk("moved NEW", { scheduledAt: T, status: "scheduled" }));
    await put(admin, wd.id, mk("words NEW", { scheduledAt: T, status: "scheduled" })); await q(`UPDATE campaigns SET scheduled_at=NOW() - INTERVAL '1 minute' WHERE id=$1`, [wd.id]);
    await put(staff, st.id, mk("staff NEW", { scheduledAt: T, status: "scheduled" })); await q(`UPDATE campaigns SET scheduled_at=NOW() - INTERVAL '1 minute' WHERE id=$1`, [st.id]);
    await q(`UPDATE campaigns SET email_blocks=$2::jsonb WHERE id=$1`, [hl.id, JSON.stringify(HOLE)]);
  };
  CP.oneMoment = async fn => { const r = await turn(fn); await between(); return r; };
  try { await jobs.processScheduledCampaigns(); } finally { CP.oneMoment = turn; }
  for (let i = 0; i < 200 && (await q(`SELECT 1 FROM campaigns WHERE id = ANY($1) AND status = 'sending'`, [five.map(c => c.id)])).length; i++) await wait(50);
  const went = MAIL.slice(was0).map(m => m.subject).sort();
  ok("§11 only the first, and the one still due, with its new words", went.join("|") === [first, "words NEW"].sort().join("|"), went);
  const now11 = {}; for (const k of Object.keys(hold)) now11[k] = (await row(hold[k].id)).status;
  ok("§11 the moved one is still scheduled, staff's waits, and the unfinished one is a draft", now11.mv === "scheduled" && now11.wd === "sent" && now11.st === "awaiting_approval" && now11.hl === "draft", now11);
  await goes("§11 the moved one, when its new time comes", hold.mv.id, "ada", "moved NEW");

  // ── §12 ────────────────────────────────────────────────────────────────────
  console.log("\n§12 the other way into the trash, and out");
  const take = (tok, id) => api("POST", `/removals/campaign/${id}`, tok, {}), undo = (tok, ...ids) => api("POST", "/removals/undo", tok, { undoIds: ids });
  const passed = id => q(`UPDATE deleted_records SET row_data = jsonb_set(row_data, '{scheduled_at}', to_jsonb(NOW() - INTERVAL '3 days')) WHERE id=$1`, [id]);
  const sched = name => post(admin, mk(name, { scheduledAt: T }));
  for (const [who, tok] of [["staff", staff], ["an admin elsewhere, staff here", staffHere]]) {
    const c = await sched(`out by ${who}`), one12 = await take(tok, c.id), many = await api("POST", "/removals/campaign", tok, { ids: [c.id] });
    ok(`§12 ${who} can't take out a scheduled one, alone or in a list`, one12.status === 403 && many.status === 403 && (await row(c.id)).status === "scheduled", [one12.status, many.status]);
    const gone = await take(admin, c.id), u12 = await undo(tok, (gone.body.undoIds || [])[0]);
    ok(`§12 nor put back one an admin took out`, gone.status === 200 && u12.status === 403 && !(await row(c.id)), [gone.status, u12.status, u12.body]);
  }
  const dr = await post(staff, mk("a draft of theirs")), drOut = await take(staff, dr.id), drBack = await undo(staff, (drOut.body.undoIds || [])[0]);
  ok("§12 staff take out a draft and put it back, as before", drOut.status === 200 && drBack.status === 200 && drBack.body.sentence === "It is back." && (await row(dr.id)).status === "draft", [drOut.body, drBack.body]);
  // Nothing at stake: one that only holds gifts, and one that has gone. Staff remove them and undo it, as they always could.
  for (const status of ["active", "sent"]) {
    const c = await post(staff, mk(`theirs, ${status}`)); await q(`UPDATE campaigns SET status=$2, sent_at=CASE WHEN $2='sent' THEN NOW() END WHERE id=$1`, [c.id, status]);
    const o = await take(staff, c.id), b = await undo(staff, (o.body.undoIds || [])[0]);
    ok(`§12 staff take out one that is ${status} and put it back`, o.status === 200 && b.status === 200 && (await row(c.id)).status === status, [o.status, o.body, b.status]);
  }
  const w12 = await post(staff, mk("waiting", { scheduledAt: T })); await act(staff, w12.id, "request-approval");
  const wOut = await take(staff, w12.id);
  ok("§12 one that is waiting is an admin's, and it says so", wOut.status === 403 && wOut.body.message === "Only an admin can remove a campaign that is scheduled or waiting for approval, or put one back." && (await row(w12.id)).status === "awaiting_approval", wOut.body);
  const l12 = await sched("late removal"), lOut = await take(admin, l12.id); await passed((lOut.body.undoIds || [])[0]);
  const lBack = await undo(admin, (lOut.body.undoIds || [])[0]), l12d = await due(l12.id);
  ok("§12 after its time it is a draft, it says so, and nobody is mailed", lBack.body.sentence === "Its send time has passed, so it came back as a draft." && l12d.status === "draft" && l12d.n === 0, { said: lBack.body, l12d });
  const m1 = await sched("m1"), m2 = await sched("m2"), mOut = await api("POST", "/removals/campaign", admin, { ids: [m1.id, m2.id] }); await passed((mOut.body.undoIds || [])[0]);
  const mBack = await undo(admin, ...(mOut.body.undoIds || [])), left = [(await row(m1.id)).status, (await row(m2.id)).status].sort().join();
  ok("§12 two together, one late: it says which way they came back", mBack.body.sentence === "All 2 are back. One of them came back as a draft, because its send time has passed." && left === "draft,scheduled", [mBack.body.sentence, left]);
  const e12 = await sched("early removal"), eOut = await take(adminHere, e12.id), eBack = await undo(adminHere, (eOut.body.undoIds || [])[0]);
  ok("§12 an admin here, before its time: it is back", eBack.body.sentence === "It is back.", eBack.body);
  await goes("§12 and as it was", e12.id, "ada", "early removal");

  // ── §13 ────────────────────────────────────────────────────────────────────
  console.log("\n§13 a new name from Fundraising");
  const SAYS = frame(words("Hello {{first_name}},", "News of {{campaign}}.")), rename = (tok, id, name) => api("PUT", `/fundraising/campaigns/${id}`, tok, { name });
  for (const how of ["scheduled", "approved"]) {
    const make = (n, x) => (how === "approved" ? approved(n, { scheduledAt: T, ...x }) : post(admin, mk(n, { scheduledAt: T, ...x })));
    const c = await make(`says ${how}`, { emailBlocks: SAYS }), r = await rename(staff, c.id, "Staff's name for it");
    ok(`§13 ${how}: the name is saved`, r.status === 200 && (await row(c.id)).name === "Staff's name for it", r.status);
    await waits(`§13 ${how}, where the email says its name, staff's new one`, c.id);
    const d13 = await make(`silent ${how}`); await rename(staff, d13.id, "Another name");
    await goes(`§13 ${how}, where it doesn't`, d13.id, "ada", `silent ${how}`);
  }
  const a13 = await post(admin, mk("says, by an admin", { scheduledAt: T, emailBlocks: SAYS })); await rename(admin, a13.id, "The admin's name");
  await goes("§13 an admin's new name needs nobody's yes", a13.id, "ada", "says, by an admin");

  // ── §14 ────────────────────────────────────────────────────────────────────
  console.log("\n§14 the same people means the same list");
  for (const [what, seg] of [["a list inside the list", { mode: "manual", donorIds: [[D("ada")]] }], ["the list as one piece of text", { mode: "manual", donorIds: D("ada") }], ["an object in it", { mode: "manual", donorIds: [{ id: D("ada") }] }]]) {
    const c = await sched(`odd ${what}`); await put(staff, c.id, mk(`odd ${what}`, { scheduledAt: T, status: "scheduled", segment: seg }));
    ok(`§14 ${what} is a change`, (await row(c.id)).status === "awaiting_approval", (await row(c.id)).status);
  }
  await q(`UPDATE campaigns SET status='draft' WHERE org_id=$1 AND status='scheduled'`, [ORG]);

  // ── §15 ────────────────────────────────────────────────────────────────────
  console.log("\n§15 a yes given while the screen said nobody gets it (FIX-154)");
  const g15 = (await api("POST", "/groups", admin, { name: "Report people", kind: "static" })).body.id;
  for (const k of ["bo", "cy"]) await q(`INSERT INTO group_members (org_id,group_id,donor_id,added_by,added_by_name) VALUES ($1,$2,$3,${sys})`, [ORG, g15, D(k)]);
  const kind = async id => { const v = (await row(id)).segment; return (typeof v === "string" ? JSON.parse(v) : v); };
  const old15 = await approved("old report draft", { scheduledAt: T });
  await q(`UPDATE campaigns SET segment=$2 WHERE id=$1`, [old15.id, JSON.stringify({ mode: "group", audienceId: g15 })]);
  const o15 = await due(old15.id), after15 = await row(old15.id);
  ok("§15 scheduled before: nobody is mailed, and it is a draft again", o15.status === "scheduled" && o15.n === 0 && after15.status === "draft", [o15, after15.status]);
  await q(`UPDATE campaigns SET status='awaiting_approval', scheduled_at=$2, approved_at=NULL WHERE id=$1`, [old15.id, T]);
  const yes15 = await act(admin, old15.id, "approve"), k15 = await kind(old15.id);
  ok("§15 approved now, it is saved as the group it is", yes15.status === 200 && k15.mode === "audience" && k15.audienceId === g15, [yes15.body, k15]);
  await goes("§15 …to the report's people", old15.id, "bo,cy");

  // ── §16 (FIX-134) ──────────────────────────────────────────────────────────
  console.log("\n§16 an admin's Schedule is a yes for one that waits, and nobody else's is");
  const waiting = async (name, x = {}) => { const c = await post(staff, mk(name, { scheduledAt: T, ...x })); const r = await act(staff, c.id, "request-approval"); return { ...c, version: (await api("GET", `/campaigns/${c.id}`, admin)).body.version, was: r.body.status }; };
  for (const [who, tok] of [["an admin", admin], ["staff at home and an admin here", adminHere], ["a support session with changes allowed", support]]) {
    const c = await waiting(`waited, ${who}`), r = await api("PUT", `/campaigns/${c.id}`, tok, mk(`waited, ${who}`, { scheduledAt: T, status: "scheduled", version: c.version }));
    ok(`§16 ${who} schedules one that waits, and the answer says so`, c.was === "awaiting_approval" && r.status === 200 && r.body.status === "scheduled", [c.was, r.status, r.body.status]);
    await goes(`§16 …${who}`, c.id, "ada", `waited, ${who}`);
  }
  const moved16 = await waiting("waited, moved"); await put(admin, moved16.id, mk("waited, moved", { scheduledAt: T2, status: "scheduled", segment: to("bo", "cy") }));
  ok("§16 at the admin's new time", (await row(moved16.id)).scheduled_at.toISOString().slice(0, 16) + "Z" === T2);
  await goes("§16 …to the admin's people", moved16.id, "bo,cy", "waited, moved");
  for (const [who, tok] of [["staff", staff], ["a member", member], ["an admin elsewhere, staff here", staffHere]]) for (const x of [{}, { scheduledAt: T2 }]) {
    const c = await waiting(`asked by ${who}`); await put(tok, c.id, mk(`asked by ${who}`, { scheduledAt: T, status: "scheduled", ...x }));
    await waits(`§16 ${who} saves one that waits as scheduled${x.scheduledAt ? ", at another time" : ""}`, c.id);
  }
  const under = await post(staff, mk("asked under her", { scheduledAt: T })); await act(staff, under.id, "request-approval");
  const late16 = await api("PUT", `/campaigns/${under.id}`, admin, mk("asked under her", { scheduledAt: T, status: "scheduled", version: under.version }));
  ok("§16 staff ask while an admin has it open: the admin's Schedule is refused, and says it waits", late16.status === 409 && late16.body.error === "changed_elsewhere" && late16.body.changed.join() === "status" && late16.body.campaign.status === "awaiting_approval", [late16.status, late16.body.changed]);
  await waits("§16 …and", under.id);
  // Send me a test saves it on the way, as waiting. What an admin asks for that isn't a schedule or a draft leaves it waiting.
  for (const x of [{}, { subject: "The admin's words" }]) {
    const c = await waiting(`tested ${x.subject || "as it was"}`), from = MAIL.length;
    await put(admin, c.id, mk(c.name, { scheduledAt: T, status: "awaiting_approval", version: c.version, ...x }));
    const t16 = await act(admin, c.id, "test"), got = MAIL.slice(from);
    ok(`§16 a test of one that waits arrives, ${x.subject ? "with an admin's new words" : "unchanged"}`, t16.body.sent === true && got.length === 1 && got[0].to === mail("wren") && got[0].subject === `[Test] ${x.subject || c.name}`, [t16.body, got]);
    await waits("§16 …and", c.id);
  }
  const bare = await waiting("no time", { scheduledAt: undefined }); await put(admin, bare.id, mk("no time", { status: "scheduled" }));
  ok("§16 Schedule with no time schedules nothing", (await row(bare.id)).status === "awaiting_approval" && !(await row(bare.id)).scheduled_at);
  for (const status of ["draft", undefined]) { const c = await waiting(`back to a draft ${status}`); await put(admin, c.id, mk(c.name, { scheduledAt: T, status })); ok(`§16 an admin's Save draft (${status || "not said"}) is a draft`, (await row(c.id)).status === "draft"); }
  for (const [who, tok] of [["staff", staff], ["an admin", admin]]) {
    const c = await waiting(`renamed by ${who}`, { emailBlocks: SAYS }); await rename(tok, c.id, "Its new name");
    ok(`§16 (a new name from Fundraising, by ${who}, is saved)`, (await row(c.id)).name === "Its new name");
    await waits(`§16 a new name from Fundraising, by ${who}`, c.id);
    const d = await waiting(`template by ${who}`); await q(`UPDATE campaigns SET template_id=$2 WHERE id=$1`, [d.id, tpl]);
    const r = await act(tok, d.id, "take-template"); ok(`§16 (${who} take the template's words)`, r.body.changed === true, r.body);
    ok(`§16 …and it still waits`, (await row(d.id)).status === "awaiting_approval", (await row(d.id)).status);
  }
  const again16 = await waiting("scheduled, then changed"); await put(admin, again16.id, mk(again16.name, { scheduledAt: T, status: "scheduled" })); await put(staff, again16.id, mk(again16.name, { subject: "Staff's", scheduledAt: T, status: "scheduled" }));
  await waits("§16 staff change it after that yes", again16.id);

  // ── §17 (FIX-222) ──────────────────────────────────────────────────────────
  console.log("\n§17 a send time is the organization's time");
  const at17 = async id => { const r = await row(id); return r.scheduled_at && r.scheduled_at.toISOString(); }, NINE = "2031-01-05T14:00:00.000Z", TEXT = "2031-01-05T09:00";
  const zoneIs = tz => q(`UPDATE orgs SET timezone=$2 WHERE id=$1`, [ORG, tz]);
  for (const [what, x, want] of [["no zone", {}, NINE], ["the zone her screen showed", { scheduledZone: "America/Los_Angeles" }, "2031-01-05T17:00:00.000Z"], ["a made-up zone", { scheduledZone: "Mars/Base" }, NINE], ["a moment, whatever zone it says", { scheduledAt: NINE, scheduledZone: "Asia/Kolkata" }, NINE]]) {
    const c = await post(admin, mk(`time, ${what}`, { scheduledAt: TEXT, ...x })), d = await post(admin, mk(`saved, ${what}`, { status: "draft" })); await put(admin, d.id, mk(d.name, { status: "scheduled", scheduledAt: TEXT, ...x }));
    ok(`§17 ${what}: a new one and a saved one`, await at17(c.id) === want && await at17(d.id) === want && (await row(d.id)).status === "scheduled", [await at17(c.id), await at17(d.id)]);
  }
  const zc = await post(admin, mk("zone changed", { scheduledAt: TEXT }));
  await zoneIs("America/Denver"); await put(admin, zc.id, mk("zone changed", { status: "scheduled", scheduledAt: "2031-01-05T10:00", scheduledZone: "America/New_York" })); await zoneIs("America/New_York");
  ok("§17 the organization's zone changed while she wrote: the time she read", await at17(zc.id) === "2031-01-05T15:00:00.000Z", await at17(zc.id));
  // The clocks skip this hour. Nothing is saved, new or old, draft or scheduled.
  const none17 = "There is no 2:30 AM on March 14, 2027, because the clocks change that night. Pick another time.", sk = await post(admin, mk("skipped", { scheduledAt: TEXT })), skWas = JSON.stringify(await row(sk.id));
  const count17 = async () => (await q(`SELECT COUNT(*)::int AS n FROM campaigns WHERE org_id=$1`, [ORG]))[0].n, n17 = await count17();
  for (const status of ["draft", "scheduled"]) for (const [scheduledAt, error, says] of [["2027-03-14T02:30", "no_such_time", none17], ["2031-02-31T09:00", "time_unreadable", "Steward couldn't read that time. Pick it again."], ["soon", "time_unreadable", "Steward couldn't read that time. Pick it again."]]) {
    const x = { subject: "Not saved", status, scheduledAt }, made17 = await api("POST", "/campaigns", admin, mk("skipped new", x)), kept17 = await api("PUT", `/campaigns/${sk.id}`, admin, mk("skipped", x));
    ok(`§17 ${scheduledAt}, ${status}: refused, and nothing is saved`, [made17, kept17].every(r => r.status === 400 && r.body.error === error && r.body.sentence === says) && await count17() === n17 && JSON.stringify(await row(sk.id)) === skWas, [made17.body, kept17.body]);
  }
  const fall = await post(admin, mk("fall", { scheduledAt: "2031-11-02T01:30" })), later = await post(admin, mk("fall later", { scheduledAt: "2031-11-02T06:30:00.000Z" }));
  await put(admin, later.id, mk("fall later", { status: "scheduled", scheduledAt: await at17(later.id) }));
  ok("§17 an hour that happens twice is the earlier one, and one saved for the later stays there", await at17(fall.id) === "2031-11-02T05:30:00.000Z" && await at17(later.id) === "2031-11-02T06:30:00.000Z", [await at17(fall.id), await at17(later.id)]);
  // Staff open it, touch nothing and save: the editor sends the moment back.
  const same17 = await approved("untouched", { scheduledAt: TEXT, segment: ALL }); await put(staff, same17.id, mk("untouched", { status: "draft", segment: ALL, scheduledAt: await at17(same17.id) }));
  const s17 = await row(same17.id); ok("§17 staff's untouched save keeps the time, the schedule and the yes", s17.status === "scheduled" && !!s17.approved_at && await at17(same17.id) === NINE, s17.status);
  await q(`UPDATE campaigns SET scheduled_at=NOW() + INTERVAL '1 minute' WHERE id=$1`, [same17.id]); const early17 = MAIL.length; await jobs.processScheduledCampaigns(); await wait(150);
  ok("§17 a minute before its time nobody is mailed", MAIL.length === early17 && (await row(same17.id)).status === "scheduled", MAIL.length - early17);
  await goes("§17 at its time, each person", same17.id, "ada,bo,cy", "untouched");
  // The read-only list: a save that moved it by the hours to Los Angeles, and one moved by two days.
  const three = await post(admin, mk("three hours", { scheduledAt: TEXT })), two = await post(admin, mk("two days", { scheduledAt: TEXT }));
  await put(staff, three.id, mk("three hours", { status: "draft", scheduledAt: "2031-01-05T06:00" })); await put(admin, two.id, mk("two days", { status: "scheduled", scheduledAt: "2031-01-07T09:00" }));
  let moved17 = "";
  for (let n = 0; n < 40; n++) {   // the audit row lands just after the answer
    if ((await q(`SELECT 1 FROM fin_audit_log WHERE org_id=$1 AND entity_id = ANY($2) AND request_method='PUT'`, [ORG, [three.id, two.id]])).length === 2) break;
    await wait(100);
  }
  moved17 = require("child_process").execFileSync(process.execPath, [path.join(ROOT, "scripts/ops/fix222-moved-times-readonly.js"), "--org", ORG], { encoding: "utf8", env: process.env });
  const first17 = moved17.slice(0, moved17.indexOf("\n2. "));
  ok("§17 the read-only list finds the three hours, still to go, with its lost approval, and not the two days", first17.includes(three.id) && /from 2031-01-05 09:00 to 2031-01-05 06:00 \(America\/New_York\), and lost its approval\n +fits a computer in America\/Los_Angeles\n/.test(first17) && !moved17.includes(two.id), moved17);
  ok("§17 …with no name, subject or address in it", !/three hours|untouched|@fix135|wren/i.test(moved17), moved17);
  await q(`UPDATE campaigns SET status='draft' WHERE org_id=$1 AND status='scheduled'`, [ORG]);

  // §18 to §24, FIX-181: a yes covers the people its group had then.
  await require("./lib/fix181Checks").server({ ok, api, q, wait, MAIL, mk, post, put, act, row, approved, due, waits, goes, jobs, ORG, D, T, run,
    tokens: { admin, staff, staffHere, adminHere, homeAdmin: await user("ines", "admin", HOME) } });

  // §26 to §29, FIX-134: every admin sees one that waits, and a yes covers what was on screen.
  await require("./lib/fix134Checks").server({ ok, api, q, MAIL, mk, post, put, act, row, approved, due, wait, jobs, ORG, HOME, D, T, tpl, run,
    tokens: { admin, staff, member, staffHere, adminHere, homeAdmin: await login(mail("ines"), PW) } });

  // ── §10 ────────────────────────────────────────────────────────────────────
  await require("./lib/fix322Checks").server({ ok, api, q, wait, MAIL, mk, post, put, act, row, due, goes, jobs, user, ORG, D, T, T2, ONE, run,
    tokens: { admin, staff, support, staffHere } });

  console.log("\n§10 one place says scheduled");
  const files = require("child_process").execFileSync("git", ["ls-files", "server", "routes", "shared", "server.js", "worker.js"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(f => f.endsWith(".js"));
  const says = [], asks = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(ROOT, f), "utf8");
    // Every write of a campaign's status: the statement, and the line it reads its value from.
    for (const m of src.matchAll(/UPDATE campaigns SET[^`]*?(?=WHERE|`|")|INSERT INTO campaigns[^`]*/g)) {
      if (!/\bstatus\b/.test(m[0])) continue;
      if (/['"]scheduled['"]/.test(m[0])) says.push(f);
      if (/\bstatus\s*=\s*(\?|\$\{)/.test(m[0]) || /^INSERT/.test(m[0])) asks.push(f);
    }
  }
  ok("§10 no statement writes 'scheduled' itself", !says.length, says);
  const KNOWN = { "server/outreach/routes.js": 5,   // create, take-template, withdraw, approve, save: each one's status is statusFor's
    "server/outreach/campaignYes.js": 1,            // a rename from Fundraising, statusFor's too
    "routes/jobs.js": 1,                            // a scheduled one that failed its check: a draft, or back where it was
    "server/outreach/campaignSend.js": 1,           // the end of a send: sent or failed
    "server/mail/emailCompose.js": 1, "server/reports/reportPeople.js": 1, "server/reports/fundraising.js": 1, "server/donors/giftAttribution.js": 1, "server/give/p2pCampaign.js": 1, "server/give/pages.js": 1, "server/org/data.js": 1 };   // new drafts and fundraising goals
  const seen = asks.reduce((o, f) => ({ ...o, [f]: (o[f] || 0) + 1 }), {});
  ok("§10 and nothing new hands one a status", Object.keys({ ...seen, ...KNOWN }).every(f => seen[f] === KNOWN[f]), seen);
  const R = fs.readFileSync(path.join(ROOT, "server/outreach/routes.js"), "utf8");
  ok("§10 the five in Outreach ask statusFor, and none reads the home role", (R.match(/YES\.statusFor\(/g) || []).length === 5 && !/SELECT role FROM users/.test(R));

  ok("§10 and only campaignYes.js answers who may say yes", !/isAdminHere|"\/campaigns[^\n]*requireAdmin/.test(R) && !/isAdminHere/.test(fs.readFileSync(path.join(ROOT, "server/outreach/campaignPeople.js"), "utf8")));

  // One from before this build: staff scheduled it, no yes. And one an admin approved that staff changed since.
  const old = await post(staff, mk("old", { scheduledAt: T })), old2 = await approved("old2", { scheduledAt: T }), mine = await post(admin, mk("mine", { scheduledAt: T }));
  await q(`UPDATE campaigns SET status='scheduled' WHERE id=$1`, [old.id]);
  await q(`UPDATE campaigns SET approved_at=NOW() - INTERVAL '1 hour' WHERE id=$1`, [old2.id]);
  await put(staff, old2.id, mk("old2 renamed", { subject: "old2", scheduledAt: T, status: "scheduled" }));
  let out = "";
  for (let i = 0; i < 40; i++) {   // the audit row lands just after the answer
    out = require("child_process").execFileSync(process.execPath, [path.join(ROOT, "scripts/ops/fix135-scheduled-without-admin-readonly.js")], { encoding: "utf8", env: process.env });
    if (out.includes(old.id) && out.includes(old2.id) && !out.includes(mine.id)) break;
    await wait(100);
  }
  const lineOf = id => out.split("\n").find(l => l.includes(id)) || "";
  ok("§10 the read-only list finds both, and not an admin's own", /last changed by: staff$/.test(lineOf(old.id)) && /last changed by: staff$/.test(lineOf(old2.id)) && !lineOf(mine.id), out);
  ok("§10 with no name and no address in it", !out.includes(run + "@") && !/\b(nat|wren|Ada|old2 renamed)\b/.test(out), out);
  await q(`UPDATE campaigns SET status='draft' WHERE org_id=$1 AND status='scheduled'`, [ORG]);

  await q(`DELETE FROM org_mail_types WHERE org_id=$1`, [ORG]);
  sink.close();
  await closeDb();
  await server(`DROP DATABASE IF EXISTS ${OWN_DB} WITH (FORCE)`).catch(e => console.error("drop", e.message));
  summary();
  process.exit(process.exitCode || 0);
})().catch(async e => { console.error(e); await server(`DROP DATABASE IF EXISTS ${OWN_DB} WITH (FORCE)`).catch(() => {}); process.exit(1); });
