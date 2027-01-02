// routes/mailTypes.js · SEND-GATE-2. WHAT STEWARD SENDS FOR YOU, AND THE ONE
// SWITCH FOR EACH.
//
//   GET  /mail-types                     Settings, "What Steward sends automatically": every email, its switch, who gets it, last sent
//   GET  /mail-types/status              the top bar's chip and Home's line
//   GET  /mail-types/:key/preview        what the email looks like (the last real one, or a sample)
//   POST /mail-types/:key                THE SWITCH. The one place an email type is turned on (with confirm and who gets it)
//   POST /mail-types/campaign/approval   FIX-322: does an admin approve campaign emails first? Off until an admin turns it on
//   GET  /going-out                      Next 7 days, Sent, Held
//   GET  /going-out/sent.csv             Sent, as a file
//   GET  /going-out/sent/:id             exactly what one person received
//   POST /going-out/skip                 Skip this person, for one email, for 7 days
//   POST /going-out/held/:id/send        send one held email, after a confirm
//   POST /donors/:id/auto-email          the donor's own setting: follows / always / never
//   POST /donors/auto-email/bulk         the same, for people picked on the Donors list
//   GET  /admin/orgs/:id/mail-types      super-admin: the same, read-only, for any org
//
// Every switch anywhere in Steward (Settings, an editor, Going out's Pause) is
// this one POST. Nothing else writes org_mail_types (tests/send-gate-2.test.js
// scans for it). Every change is one audit row, written by the audit
// middleware from req.audit, never by this file.
"use strict";
const express = require("express");
const TYPES = require("../server/mail/mailTypes");
const SEND_GATE = require("../server/mail/sendGate");
const SENDS_OFF = require("../server/outreach/sendsOff");   // SENDS-1: one master switch
const GOING = require("../server/mail/goingOut");
const ORG_TIME = require("../shared/numbers/orgTime");
const FACTS = require("../server/orgs/orgFacts");   // FIX-96: read when the setting changes, not on every donor opened
const { newId } = require("../server/shared/newId");   // IDS-1: every new row id is prefix + 20 hex

const routers = { r0: express.Router() };
const BULK_CAP = 25000;   // the same cap as GET /donors/ids (select all matching)
const fmtDay = d => d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" }) : null;

