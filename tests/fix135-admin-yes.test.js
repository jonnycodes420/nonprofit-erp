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
//   §10 one place says "scheduled", and the read-only list finds the ones from before
//
// HOW IT GOES RED: on main §1, §2, §6 and §9 mail people nobody said yes to. Planted: statusFor's "create"
// scheduling whoever asks (§1, §7), and changed() not reading the segment (§2).
"use strict";

const http = require("http");
const path = require("path");
const fs = require("fs");

const PORT = Number(process.env.MATRIX_PORT || 5698);
const SINK = Number(process.env.SINK_PORT || 5617);
process.env.PORT = String(PORT);
process.env.BASE = `http://localhost:${PORT}`;
process.env.DATABASE_URL = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
if (/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)) process.env.DB_SSL = "disable";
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
const run = require("crypto").randomBytes(4).toString("hex");
const sys = "'system:test','test'";
const PW = "loadtest1234";

const MAIL = [];
const sink = http.createServer((req, res) => {
  let b = ""; req.on("data", d => { b += d; });
  req.on("end", () => { let j = {}; try { j = JSON.parse(b); } catch { /* not json */ } MAIL.push({ to: [].concat(j.to || []).join(",").toLowerCase(), subject: j.subject || "" });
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
  require("../server.js");
  await require("./helpers").untilReady();
  const jobs = require("../routes/jobs");

  const ORG = `org_fix135_${run}`, HOME = `org_fix135h_${run}`;
  for (const [id, name] of [[ORG, "Fix One Three Five Arts"], [HOME, "Fix One Three Five Home"]])
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,emails_enabled,onboarded_at,receipt_address,legal_name,ein,org_kind)
             VALUES ($1,$2,$1,1,'active','team','America/New_York',NOW(),true,NOW(),'12 Quay Street, Saltmarsh, ME 04101','Saltmarsh Arts Inc','12-3456781','fixture')`, [id, name]);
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

  // ── §10 ────────────────────────────────────────────────────────────────────
  console.log("\n§10 one place says scheduled");
  const files = require("child_process").execFileSync("git", ["ls-files", "server", "routes", "shared", "server.js", "worker.js"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(f => f.endsWith(".js"));
  const says = [], asks = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(ROOT, f), "utf8");
    // Every write of a campaign's status: the statement, and the line it reads its value from.
    for (const m of src.matchAll(/UPDATE campaigns SET[^`]*?(?=WHERE|`|")|INSERT INTO campaigns[^`]*/g)) {
      if (!/\bstatus\b/.test(m[0])) continue;
      if (/['"]scheduled['"]/.test(m[0])) says.push(f);
      if (/\bstatus\s*=\s*\?/.test(m[0]) || /^INSERT/.test(m[0])) asks.push(f);
    }
  }
  ok("§10 no statement writes 'scheduled' itself", !says.length, says);
  const KNOWN = { "server/outreach/routes.js": 5,   // create, take-template, withdraw, approve, save: each one's status is statusFor's
    "server/boot/helpers-4.js": 1,                  // the end of a send: sent or failed
    "server/mail/emailCompose.js": 1, "server/reports/reportPeople.js": 1, "server/reports/fundraising.js": 1, "server/donors/giftAttribution.js": 1, "server/give/p2pCampaign.js": 1, "server/give/pages.js": 1, "server/org/data.js": 1 };   // new drafts and fundraising goals
  const seen = asks.reduce((o, f) => ({ ...o, [f]: (o[f] || 0) + 1 }), {});
  ok("§10 and nothing new hands one a status", Object.keys({ ...seen, ...KNOWN }).every(f => seen[f] === KNOWN[f]), seen);
  const R = fs.readFileSync(path.join(ROOT, "server/outreach/routes.js"), "utf8");
  ok("§10 the five in Outreach ask statusFor, and none reads the home role", (R.match(/YES\.statusFor\(/g) || []).length === 5 && !/SELECT role FROM users/.test(R));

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
  summary();
  process.exit(process.exitCode || 0);
})().catch(e => { console.error(e); process.exit(1); });
