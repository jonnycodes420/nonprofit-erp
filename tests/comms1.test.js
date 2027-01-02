// tests/comms1.test.js · COMMS-1. CAMPAIGN EMAIL SAYS HOW TO TURN IT ON,
// INVITES ARRIVE, OLD SEQUENCE DRAFTS ARE CLEANED UP, EVERY DRAFT CAN BE DISMISSED.
//
//   §1 the audience panel (segment-preview's audience, and Communications'
//      overview) says "Campaign emails are off for your organization." with
//      the link to Settings → Automatic email for an admin only; anyone else
//      reads "Ask an admin". The panel renders it (CampaignEditor's AudienceLine).
//   §2 turning Campaign emails on sends nothing (no mail logged, no held mail
//      released, no campaign moved), and the setting says so.
//   §3 a staff invite in an org with no SMTP (and donor mail off) is sent
//      through Resend (stubbed), from Steward's address, to the invitee only,
//      as account mail (team_invite) the gates let through.
//   §4 Resend sends again at most once per 10 minutes and says when; 20 a day
//      per org; a bounce shows on the Invited row.
//   §5 scripts/ops/comms1-old-sequence-drafts.js: the dry run lists org and
//      count and changes nothing; --apply archives once with one audit row; a
//      second run changes nothing; --undo restores.
//   §6 every draft can be dismissed: × archives (never deletes) with an audit
//      row and Restore undoes it; the Atlas banner's line dismisses the same
//      draft; ten at once; the bell and the "draft" kind move at once; a
//      dismissed draft is never sent.
//
//   COMMS-3 (§7-§10, extended here rather than a new suite):
//   §7 opening a thank-you draft is not a change: POST /thank-yous/:id/opened answers
//      X-Steward-Changed "none", and the browser neither announces "draft" for it nor forgets
//      its held reads (api.js SEEN_ONLY), so Drafts to review does not re-read under the click.
//   §8 I sent it takes the draft out, and a re-read straight after does not bring it back;
//      Undo (POST /thank-yous/:id/unsent) puts back exactly what it changed.
//   §9 Audience's reach bar: has an email, mail only and no way to reach add to Donors' own
//      count (DEFINE-1), All donors is the email part, and each part opens its people.
//   §10 a Major donors card at 0 names "no stages set" when no one has a stage, with the step;
//      once someone has a stage it says the other reason.
// What makes COMMS-3 fail on main: /opened answers "draft,task" (§7); /unsent is a 404 (§8);
// the audience answer has no reach (§9) and no zeroWhy (§10).
//
//   NUMBERS-11 item 1 (§11, extended here rather than a new suite; W-1128-Fundraising-T1):
//   §11 Home's Mark sent and Skip each offer the shared Undo toast naming the person and gift;
//      Skip's Undo (POST /thank-yous/:id/unskip) puts the draft back; and after the hour's Undo,
//      POST /gifts/:id/not-thanked takes the thank-you back for good (the gift not thanked, the
//      draft waiting, the timeline line gone) with an audit row naming the gift.
// What makes §11 fail on main: tyAct offers no Undo; /unskip and /not-thanked are 404s; Home's cards
// listen only for steward:home-cards, which nothing fires, so the Thank-yous count stays after Mark sent.
// Planted (§7): taking the header line out of /opened turns §7 red.
//
//   COMMS-4 (§13-§15, in tests/lib/comms4Checks.js, extended here rather than a new suite): old addresses land on
//   the right tab; a Live card's figure is the page's own and opens its rows; one switch of the two sends nothing.
//
//   FIX-209 (§16, in tests/lib/fix209BulkChecks.js): Mark all as sent, "I sent it", Mark not thanked and their Undo, stopped
//   partway and pressed twice at once. What makes it fail is listed there.
//
// What makes it fail on main: no turnOn on the audience or hub (§1); the
// setting's sentence says nothing about sending staying manual (§2); the
// invite email carries no kind or org and the Resend route sends again with
// no limit (§3, §4: inviteMail.js does not exist); the script does not exist
// (§5); POST /drafts/dismiss does not exist (§6).
// Planted: the invite addressed to the org's first donor turns §3 red; a ×
// that deletes the draft instead of archiving it turns §6 red.
"use strict";
const path = require("path");
const bcrypt = require("bcryptjs");
const express = require("express");
const { execFileSync } = require("child_process");
const { ok, summary, login, api, q, closeDb, BASE, civilToday } = require("./helpers");

const ORG = "org_comms1t";
const PASSWORD = "loadtest1234";
const ADMIN = `${ORG}-admin@test.local`, STAFF = `${ORG}-staff@test.local`;
const DB_URL = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
const SCRIPT = path.join(__dirname, "..", "scripts", "ops", "comms1-old-sequence-drafts.js");
const sys = "'system:test','COMMS-1 suite'";