let typesForImpl = async () => [];
function mount(ctx) {
const { query, run, uuid, requireAuth, requireAdmin, requireSuperAdmin, checkWriteAccess, wrap, actor, resend, orgToday, orgTz,
  brandEmailHeaderHtml, donorFacingOrgName } = ctx;
const app = routers.r0;

async function superAdmin(req) {
  const [me] = await query("SELECT is_super_admin FROM users WHERE id = ?", [req.user.userId]);
  return !!(me && me.is_super_admin === true);
}
async function isAdmin(req) {
  // ACCESS-1: the role in this session's org.
  return (await require("../server/auth/access").liveRoleIn(req.user.userId, req.user.orgId)) === "admin";
}

// The org's switch (Jonathan's) and who moved it last.
// ATLAS-4 (Feel 3): "Steward turned email on for you on Nov 3" showed while
// every switch on the page was off. The line reads the switches as they are
// now: it is said only while email is actually going out (the org's switch on
// AND at least one type on), and it names who turned it on and when.
async function orgMail(orgId, onCount = null) {
  const [o] = await FACTS.rows(orgId, ["orgs"], `SELECT emails_enabled, donor_mail_set_at, donor_mail_set_by_name, onboarded_at, org_kind, is_demo_org FROM orgs WHERE id = ?`, [orgId]);
  // SENDS-1: the master is the org's Donor mail as the sweeps read it (onboarding and demo included).
  const on = !!o && o.emails_enabled === true && (await SENDS_OFF.master(orgId, o)).on;
  const n = onCount == null ? (await FACTS.rows(orgId, ["org_mail_types"], `SELECT COUNT(*)::int AS n FROM org_mail_types WHERE org_id = ? AND is_on = TRUE`, [orgId]))[0].n : onCount;
  return { on, setAt: o ? o.donor_mail_set_at : null, sentence: mailOnSentence(o, on, n, on && n > 0 ? await lastEmailChange(orgId) : null) };
}
// POLISH-9 (W-1107-Fundraising-20): the banner said "Jonathan turned email on
// Nov 3" (a stored string) while the switch said "Mike Henderson, Nov 6". It
// names the latest person who changed any email setting, read from the audit
// log (the org's switch and every type), never a stored string. A person not
// on this org's team (Steward's own staff) reads "Steward support".
async function lastEmailChange(orgId) {
  const [a] = await query(
    `SELECT a.created_at, a.actor_kind, a.user_name, u.name AS team_name
       FROM fin_audit_log a LEFT JOIN users u ON u.id = a.user_id AND u.org_id = a.org_id
      WHERE a.org_id = ? AND a.entity_type = 'org setting' AND (a.entity_id = ? OR a.entity_id LIKE ? || ':%')
        AND COALESCE(a.status_code, 200) < 400
      ORDER BY a.created_at DESC, a.id DESC LIMIT 1`, [orgId, orgId, orgId]).catch(() => []);
  if (!a) return null;
  return { at: a.created_at, who: String(a.team_name || "").trim() || "Steward support" };
}
function mailOnSentence(o, on, onCount, last) {
  if (!o || !on || !(onCount > 0)) return null;
  if (last) return `${last.who} last changed what sends on ${fmtDay(last.at)}.`;
  if (!o.donor_mail_set_at) return null;
  const who = String(o.donor_mail_set_by_name || "").trim() || "Steward support";
  return `${who} turned email on for you on ${fmtDay(o.donor_mail_set_at)}.`;
}

// Every type as the page shows it. One read of each table for the org.
typesForImpl = typesFor;   // COMMS-4: the same read for Communications (server/outreach/made.js)
async function typesFor(orgId) {
  const rows = await FACTS.rows(orgId, ["org_mail_types"], `SELECT type_key, is_on, audience, set_at, set_by_name FROM org_mail_types WHERE org_id = ?`, [orgId]);
  const by = new Map(rows.map(r => [r.type_key, r]));
  // ARCH-1: "this month" is the org's month, from its first midnight.
  const tz = await orgTz(orgId);   // ORG_TZ_SEAM_OK
  const mo = ORG_TIME.orgPeriodBounds(tz, "month", 0);
  const last = new Map((await FACTS.rows(orgId, ["auto_mail_sent"],
    `SELECT type_key, MAX(sent_at) AS last_at,
            COUNT(*) FILTER (WHERE ${ORG_TIME.orgDayWindowSql("sent_at", "?", "?", null)})::int AS month_n
       FROM auto_mail_sent WHERE org_id = ? GROUP BY type_key`, [mo.start, tz.timezone, orgId])).map(r => [r.type_key, r]));
  return TYPES.TYPES.map(t => {
    const r = by.get(t.key), l = last.get(t.key);
    const on = !!r && r.is_on === true;
    return {
      key: t.key, group: t.group, name: t.name, short: t.short, sentence: t.sentence, turnOn: t.turnOn, offLine: t.offLine, place: t.place,
      on, audience: on ? r.audience : null,
      since: on ? `On since ${fmtDay(r.set_at)} by ${r.set_by_name || "someone on your team"}`
        : r && r.set_at ? `Off since ${fmtDay(r.set_at)}, turned off by ${r.set_by_name || "someone on your team"}` : "Off. Nobody has turned it on yet",
      whoGetsIt: !on ? null : r.audience === "chosen" ? "Only donors you choose" : "Everyone, from now on",
      lastSentAt: l ? l.last_at : null,
      sentThisMonth: l ? l.month_n : 0,
      lastSent: l && l.last_at ? `Last sent ${fmtDay(l.last_at)} · ${l.month_n} this month` : "Not sent yet",
    };
  });
}

async function pagePayload(req, orgId) {
  const types = await typesFor(orgId);
  const mail = await orgMail(orgId, types.filter(t => t.on).length);
  const YES = require("../server/outreach/campaignYes");
  return {
    // FIX-322: is an admin's yes wanted first, and may this person give one? Answered by campaignYes.js, never here.
    campaignApprovalFirst: await YES.approvalFirst(orgId), mayYesCampaigns: req ? await YES.mayYes(req) : false,
    mailOn: mail.on, mailSentence: mail.sentence, mailSetAt: mail.setAt,
    header: (await import("../shared/mailHeader.js")).mailHeader({ mailOn: mail.on, types }),   // POLISH-8: read from the switches
    top: mail.on ? null : TYPES.ORG_OFF_TOP, waiting: TYPES.WAITING,
    canChange: req ? (await isAdmin(req)) && !(await superAdmin(req)) : false,
    groups: TYPES.GROUPS.map(g => ({ key: g.key, label: g.label, types: types.filter(t => t.group === g.key) })),
    always: Object.values(TYPES.EXEMPT).map(name => ({ name, sentence: TYPES.EXEMPT_SENTENCE })),
    onCount: types.filter(t => t.on).length,
  };
}

app.get("/mail-types", requireAuth, wrap(async (req, res) => {
  res.json(await pagePayload(req, req.user.orgId));
}));

// The top bar and Home. Three states: off, on (with a count), waiting.
app.get("/mail-types/status", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const on = (await typesFor(orgId)).filter(t => t.on);
  const mail = await orgMail(orgId, on.length);
  // SENDS-1: one master. With the org's email off every surface says Off, whatever is chosen below it.
  const state = !on.length || !mail.on ? "off" : "on";
  const list = on.map(t => t.short);
  const joined = list.length <= 1 ? list.join("") : list.slice(0, -1).join(", ") + " and " + list[list.length - 1];
  res.json({
    state, count: on.length, mailOn: mail.on, mailSentence: mail.sentence, mailSetAt: mail.setAt,
    chip: state === "off" ? "Automatic email: Off" : state === "on" ? `Automatic email: ${on.length} on` : TYPES.WAITING,
    short: state === "off" ? "Off" : state === "on" ? `${on.length} on` : "Waiting",
    home: state === "off" ? (on.length ? `Steward sends nothing on its own: email is off for your organization. ${joined.charAt(0).toUpperCase() + joined.slice(1)} will start only when Steward turns email on with you.` : "Steward sends nothing on its own. You decide what's automatic.")
      : state === "on" ? `Steward is sending ${joined} for you.`
      : `You've turned on ${joined}. ${TYPES.WAITING}.`,
    types: on.map(t => ({ key: t.key, short: t.short, whoGetsIt: t.whoGetsIt })),
  });
}));

// A preview: the last real one Steward made for this org (sent or held), or a
// sample in the org's own header.
app.get("/mail-types/:key/preview", requireAuth, wrap(async (req, res) => {
  const t = TYPES.BY_KEY[req.params.key];
  if (!t) return res.status(404).json({ error: "not_found" });
  const orgId = req.user.orgId;
  const [sent] = await query(`SELECT subject, html, sent_at FROM auto_mail_sent WHERE org_id = ? AND type_key = ? ORDER BY sent_at DESC LIMIT 1`, [orgId, t.key]);
  if (sent) return res.json({ subject: sent.subject, html: sent.html, note: `The last one Steward sent, ${fmtDay(sent.sent_at)}.` });
  const [held] = await query(`SELECT subject, payload, created_at FROM mail_blocked WHERE org_id = ? AND (type_key = ? OR kind = ANY(?::text[])) ORDER BY created_at DESC LIMIT 1`, [orgId, t.key, t.kinds]);
  if (held) {
    const p = typeof held.payload === "string" ? JSON.parse(held.payload) : held.payload;
    return res.json({ subject: held.subject, html: p.html || `<pre>${String(p.text || "")}</pre>`, note: `The last one Steward made and held, ${fmtDay(held.created_at)}.` });
  }
  // SWEEP-3: the org's own name (it read "your organization", because the
  // fallback passed was null) and the first name of its newest giver.
  const [o] = await query(`SELECT name FROM orgs WHERE id = ?`, [orgId]);
  const [d] = await query(`SELECT d.name FROM donors d JOIN gifts g ON g.donor_id = d.id AND g.org_id = d.org_id
                            WHERE d.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL ORDER BY g.date DESC NULLS LAST, g.id LIMIT 1`, [orgId]).catch(() => []);
  const s = GOING.sampleFor(t.key, d ? require("../shared/spokenName.cjs").spokenFirst(d.name) : "");
  const name = await donorFacingOrgName(orgId, o && o.name).catch(() => null) || (o && o.name) || "your organization";
  const header = await brandEmailHeaderHtml(orgId).catch(() => "");
  // DONOR-4 item 3: the ticket's sample shows the photo the real one carries (named, never stored, on a GET).
  const [pic] = t.key === "event_ticket" ? await require("../server/shared/startPhotos").pickStartPhotos(orgId, orgId, 1, { base: `${req.protocol}://${req.get("host")}` }).catch(() => []) : [];
  const photo = pic ? `<img data-email-photo="top" src="${String(pic.url).replace(/"/g, "&quot;")}" alt="" width="600" style="display:block;width:100%;max-width:600px;height:auto;margin:0 auto;border:0;">` : "";
  res.json({ subject: s.subject.replace(/\{org\}/g, name), html: header + photo + s.html.replace(/\{org\}/g, name), note: "A sample. The real one uses the donor's name and gift." });
}));

// FIX-322: "An admin approves campaign emails first." It sends nothing either way: an email that waits keeps waiting, and one
// already scheduled had its yes. Steward's own staff don't change it for an organization.
app.post("/mail-types/campaign/approval", requireAuth, requireAdmin, wrap(async (req, res) => {
  const on = (req.body || {}).on, { orgId } = req.user;
  if (typeof on !== "boolean") return res.status(400).json({ error: "on_required", sentence: "Say whether to turn it on or off." });
  if (await superAdmin(req)) return res.status(403).json({ error: "super_admin", sentence: "Someone at the organization changes this." });
  if (await require("../server/core/campaignApproval").setApprovalFirst(query, orgId, on)) {
    req.audit.entity("org setting", `${orgId}:campaign_approval`, "An admin approves campaign emails first");
    req.audit.action(on ? "turned on approval for campaign emails" : "turned off approval for campaign emails");
    req.audit.before({ on: !on }); req.audit.after({ on });
  } else req.audit.skip("already so");
  res.json(await pagePayload(req, orgId));
}));