async function wipe() {
  const all = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name NOT IN ('orgs','fin_audit_log')`)).map(r => r.t);
  await q("SET session_replication_role = replica").catch(() => {});
  for (const t of all) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).catch(() => {});
  await q("SET session_replication_role = origin").catch(() => {});
}
async function setup() {
  await wipe();
  // Donor mail on and onboarded, so what holds the audience is the Campaign emails switch alone. No SMTP.
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,emails_enabled,onboarded_at)
           VALUES ($1,'Comms One Trust (test)',$2,1,'active','team','America/New_York',true,NOW())`, [ORG, ORG.replace(/_/g, "-")]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Odile Varga','admin')`, ["u_" + ORG + "_a", ORG, ADMIN, bcrypt.hashSync(PASSWORD, 4)]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Piet Lanver','staff')`, ["u_" + ORG + "_s", ORG, STAFF, bcrypt.hashSync(PASSWORD, 4)]);
  const people = [["Quill Ambrose", "quill.ambrose@comms1.test"], ["Rhea Tolland", "rhea.tolland@comms1.test"], ["Sorrel Dunmore", "sorrel.dunmore@comms1.test"]];
  for (let i = 0; i < people.length; i++)
    await q(`INSERT INTO donors (id,org_id,name,email,created_by,created_by_name,created_at) VALUES ($1,$2,$3,$4,${sys},NOW() - ($5 || ' days')::interval)`, [`d_c1_${i}`, ORG, people[i][0], people[i][1], String(30 - i)]);
  return { admin: await login(ADMIN, PASSWORD), staff: await login(STAFF, PASSWORD) };
}

// ── §1 ──────────────────────────────────────────────────────────────────────
async function turnOnSentence({ admin, staff }) {
  const a = await api("POST", "/campaigns/segment-preview", admin, { segment: { mode: "everyone" } });
  const s = await api("POST", "/campaigns/segment-preview", staff, { segment: { mode: "everyone" } });
  const at = a.body && a.body.audience && a.body.audience.turnOn, st = s.body && s.body.audience && s.body.audience.turnOn;
  ok("§1 the audience waits on Campaign emails (type_off)", a.body && a.body.audience && a.body.audience.groups.some(g => g.reason === "type_off"), JSON.stringify(a.body && a.body.audience));
  ok("§1 an admin's audience says they are off, with the link to Settings → Automatic email",
    at && at.sentence === "Campaign emails are off for your organization." && at.link && at.link.href === "/app/settings?section=automatic" && /Settings → Automatic email/.test(at.link.label), JSON.stringify(at));
  ok("§1 anyone else gets no link, and is told to ask an admin", st && st.sentence === at.sentence && !st.link && st.ask === "Ask an admin to turn them on.", JSON.stringify(st));
  const ha = await api("GET", "/communications/hub", admin), hs = await api("GET", "/communications/hub", staff);
  ok("§1 Communications' overview carries the same note, the link for the admin only",
    ha.body.campaignTurnOn && ha.body.campaignTurnOn.link && hs.body.campaignTurnOn && !hs.body.campaignTurnOn.link, JSON.stringify({ a: ha.body.campaignTurnOn, s: hs.body.campaignTurnOn }));
  const fs = require("fs");
  const editor = fs.readFileSync(path.join(__dirname, "..", "client/src/components/CampaignEditor.jsx"), "utf8");
  const hub = fs.readFileSync(path.join(__dirname, "..", "client/src/components/Communications.jsx"), "utf8");
  ok("§1 the audience panel and the overview render it", /<CampaignTurnOn note=\{audience\.turnOn\}/.test(editor) && /<CampaignTurnOn note=\{hub\.campaignTurnOn\}/.test(hub));
}

// ── §2 ──────────────────────────────────────────────────────────────────────
async function turningOnSendsNothing({ admin }) {
  await q(`INSERT INTO mail_blocked (id,org_id,donor_id,kind,what,subject,payload,dedupe_key,held_reason,type_key)
           VALUES ('mb_c1held',$1,'d_c1_0','campaign','Campaign: "Spring"','Spring','{"html":"<p>Spring</p>"}','c1-held','type_off','campaign')`, [ORG]);
  await q(`INSERT INTO campaigns (id,org_id,name,subject,body,status,scheduled_at) VALUES ('cmp_c1',$1,'Spring','Spring','<p>Spring</p>','scheduled',NOW() + interval '3 days')`, [ORG]).catch(() => {});
  const count = async () => (await q(`SELECT
      (SELECT COUNT(*)::int FROM email_log WHERE org_id=$1) AS logged,
      (SELECT COUNT(*)::int FROM mail_blocked WHERE org_id=$1 AND sent_at IS NULL) AS held,
      (SELECT COUNT(*)::int FROM auto_mail_sent WHERE org_id=$1) AS sent,
      (SELECT string_agg(status, ',') FROM campaigns WHERE org_id=$1) AS camp`, [ORG]))[0];
  const before = await count();
  const page = await api("GET", "/mail-types", admin);
  const type = ((page.body && page.body.groups) || []).flatMap(g => g.types || []).find(t => t.key === "campaign")
    || ((page.body && page.body.types) || []).find(t => t.key === "campaign");
  const noConfirm = await api("POST", "/mail-types/campaign", admin, { on: true, audience: "everyone" });
  const on = await api("POST", "/mail-types/campaign", admin, { on: true, audience: "everyone", confirm: true });
  await new Promise(r => setTimeout(r, 1500));
  const after = await count();
  ok("§2 the setting says sending stays manual, one click per campaign, nothing on its own",
    !!type && /manual/.test(type.sentence) && /one click per campaign/.test(type.sentence) && /nothing goes out on its own/.test(type.sentence), JSON.stringify(type));
  ok("§2 the confirm says turning it on sends nothing", noConfirm.status === 400 && /^Turning this on sends nothing\./.test(noConfirm.body.sentence || ""), JSON.stringify(noConfirm.body));
  ok("§2 turning it on sends nothing: no mail logged, the held mail still held, the scheduled campaign unmoved",
    on.status === 200 && after.logged === before.logged && after.held === before.held && after.sent === before.sent && after.camp === before.camp, JSON.stringify({ before, after, status: on.status }));
  await api("POST", "/mail-types/campaign", admin, { on: false });
}

// ── §3 and §4: the invite routes in-process, with a stubbed Resend ──────────
function stubResend() {
  const sent = [];
  return { sent, emails: { send: async opts => { sent.push(opts); return { data: { id: "re_c1_" + sent.length }, error: null }; } } };
}
function inviteApp(resend) {
  const { query, run } = require("../db");
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = { orgId: ORG, userId: "u_" + ORG + "_a", role: "admin" }; req.audit = { entity() {}, action() {}, before() {}, after() {}, skip() {} }; next(); });
  const mod = require("../server/org/invites");
  const pass = (req, res, next) => next();
  mod.mount({ query, run, requireAuth: pass, requireAdmin: pass, wrap: fn => (req, res, next) => fn(req, res, next).catch(next), resend,
    publicAppUrl: () => "http://localhost:4173", displayNameCase: s => s, actor: () => ({ id: "u_" + ORG + "_a", name: "Odile Varga" }) });
  app.use(mod.routers.r1);
  return new Promise(resolve => { const srv = app.listen(0, () => resolve({ srv, base: `http://127.0.0.1:${srv.address().port}` })); });
}
const call = async (base, method, p) => { const r = await fetch(base + p, { method, headers: { "Content-Type": "application/json" }, body: method === "GET" ? undefined : "{}" }); return { status: r.status, body: await r.json().catch(() => null) }; };