// THE SWITCH. On needs `confirm: true` and who gets it; off is one click.
// Only an admin at the org changes it; a Steward super-admin never turns one on.
app.post("/mail-types/:key", requireAuth, requireAdmin, wrap(async (req, res) => {
  const t = TYPES.BY_KEY[req.params.key];
  if (!t) return res.status(404).json({ error: "not_found", sentence: "There's no such email." });
  const body = req.body || {};
  if (typeof body.on !== "boolean") return res.status(400).json({ error: "on_required", sentence: "Say whether to turn it on or off." });
  const on = body.on;
  const audience = on ? body.audience : null;
  if (on && !TYPES.AUDIENCES.includes(audience)) return res.status(400).json({ error: "who_required", sentence: "Choose who gets it: everyone, or only donors you choose." });
  if (on && body.confirm !== true) {
    return res.status(400).json({ error: "confirm_required",
      sentence: audience === "chosen" ? `${t.name} will go only to donors you set to Always include.` : t.turnOn });
  }
  if (on && await superAdmin(req)) return res.status(403).json({ error: "super_admin", sentence: "A Steward super-admin can't turn an email on. Someone at the organization turns it on." });
  const orgId = req.user.orgId;
  // "On since … by [name]": the person's name, not the sign-in address actor() stamps.
  const [me] = await query("SELECT name FROM users WHERE id = ?", [req.user.userId]);
  const who = { ...actor(req), name: (me && me.name) || actor(req).name };
  const [before] = await query(`SELECT is_on, audience FROM org_mail_types WHERE org_id = ? AND type_key = ?`, [orgId, t.key]);
  const wasOn = !!before && before.is_on === true;
  if (wasOn === on && (!on || before.audience === audience)) {
    req.audit.skip("already so");
    return res.json(await pagePayload(req, orgId));
  }
  // FIX-322: turned on by a Send, a Schedule or an Approve, which named every other email this lets go.
  const more = on && t.key === "campaign" && body.from === "send" ? await require("../server/outreach/campaignTurnOn").unnamed(query, req, body.box) : null;
  if (more) {
    req.audit.skip("another email was scheduled since the box was read, so nothing was turned on");
    return res.status(409).json({ error: "others_changed", sentence: "Another email was scheduled while you had this open, so Campaign emails are still off.", turnsOn: more });
  }
  // The one write of a type's switch, on or off.
  await run(
    `INSERT INTO org_mail_types (org_id, type_key, is_on, audience, set_at, set_by, set_by_name, created_by, created_by_name)
     VALUES (?,?,?,?,NOW(),?,?,?,?)
     ON CONFLICT (org_id, type_key) DO UPDATE SET is_on = EXCLUDED.is_on, audience = EXCLUDED.audience,
       set_at = NOW(), set_by = EXCLUDED.set_by, set_by_name = EXCLUDED.set_by_name`,
    [orgId, t.key, on, audience || (before && before.audience) || "everyone", who.id, who.name, who.id, who.name]);
  req.audit.entity("org setting", `${orgId}:${t.key}`, t.name);
  req.audit.action(on ? `turned on ${t.short}` : `turned off ${t.short}`);
  req.audit.before({ on: wasOn, who_gets_it: wasOn ? before.audience : null });
  req.audit.after({ on, who_gets_it: on ? audience : null, from: String(body.from || "settings").slice(0, 40) });
  res.json(await pagePayload(req, orgId));
}));

// ── Going out ────────────────────────────────────────────────────────────
// REDTEAM-1: a from/to that is not a day (a quote, a word) was a 500; it is no bound.
const dayOrNull = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : null;
app.get("/going-out", requireAuth, wrap(async (req, res) => {
  res.json(await GOING.goingOut(ctx, req.user.orgId, { type: req.query.type || null, from: dayOrNull(req.query.from), to: dayOrNull(req.query.to) }));
}));
app.get("/going-out/sent.csv", requireAuth, wrap(async (req, res) => {
  const out = await GOING.sentRows(ctx, req.user.orgId, { type: req.query.type || null, from: dayOrNull(req.query.from), to: dayOrNull(req.query.to), limit: 10000 });
  const esc = require("../server/shared/csvCell").csvCell;   // REDTEAM-1: a subject or name can start with =
  const lines = [["Sent", "Email", "Person", "Subject"].join(",")]
    .concat(out.map(r => [new Date(r.sentAt).toISOString(), r.typeName, r.name || "", r.subject || ""].map(esc).join(",")));
  req.audit && req.audit.action && req.audit.action("exported what Steward sent");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="steward-sent.csv"`);
  res.send(lines.join("\n") + "\n");
}));
app.get("/going-out/sent/:id", requireAuth, wrap(async (req, res) => {
  const [r] = await query(`SELECT s.*, d.name FROM auto_mail_sent s LEFT JOIN donors d ON d.id = s.donor_id AND d.org_id = s.org_id
                            WHERE s.id = ? AND s.org_id = ?`, [req.params.id, req.user.orgId]);
  if (!r) return res.status(404).json({ error: "not_found" });
  res.json({ id: r.id, subject: r.subject, html: r.html, sentAt: r.sent_at, name: r.name, typeName: (TYPES.BY_KEY[r.type_key] || {}).name });
}));
app.get("/going-out/held/:id", requireAuth, wrap(async (req, res) => {
  const [r] = await query(`SELECT subject, payload, created_at FROM mail_blocked WHERE id = ? AND org_id = ?`, [req.params.id, req.user.orgId]);
  if (!r) return res.status(404).json({ error: "not_found" });
  const p = typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload;
  res.json({ subject: r.subject, html: p.html || `<pre>${String(p.text || "")}</pre>` });
}));
app.post("/going-out/skip", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const t = TYPES.BY_KEY[req.body && req.body.typeKey];
  const donorId = req.body && String(req.body.donorId || "");
  if (!t || !donorId) return res.status(400).json({ error: "bad_request", sentence: "Say which email and which person." });
  const [d] = await query(`SELECT id, name FROM donors WHERE id = ? AND org_id = ? AND deleted_at IS NULL`, [donorId, req.user.orgId]);
  if (!d) return res.status(404).json({ error: "not_found" });
  const who = actor(req);
  await run(`INSERT INTO mail_skips (id, org_id, type_key, donor_id, until, created_by, created_by_name) VALUES (?,?,?,?,NOW() + INTERVAL '7 days',?,?)`,
    ["msk_" + uuid().replace(/-/g, "").slice(0, 14), req.user.orgId, t.key, d.id, who.id, who.name]);
  req.audit.entity("donor", d.id, d.name);
  req.audit.action(`skipped ${t.short} for 7 days`);
  res.json({ skipped: true, sentence: `${d.name} won't get ${t.short} for the next 7 days.` });
}));
// Send one held email. The row is claimed first, so a double click (or two
// people) sends it once; a send that does not go gives the claim back.
app.post("/going-out/held/:id/send", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const out = await sendHeld(req, req.params.id, null);
  res.status(out.status).json(out.body);
}));
const HELD_AGAIN = {
  do_not_ask: "They are marked do not ask for money, and this email asks for a gift.",
  do_not_contact: "They are marked do not contact.", unsubscribed: "They unsubscribed from your email.", unsubscribe: "They unsubscribed from your email.",
  complained: "They marked an earlier email as spam.", bounced: "Their address bounced, so nothing sent there arrives.", deceased: "They are marked deceased.",
};
async function sendHeld(req, heldId, donorId) {
  const { orgId } = req.user;
  if (req.body?.confirm !== true) return { status: 400, body: { error: "confirm_required", sentence: "Confirm to send this message." } };
  const who = actor(req);
  const [b] = await query(
    `UPDATE mail_blocked SET sent_at = NOW(), sent_by = ?, sent_by_name = ?
      WHERE id = ? AND org_id = ? ${donorId ? "AND donor_id = ?" : ""} AND sent_at IS NULL RETURNING *`,
    [who.id, who.name, heldId, orgId, ...(donorId ? [donorId] : [])]);
  if (!b) {
    const [had] = await query(`SELECT sent_at, sent_by_name FROM mail_blocked WHERE id = ? AND org_id = ?`, [heldId, orgId]);
    if (!had) return { status: 404, body: { error: "not_found" } };
    return { status: 409, body: { error: "already_sent", sentence: `Already sent${had.sent_by_name ? " by " + had.sent_by_name : ""}.` } };
  }
  const payload = typeof b.payload === "string" ? JSON.parse(b.payload) : b.payload;
  const to = SEND_GATE.recipientsOf(payload)[0];
  const giveBack = () => run(`UPDATE mail_blocked SET sent_at = NULL, sent_by = NULL, sent_by_name = NULL WHERE id = ?`, [b.id]);
  // FIX-125: a campaign, journey or sequence email that waited is decided again now, by the send's own decision. What the
  // person pressing Send overrides is the switch it waited on, never the donor's own marks: they
  // unsubscribed since, or they are marked do not ask for money and the email asks.
  const HELD = require("../server/outreach/heldAsks"), GIFT = require("../server/shared/heldGiftAsk");
  let forId = b.donor_id;
  const again = async (email, donorId, asks) => {
    const { reason } = await require("../server/boot/share").ctx.donorMailDecision(b.kind, email, orgId, { donorId, asks });
    return HELD_AGAIN[reason] ? { reason } : null; };
  try {
    // FIX-159: decided by the person, not only the address on the email (server/shared/heldGiftAsk.js). A reconnect note or a
    // proposed gift asks, whatever its words. A campaign, journey or sequence email asks when it says so.
    const gift = await GIFT.heldGift(query, orgId, b.kind, payload);
    let said = null;
    if (gift.asks) said = await GIFT.heldGiftRefusal(query, orgId, { donorId: b.donor_id, kind: b.kind, to });
    else if (b.kind === "campaign" || b.kind === "sequence") {   // sequence: a journey step too. Receipts, reminders and card notes are never decided by a mark
      const asks = await HELD.heldAsks(query, orgId, payload);
      said = await GIFT.heldMailRefusal(query, orgId, { donorId: b.donor_id, to, asks, decide: (email, donorId) => again(email, donorId, asks) });
      const names = said.reason ? null : await HELD.heldNamesTheDead(query, orgId, payload);   // FIX-132: it was written to a couple, and one has died since
      if (names) said = { reason: "greets_deceased", sentence: names };
    }
    else if (b.donor_id) {   // FIX-169: every other kind. Receipts, statements, tickets, card and monthly gift notices are stopped only by the Trash
      let who = await GIFT.heldWho(query, orgId, b.donor_id);
      // A sender that names nobody (a waitlist offer), or a row from before its sender said whose it was, holds whoever was found
      // at the address. Somebody else there is on file: it can be theirs, so they decide. These three always said whose they were.
      if (who.reason && !payload._stewardDonorId && !["receipt", "year_end", "pledge_reminder"].includes(b.kind)) who = (await GIFT.onFileAt(query, orgId, to)) || who;
      said = who;
      if (who.person && ["milestone", "workflow", "pledge_reminder"].includes(b.kind))
        said = await GIFT.heldMailRefusal(query, orgId, { donorId: who.person.id, to, asks: false, decide: (email, donorId) => again(email, donorId, false) });
    }
    if (gift.ended && !(said && said.reason)) said = { reason: "link_ended", sentence: GIFT.ENDED };
    if (said && said.reason) { await giveBack(); return { status: 409, body: { error: said.reason, sentence: said.sentence || `${HELD_AGAIN[said.reason]} Nothing was sent.` } }; }
    if (said) forId = said.person.id;   // merged since: the email and its timeline line are the living record's
  } catch (e) { await giveBack(); throw e; }   // it could not be decided, so it waits
  let out;
  try {
    const confirm = await SEND_GATE.recordStaffConfirm({ orgId, to, what: b.what, by: who, about: `held:${b.id}` });
    out = await resend.emails.send({ ...payload, _stewardOrgId: orgId, _stewardKind: b.kind || "supporter",
      _stewardDonorId: forId, _stewardConfirm: confirm });
  } catch (e) { out = { error: e }; }   // FIX-190: whole, so "never asked" is told from "may have gone"
  if (out && out.error) {
    await giveBack();
    if (require("../server/core/oneSend").isOnce(out.error)) return { status: 409, body: { error: out.error.code, sentence: out.error.sentence } };   // FIX-308
    const off = out.error.name === "org_mail_off";
    return { status: off ? 409 : 502, body: { error: off ? "donor_mail_off" : "send_failed",
      sentence: off ? "Email is off for your organization, so nothing was sent." : require("../server/core/whyNotSent").notSentSentence("The message", { error: out.error }) } };
  }
  if (forId) {
    const today = orgToday(await orgTz(orgId));   // ORG_TZ_SEAM_OK
    await run(`INSERT INTO interactions (id, org_id, donor_id, type, note, date, created_by, logged_by_name, metadata) VALUES (?,?,?,?,?,?,?,?,?)`,
      [newId("i"), orgId, forId, "email", `Email: ${b.subject || b.what} (sent by hand; it was held)`, today, who.id, who.name,
       JSON.stringify({ via: "held_send", heldId: b.id })]).catch(() => {});
  }
  req.audit.action("sent a held email");
  if (forId) req.audit.entity("donor", forId);
  return { status: 200, body: { sent: true, sentBy: who.name } };
}