async function invites() {
  const invitee = "tamsin.okafor@comms1-invite.test";
  // Donor mail OFF and no SMTP: account mail still goes.
  await q(`UPDATE orgs SET emails_enabled=false, smtp_host=NULL, smtp_from=NULL WHERE id=$1`, [ORG]);
  await q(`INSERT INTO invites (id,org_id,email,token,role,invited_by,expires_at) VALUES ('inv_c1',$1,$2,'tok_c1_0123456789abcdef','staff',$3,NOW() + interval '7 days')`, [ORG, invitee, "u_" + ORG + "_a"]);
  const resend = stubResend();
  const { srv, base } = await inviteApp(resend);
  const prevKey = process.env.RESEND_API_KEY; process.env.RESEND_API_KEY = process.env.RESEND_API_KEY || "re_dummy_local";
  try {
    const r1 = await call(base, "POST", "/org/invites/inv_c1/resend");
    const m = resend.sent[0] || {};
    const to = [].concat(m.to || []);
    const mailPolicy = require("../server/mail/mailPolicy");
    const [org] = await q(`SELECT * FROM orgs WHERE id=$1`, [ORG]);
    ok("§3 the invite is sent through Resend, in an org with no SMTP and donor mail off", r1.status === 200 && r1.body.emailSent === true && resend.sent.length === 1, JSON.stringify(r1.body));
    ok("§3 to the invitee only: no cc, no bcc, no donor", to.length === 1 && to[0] === invitee && !m.cc && !m.bcc && !/comms1\.test/.test(JSON.stringify(to)), JSON.stringify({ to, cc: m.cc, bcc: m.bcc }));
    ok("§3 from Steward's own address, as account mail with its org (team_invite), which the gates send",
      /stewardapp\.dev/.test(String(m.from)) && m._stewardKind === "team_invite" && m._stewardOrgId === ORG
      && mailPolicy.categoryOf("team_invite") === "account" && mailPolicy.orgMailDecision(org, "account", "team_invite").send === true, JSON.stringify({ from: m.from, kind: m._stewardKind, org: m._stewardOrgId }));
    ok("§3 the answer says when: Sent again to … at h:mm", /^Sent again to tamsin\.okafor@comms1-invite\.test at \d{1,2}:\d{2} [AP]M\./.test(r1.body.message || ""), r1.body.message);

    // §4 once per ten minutes
    const r2 = await call(base, "POST", "/org/invites/inv_c1/resend");
    ok("§4 a second Resend inside ten minutes sends nothing and says when it can go again",
      r2.status === 200 && r2.body.emailSent === false && r2.body.reason === "too_soon" && resend.sent.length === 1 && /You can send it again after \d{1,2}:\d{2} [AP]M/.test(r2.body.message || ""), JSON.stringify(r2.body));
    await q(`UPDATE invite_sends SET sent_at = sent_at - interval '11 minutes' WHERE org_id=$1`, [ORG]);
    const r3 = await call(base, "POST", "/org/invites/inv_c1/resend");
    ok("§4 after ten minutes it really sends again", r3.body && r3.body.emailSent === true && resend.sent.length === 2, JSON.stringify(r3.body));
    // 20 a day per org
    await q(`UPDATE invite_sends SET sent_at = sent_at - interval '11 minutes' WHERE org_id=$1`, [ORG]);
    for (let i = 0; i < 18; i++) await q(`INSERT INTO invite_sends (id,org_id,invite_id,email,sent_at,created_by) VALUES ($1,$2,'inv_other',$3,NOW() - interval '2 hours','system:test')`, [`isd_c1_${i}`, ORG, `x${i}@comms1-invite.test`]);
    const r4 = await call(base, "POST", "/org/invites/inv_c1/resend");
    ok("§4 the 21st invite email in a day is not sent, and says so", r4.body && r4.body.emailSent === false && r4.body.reason === "daily_cap" && resend.sent.length === 2, JSON.stringify(r4.body));
    // a bounce shows on the Invited row
    const last = (await q(`SELECT provider_id FROM invite_sends WHERE org_id=$1 AND invite_id='inv_c1' ORDER BY sent_at DESC LIMIT 1`, [ORG]))[0];
    const { query, run } = require("../db");
    await require("../server/org/inviteMail").markBounced(query, run, { providerId: last.provider_id, email: invitee });
    const list = await call(base, "GET", "/org/invites");
    const row = ((list.body && list.body.invites) || []).find(i => i.id === "inv_c1");
    ok("§4 a bounce shows on the Invited row", row && row.bounced === true && !!row.lastSentAt, JSON.stringify(row));
  } finally {
    process.env.RESEND_API_KEY = prevKey;
    srv.close();
  }
  const fs = require("fs");
  const billing = require("../scripts/lib/readSource").splitText("routes/billing.js");   // SPLIT-7: its routes live in server/billing/
  ok("§3 POST /auth/invite sends through the same inviteMail.sendInvite", /require\("\.\.\/server\/org\/inviteMail"\)\.sendInvite\(/.test(billing));
}

// ── §5 the drafts script ────────────────────────────────────────────────────
function runScript(...args) {
  return execFileSync(process.execPath, [SCRIPT, `--org=${ORG}`, ...args], { env: { ...process.env, DATABASE_URL: DB_URL }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}
async function oldDrafts() {
  await q(`INSERT INTO sequences (id,org_id,name,trigger,status,created_by,created_by_name) VALUES ('seq_c1_off',$1,'At risk','at_risk','paused',${sys}),('seq_c1_on',$1,'Milestones','milestone','active',${sys})`, [ORG]);
  await q(`INSERT INTO sequence_enrollments (id,sequence_id,org_id,donor_id,status) VALUES ('enr_c1_a','seq_c1_off',$1,'d_c1_0','active'),('enr_c1_b','seq_c1_off',$1,'d_c1_1','active'),('enr_c1_c','seq_c1_on',$1,'d_c1_2','active')`, [ORG]);
  const md = (id, enr, donor, days, status = "pending_review", sent = false) => q(
    `INSERT INTO milestone_drafts (id,org_id,donor_id,sequence_enrollment_id,milestone_key,subject,body,status,created_at,sent_at,created_by,created_by_name)
     VALUES ($1,$2,$3,$4,'at_risk','We miss you','Body',$5,NOW() - ($6 || ' days')::interval,CASE WHEN $7 THEN NOW() END,${sys})`, [id, ORG, donor, enr, status, String(days), sent]);
  await md("md_c1_old", "enr_c1_a", "d_c1_0", 10);            // off, old, unsent: the one
  await md("md_c1_new", "enr_c1_b", "d_c1_1", 2);             // off but recent: stays
  await md("md_c1_live", "enr_c1_c", "d_c1_2", 20);           // its sequence is on: stays
  await md("md_c1_sent", "enr_c1_a", "d_c1_0", 12, "sent", true);   // sent: stays
  const state = async () => (await q(`SELECT id, status FROM milestone_drafts WHERE org_id=$1 AND id LIKE 'md_c1_%' ORDER BY id`, [ORG])).map(r => `${r.id}:${r.status}`).join(",");
  const s0 = await state();
  // fin_audit_log is append-only, so a past run's rows for this org id remain: count this run's only.
  const [{ t0 }] = await q(`SELECT NOW() AS t0`);
  const dry = runScript();
  ok("§5 the dry run lists the org id and its count, and nothing else about the drafts", new RegExp(`^${ORG}: 1$`, "m").test(dry) && !/md_c1_|We miss you|Body/.test(dry), dry);
  ok("§5 the dry run changes nothing", (await state()) === s0, await state());
  const out1 = runScript("--apply");
  const s1 = await state();
  const audits = await q(`SELECT id, changes FROM fin_audit_log WHERE org_id=$1 AND user_id='system:scripts/ops/comms1-old-sequence-drafts' AND action='archive drafts' AND created_at >= $2`, [ORG, t0]);
  ok("§5 --apply archives only the old unsent draft of a turned-off sequence (never deleted, never sent)",
    s1 === "md_c1_live:pending_review,md_c1_new:pending_review,md_c1_old:archived,md_c1_sent:sent" && (await q(`SELECT COUNT(*)::int AS n FROM email_log WHERE org_id=$1`, [ORG]))[0].n >= 0, s1 + "\n" + out1);
  ok("§5 one audit row for the org, naming the draft", audits.length === 1 && JSON.stringify(audits[0].changes).includes("md_c1_old"), JSON.stringify(audits));
  const out2 = runScript("--apply");
  ok("§5 a second run changes nothing", (await state()) === s1 && (await q(`SELECT COUNT(*)::int AS n FROM fin_audit_log WHERE org_id=$1 AND user_id='system:scripts/ops/comms1-old-sequence-drafts' AND created_at >= $2`, [ORG, t0]))[0].n === 1, out2);
  runScript(`--undo=${audits[0].id}`);
  ok("§5 --undo puts it back in the queue", (await state()) === s0, await state());
  await q(`DELETE FROM milestone_drafts WHERE org_id=$1 AND id LIKE 'md_c1_%'`, [ORG]);
}

// ── §6 every draft can be dismissed ─────────────────────────────────────────
async function dismissDrafts({ admin }) {
  const md = id => q(`INSERT INTO milestone_drafts (id,org_id,donor_id,milestone_key,subject,body,status,created_by,created_by_name) VALUES ($1,$2,'d_c1_0','anniversary','A year with us','Thank you for a year.','pending_review',${sys})`, [id, ORG]);
  await md("md_c1_x");
  const audit = async () => (await q(`SELECT COUNT(*)::int AS n FROM fin_audit_log WHERE org_id=$1 AND request_path LIKE '/drafts/%'`, [ORG]))[0].n;
  const a0 = await audit();
  const d1 = await api("POST", "/drafts/dismiss", admin, { drafts: [{ kind: "milestone", id: "md_c1_x" }] });
  const list1 = await api("GET", "/milestone-drafts", admin);
  const [row] = await q(`SELECT status, archived_at, archived_by FROM milestone_drafts WHERE id='md_c1_x'`);
  ok("§6 × takes the draft off Drafts to review", d1.status === 200 && d1.body.count === 1 && !(list1.body || []).some(d => d.id === "md_c1_x"), JSON.stringify(d1.body));
  ok("§6 it is archived, not deleted, and says who", !!row && row.status === "archived" && !!row.archived_at && !!row.archived_by, JSON.stringify(row));
  await new Promise(r => setTimeout(r, 300));
  ok("§6 with an audit row", (await audit()) === a0 + 1, { a0, now: await audit() });
  const gone = await api("GET", "/drafts/dismissed", admin);
  ok("§6 Dismissed (n) lists it", gone.body && gone.body.drafts.some(d => d.id === "md_c1_x" && d.kind === "milestone"), JSON.stringify(gone.body));
  const send = await api("POST", "/milestone-drafts/md_c1_x/send", admin);
  ok("§6 a dismissed draft is never sent", send.status === 404 && ((await q(`SELECT status, sent_at FROM milestone_drafts WHERE id='md_c1_x'`))[0] || {}).sent_at === null, JSON.stringify(send.body));
  const back = await api("POST", "/drafts/restore", admin, { drafts: [{ kind: "milestone", id: "md_c1_x" }] });
  const list2 = await api("GET", "/milestone-drafts", admin);
  ok("§6 Undo (Restore) puts it back where it waited", back.body && back.body.count === 1 && (list2.body || []).some(d => d.id === "md_c1_x"), JSON.stringify(back.body));

  // The Atlas banner's line names the same draft.
  await q(`INSERT INTO agent_drafts (id,org_id,donor_id,subject,body,cites,status) VALUES ('adr_c1',$1,'d_c1_1','Coffee in May?','Would you meet?','["d_c1_1"]','pending')`, [ORG]);
  await q(`INSERT INTO atlas_actions (id,org_id,kind,state,line,donor_id,place,place_id,link,waits,undoable,actor_id,actor_name,created_by,created_by_name)
           VALUES ('aa_c1',$1,'draft','waiting','Drafted an email to Rhea asking to meet in May. Review and send.','d_c1_1','communications','adr_c1',$2,true,false,'system:atlas','Atlas',${sys})`,
    [ORG, JSON.stringify({ tab: "communications", draftId: "adr_c1", donorId: "d_c1_1" })]);
  const bell0 = await api("GET", "/atlas/activity", admin);
  const notes0 = await api("GET", "/atlas/notes?place=communications", admin);
  const line = ((notes0.body && notes0.body.notes) || []).find(n => n.id === "aa_c1");
  ok("§6 the banner's line names its draft", line && line.waits && line.link && line.link.draftId === "adr_c1", JSON.stringify(line));
  await api("POST", "/drafts/dismiss", admin, { drafts: [{ kind: "agent", id: line ? line.link.draftId : "adr_c1" }] });
  const bell1 = await api("GET", "/atlas/activity", admin);
  const notes1 = await api("GET", "/atlas/notes?place=communications", admin);
  const waiting1 = await api("GET", "/agent/waiting", admin);
  ok("§6 the banner × dismisses that same draft: archived, off Atlas's queue, the line no longer waits",
    (await q(`SELECT status FROM agent_drafts WHERE id='adr_c1'`))[0].status === "archived"
    && !((waiting1.body && waiting1.body.items) || []).some(i => i.id === "adr_c1")
    && !((notes1.body && notes1.body.notes) || []).some(n => n.id === "aa_c1" && n.waits), JSON.stringify(notes1.body));
  ok("§6 the bell's count drops at once", (bell1.body.waiting || 0) === (bell0.body.waiting || 0) - 1, { before: bell0.body.waiting, after: bell1.body.waiting });
  const approve = await api("POST", "/agent/waiting/agent_draft/adr_c1/approve", admin, {});
  ok("§6 a dismissed Atlas draft can't be approved", approve.status >= 400 && (await q(`SELECT status FROM agent_drafts WHERE id='adr_c1'`))[0].status === "archived", JSON.stringify({ s: approve.status, b: approve.body }));
  await api("POST", "/drafts/restore", admin, { drafts: [{ kind: "agent", id: "adr_c1" }] });
  const bell2 = await api("GET", "/atlas/activity", admin);
  ok("§6 restoring it makes the line wait again", bell2.body.waiting === bell0.body.waiting && (await q(`SELECT state, waits FROM atlas_actions WHERE id='aa_c1'`))[0].waits === true, { b0: bell0.body.waiting, b2: bell2.body.waiting });

  // A thank-you draft.
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,created_by,created_by_name) VALUES ('g_c1',$1,'d_c1_2',250,CURRENT_DATE,${sys})`, [ORG]);
  await q(`INSERT INTO thank_you_drafts (id,org_id,donor_id,gift_id,body) VALUES ('ty_c1',$1,'d_c1_2','g_c1','Dear Sorrel, thank you.')`, [ORG]);
  await api("POST", "/drafts/dismiss", admin, { drafts: [{ kind: "thank_you", id: "ty_c1" }] });
  const tys = await api("GET", "/thank-yous", admin);
  ok("§6 a thank-you draft dismisses too, and is kept", !((tys.body && tys.body.drafts) || []).some(d => d.id === "ty_c1") && (await q(`SELECT COUNT(*)::int AS n FROM thank_you_drafts WHERE id='ty_c1' AND archived_at IS NOT NULL`))[0].n === 1);

  // Ten at once.
  for (let i = 0; i < 10; i++) await md(`md_c1_b${i}`);
  const a1 = await audit();
  const bulk = await api("POST", "/drafts/dismiss", admin, { drafts: Array.from({ length: 10 }, (_, i) => ({ kind: "milestone", id: `md_c1_b${i}` })) });
  await new Promise(r => setTimeout(r, 300));
  const left = await q(`SELECT COUNT(*)::int AS n FROM milestone_drafts WHERE org_id=$1 AND id LIKE 'md_c1_b%' AND status='archived'`, [ORG]);
  ok("§6 bulk: ten dismissed in one go, all archived, one audit row", bulk.body && bulk.body.count === 10 && left[0].n === 10 && (await audit()) === a1 + 1, JSON.stringify(bulk.body));

  // Counts move without a reload: a dismiss is the "draft" kind, and the counts listen for it.
  const ch = await import("../client/src/lib/changes.js");
  const fs = require("fs");
  const src = f => fs.readFileSync(path.join(__dirname, "..", "client/src/components", f), "utf8");
  ok("§6 a dismiss or restore is announced as the draft kind",
    ch.kindsOfWrite("/drafts/dismiss", "POST").kinds.has("draft") && ch.kindsOfWrite("/drafts/restore", "POST").kinds.has("draft"));
  ok("§6 Home's waiting line, the bell and the banner re-read on it",
    /useChanged\(\["draft"\],\(\)=>\{loadAgentDaily\(\)/.test(src("Dashboard.jsx")) && /useChanged\(\["draft"\], c => \{ if \(c\.source !== "worker"\) load\(\); \}[),]/.test(src("AtlasBell.jsx"))
    && /useChanged\(\["draft"\], \(\) => load\(\)\)/.test(src("AtlasNote.jsx")));
}

// ── §7-§10 COMMS-3 ──────────────────────────────────────────────────────────
async function comms3({ admin, staff }) {
  const today = civilToday();
  // Made-up people: one with an email, one reachable only by post, one with neither. Each has given.
  await q(`INSERT INTO donors (id,org_id,name,email,imported_total,created_by,created_by_name) VALUES ('d_c3_em',$1,'Tamsin Orrell','tamsin.orrell@comms1.test',900,${sys})`, [ORG]);
  await q(`INSERT INTO donors (id,org_id,name,address,city,state,zip,imported_total,created_by,created_by_name) VALUES ('d_c3_mail',$1,'Ulric Penhale','1 Elm Street','Dover','DE','19901',400.25,${sys})`, [ORG]);
  await q(`INSERT INTO donors (id,org_id,name,imported_total,created_by,created_by_name) VALUES ('d_c3_none',$1,'Vesna Croft',50,${sys})`, [ORG]);
  const g = await api("POST", "/donors/d_c3_em/gifts", admin, { amount: 120, date: today, type: "one-time", payment_method: "check" });
  const list0 = await api("GET", "/thank-yous", admin);
  const draft = ((list0.body && list0.body.drafts) || []).find(d => d.donorId === "d_c3_em");
  ok("§7 a gift for Tamsin waits as a thank-you draft", g.status < 300 && !!draft, { gift: g.status, drafts: (list0.body.drafts || []).map(d => d.donorId) });
  if (!draft) return;

  // §7 opening it changes nothing anyone re-reads for.
  const r = await fetch(`${BASE}/thank-yous/${draft.id}/opened`, { method: "POST", headers: { Authorization: "Bearer " + admin, "Content-Type": "application/json" } });
  const changed = r.headers.get("x-steward-changed");
  const ch = await import("../client/src/lib/changes.js");
  const apiSrc = require("fs").readFileSync(path.join(__dirname, "..", "client/src/api.js"), "utf8");
  const seenOnly = (apiSrc.match(/const SEEN_ONLY = \[([^\n]*)\];/) || [])[1] || "";
  ok("§7 opening a draft answers X-Steward-Changed: none, so nothing re-reads for it", r.status === 200 && changed === "none", { status: r.status, changed });
  ok("§7 the browser announces no draft topic for it, by the header or by the fallback rule",
    !ch.kindsOfWrite(`/thank-yous/${draft.id}/opened`, "POST", null, changed).kinds.has("draft") && !ch.kindsOfWrite(`/thank-yous/${draft.id}/opened`, "POST").kinds.has("draft"));
  ok("§7 and does not throw away the reads it holds (a seen-only write)", seenOnly.includes("thank-yous") && new RegExp(seenOnly.split(", ").find(x => x.includes("thank-yous")).replace(/^\/|\/$/g, "")).test(`/thank-yous/${draft.id}/opened`), seenOnly);
  ok("§7 it is still recorded as opened", (await q(`SELECT opened_at FROM thank_you_drafts WHERE id=$1`, [draft.id]))[0].opened_at != null);

  // §8 I sent it, then a re-read straight after.
  const [ack0] = await q(`SELECT acknowledgement_sent, thanked_at FROM gifts WHERE id=$1`, [draft.giftId]);
  const sent = await api("POST", `/thank-yous/${draft.id}/sent`, admin);
  const after = await api("GET", "/thank-yous", admin);
  ok("§8 I sent it takes the draft out, and a re-read straight after does not bring it back",
    sent.status === 200 && !((after.body && after.body.drafts) || []).some(d => d.id === draft.id), { sent: sent.status });
  const [ack1] = await q(`SELECT acknowledgement_sent FROM gifts WHERE id=$1`, [draft.giftId]);
  const logged = await q(`SELECT id FROM interactions WHERE org_id=$1 AND metadata->>'draftId'=$2`, [ORG, draft.id]);
  ok("§8 it logged the thank-you in her name and marked the gift acknowledged", ack1.acknowledgement_sent === true && logged.length === 1);
  const undo = await api("POST", `/thank-yous/${draft.id}/unsent`, admin);
  const back = await api("GET", "/thank-yous", admin);
  const [ack2] = await q(`SELECT acknowledgement_sent, thanked_at FROM gifts WHERE id=$1`, [draft.giftId]);
  ok("§8 Undo puts it back: waiting again, the timeline line gone, the gift as it was",
    undo.status === 200 && ((back.body && back.body.drafts) || []).some(d => d.id === draft.id)
    && (await q(`SELECT id FROM interactions WHERE org_id=$1 AND metadata->>'draftId'=$2`, [ORG, draft.id])).length === 0
    && ack2.acknowledgement_sent === ack0.acknowledgement_sent && String(ack2.thanked_at) === String(ack0.thanked_at), { undo: undo.status, body: undo.body, ack0, ack2 });

  // §11 NUMBERS-11 item 1: Skip and its Undo, then Mark not thanked for good.
  const skip = await api("POST", `/thank-yous/${draft.id}/skip`, admin);
  const gone = await api("GET", "/thank-yous", admin);
  // SAFE-4 item 1: after the toast, the way back is a screen: the Skipped list (admin and staff) and Recent changes.
  // Red on main: /thank-yous/skipped is a 404 and Recent changes has no skip.
  const sk = await api("GET", "/thank-yous/skipped", admin), skStaff = await api("GET", "/thank-yous/skipped", staff);
  const rcSkip = (((await api("GET", "/recent-changes", admin)).body || {}).rows || []).find(r => r.kind === "thank_you_skipped" && r.id === `tys:${draft.id}`);
  ok("§SAFE-4 a skipped draft is on the Skipped list for admin and staff, and in Recent changes with Bring back",
    sk.status === 200 && (sk.body.drafts || []).some(d => d.id === draft.id) && skStaff.status === 200 && (skStaff.body.drafts || []).some(d => d.id === draft.id)
    && rcSkip && rcSkip.undoLabel === "Bring back" && rcSkip.undo && rcSkip.undo.path === `/thank-yous/${draft.id}/unskip`, { sk: sk.body, staff: skStaff.status, rcSkip });
  const unskip = await api("POST", `/thank-yous/${draft.id}/unskip`, admin);
  const back2 = await api("GET", "/thank-yous", admin);
  ok("§11 Skip takes the draft out and Skip's Undo puts it back",
    skip.status === 200 && !((gone.body && gone.body.drafts) || []).some(d => d.id === draft.id)
    && unskip.status === 200 && ((back2.body && back2.body.drafts) || []).some(d => d.id === draft.id), { skip: skip.status, unskip: unskip.status, body: unskip.body });
  ok("§SAFE-4 …and once back, it is off the Skipped list", !(((await api("GET", "/thank-yous/skipped", admin)).body || {}).drafts || []).some(d => d.id === draft.id));
  const readOr = f => { try { return require("fs").readFileSync(path.join(__dirname, "..", f), "utf8"); } catch { return ""; } };
  const dash = readOr("client/src/components/Dashboard.jsx"), words = readOr("client/src/lib/thankYouUndo.js");
  const rail = readOr("client/src/components/HomeRail.jsx");
  ok("§11 Home's Thank-yous count and the rail re-read after a draft or gift change (nothing fired steward:home-cards)",
    /useChanged\(\["gift", "draft", "task", "person", "totals"(?:, "[a-z]+")*\], m => \{[\s\S]{0,300}?loadCards\(\)/.test(rail) && /const loadCards = \(\) => \{[^\n]*apiFetch\("\/home\/cards"\)[^\n]*setCards\(/.test(rail));
  ok("§11 Home's Mark sent and Skip offer the shared Undo toast, naming the person and the gift, Undo through /unsent and /unskip",
    /offerUndo\(tyUndoOffer\(/.test(dash) && /\$\{what==="sent"\?"unsent":"unskip"\}/.test(dash)
    && /Marked \$\{gift\} thanked\./.test(words) && /Skipped the thank-you for \$\{gift\}/.test(words));
  // Marked sent, then the hour passes: Undo is closed, Mark not thanked is not.
  await api("POST", `/thank-yous/${draft.id}/sent`, admin);
  await q(`UPDATE thank_you_drafts SET sent_at = NOW() - interval '2 hours' WHERE id=$1`, [draft.id]);
  const late = await api("POST", `/thank-yous/${draft.id}/unsent`, admin);
  ok("§11 after an hour the toast's Undo says it stays sent", late.status === 409, { late: late.status });
  const nt = await api("POST", `/gifts/${draft.giftId}/not-thanked`, admin);
  const [g11] = await q(`SELECT thanked_at FROM gifts WHERE id=$1`, [draft.giftId]);
  const back3 = await api("GET", "/thank-yous", admin);
  const lines = await q(`SELECT id FROM interactions WHERE org_id=$1 AND metadata->>'draftId'=$2`, [ORG, draft.id]);
  ok("§11 Mark not thanked, for good: the gift not thanked, its draft waiting again, the Thank-you sent line gone",
    nt.status === 200 && g11.thanked_at == null && ((back3.body && back3.body.drafts) || []).some(d => d.id === draft.id) && lines.length === 0,
    { nt: nt.status, body: nt.body, thanked_at: g11.thanked_at, lines: lines.length });
  let audit = [];
  for (let k = 0; k < 20 && !audit.length; k++) {
    audit = await q(`SELECT entity_type, entity_id FROM fin_audit_log WHERE org_id=$1 AND request_path LIKE $2`, [ORG, `%/gifts/${draft.giftId}/not-thanked`]);
    if (!audit.length) await new Promise(r => setTimeout(r, 150));
  }
  const auditSkip = await q(`SELECT id FROM fin_audit_log WHERE org_id=$1 AND request_path LIKE $2`, [ORG, `%/thank-yous/${draft.id}/unskip`]);
  ok("§11 Mark not thanked and Skip's Undo each write the audit trail, the gift named", audit.length === 1 && audit[0].entity_id === draft.giftId && auditSkip.length === 1, { audit, auditSkip: auditSkip.length });
  const other = await api("POST", `/gifts/g_nobody_n11/not-thanked`, admin);
  ok("§11 Mark not thanked on a gift that is not this org's answers 404", other.status === 404, other.status);

  // §12 SAFE-3 item 5 (fleet: "Mark all as sent marked 39 thank-yous with no undo once the toast was gone; the audit
  // log said 'Recorded a gift' 39 times"). Mark all is one batch: one audit row naming it, one Recent changes row
  // with Undo, and the Undo puts every draft back and every gift as it was. Red on main: no Recent changes row.
  // Planted: drop thankYouBatch.recentRows from /recent-changes (routes/removal.js) → §12 red.
  {
    for (const [id, name] of [["d_c3_b1", "Wilhelmina Prestcott"], ["d_c3_b2", "Xavier Lunsford"]]) {
      await q(`INSERT INTO donors (id,org_id,name,email,created_by,created_by_name) VALUES ($1,$2,$3,$4,${sys})`, [id, ORG, name, `${id}@comms1.test`]);
      await api("POST", `/donors/${id}/gifts`, admin, { amount: 45, date: today, type: "one-time", payment_method: "check" });
    }
    const waiting = ((await api("GET", "/thank-yous", admin)).body.drafts || []);
    for (const d of waiting) await fetch(`${BASE}/thank-yous/${d.id}/opened`, { method: "POST", headers: { Authorization: "Bearer " + admin, "Content-Type": "application/json" } });
    const gids = waiting.map(d => d.giftId);
    const ack0 = await q(`SELECT id, acknowledgement_sent, thanked_at FROM gifts WHERE id = ANY($1) ORDER BY id`, [gids]);
    const tMark = (await q(`SELECT now() AS t`))[0].t;   // fin_audit_log is append-only: count this run's row only
    const all = await api("POST", "/thank-yous/mark-all-sent", admin);
    const N = waiting.length;
    ok(`§12 Mark all as sent marks the ${N} waiting and says so in one sentence, with its Undo`,
      all.status === 200 && all.body.marked === N && N >= 3 && all.body.sentence === `Marked ${N} thank-yous sent.` && all.body.undo && /\/thank-yous\/batches\/.+\/unsend$/.test(all.body.undo.path), all.body);
    let au = [];
    for (let k = 0; k < 20 && !au.length; k++) { au = await q(`SELECT summary, record_count FROM fin_audit_log WHERE org_id=$1 AND request_path='/thank-yous/mark-all-sent' AND created_at >= $2`, [ORG, tMark]); if (!au.length) await new Promise(r => setTimeout(r, 150)); }
    ok(`§12 the audit log names it once: "marked ${N} thank-yous sent", never "Recorded a gift"`,
      au.length === 1 && au[0].summary === `marked ${N} thank-yous sent` && Number(au[0].record_count) === N, au);
    const rc = ((await api("GET", "/recent-changes", admin)).body.rows || []).filter(r => r.kind === "thank_you_sent");
    ok("§12 Recent changes lists the batch with Undo, after the toast is gone (main: nothing)",
      rc.length === 1 && rc[0].sentence === `Marked ${N} thank-yous sent.` && rc[0].undo && rc[0].undo.path === all.body.undo.path, rc);
    const undo = await api(rc[0] ? rc[0].undo.method : "POST", rc[0] ? rc[0].undo.path : "/thank-yous/batches/none/unsend", admin, {});
    const back = ((await api("GET", "/thank-yous", admin)).body.drafts || []);
    const ack1 = await q(`SELECT id, acknowledgement_sent, thanked_at FROM gifts WHERE id = ANY($1) ORDER BY id`, [gids]);
    const lines = await q(`SELECT id FROM interactions WHERE org_id=$1 AND metadata->>'via'='thank_you_queue_all'`, [ORG]);
    ok(`§12 its Undo puts all ${N} back: waiting again, each gift as it was, the timeline lines gone`,
      undo.status === 200 && undo.body.back === N && waiting.every(d => back.some(x => x.id === d.id)) && JSON.stringify(ack1) === JSON.stringify(ack0) && lines.length === 0,
      { undo: undo.body, back: back.length, ack0, ack1, lines: lines.length });
    const rc2 = ((await api("GET", "/recent-changes", admin)).body.rows || []).filter(r => r.kind === "thank_you_sent");
    ok("§12 …and the batch leaves Recent changes", rc2.length === 0, rc2);
    const one = await api("POST", `/thank-yous/${waiting[0].id}/sent`, admin);
    const rc3 = ((await api("GET", "/recent-changes", admin)).body.rows || []).filter(r => r.kind === "thank_you_sent");
    ok("§12 one Mark sent is a row too, naming the person", one.status === 200 && rc3.length === 1 && /^Marked the thank-you to .+ sent\.$/.test(rc3[0].sentence), rc3);
    await api("POST", rc3[0] ? rc3[0].undo.path : "/x", admin, {});
  }

  // §9 the reach bar adds to Donors.
  const aud = (await api("GET", "/communications/audience", admin)).body || {};
  const reach = aud.reach || {};
  const parts = { email: {}, mail: {}, none: {}, ...Object.fromEntries((reach.parts || []).map(p => [p.id, p])) };
  let i = 0;
  const qq = (sql, args) => q(sql.replace(/\?/g, () => "$" + (++i)), args);
  const donors = await require("../shared/numbers/populations").population("donors").count({ query: (s, a) => { i = 0; return qq(s, a); }, orgId: ORG });
  ok("§9 has an email, mail only and no way to reach add to all donors (DEFINE-1's Donors)",
    reach.parts && reach.parts.length === 3 && parts.email.count + parts.mail.count + parts.none.count === donors && reach.total === donors && donors >= 3,
    { parts: reach.parts, total: reach.total, donors });
  const allSeg = (aud.segments || []).find(s => s.id === "all") || {};
  ok("§9 Ulric (a street, a city, a state) is mail only, Vesna is no way to reach, and All donors is the email part",
    parts.mail.count >= 1 && parts.none.count >= 1 && allSeg.count === parts.email.count, { mail: parts.mail, none: parts.none, all: allSeg.count });
  const mailRows = await api("GET", "/figures/reach-part/rows?part=mail&pageSize=100", admin);
  const gapSum = await api("GET", "/figures/reach-part/rows?part=mail&measure=sum&pageSize=1", admin);
  ok("§9 mail only opens its people, and the biggest gap foots to what they gave",
    mailRows.status === 200 && JSON.stringify(mailRows.body).includes("Ulric Penhale") && reach.gap && Math.round(Number(gapSum.body && gapSum.body.value) * 100) === Math.round(reach.gap.given * 100),
    { rows: mailRows.status, gap: reach.gap, figure: gapSum.body && gapSum.body.value });

  // §10 a zero Major card says why.
  await q(`UPDATE donors SET stage=NULL WHERE org_id=$1`, [ORG]);
  const major = ((await api("GET", "/communications/audience", admin)).body.segments || []).find(s => s.id === "major") || {};
  ok("§10 Major donors at 0 names no stages set, with Set stages for your top 40",
    major.count === 0 && major.zeroWhy && major.zeroWhy.noStages === true && /no one has a major-gift stage yet/i.test(major.zeroWhy.text) && major.zeroWhy.action && major.zeroWhy.action.to === "stage-top",
    major.zeroWhy);
  await q(`UPDATE donors SET stage='cultivate' WHERE id='d_c3_mail' AND org_id=$1`, [ORG]);
  const major2 = ((await api("GET", "/communications/audience", admin)).body.segments || []).find(s => s.id === "major") || {};
  ok("§10 once someone has a stage, it gives the other reason", major2.count === 0 && major2.zeroWhy && !major2.zeroWhy.noStages && !/stage yet/.test(major2.zeroWhy.text), major2.zeroWhy);
}

(async () => {
  try {
    const tok = await setup();
    await turnOnSentence(tok);
    await turningOnSendsNothing(tok);
    await invites();
    await oldDrafts();
    await dismissDrafts(tok);
    await comms3(tok);
    await require("./lib/comms4Checks")();   // §13-§15
    await require("./lib/fix209BulkChecks").thanks({ ok, api, q, login, bcrypt, civilToday });   // §16
  } catch (e) { ok("the suite ran without throwing", false, e.stack || e.message); }
  finally { await wipe().catch(() => {}); await closeDb(); summary(); }
})();