// ── The donor's own setting ──────────────────────────────────────────────
// follows (default) · always (gets emails set to "Only donors I choose") ·
// never (gets no automatic email of any kind). `on: true|false` is the
// SEND-GATE-1 switch's body, read as always|follows.
const MODE_WORDS = { follows: "Follows your settings", always: "Always include", never: "Never" };
function modeFromBody(b) {
  if (b && TYPES.MODES.includes(b.mode)) return b.mode;
  if (b && typeof b.on === "boolean") return b.on ? "always" : "follows";
  return null;
}
const MODE_SQL = { follows: [false, false], always: [true, false], never: [false, true] };
const REFUSE_SUPER = { error: "super_admin", sentence: "A Steward super-admin can't set someone to Always include. Someone at the organization does." };
const auditRow = (r, mode, who) => ({
  entityType: "donor", entityId: r.id, label: r.name,
  before: { automatic_emails: MODE_WORDS[TYPES.modeOf(r)] },
  after: { automatic_emails: MODE_WORDS[mode], set_by: who.name },
});

app.post("/donors/auto-email/bulk", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const { orgId } = req.user;
  const mode = modeFromBody(req.body);
  if (!mode) return res.status(400).json({ error: "mode_required", sentence: "Choose follows your settings, always include or never." });
  const ids = Array.isArray(req.body.ids) ? [...new Set(req.body.ids.map(String))].slice(0, BULK_CAP) : [];
  if (!ids.length) return res.status(400).json({ error: "ids_required", sentence: "Pick at least one person." });
  if (mode === "always" && await superAdmin(req)) return res.status(403).json(REFUSE_SUPER);
  const [a, n] = MODE_SQL[mode];
  const rows = await query(
    `SELECT id, name, auto_email, auto_email_never FROM donors WHERE org_id = ? AND id = ANY(?::text[]) AND deleted_at IS NULL
        AND NOT (auto_email = ? AND auto_email_never = ?)`, [orgId, ids, a, n]);
  const n_ = rows.length, people = x => `${x.toLocaleString("en-US")} ${x === 1 ? "person" : "people"}`;
  if (req.body.confirm !== true) {
    req.audit && req.audit.skip && req.audit.skip("a count, nothing changed");
    return res.json({ preview: true, count: n_, already: ids.length - n_,
      sentence: n_ ? `Set automatic emails to ${MODE_WORDS[mode].toLowerCase()} for ${people(n_)}?`
        : `Everyone you picked is already set to ${MODE_WORDS[mode].toLowerCase()}.` });
  }
  if (Number(req.body.count) !== n_) {
    return res.status(409).json({ error: "count_changed", count: n_,
      sentence: `That is now ${people(n_)}, not ${Number(req.body.count) || 0}. Nothing was changed; confirm again.` });
  }
  const who = actor(req);
  let done = [];
  if (n_) {
    done = (await query(
      `UPDATE donors SET auto_email = ?, auto_email_never = ?, auto_email_by = ?, auto_email_by_name = ?, auto_email_at = NOW()
        WHERE org_id = ? AND id = ANY(?::text[]) AND deleted_at IS NULL AND erased_at IS NULL RETURNING id`,
      [a, n, who.id, who.name, orgId, rows.map(r => r.id)])).map(r => r.id);
    require("../server/erasure/refused").saved(req, done);   // FIX-283: counted as they are saved
    req.audit.action(`set automatic emails to ${MODE_WORDS[mode].toLowerCase()}`);
    req.audit.summary(`Set automatic emails to ${MODE_WORDS[mode].toLowerCase()} for ${people(done.length)} from the Donors list`, { count: done.length, entityType: "donor" });
    req.audit.perRecord(rows.filter(r => done.includes(r.id)).map(r => auditRow(r, mode, who)));
  } else req.audit.skip("nothing to change");
  res.json({ changed: done.length, already: ids.length - n_, mode });
}));

app.post("/donors/:id/auto-email", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const { orgId } = req.user;
  const mode = modeFromBody(req.body);
  if (!mode) return res.status(400).json({ error: "mode_required", sentence: "Choose follows your settings, always include or never." });
  if (mode === "always" && req.body.confirm !== true) return res.status(400).json({ error: "confirm_required", sentence: "Confirm to set this person to Always include." });
  if (mode === "always" && await superAdmin(req)) return res.status(403).json(REFUSE_SUPER);
  const [d] = await query(`SELECT id, name, auto_email, auto_email_never FROM donors WHERE id = ? AND org_id = ? AND deleted_at IS NULL`, [req.params.id, orgId]);
  if (!d) return res.status(404).json({ error: "not_found" });
  const who = actor(req);
  if (TYPES.modeOf(d) !== mode) {
    const [a, n] = MODE_SQL[mode];
    await run(`UPDATE donors SET auto_email = ?, auto_email_never = ?, auto_email_by = ?, auto_email_by_name = ?, auto_email_at = NOW() WHERE id = ? AND org_id = ?`,
      [a, n, who.id, who.name, d.id, orgId]);
    req.audit.action(`set automatic emails to ${MODE_WORDS[mode].toLowerCase()}`);
    req.audit.entity("donor", d.id, d.name);
    req.audit.before({ automatic_emails: MODE_WORDS[TYPES.modeOf(d)] });
    req.audit.after({ automatic_emails: MODE_WORDS[mode] });
  } else req.audit.skip("already so");
  res.json({ mode, autoEmail: mode === "always", by: who.name, at: new Date().toISOString() });
}));

// The profile's line and held mail.
app.get("/donors/:id/blocked-mail", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const d = await require("../server/core/personHas").live(orgId, req.params.id);
  if (!d) return res.status(404).json({ error: "not_found" });
  const mode = TYPES.modeOf(d);
  const mail = await orgMail(orgId);
  const types = (await typesFor(orgId)).filter(t => t.on);
  const reach = mode === "never" ? [] : types.filter(t => t.audience === "everyone" || mode === "always");
  const list = reach.map(t => t.short);
  const joined = list.length <= 1 ? list.join("") : list.slice(0, -1).join(", ") + " and " + list[list.length - 1];
  const line = `Automatic emails: ${MODE_WORDS[mode].toLowerCase()}`
    + (mode === "never" ? " · this person gets none" : list.length ? ` · ${joined} ${list.length === 1 ? "is" : "are"} on` : " · none are on")
    + (list.length && !mail.on ? ` (${TYPES.WAITING.toLowerCase()})` : "");
  const rows = await require("../server/core/personHas").read("outreach.heldMail", orgId, req.params.id, () => query(
    `SELECT id, kind, what, subject, created_at, sent_at, sent_by_name, held_reason, type_key FROM mail_blocked
      WHERE org_id = ? AND donor_id = ? AND (sent_at IS NULL OR sent_at > NOW() - INTERVAL '30 days')
      ORDER BY created_at DESC LIMIT 50`, [orgId, req.params.id]));
  res.json({ mode, modeWords: MODE_WORDS[mode], line, autoEmail: mode === "always", by: d.auto_email_by_name || null, at: d.auto_email_at || null,
    blocked: rows.map(r => ({ id: r.id, kind: r.kind, what: r.what, subject: r.subject,
      at: r.created_at, sentAt: r.sent_at, sentBy: r.sent_by_name,
      why: TYPES.reasonSentence(r.held_reason, TYPES.BY_KEY[r.type_key || TYPES.typeOfKind(r.kind)]) })) });
}));
app.post("/donors/:id/blocked-mail/:bid/send", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const out = await sendHeld(req, req.params.bid, req.params.id);
  res.status(out.status).json(out.body);
}));

// ── Super-admin, read-only ───────────────────────────────────────────────
app.get("/admin/orgs/:id/mail-types", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const [o] = await query(`SELECT id FROM orgs WHERE id = ?`, [req.params.id]);
  if (!o) return res.status(404).json({ error: "Org not found" });
  res.json(await adminTypes(o.id));
}));
app.get("/admin/orgs/:id/going-out", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const [o] = await query(`SELECT id FROM orgs WHERE id = ?`, [req.params.id]);
  if (!o) return res.status(404).json({ error: "Org not found" });
  res.json({ ...(await GOING.goingOut(ctx, o.id, {})), readOnly: true });
}));
app.get("/admin/orgs/:id/going-out/sent/:sid", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const [r] = await query(`SELECT subject, html FROM auto_mail_sent WHERE id = ? AND org_id = ?`, [req.params.sid, req.params.id]);
  if (!r) return res.status(404).json({ error: "not_found" });
  res.json({ subject: r.subject, html: r.html });
}));
app.get("/admin/orgs/:id/going-out/held/:hid", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const [r] = await query(`SELECT subject, payload FROM mail_blocked WHERE id = ? AND org_id = ?`, [req.params.hid, req.params.id]);
  if (!r) return res.status(404).json({ error: "not_found" });
  const p = typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload;
  res.json({ subject: r.subject, html: p.html || `<pre>${String(p.text || "")}</pre>` });
}));
}

// What would start the moment Donor mail goes on: the types on, who gets
// each, and the next 7 days' count. Read by the super-admin org panel and the
// Donor mail confirm (routes/billing.js).
async function adminTypes(orgId) {
  const ctx = adminTypes.ctx;
  const rows = await ctx.query(`SELECT type_key, is_on, audience, set_at, set_by_name FROM org_mail_types WHERE org_id = ?`, [orgId]);
  const by = new Map(rows.map(r => [r.type_key, r]));
  const next = await GOING.nextDays(ctx, orgId, { assumeMailOn: true }).catch(() => ({ groups: [] }));
  const nByType = new Map(next.groups.map(g => [g.typeKey, g.count]));
  const types = TYPES.TYPES.map(t => {
    const r = by.get(t.key);
    const on = !!r && r.is_on === true;
    return { key: t.key, name: t.name, short: t.short, on, audience: on ? r.audience : null,
      whoGetsIt: !on ? null : r.audience === "chosen" ? "chosen donors" : "everyone",
      since: on ? `On since ${fmtDay(r.set_at)} by ${r.set_by_name || "the organization"}` : "Off",
      next7: on ? (nByType.get(t.key) || 0) : 0 };
  });
  const on = types.filter(t => t.on);
  const total = on.reduce((s, t) => s + t.next7, 0);
  return { types,
    willStart: on.length
      ? `This will start: ${on.map(t => `${t.short} (${t.whoGetsIt})`).join(", ")}: ${total} ${total === 1 ? "email" : "emails"} in the next 7 days.`
      : "Nothing will start: the organization has not turned on any automatic email." };
}

module.exports = { routers, mount: ctx => { adminTypes.ctx = ctx; return mount(ctx); }, adminTypes, typesFor: orgId => typesForImpl(orgId) };
