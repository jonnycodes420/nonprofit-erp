// server/outreach/routes.js — campaigns, audiences and the communications hub.
//
// SPLIT-1: moved VERBATIM from routes/crm.js. Nothing in it changed.
//
// routes/crm.js mounts it: each router below sits inside crm.js's r0 or r1 at the
// place its routes held in the one file, so Express tries them in the same order.
// mount() runs once at the end of boot with server.js's ctx and what the helper
// modules hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") (scripts/lib/readSource.js).
const express = require("express");
const { CAMPAIGN_GIFT_MATCH, NOT_DELETED } = require("../money/campaignMatch");   // NUMBERS-1: which gifts count toward a campaign
const { withAmbientTransaction } = require("../../db");
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex
const { clockAsked } = require("../shared/clockAsked");   // FIX-222: the one reader of a picked time
// EMAIL-1 — a template rendered for one person (the send, the test, drafts).
const emailCompose = require("../mail/emailCompose");
const VER = require("./campaignVersion");   // FIX-164: which version of the email a save started from
const { sql } = require("../db/sql");
const BY_NAME = require("../money/campaignByName");   // FIX-124: the gifts that only say a campaign's name
const YES = require("./campaignYes");   // FIX-135: whose yes sends a campaign
const PEOPLE = require("./campaignPeople");   // FIX-181: and who that yes covers
const SEND = require("./campaignSend");   // FIX-201: a campaign on its way
const UNFILLED = require("../../shared/numbers/unfilled");   // FIX-277: what counts as a field nobody filled

const routers = {
  r0: express.Router(),
  r1: express.Router(),
};

function mount(ctx) {
const {
  DS, GR, PT_READY, UNDO_SECONDS, actor, brandEmailHeaderHtml, bulkSendAddressGate, campaignAudience,
  checkWriteAccess, displayNameCase, donorFacingOrgName, escapeHtml, filterBySegment, mailPolicy,
  orgSendingIdentity, orgToday, orgTz, orgTzName, pruneCampaignAssets, query,
  recordAssetPointerHistory, orgMaySendEmail, requireAdmin, requireAuth, resend,
  resolveOrgBrandTheme, resolveSegmentSpec, run, trashRow, unsubscribeEmailFooterHtml, uuid,
  wrap, queryTx, runTx, withTransaction,
} = ctx;
let PT = null;
PT_READY.then(m => { PT = m; });

// ── BUILD-88c C.2 — NEVER A BLANK BOX ─────────────────────────────────────
// Communications opened on an empty editor and a blinking cursor. That is the
// moment a fundraiser closes the tab: writing an appeal from nothing, in a box,
// with a send button underneath, is the hardest thing on the screen and Steward
// was asking for it first. Six real emails instead, in the org's own words and
// colours.
const templatesMod = () => import("../../shared/emailTemplates.js");
// FIX-72: the board report asks Outreach how many each campaign went to, the number its history opens.
ctx.reportHooks.withSentCounts = async (orgId, campaigns) => {
  const { sentCount } = await import("../../shared/campaignKind.js");
  return (await require("../mail/campaignDelivery").withDelivery(orgId, campaigns)).map(c => ({ ...c, sentCount: sentCount(c) }));
};
let app = routers.r0;

app.get("/campaigns/templates", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const T = await templatesMod();
  const [org] = await query("SELECT name, vocabulary_json FROM orgs WHERE id=?", [orgId]);
  const V = await import("../../shared/vocabulary.js");
  const vocab = (() => { try { return org?.vocabulary_json ? JSON.parse(org.vocabulary_json) : null; } catch { return null; } })();
  const t = V.makeT(vocab);
  const theme = await resolveOrgBrandTheme(orgId).catch(() => null);
  const dfName = await donorFacingOrgName(orgId, org?.name || "").catch(() => org?.name || "");
  const list = T.templatesFor({ orgName: dfName, t });
  // PARITY-1 E — which starters a person here has already made their own.
  const reviewedRows = await query("SELECT starter_key FROM email_starter_reviews WHERE org_id=?", [orgId]).catch(() => []);
  const reviewed = new Set(reviewedRows.map(r => r.starter_key));
  // SWEEP-3: a template card is filled with one of her donors (the newest giver), never the sample "Margaret".
  // FLOWS-19 item 1: picked and filled by previewPerson.js, the one fill the editor and the send use.
  const PP = require("./previewPerson");
  const sample = await PP.previewPerson(query, orgId, await PP.newestGiver(query, orgId)).catch(() => null);
  res.json({
    orgName: dfName,
    sampleDonor: sample,
    // The org's own colours and logo, so the gallery is THEIR email and not a
    // stock one with their name pasted in.
    brand: theme ? { band: theme.band, bandFg: theme.bandFg, logo: theme.logoDataUri || theme.logoAbsUrl || null, displayName: theme.displayName } : null,
    mergeFields: T.MERGE_FIELDS,
    templates: list.map(x => ({ key: x.key, label: x.label, blurb: x.blurb, subject: x.subject, body: x.body, reviewed: reviewed.has(x.key) })),
  });
}));

// PARITY-1 E — A STARTER BECOMES THE ORG'S OWN when somebody saves a campaign
// from it with its words changed. The comparison is against the starter as
// THIS org is offered it (its name, its vocabulary), by text rather than markup,
// so an editor's re-serialised HTML is not mistaken for an edit. A key that is
// not one of the org's starters is ignored, never stored.
async function markStarterReviewed(req, starterKey, body, campaignId) {
  const key = String(starterKey || "").slice(0, 60);
  if (!key) return;
  const orgId = req.user.orgId;
  const T = await templatesMod();
  const [org] = await query("SELECT name, vocabulary_json FROM orgs WHERE id=?", [orgId]);
  const V = await import("../../shared/vocabulary.js");
  const vocab = (() => { try { return org?.vocabulary_json ? JSON.parse(org.vocabulary_json) : null; } catch { return null; } })();
  const dfName = await donorFacingOrgName(orgId, org?.name || "").catch(() => org?.name || "");
  const tpl = T.templatesFor({ orgName: dfName, t: V.makeT(vocab) }).find(x => x.key === key);
  if (!tpl || !T.starterEdited(tpl, body)) return;
  await run(
    `INSERT INTO email_starter_reviews (org_id, starter_key, campaign_id, created_by, created_by_name)
     VALUES (?,?,?,?,?) ON CONFLICT (org_id, starter_key) DO NOTHING`,
    [orgId, key, campaignId || null, actor(req).id, actor(req).name]);
}

// The segment, as PEOPLE. "17 recipients" is a number; "17 sponsors, including
// Margaret Chen and Bob Harmon" is a group — and a name that should not be on
// the list is the only thing anybody actually notices.
app.post("/campaigns/segment-preview", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const T = await templatesMod();
  const seg = req.body?.segment && typeof req.body.segment === "object" ? req.body.segment : {};
  // FIX-26: the count is the send's own decision for each person, so the
  // number on the button is the number of messages the send creates.
  // FLOWS-15 item 1: the editor says whether its live blocks carry donor-only copy, so the count here
  // is the send's (never-givers left out until she writes a first-gift version or ticks them in).
  // FIX-125: and whether they ask for a gift; the send reads the saved email for itself.
  // FIX-134: the box before Approve asks for the mark of who this is, read before the number, and gives it back with the yes.
  const mark = req.body?.mark === true ? PEOPLE.markOf(await PEOPLE.says(query, orgId, seg)) : undefined;
  const says = { donorOnlyCopy: req.body?.donorOnlyCopy === true, asksForGift: req.body?.asksForGift === true };
  const aud = await campaignAudience({ segment: JSON.stringify(seg) }, orgId, says)
    .catch(() => ({ recipients: [], leftOut: [], leftOutCount: 0, orgGate: { send: false, reason: "unreadable" } }));
  const donors = aud.recipients;
  const [org] = await query("SELECT vocabulary_json FROM orgs WHERE id=?", [orgId]);
  const V = await import("../../shared/vocabulary.js");
  const vocab = (() => { try { return org?.vocabulary_json ? JSON.parse(org.vocabulary_json) : null; } catch { return null; } })();
  const t = V.makeT(vocab);
  // The vocabulary key for a giver is `giver`, not `donor` — asking for
  // "donor" returns null and the sentence reads "3 null, including Margaret".
  // BUILD-94 Part 2 — a segment that crosses types reads as PEOPLE. "6 donors"
  // under a Volunteers segment is exactly the contradiction this part removes,
  // and the org's own word for a giver is still wrong for a volunteer.
  const PERSON_SEGMENTS = new Set(["everyone", "volunteers", "staff_board"]);
  const noun = seg.mode === "recurring" ? t("monthly_giver", 2)
    : PERSON_SEGMENTS.has(seg.mode) ? "people"
    : t("giver", 2);
  const facts = list => ({ count: list.length, names: list.slice(0, 8).map(d => ({ id: d.id, name: displayNameCase(d.name || ""), email: d.email })),
    sentence: T.segmentSentence(list.length, list.slice(0, 2).map(d => displayNameCase(d.name || "")), noun) });
  // FLOWS-14 (W-1116-Fundraising-15X): the preview's gift is the last GIFT (shared/numbers/lastGift.js), never a refund row.
  // FLOWS-19 item 1: filled by previewPerson.js, as the starter cards are.
  // FIX-132: and greeted as the send greets them, both of a couple who share the address.
  const WHO = require("./whoIsGreeted"), shown = donors[0] ? (await WHO.greetedIn(orgId, aud, donors[0])).person : null;
  const withoutAnswer = (await import("../../shared/asksForGift.js")).withoutAnswer(seg);
  // FIX-322: when an admin's Send is what turns Campaign emails on, `ifOn` is this same answer for once they are on.
  const turnsOn = await require("./campaignTurnOn").sendTurnsOn(query, req, aud.orgGate, req.body?.campaignId);
  const onAud = turnsOn ? await campaignAudience({ segment: JSON.stringify(seg) }, orgId, { ...says, asIfOn: true }) : null;
  const first = shown ? await require("./previewPerson").previewPerson(query, orgId, { ...shown, name: displayNameCase(shown.name || "") }) : null;
  res.json({
    ...facts(donors), mark,
    ...(onAud ? { ifOn: { ...facts(onAud.recipients), audience: await audienceLine(orgId, onAud, noun, req), turnsOn,
      whoSource: { key: "campaign-audience", segment: withoutAnswer, donorOnlyCopy: says.donorOnlyCopy, asksForGift: onAud.asks === true, ifOn: true } } } : {}),
    // The first recipient is whose name the preview shows, so what she reads on
    // the right of the screen is the email the first person will get.
    // SWEEP-3: with the gift and total the send fills (legacyCampaignBody).
    // POLISH-9: the preview reads as this audience will (anyone in it who never gave).
    audienceNoGift: [...donors, ...aud.leftOut.flatMap(g => g.people)].some(d => !(Number(d.total_giving) > 0)),
    // FLOWS-12 item 1: how many this send reaches have never given (shared/numbers/neverGave.js),
    // so the editor can say so and the preview can flag a letter that thanks them for giving.
    // FLOWS-15: over the whole audience, not only who can get it today (Campaign emails off left it "0").
    audienceNeverGiven: require("../../shared/numbers/neverGave").countNeverGave([...donors, ...aud.leftOut.flatMap(g => g.people)]),
    // FLOWS-15 item 1: never-givers this letter leaves out, and how many a tick would bring in.
    neverGivenLeftOut: (aud.leftOut.find(g => g.reason === "no_first_gift_version") || { count: 0 }).count,
    neverGiverOutcome: aud.neverGiverOutcome || "no_claim",
    first: first ? { ...first, firstName: first.firstName || "Margaret" } : null,
    // Who the segment holds and this send will not reach, by reason, with the
    // first names of each so "3 left out" opens onto people, not a number.
    leftOutCount: aud.leftOutCount,
    leftOut: aud.leftOut.map(g => ({
      reason: g.reason, count: g.count,
      people: g.people.slice(0, 25).map(d => ({ id: d.id, name: displayNameCase(d.name || "") })),
    })),
    // The organisation itself sends no mail (the demonstration org, or mail
    // switched off): nobody gets it, said once rather than per person.
    orgSends: !!(aud.orgGate && aud.orgGate.send),
    orgReason: aud.orgGate && !aud.orgGate.send ? aud.orgGate.reason : null,
    // EDITOR-1 · ONE LINE THAT ADDS UP. Everyone in the segment is either
    // somebody this email can reach now or in exactly one group that says why
    // not; while Donor mail is off (or this is the demonstration org) the
    // people it would reach are that group. The Send button reads `wouldReach`
    // and is never live while `sendable` is 0, with `blocked` as its reason.
    audience: await audienceLine(orgId, aud, noun, req),
    // DONOR-3 item 2: what "Who it goes to" opens: the campaign-audience source, asked the same question.
    whoSource: { key: "campaign-audience", segment: withoutAnswer, donorOnlyCopy: says.donorOnlyCopy, asksForGift: aud.asks === true },
    // FIX-125: how many here are marked do not ask for money, whatever she says about this email. 0 and the box isn't shown.
    markedNoAsk: aud.markedNoAsk || 0,
    // CAMPAIGN-2 item 2: what a giving level means, with this org's cut points.
    ...(seg.mode === "byTier" ? { tierSentence: await require("./campaignTiers").tierSentence(orgId) } : {}),
  });
}));

const AUDIENCE_WORDS = {
  no_email: n => `${n === 1 ? "has" : "have"} no email address`,
  auto_email_off: n => `${n === 1 ? "has" : "have"} automatic email off`,
  // TRUST-1: SEND-GATE-2's reasons, as a campaign now reads them.
  donor_never: () => "set to Never", not_chosen: () => "not chosen for campaign emails",
  type_off: () => "wait until Campaign emails are on", skipped: () => "skipped for campaign emails",
  deceased: () => "deceased", do_not_contact: () => "marked do not contact",
  unsubscribed: n => `${n === 1 ? "has" : "have"} unsubscribed`, unsubscribe: n => `${n === 1 ? "has" : "have"} unsubscribed`,
  bounced: n => `${n === 1 ? "has an address that bounced" : "have addresses that bounced"}`,
  do_not_ask: () => "marked do not ask for money",   // FIX-125
  in_trash: () => "in the Trash", nobody_found: () => "no longer in Steward",   // FIX-169
  complained: n => `marked a past email as spam`, blocked_address: () => "on the list Steward never mails",
  sample_donor: () => "sample records, not real people",
  no_first_gift_version: n => `${n === 1 ? "has" : "have"} never given and wait for a first-gift version`,   // FLOWS-15 item 1
  same_address: n => `${n === 1 ? "shares an address" : "share an address"} with someone already in it, so the email goes once`,   // DEFINE-1
};
async function audienceLine(orgId, aud, noun, req = null) {
  const [o] = await query("SELECT name FROM orgs WHERE id=?", [orgId]);
  const orgName = displayNameCase(await donorFacingOrgName(orgId, (o && o.name) || "").catch(() => (o && o.name) || ""));
  const groups = aud.leftOut.map(g => ({ reason: g.reason, count: g.count,
    sentence: `${g.count.toLocaleString()} ${(AUDIENCE_WORDS[g.reason] || (() => `can't get it (${g.reason.replace(/_/g, " ")})`))(g.count)}`,
    people: g.people.slice(0, 25).map(d => ({ id: d.id, name: displayNameCase(d.name || "") })) }));
  const wouldReach = aud.recipients.length;
  const off = !(aud.orgGate && aud.orgGate.send);
  const offReason = off ? aud.orgGate.reason : null;
  const orgs = /s$/i.test(orgName) ? `${orgName}'` : `${orgName}'s`;
  const offWords = offReason === "demo_org" ? "can't get email: nothing is sent from the demonstration organization"
    : offReason === "not_onboarded" ? `can't get email until ${orgs} donor file is in`
    : `can't get email while Donor mail is off for ${orgName}`;
  if (off && wouldReach) groups.push({ reason: "org_" + (offReason || "off"), count: wouldReach, sentence: `${wouldReach.toLocaleString()} ${offWords}`,
    people: aud.recipients.slice(0, 25).map(d => ({ id: d.id, name: displayNameCase(d.name || "") })) });
  const sendable = off ? 0 : wouldReach;
  const total = sendable + groups.reduce((n, g) => n + g.count, 0);
  const blocked = off ? (offReason === "demo_org" ? "Nothing is sent from the demonstration organization."
      : offReason === "not_onboarded" ? `Email turns on once ${orgs} donor file is in.`
      : `Donor mail is off for ${orgName}, so nothing is sent until it is turned on.`)
    : sendable === 0 && groups.some(g => g.reason === "type_off") ? "Campaign emails are off, so this campaign waits until they are turned on in Settings, Automatic email."
    : sendable === 0 ? (total ? "Nobody in this group can get this email." : "Nobody is in this group yet.") : null;
  // COMMS-1: where the audience waits on Campaign emails, say where they are turned on.
  const TURN = require("./campaignTurnOn");
  const turnOn = TURN.turnOnNote({ off: groups.some(g => g.reason === "type_off"), isAdmin: TURN.isAdminReq(req) });
  // CAMPAIGN-2 item 3: what the org is waiting on leads, over the whole audience.
  const orgWhy = !off ? null : offReason === "demo_org" ? "nothing is sent from the demonstration organization."
    : offReason === "not_onboarded" ? `email turns on once ${orgs} donor file is in.` : `Donor mail is off for ${orgName}.`;
  const canReceive = require("./canReceive").canReceiveHeadline({ total, groups, orgWhy });
  return {
    total, sendable, wouldReach, blocked, groups, noun, turnOn, canReceive,
    line: `${total.toLocaleString()} ${noun} \u00b7 ${sendable.toLocaleString()} can get this email${groups.length ? ": " + groups.map(g => g.sentence).join(" \u00b7 ") : ""}.`,
  };
}

// EDITOR-1 · A CAMPAIGN'S HISTORY: every save, approval, schedule and send of
// it, from the one audit trail (middleware/auditTrail.js), newest first. Reading only.
app.get("/campaigns/:id/history", requireAuth, wrap(async (req, res) => {
  const [c] = await query("SELECT id FROM campaigns WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!c) return res.status(404).json({ error: "Campaign not found" });
  const rows = await query(`SELECT id, created_at, user_id, user_name, actor_kind, request_method, request_path FROM fin_audit_log
                             WHERE org_id=? AND entity_id=? AND request_path LIKE '/campaigns%' ORDER BY created_at DESC LIMIT 50`, [req.user.orgId, c.id]).catch(() => []);
  const named = await require("../../middleware/auditTrail").resolveAuditNames(rows, req.user.orgId);   // FIX-322: a person's row holds their id; the name is read here, as /audit reads it
  const what = r => { const p = String(r.request_path || "");
    return /\/send$/.test(p) ? "Sent" : /\/test$/.test(p) ? "Sent a test" : /\/(request-approval)$/.test(p) ? "Asked for approval" : /\/approve$/.test(p) ? "Approved"
      : /\/(unapprove|withdraw-approval)$/.test(p) ? "Approval taken back" : r.request_method === "POST" ? "Started" : "Saved"; };
  res.json({ versions: named.map(r => ({ id: r.id, at: r.created_at, byName: r.user_name || (r.actor_kind === "system" ? "Steward" : "someone on your team"), what: what(r) })) });
}));

// POLISH-3 · WHAT ELEANOR WILL SEE. A template campaign's preview is the
// send's own render (emailCompose.render on the campaign's blocks, with one
// real person's fields and the real footer), for the person the composer
// names: the first on the list, or whoever it asks for. It used to show
// campaigns.body, a snapshot taken when the campaign was made, which the demo's
// seeded campaign never had, so the right of the screen was blank. Reading
// only: nothing is written and nothing is sent.
app.post("/campaigns/:id/preview", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [campaign] = await query("SELECT * FROM campaigns WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!campaign) return res.status(404).json({ error: "Campaign not found" });
  if (!emailCompose.hasBlocks(campaign)) return res.status(400).json({ error: "not_from_template", sentence: "This campaign is written in the editor, not built from a template." });
  let donor = null;
  const seg = req.body && req.body.segment && typeof req.body.segment === "object" ? JSON.stringify(req.body.segment) : campaign.segment;
  const wanted = req.body && req.body.donorId ? String(req.body.donorId) : null;
  if (wanted) [donor] = await query("SELECT * FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL", [wanted, orgId]);
  if (!donor) {
    const aud = await campaignAudience({ ...campaign, segment: seg }, orgId).catch(() => ({ recipients: [] }));
    donor = aud.recipients[0] || null;
  }
  // FLOWS-15 item 1: a never-giver this letter leaves out is shown as that, never as the letter.
  if (donor && require("../../shared/numbers/neverGave").neverGave(donor) && await require("./firstGiftRule").outcomeFor(campaign) === "left_out") {
    const PG = await import("../../shared/pastGiving.js");
    return res.json({ html: "", problems: [], notSent: PG.notSentSentence(displayNameCase(donor.name || "").split(/\s+/)[0]), subject: "",
      person: { id: donor.id, name: displayNameCase(donor.name || "") } });
  }
  const ctx = await emailCompose.orgRenderContext(orgId);
  const fields = donor
    ? await emailCompose.personFields(ctx, await require("./whoIsGreeted").previewedAs(orgId, donor, { ...campaign, segment: seg }), { campaignName: campaign.name || "" })
    : emailCompose.sampleFields(ctx, { name: "", email: "", campaignName: campaign.name || "" });
  const r = await emailCompose.render(ctx, { blocks: campaign.email_blocks, subject: campaign.subject, preheader: campaign.preheader, fields, mode: "send" });
  const footer = await unsubscribeEmailFooterHtml((donor && donor.email) || "you@example.org", orgId, "campaign");
  // A copy the send would refuse still shows, drawn the way the template
  // editor draws it, with what to fix said beside it.
  const shown = r.problems.length
    ? await emailCompose.render(ctx, { blocks: campaign.email_blocks, subject: campaign.subject, preheader: campaign.preheader, fields, mode: "preview" })
    : r;
  const html = emailCompose.withFooter(shown, footer, "") || shown.html;
  res.json({
    html, problems: r.problems, sentence: r.problems.length ? emailCompose.refusalSentence(r.problems) : null,
    subject: await emailCompose.subjectFor(campaign.subject, fields),
    person: donor ? { id: donor.id, name: displayNameCase(donor.name || "") } : null,
  });
}));

const { EDITABLE, YES_GONE } = YES;
const inside = client => (sql, args) => queryTx(client, sql, args);
// FIX-181: a retired campaign's email doesn't go out, so nobody is told it is approved, scheduled or on its way.
const RETIRED = { error: "campaign_retired", message: "This campaign was retired, so its email doesn't go out. Make a copy of it to send." };

// POLISH-3 · BACK TO CAMPAIGN. A campaign keeps its own copy of the template's
// blocks (so a scheduled send sends what it holds). When she opened the
// template from this campaign to change its words, coming back takes the
// template's words into the campaign. Only a campaign that has not gone; an
// yes covers the words it was given for, exactly as an edit through PUT does (FIX-135).
app.post("/campaigns/:id/take-template", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [c] = await query("SELECT * FROM campaigns WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!c) return res.status(404).json({ error: "Campaign not found" });
  if (!c.template_id || !emailCompose.hasBlocks(c)) return res.status(400).json({ error: "not_from_template" });
  if (!EDITABLE.includes(c.status)) return res.status(409).json({ error: "already_sent", sentence: "This campaign has gone, so its words stay as they were sent." });
  const t = await emailCompose.templateFor(orgId, c.template_id);
  if (!t) return res.status(404).json({ error: "template_not_found" });
  const blocks = emailCompose.toArray(t.blocks);
  if (c.status === "scheduled" && await refusedUnfilled(res, { ...c, email_blocks: blocks, subject: t.subject, preheader: t.preheader }, orgId, { typedOnly: true })) return;
  const admin = await YES.mayYes(req);
  // FIX-135: read and written under one lock, so the yes is asked about the campaign as it stands.
  const took = await withTransaction(async client => {
    if (admin) await PEOPLE.turn(inside(client), orgId);
    const [now] = await queryTx(client, "SELECT * FROM campaigns WHERE id=? AND org_id=? FOR UPDATE", [c.id, orgId]);
    if (!now || !EDITABLE.includes(now.status)) return "gone";
    const after = { ...now, email_blocks: blocks, subject: t.subject || "", preheader: t.preheader || "" };
    if (!YES.changed(now, after)) { if (admin) await PEOPLE.keepYes(inside(client), orgId, now); return { row: now, changed: false }; }
    const next = YES.statusFor({ act: "save", admin, was: now, wants: now.status, at: now.scheduled_at, changed: true });
    const ask = YES.asked({ was: now, status: next.status, by: actor(req) });
    const [row] = await queryTx(client, sql`UPDATE campaigns SET email_blocks=${JSON.stringify(blocks)}::jsonb, subject=${after.subject}, preheader=${after.preheader}, status=${next.status},
      updated_at=NOW()${next.yesGone ? YES_GONE : sql.empty}${ask} WHERE id=${c.id} AND org_id=${orgId} RETURNING *`);
    if (admin) await PEOPLE.keepYes(inside(client), orgId, row);
    return { row, changed: true };
  });
  if (took === "gone") return res.status(409).json({ error: "already_sent", sentence: "This campaign has gone, so its words stay as they were sent." });
  res.json({ campaign: await VER.withVersion(took.row), changed: took.changed });
}));

// SEND ME A TEST — one copy, to the person pressing the button, under whatever
// sending identity is in force. It is not a recipient: no `campaign_recipients`
// row, no interaction on anybody's record, and the campaign's own count does
// not move. A test that counted would make every campaign's numbers wrong by
// one, forever.
app.post("/campaigns/:id/test", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [campaign] = await query("SELECT * FROM campaigns WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!campaign) return res.status(404).json({ error: "Campaign not found" });
  const [me] = await query("SELECT email, name FROM users WHERE id=? AND org_id=?", [req.user.userId, orgId]);
  const to = String(req.body?.to || me?.email || "").trim();
  if (!to) return res.status(400).json({ error: "No address to send the test to." });
  // SENDS-2 item 5: her own address however it is typed (Ana@x.org is ana@x.org), as the template test reads it.
  if (to.toLowerCase() !== String(me?.email || "").toLowerCase()) return res.status(403).json({ error: "test_to_self",
    message: "A test goes to you. Sending a draft to somebody else is a send, and it belongs on the campaign." });

  const T = await templatesMod();
  const [org] = await query("SELECT * FROM orgs WHERE id=?", [orgId]);
  const first = String(me?.name || "").trim().split(/\s+/)[0] || "Margaret";
  const testNote = `<div style="margin-top:28px;padding-top:14px;border-top:1px solid #e5e0d5;font-family:'DM Sans',Helvetica,Arial,sans-serif;font-size:12px;color:#6b6560;">
         This is a test of "${escapeHtml(campaign.name || "")}". Nobody else received it, and it is not counted.
       </div>`;
  // EMAIL-1 — a template campaign's test is rendered exactly as the send
  // renders it, with her own name in it and the real footer where the
  // renderer left its slot. A copy the send would refuse is refused here too.
  let blocksHtml = null;
  let testSubject = campaign.subject || campaign.name || "";
  // FLOWS-3: read as the person the preview shows (req.body.as), never a sample gift.
  const asPerson = await require("./testAsPerson").personFields(query, orgId, req.body && req.body.as, campaign);
  if (emailCompose.hasBlocks(campaign)) {
    const ctx = await emailCompose.orgRenderContext(orgId);
    const testFields = { ...emailCompose.sampleFields(ctx, { name: me?.name || "", email: to, campaignName: campaign.name || "" }), ...(asPerson ? asPerson.fields : {}) };
    const r = await emailCompose.render(ctx, {
      blocks: campaign.email_blocks, subject: campaign.subject, preheader: campaign.preheader,
      fields: testFields,
      mode: "send" });
    if (r.problems.length) return res.status(400).json({ error: "email_not_ready", message: emailCompose.refusalSentence(r.problems), problems: r.problems });
    blocksHtml = emailCompose.withFooter(r, await unsubscribeEmailFooterHtml(to, orgId, "campaign") + testNote, "");
    testSubject = await emailCompose.subjectFor(campaign.subject, testFields);
  }
  const html = blocksHtml || await brandEmailHeaderHtml(orgId)
    + T.renderMergeFields(campaign.body || "", {
        first_name: first, donor_name: me?.name || first, greeting: first,
        org_name: displayNameCase(org?.name || ""),
        // FLOWS-19 item 1: a test read as a person carries their last real gift (or none), never the sample.
        gift_amount: asPerson ? asPerson.fields.last_gift_amount : "$250", total_giving: "$4,150",
        year: String(new Date().getUTCFullYear()),
      })
    + testNote;
  const identity = await orgSendingIdentity(orgId);
  // SENDS-3 item 2: a refusal says why in words (409), never a bare 502.
  const TW = require("../mail/testSendWords");
  const before = TW.refusalBefore(org);
  if (before) return res.status(409).json({ ...before, message: before.sentence });
  let delivered = false;
  if (process.env.RESEND_API_KEY) {
    let failed = null;
    try {
      TW.taken(await resend.emails.send({
        from: identity.from, ...(identity.replyTo ? { replyTo: identity.replyTo } : {}),
        to, subject: `[Test] ${testSubject}`,
        _stewardOrgId: orgId, _stewardKind: "campaign_test",   // MAIL-1: waits for onboarding like the campaign
        html: blocksHtml ? html : T.renderMergeFields(html, { first_name: first }),
      }));
      delivered = true;
    } catch (e) { failed = e; }
    if (failed) {
      console.error("[campaign] test send failed:", failed.message);
      const w = TW.afterError(failed, "campaign");
      return res.status(w.status).json({ ...w.body, message: w.body.message || w.body.sentence });
    }
  }
  res.json({ sent: delivered, to, from: identity.from, verified: identity.verified, counted: false, as: asPerson ? asPerson.person : null, subject: `[Test] ${testSubject}` });
}));

// ── EMAIL-1 · WAITING FOR APPROVAL ────────────────────────────────────────
// Somebody writes a campaign and asks an admin to approve it. While it waits
// its status is `awaiting_approval`, which the scheduler never picks up (it
// reads status='scheduled' only). FIX-135: whose yes schedules is campaignYes.js. An admin's Schedule in the editor
// schedules it too (FIX-134). Approving stamps who and when and makes it `scheduled`; with no send time it waits as an approved draft. Undo is
// /unapprove, back to waiting.
async function campaignForApproval(req, res) {
  const [c] = await query("SELECT * FROM campaigns WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!c) { res.status(404).json({ error: "Campaign not found" }); return null; }
  return c;
}

app.post("/campaigns/:id/request-approval", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  // FIX-164: from the editor it names the version its save left, so a save or a yes landing in between isn't put back to waiting.
  const version = VER.sentVersion(req.body && req.body.version);
  const [c] = await query("SELECT * FROM campaigns WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!c) return version ? VER.refuseDeleted(req, res) : res.status(404).json({ error: "Campaign not found" });
  if (version && VER.hasGone(c)) return VER.refuseGone(req, res);
  // FIX-135: the editor saves first, and saving a change to a scheduled one already sends it back
  // to waiting. Asking then is the same ask, never a refusal.
  if (c.retired_at) return res.status(409).json(RETIRED);
  if (!EDITABLE.includes(c.status)) {
    return res.status(400).json({ error: "not_a_draft", message: "Only a draft or a scheduled campaign can be sent for approval." });
  }
  const pre = await emailCompose.campaignPreflight(c, req.user.orgId);
  if (!pre.ok) return res.status(400).json({ error: "email_not_ready", message: pre.message, problems: pre.problems });
  const asked = await withTransaction(async client => {
    const [now] = await queryTx(client, "SELECT * FROM campaigns WHERE id=? AND org_id=? FOR UPDATE", [c.id, req.user.orgId]);
    if (version) {
      if (!now) return { deleted: true };
      if (VER.hasGone(now)) return { gone: true };
      if (!VER.sameAsk(version, await VER.versionOf(now), now)) return { newer: now };
    }
    if (!now) return {};
    const ask = YES.asked({ was: now, status: "awaiting_approval", by: actor(req), press: true });
    await runTx(client,
      sql`UPDATE campaigns SET status='awaiting_approval', updated_at=NOW()${YES_GONE}${ask}
        WHERE id=${c.id} AND org_id=${req.user.orgId} AND status IN ('draft','scheduled','awaiting_approval')`);
    return {};
  });
  if (asked.deleted) return VER.refuseDeleted(req, res);
  if (asked.gone) return VER.refuseGone(req, res);
  if (asked.newer) return VER.refuseOlder(req, res, { query, now: asked.newer, version });
  req.audit.entity("campaign", c.id, c.name);
  req.audit.action("asked for approval");
  res.json({ ok: true, status: "awaiting_approval", previousStatus: c.status,
    sentence: `${c.name || "The campaign"} is waiting for an admin to approve it. It will not go before then.` });
}));

// Undo of a request: back to a draft (or to scheduled, if that is where it was
// and the caller is an admin, whose scheduling needs nobody's approval).
app.post("/campaigns/:id/withdraw-approval", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const c = await campaignForApproval(req, res); if (!c) return;
  if (c.status !== "awaiting_approval") return res.status(400).json({ error: "not_waiting", message: "That campaign is not waiting for approval." });
  const asked = YES.statusFor({ act: "withdraw", admin: await YES.mayYes(req), was: c, wants: req.body && req.body.status, at: c.retired_at ? null : c.scheduled_at }).status;
  const { unfilled } = asked === "scheduled" ? await emailCompose.campaignPreflight(c, req.user.orgId) : { unfilled: [] };   // FIX-277
  const back = unfilled.length ? "draft" : asked;
  await withTransaction(async client => {
    await PEOPLE.turn(inside(client), req.user.orgId);
    const [row] = await queryTx(client, "UPDATE campaigns SET status=?, updated_at=NOW() WHERE id=? AND org_id=? AND status='awaiting_approval' RETURNING *",
      [back, c.id, req.user.orgId]);
    if (back === "scheduled") await PEOPLE.keepYes(inside(client), req.user.orgId, row);
  });
  res.json({ ok: true, status: back, sentence: unfilled.length ? `Back to a draft, not scheduled: ${UNFILLED.wouldReach(unfilled)}` : back === "draft" ? "Back to a draft." : "Back to scheduled." });
}));

app.post("/campaigns/:id/approve", requireAuth, YES.onlyYes, checkWriteAccess, wrap(async (req, res) => {
  // FIX-134: a yes covers what was on her screen. She names the version she read, and a newer one isn't approved.
  const version = VER.sentVersion(req.body && req.body.version), notWaiting = { error: "not_waiting", message: "That campaign is not waiting for approval." };
  const [c] = await query("SELECT * FROM campaigns WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!c) return version ? VER.refuseDeleted(req, res) : res.status(404).json({ error: "Campaign not found" });
  if (version && VER.hasGone(c)) return VER.refuseGone(req, res);
  if (version && version !== await VER.versionOf(c)) return VER.refuseOlder(req, res, { query, now: c, version });
  if (c.status !== "awaiting_approval") return res.status(400).json(notWaiting);
  const pre = await emailCompose.campaignPreflight(c, req.user.orgId);
  if (!pre.ok) return res.status(400).json({ error: "email_not_ready", message: pre.message, problems: pre.problems });
  const admin = await YES.mayYes(req);
  const who = actor(req);
  const [me] = await query("SELECT name FROM users WHERE id=? AND org_id=?", [req.user.userId, req.user.orgId]);
  // FIX-154: a report's old mailing draft (`group`) is saved as the group it is, so the scheduler knows this yes saw who gets it.
  // FIX-181: the yes covers who the admin was shown (`mark`), and keeps it.
  const mark = req.body && req.body.mark;
  const { no, now: newer, row: yes } = await withTransaction(async client => {
    const q = inside(client);
    await PEOPLE.turn(q, req.user.orgId);
    const [now] = await q("SELECT * FROM campaigns WHERE id=? AND org_id=? FOR UPDATE", [c.id, req.user.orgId]);
    if (!now) return { no: "deleted" };
    if (now.retired_at) return { no: "retired" };
    if (version && VER.hasGone(now)) return { no: "gone" };
    if (version && version !== await VER.versionOf(now)) return { no: "newer", now };
    if (now.status !== "awaiting_approval") return { no: "not_waiting" };
    const said = await PEOPLE.says(q, req.user.orgId, now.segment, { hold: true });   // read once: what is checked is what is kept
    if (mark && mark !== PEOPLE.markOf(said)) return { no: "changed" };
    const [row] = await q(
      `UPDATE campaigns SET status=?, approved_at=NOW(), approved_by=?, approved_by_name=?, updated_at=NOW(),
              segment = CASE WHEN segment LIKE '%"group"%' THEN CASE WHEN segment::jsonb->>'mode'='group' AND segment::jsonb->>'audienceId' <> ''
                THEN jsonb_set(segment::jsonb, '{mode}', '"audience"')::text ELSE segment END ELSE segment END
        WHERE id=? AND org_id=? AND status='awaiting_approval' RETURNING *`,
      [YES.statusFor({ act: "approve", admin, was: now, at: now.scheduled_at }).status, who.id, (me && me.name) || who.name, c.id, req.user.orgId]);
    await PEOPLE.keepYes(q, req.user.orgId, row, said);
    return { row };
  });
  if (no === "deleted") return version ? VER.refuseDeleted(req, res) : res.status(404).json({ error: "Campaign not found" });
  if (no === "gone") return VER.refuseGone(req, res);
  if (no === "newer") return VER.refuseOlder(req, res, { query, now: newer, version });
  if (no === "not_waiting") return res.status(400).json(notWaiting);
  if (no === "retired") { req.audit.skip("a retired campaign's email isn't approved"); return res.status(409).json(RETIRED); }
  if (no) {
    req.audit.skip("who gets it changed, so nothing was approved");
    return res.status(409).json({ error: "audience_changed", message: "Who gets this changed while you had it open, so it isn't approved yet. Open it again to see who gets it." });
  }
  req.audit.entity("campaign", c.id, c.name);
  req.audit.action("approved the campaign");
  const when = yes.scheduled_at ? new Date(yes.scheduled_at) : null;
  res.json({ ok: true, status: yes.status,
    sentence: !when ? "Approved. It has no send time, so it waits as a draft until somebody sends it."
      : when <= new Date() ? "Approved. Its send time has passed, so it goes out within five minutes."
      : "Approved. It goes out at its scheduled time." });
}));

app.post("/campaigns/:id/unapprove", requireAuth, YES.onlyYes, checkWriteAccess, wrap(async (req, res) => {
  const c = await campaignForApproval(req, res); if (!c) return;
  if (!c.approved_at || !["scheduled", "draft"].includes(c.status)) {
    return res.status(400).json({ error: "not_approved", message: "That campaign is not approved, or it has already started sending." });
  }
  await run(
    `UPDATE campaigns SET status='awaiting_approval', approved_at=NULL, approved_by=NULL, approved_by_name=NULL, updated_at=NOW()
      WHERE id=? AND org_id=? AND status IN ('scheduled','draft')`, [c.id, req.user.orgId]);
  req.audit.entity("campaign", c.id, c.name);
  req.audit.action("took back the approval");
  res.json({ ok: true, status: "awaiting_approval", sentence: "The approval is taken back. It is waiting again." });
}));
app = routers.r1;

// ── ENGAGE-1 §4 — APPEAL-WHY: "How did it do?" ─────────────────────────────
// This campaign against the comparable one a year earlier: the totals, the
// ranked reasons (each a number that opens its rows, figure source appeal-why)
// and who to call. Planning a follow-up is the existing POST
// /donors/:id/threads: it opens a step, it sends nothing.
app.get("/campaigns/:id/how-did-it-do", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const AW = require("../ai/appealWhy");
  const c = await AW.campaignRow(orgId, req.params.id);
  if (!c) return res.status(404).json({ error: "Not found" });
  const { compare, how, candidates } = await AW.comparableFor(orgId, c);
  if (!compare) return res.json({ campaign: { id: c.id, name: c.name }, compare: null, candidates,
    sentence: "There is no campaign from a year earlier to compare this with. Choose one and the comparison appears." });
  const P = await AW.parts(orgId, c.id, compare.id);
  const src = part => ({ key: "appeal-why", params: { campaign: c.id, compare: compare.id, part } });
  const side = (gifts, newcomers, returning, lapsed) => ({ ...AW.summary(gifts), newDonors: newcomers, returning, lapsed });
  const thisSide = side(P.this, P.newcomers.length, P.returning.length, P.notYet.length);
  const lastSide = { ...AW.summary(P.last) };
  const reasons = [
    { key: "notYet", label: "Last year's donors who have not given yet", people: P.notYet.length, cents: AW.sumC(P.notYet), words: "gave last time" },
    { key: "less", label: "Gave less than last year", people: P.less.length, cents: AW.sumC(P.less), words: "against last time" },
    { key: "more", label: "Gave more than last year", people: P.more.length, cents: AW.sumC(P.more), words: "more than last time" },
    { key: "newcomers", label: "New donors", people: P.newcomers.length, cents: AW.sumC(P.newcomers), words: "from people new to you" },
  ].map(r => ({ ...r, source: src(r.key) }))
   // RANKED by how much money each reason moved, either way.
   .sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents));
  // WHO TO CALL: last year's donors not back yet, ranked half by what they gave
  // last time (where it stands among them) and half by engagement.
  const pool = P.notYet;
  const sortedGift = pool.map(x => x.lastCents).sort((a, b) => a - b);
  const giftPct = v => sortedGift.length ? (100 * (sortedGift.filter(y => y < v).length + sortedGift.filter(y => y === v).length / 2)) / sortedGift.length : 0;
  const whoToCall = pool.map(x => ({ donorId: x.donor_id, name: x.name, lastGiftCents: x.lastCents, engagement: x.engagement, lastTouch: x.date,
      rank: Math.round(giftPct(x.lastCents) / 2 + x.engagement / 2) }))
    .sort((a, b) => b.rank - a.rank || b.lastGiftCents - a.lastGiftCents).slice(0, 25);
  res.json({
    campaign: { id: c.id, name: c.name }, compare: { id: compare.id, name: compare.name, how }, candidates,
    this: { ...thisSide, source: src("this") }, last: { ...lastSide, source: src("last") },
    reasons, whoToCall,
    whoToCallSentence: "Last year's donors who have not given to this campaign yet, ranked half by what they gave last time and half by engagement. Planning a follow-up opens a step on their Thread; nothing is sent.",
  });
}));
app.put("/campaigns/:id/compare", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [c] = await query("SELECT * FROM campaigns WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!c) return res.status(404).json({ error: "Not found" });
  const want = req.body?.compareId ? await require("../core/keptFund").keptCampaign(query, orgId, String(req.body.compareId)) : null;   // FIX-170
  if (want) {
    const [o] = await query("SELECT id FROM campaigns WHERE id=? AND org_id=? AND id<>?", [want, orgId, c.id]);
    if (!o) return res.status(400).json({ error: "Choose another of your campaigns." });
  }
  if (req.audit) req.audit.before({ compare_campaign_id: c.compare_campaign_id || null });
  await run("UPDATE campaigns SET compare_campaign_id=? WHERE id=? AND org_id=?", [want, c.id, orgId]);
  if (req.audit) req.audit.after({ compare_campaign_id: want });
  res.json({ ok: true, compareId: want });
}));

// ── Campaigns ──────────────────────────────────────────────────────────────
// BUILD-94 Part 4 — "send it at 9:00 on Thursday" is a wall-clock time IN THE
// ORGANISATION's zone. A datetime-local input carries no zone, and handing the
// raw string to a timestamptz column makes Postgres read it in the SERVER's
// zone: 9:00 typed in Chicago was stored as 9:00 UTC and went out at 4 in the
// morning. The conversion happens HERE, server-side, so every write path gets
// it — a client that forgets is a client that schedules at the wrong hour.
// EDITOR-1 · A CAMPAIGN'S OWN EMAIL, AS BLOCKS. The editor writes a
// campaign's words as blocks (the same blocks a template is), checked by the
// one validator. Returns { ok, blocks } or { ok:false, sentence }.
async function campaignBlocksFrom(raw) {
  if (!Array.isArray(raw)) return { ok: false, sentence: "The email's blocks are missing." };
  const B = await emailCompose.blocksMod();
  const PW = await import("../../shared/pageWidgets.js");
  const v = B.validateEmailBlocks(raw, PW.typesForSurface("email"));
  return v.ok ? { ok: true, blocks: v.blocks } : { ok: false, sentence: v.error };
}
// FIX-222 · THE TIME A SAVE ASKS FOR, read once: the one reader of a picked time (server/shared/clockAsked.js), on the zone the
// screen was showing (`scheduledZone`), else the organization's.
const timeAsked = (orgId, { scheduledAt, scheduledZone }) => clockAsked(scheduledAt, scheduledZone, () => orgTzName(orgId));   // ORG_TZ_SEAM_OK
// A time to send that has already gone is refused, never taken as "now".
const GONE = { error: "schedule_in_past", sentence: "That time has already gone. Pick a time from now on, or leave it empty and send it yourself." };

app.get("/campaigns", requireAuth, wrap(async (req, res) => {
  const campaigns = await query(
    "SELECT * FROM campaigns WHERE org_id = ? ORDER BY created_at DESC",
    [req.user.orgId]
  );
  const CD = require("../mail/campaignDelivery");
  const result = await Promise.all(campaigns.map(async c => {
    const recipients = await query(
      `SELECT cr.id, cr.email, cr.sent_at, cr.opened_at, cr.failure_reason, d.name as donor_name, d.id AS donor_id
       FROM campaign_recipients cr
       LEFT JOIN donors d ON d.id = cr.donor_id AND d.org_id = cr.org_id AND d.deleted_at IS NULL
       WHERE cr.campaign_id = ? ORDER BY cr.created_at DESC`,
      [c.id]
    );
    // FIX-134: Approve is pressed in this list too, so one that waits says which version it shows. Few ever wait at once.
    return { ...c, ...(await missedNote(c)), ...(c.status === "awaiting_approval" ? { version: await VER.versionOf(c) } : {}), recipients: CD.withWhy(c, recipients) };
  }));
  // SECURE-2: each one says what it actually did (campaignDelivery.js).
  res.json(await CD.withDelivery(req.user.orgId, result));
}));

// ── BUILD-94 Part 4 — THE SENT-CAMPAIGNS LIST ──────────────────────────────
// The two things she will look for on day one: what went, and what came back.
// COUNTS ONLY. Steward stores an open per recipient (it has since BUILD-06, to
// compute the rate), and NOTHING per-person reaches a profile — no "Margaret
// opened this at 6:41am" anywhere in the product. That is a decision, not an
// omission, and it is written down in steward-data-handling.md; changing it is
// a data-handling change and a line in the customer agreement.
app.get("/campaigns/sent", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const rows = await query(
    `SELECT c.id, c.name, c.subject, c.status, c.sent_at, c.scheduled_at, c.created_at,
            COUNT(cr.id)::int                                          AS recipients,
            COUNT(cr.sent_at)::int                                     AS delivered,
            COUNT(cr.opened_at)::int                                   AS opened,
            COUNT(cr.failure_reason)::int                              AS failed
       FROM campaigns c
       LEFT JOIN campaign_recipients cr ON cr.campaign_id = c.id
      WHERE c.org_id = ? AND c.status IN ('sent','sending','scheduled','failed','awaiting_approval')
      GROUP BY c.id ORDER BY COALESCE(c.sent_at, c.scheduled_at, c.created_at) DESC
      LIMIT 100`, [orgId]);
  // Unsubscribes attributable to a campaign: a suppression for one of ITS
  // recipients, written AFTER it went. Attribution by time and audience rather
  // than a foreign key, because a person unsubscribes from an organisation,
  // not from a campaign — the campaign is only what made them reach for it.
  const out = [];
  for (const c of rows) {
    let unsubscribed = 0;
    if (c.sent_at) {
      const [u] = await query(
        `SELECT COUNT(DISTINCT s.email)::int AS n FROM email_suppressions s
          WHERE s.org_id = ? AND s.reason = 'unsubscribed' AND s.created_at >= ?
            AND LOWER(s.email) IN (SELECT LOWER(email) FROM campaign_recipients WHERE campaign_id = ?)`,
        [orgId, c.sent_at, c.id]);
      unsubscribed = u ? u.n : 0;
    }
    out.push({ ...c, unsubscribed,
      openRate: c.delivered ? Math.round((c.opened / c.delivered) * 100) : null });
  }
  res.json({ campaigns: await require("../mail/campaignDelivery").withDelivery(orgId, out) });
}));

app.get("/campaigns/:id", requireAuth, wrap(async (req, res) => {
  const rows = await query(
    "SELECT * FROM campaigns WHERE id = ? AND org_id = ?",
    [req.params.id, req.user.orgId]
  );
  if (!rows.length) return res.status(404).json({ error: "Not found" });
  const recipients = await query(
    `SELECT cr.id, cr.email, cr.sent_at, cr.opened_at, cr.failure_reason, d.name as donor_name, d.id AS donor_id
     FROM campaign_recipients cr
     LEFT JOIN donors d ON d.id = cr.donor_id AND d.org_id = cr.org_id AND d.deleted_at IS NULL
     WHERE cr.campaign_id = ? ORDER BY cr.created_at DESC`,
    [rows[0].id]
  );
  const CD = require("../mail/campaignDelivery"), [delivered] = await CD.withDelivery(req.user.orgId, [rows[0]]);
  res.json({ ...delivered, version: await VER.versionOf(rows[0]), ...(await missedNote(rows[0])), recipients: CD.withWhy(rows[0], recipients) });
}));

// FIX-154 item 4: who the saved email goes to and how many emails that is, for the box before Send (whoGetsIt.js).
app.get("/campaigns/:id/who", requireAuth, wrap(async (req, res) => {
  const [campaign] = await query("SELECT * FROM campaigns WHERE id = ? AND org_id = ?", [req.params.id, req.user.orgId]);
  if (!campaign) return res.status(404).json({ error: "Campaign not found" });
  // FIX-201: one that stopped partway: the people of its own press who haven't had it, and who of them isn't included now.
  const rest = campaign.status === "sending" ? await SEND.stopped(req.user.orgId, campaign.id) : null;
  if (rest) return res.json(await restAnswer(req, rest));
  // FIX-322: an admin whose email waits only on Campaign emails reads who gets it once they are on; the box says it turns them on.
  const turnsOn = await require("./campaignTurnOn").sendTurnsOn(query, req, await orgMaySendEmail(req.user.orgId), campaign.id);
  const { said, aud } = await PEOPLE.together(campaign, req.user.orgId, campaignAudience, { asIfOn: !!turnsOn });
  if (aud.orgGate.reason === "org_gate_unreadable") return res.status(503).json({ error: "who_unreadable", message: "Steward couldn't read who gets this." });   // not "nobody"
  res.json({ ...await require("./whoGetsIt").whoGetsIt(campaign, req.user.orgId, aud, said), ...(turnsOn ? { turnsOn } : {}) });
}));

// What the box about the rest is asked, and what the press is held to: never the group, which the press has nothing to do with any more.
async function restAnswer(req, rest) {
  const turnsOn = await require("./campaignTurnOn").sendTurnsOn(query, req, { send: true }, rest.c.id), WHO = require("./whoGetsIt");
  const now = await WHO.whoGetsIt(rest.campaign, req.user.orgId, { ...rest.aud, orgGate: { send: true } }, rest.s ? null : undefined);
  return { ...now, rest: await SEND.restFor(rest), ...(turnsOn ? { turnsOn } : {}) };
}

// FIX-277: why a draft whose time has gone didn't go, on its row and when it is opened. A read that fails says nothing.
async function missedNote(c) {
  const missedTime = await emailCompose.missedTime(c).catch(e => { console.error("[campaigns] missed time:", e.message); return null; });
  return missedTime ? { missedTime } : {};
}

// FIX-277: words with a field nobody filled can't be given a time. Any draft can still be saved.
// `typedOnly`: a starter's own blanks ("[The event]") still come with its words, as before; Send and the scheduler hold those.
async function refusedUnfilled(res, words, orgId, { typedOnly = false } = {}) {
  const pre = await emailCompose.campaignPreflight(words, orgId);
  if (!(typedOnly ? pre.unfilled.filter(raw => UNFILLED.unfilledIn(raw).length) : pre.unfilled).length) return false;
  res.status(400).json({ error: "email_not_ready", message: pre.message, sentence: pre.message, problems: pre.problems });
  return true;
}

app.post("/campaigns", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const { name, type, subject, body, segment } = req.body;
  if (!name) return res.status(400).json({ error: "Name required" });
  const { at, refuse } = await timeAsked(req.user.orgId, req.body);
  if (refuse || (at && at <= new Date())) return res.status(400).json(refuse || GONE);
  let blocks = null;
  if (req.body.emailBlocks !== undefined && req.body.emailBlocks !== null) {
    const v = await campaignBlocksFrom(req.body.emailBlocks);
    if (!v.ok) return res.status(400).json({ error: "invalid_blocks", sentence: v.sentence });
    // BUILDER-3 item 5: a Code block is admins' only (a copy of a template's code is not new code).
    const tplBlocks = req.body.templateId ? ((await query("SELECT blocks FROM email_templates WHERE id=? AND org_id=?", [String(req.body.templateId), req.user.orgId]))[0] || {}).blocks : null;
    // FIX-164: nor is the code of the email this is a copy of, which may be deleted by now or have gone.
    const from = req.body.copyOf ? await VER.blocksOf(query, req.user.orgId, String(req.body.copyOf)) : null;
    const refused = await require("../mail/emailTogether").codeGuard(req, tplBlocks || from || [], v.blocks);
    if (refused) return res.status(refused.status).json({ error: refused.error, sentence: refused.sentence });
    blocks = v.blocks;
  }

  // FIX-135: only an admin's save schedules. Anyone else's new campaign is a draft that keeps its time.
  const admin = await YES.mayYes(req), { status } = YES.statusFor({ act: "create", admin, wants: req.body.status, at });
  if (status === "scheduled" && await refusedUnfilled(res, { name, subject, body, email_blocks: blocks, preheader: req.body.preheader }, req.user.orgId)) return;
  const id = newId("cmp");
  await withTransaction(async client => {
    if (admin) await PEOPLE.turn(inside(client), req.user.orgId);
    await runTx(client,
      `INSERT INTO campaigns (id,org_id,name,type,subject,body,status,segment,scheduled_at,recipient_count,open_count,created_by,created_by_name)
       VALUES (?,?,?,?,?,?,?,?,?,0,0,?,?)`,
      [id, req.user.orgId, name, type || "appeal", subject || "", body || "",
       status, JSON.stringify(segment || {}), at, actor(req).id, actor(req).name]
    );
    if (blocks) await runTx(client, "UPDATE campaigns SET email_blocks=?::jsonb, preheader=? WHERE id=? AND org_id=?",
      [JSON.stringify(blocks), String(req.body.preheader || "").slice(0, 300), id, req.user.orgId]);
    if (admin) await PEOPLE.keepYes(inside(client), req.user.orgId, { id, status, segment });
  });
  await markStarterReviewed(req, req.body.starterKey, body, id).catch(e => console.error("[campaigns] starter review:", e.message));
  const rows = await query("SELECT * FROM campaigns WHERE id = ?", [id]);
  res.status(201).json(await VER.withVersion(rows[0]));
}));

app.put("/campaigns/:id", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const { name, type, subject, body, segment, status } = req.body;
  if (!name) return res.status(400).json({ error: "Name required" });

  const existing = await query(
    "SELECT * FROM campaigns WHERE id = ? AND org_id = ?",
    [req.params.id, req.user.orgId]
  );
  // FIX-164 — A SAVE NAMES THE VERSION IT STARTED FROM, and a newer one is never written over.
  const version = VER.sentVersion(req.body.version);
  if (!existing.length) return version ? VER.refuseDeleted(req, res) : res.status(404).json({ error: "Campaign not found" });
  if (version && VER.hasGone(existing[0])) return VER.refuseGone(req, res);
  if (!EDITABLE.includes(existing[0].status))
    return res.status(400).json({ error: "Only draft, scheduled or waiting campaigns can be edited" });
  const { at, refuse } = await timeAsked(req.user.orgId, req.body);
  if (refuse || (at && status === "scheduled" && at <= new Date())) return res.status(400).json(refuse || GONE);
  let newBlocks = null, code = null;
  if (Array.isArray(req.body.emailBlocks)) {
    const v = await campaignBlocksFrom(req.body.emailBlocks);
    if (!v.ok) return res.status(400).json({ error: "invalid_blocks", sentence: v.sentence });
    code = await require("../mail/emailTogether").codeGuard(req, emailCompose.toArray(existing[0].email_blocks), v.blocks);   // BUILDER-3 item 5
    newBlocks = v.blocks;
  }

  if (at && status === "scheduled" && await refusedUnfilled(res, { name, subject, body, email_blocks: req.body.emailBlocks === null ? null : newBlocks || existing[0].email_blocks,
    preheader: typeof req.body.preheader === "string" ? req.body.preheader : existing[0].preheader }, req.user.orgId)) return;

  // FIX-135 — A YES COVERS THE WORDS, WHO IT GOES TO, AND WHEN. A campaign that is waiting stays
  // waiting until an admin schedules it or makes it a draft; one that was approved or scheduled waits again when
  // somebody who is not an admin changes any of the three (campaignYes.js). An admin's own edit
  // needs nobody's yes. One lock and one UPDATE: the scheduler never meets half a save, and two
  // saves at once are each compared with what is really there.
  const admin = await YES.mayYes(req);
  const saved = await withTransaction(async client => {
    if (admin) await PEOPLE.turn(inside(client), req.user.orgId);
    const [was] = await queryTx(client, "SELECT * FROM campaigns WHERE id=? AND org_id=? FOR UPDATE", [req.params.id, req.user.orgId]);
    if (!was) return { deleted: true };
    if (!EDITABLE.includes(was.status)) return { notNow: was };
    // A template campaign's words are its blocks. `emailBlocks: null` lets it go
    // and the campaign becomes an ordinary one whose words are `body`; a preheader
    // edit rides along. EDITOR-1: the editor's blocks are the campaign's own copy.
    const letGo = req.body.emailBlocks === null;
    const after = { ...was, name, type: type || "appeal", subject: subject || "", body: body || "", segment: JSON.stringify(segment || {}), scheduled_at: at,
      email_blocks: letGo ? null : newBlocks || was.email_blocks, template_id: letGo ? null : was.template_id,
      preheader: typeof req.body.preheader === "string" ? req.body.preheader.slice(0, 300) : was.preheader };
    const resaved = newBlocks && was.email_blocks ? (await campaignBlocksFrom(was.email_blocks)).blocks : null;
    const next = YES.statusFor({ act: "save", admin, was, wants: status, at, changed: YES.changed(was, after, { bodyIsCopy: !!newBlocks, resaved }) });
    // FIX-164: asked under the lock, so of two saves from one version only the first is written. What is saved already is
    // a success: a save sent again after a lost answer has nothing to ask her.
    if (version) {
      const now = await VER.versionOf(was);
      // Asking an admin to approve is no repeat of a yes given since she opened it: it would take that yes away.
      if (req.body.asking === true && VER.yesSince(version, now)) return { newer: was };
      if (version !== now && await VER.versionOf({ ...after, status: next.status, approved_at: next.yesGone ? null : was.approved_at }) !== now) return { newer: was };
    }
    const ask = YES.asked({ was, status: next.status, by: actor(req) });
    if (was.retired_at && status === "scheduled" && next.status !== "draft") return { retired: true };
    if (code) return { code };
    const write = () => queryTx(client,
      sql`UPDATE campaigns SET name=${after.name},type=${after.type},subject=${after.subject},body=${after.body},segment=${after.segment},status=${next.status},scheduled_at=${at},
         email_blocks=${after.email_blocks == null ? null : JSON.stringify(after.email_blocks)}::jsonb,template_id=${after.template_id},preheader=${after.preheader},
         updated_at=NOW()${next.yesGone ? YES_GONE : sql.empty}${ask}
       WHERE id=${req.params.id} AND org_id=${req.user.orgId} RETURNING *`);
    // FIX-124: a new name keeps every gift that only says the old one (server/money/campaignByName.js)
    const io = { query: (s, p) => queryTx(client, s, p), run: (s, p) => runTx(client, s, p) };
    const kept = await BY_NAME.renamed(io, req.user.orgId, was.id, after.name, write), [row] = kept.result;
    if (admin) await PEOPLE.keepYes(inside(client), req.user.orgId, row);
    return { row, kept };   // as this save left it: read after the lock, it could be somebody else's, and carry their version
  });
  if (saved.deleted) return version ? VER.refuseDeleted(req, res) : res.status(404).json({ error: "Campaign not found" });
  if (saved.notNow && version && VER.hasGone(saved.notNow)) return VER.refuseGone(req, res);
  if (saved.notNow) return res.status(400).json({ error: "Only draft, scheduled or waiting campaigns can be edited" });
  if (saved.newer) return VER.refuseOlder(req, res, { query, now: saved.newer, version });
  if (saved.retired) return res.status(409).json(RETIRED);
  if (saved.code) return res.status(saved.code.status).json({ error: saved.code.error, sentence: saved.code.sentence });
  await markStarterReviewed(req, req.body.starterKey, body, req.params.id).catch(e => console.error("[campaigns] starter review:", e.message));
  await BY_NAME.onAudit(req, query, saved.row.id, saved.kept);
  res.json({ ...await VER.withVersion(saved.row), ...(await missedNote(saved.row)), ...(saved.kept.sentence ? { giftsSentence: saved.kept.sentence } : {}) });
}));

// HONEST-10 item 6 (fleet: "The orphaned mailing draft ... has no delete path"). Anyone who can write can start a mailing
// draft (Reports → Do something → Start a mailing draft), but only an admin could delete one, so once its Undo toast was
// gone a staff member's own draft had no way out. A DRAFT is now deleted by anyone who can write, into the trash with
// Undo as before; a campaign past draft (sent, scheduled, waiting for approval) and a fundraising goal stay admin-only.
app.delete("/campaigns/:id", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  // BUILD-56 — a deleted campaign's hero drops to refcount zero: prune it
  // into the retention window (it used to linger live but unreachable) and
  // record the pointer removal.
  const [ex] = await query("SELECT hero_image_url, status FROM campaigns WHERE id = ? AND org_id = ?", [req.params.id, req.user.orgId]);
  if (!ex) return res.status(404).json({ error: "Not found" }); // BUILD-75 B: a foreign/unknown id answers 404, never a false success — one answer everywhere
  // FIX-322: whoever may send one may delete one that is scheduled or waiting.
  if (ex.status !== "draft" && req.user.role !== "admin" && !(["scheduled", "awaiting_approval"].includes(ex.status) && await YES.mayYes(req)))
    return res.status(403).json({ error: "admin_only", message: "Only an admin can delete a campaign that is past its draft. A draft can be deleted by anyone who can write." });
  // FIX-124: one that a gift counts toward is retired, never deleted, by the same answer Remove gives (server/removal/removal.js).
  const undoId = await BY_NAME.hasGifts(query, req.user.orgId, req.params.id) ? null : await trashRow("campaigns", req.params.id, req).catch(e => { if (e.code !== "HAS_GIFTS") throw e; return null; });
  if (!undoId && await BY_NAME.hasGifts(query, req.user.orgId, req.params.id)) return require("../../routes/removal").removeThrough(req, res, "campaign", req.params.id, { success: true, deleted: 0 });
  if (!undoId) return res.status(404).json({ error: "Not found" });
  if (ex?.hero_image_url) {
    await pruneCampaignAssets(req.user.orgId);
    await recordAssetPointerHistory(req.user.orgId, "campaign.hero", req.params.id, ex.hero_image_url, null, req.user);
  }
  res.json({ success: true, deleted: 1, undoId, undoSeconds: UNDO_SECONDS });
}));

app.put("/campaigns/:id/briefing", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const { briefing, goal_amount, start_date, end_date } = req.body;
  const existing = await query("SELECT id FROM campaigns WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!existing.length) return res.status(404).json({ error: "Campaign not found" });
  await run(
    `UPDATE campaigns SET briefing=?,goal_amount=?,start_date=?,end_date=?,updated_at=NOW() WHERE id=? AND org_id=?`,
    [briefing||null, goal_amount||null, start_date||null, end_date||null, req.params.id, req.user.orgId]
  );
  const rows = await query("SELECT id,name,briefing,goal_amount,start_date,end_date,status FROM campaigns WHERE id=?", [req.params.id]);
  res.json(rows[0]);
}));

app.get("/campaigns/:id/progress", requireAuth, wrap(async (req, res) => {
  const rows = await query("SELECT * FROM campaigns WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!rows.length) return res.status(404).json({ error: "Campaign not found" });
  const c = rows[0];
  // Same raised definition as fundraisingCampaignRows (one definition):
  // gift payments at the full amount paid (FIX-49) + awarded grants; open pledges
  // are a SEPARATE pledged figure, never summed into raised.
  const [giftSum, pledgeSum, grantSum] = await Promise.all([
    query(
      `SELECT COALESCE(SUM(${require("../../shared/numbers/refunds").KEPT_AMOUNT("g")}),0) as total, COUNT(DISTINCT g.donor_id) FILTER (WHERE ${require("../../shared/numbers/money").GIFT("g")} AND ${require("../../shared/numbers/giftPerson").NOT_ERASED_ID("g.donor_id")}) as donor_count
         FROM campaigns c JOIN gifts g ON g.org_id = c.org_id AND ${CAMPAIGN_GIFT_MATCH("g", "c")}
        WHERE c.org_id=? AND c.id=?`,
      [req.user.orgId, c.id]
    ),
    // F-5: pledged = honest REMAINING balance (amount − payments already
    // linked via gifts.pledge_id), so a partially-paid pledge counts only
    // what is still committed-but-unpaid.
    query(
      `SELECT COALESCE(SUM(p.amount - COALESCE(pp.paid,0)),0) AS total
       FROM pledges p
       LEFT JOIN ${require("../../shared/numbers/pledges").PAID_BY_PLEDGE} pp ON pp.pledge_id=p.id
       WHERE p.org_id=? AND p.campaign_id=? AND p.status='open' AND ${NOT_DELETED("p")}`,
      [req.user.orgId, req.user.orgId, c.id]),
    query(`SELECT COALESCE(SUM(amount),0) AS total FROM grants WHERE org_id=? AND campaign_id=? AND awarded_at IS NOT NULL`, [req.user.orgId, c.id]),
  ]);
  const grantAwarded = parseFloat(grantSum[0]?.total || 0);
  const raised = parseFloat(giftSum[0]?.total || 0) + grantAwarded;
  const donorCount = parseInt(giftSum[0]?.donor_count || 0);
  // DEFINE-1: the one days-left count (shared/numbers/endsOn.js, the org's civil day), never the server's clock.
  const daysRemaining = c.end_date ? require("../../shared/numbers/endsOn").endsOn(c.end_date, { today: orgToday(await orgTz(req.user.orgId)) }).daysLeft : null;   // ORG_TZ_SEAM_OK
  res.json({
    goal: parseFloat(c.goal_amount || 0),
    raised,
    grantAwarded,
    pledged: parseFloat(pledgeSum[0]?.total || 0),
    donorCount,
    daysRemaining,
    startDate: c.start_date,
    endDate: c.end_date,
    briefing: c.briefing || "",
  });
}));

// Segment → recipient list. Shared by the manual send route and the
// scheduled-campaign job (BUILD-06 Phase C) so both resolve audiences
// identically. Note the predicates read d.stage — the DB column — matching
// what the client's SegmentPicker previews (fixed same pass; it read a
// nonexistent d.pipeline_stage and showed 0 for stage segments).
// ── BUILD-97 — AUDIENCES: THE THINGS WITH NAMES ───────────────────────────
// The registry is shared/audiences.js so the rail and the resolver cannot
// disagree about what exists. Loaded through the depositMod() convention
// rather than a top-level .then that assigns a module-scope binding — that
// leaves a window at boot where the list is empty and every audience is
// unknown (the BUILD-95 §5B part 1 lesson).
let _audMod = null;
async function audienceMod() {
  if (!_audMod) _audMod = await import("../../shared/audiences.js");
  return _audMod;
}

// ONE donor query, every audience counted off it. See filterBySegment.
async function audienceRoster(orgId) {
  const A = await audienceMod();
  const donors = await query(
    `SELECT * FROM donors WHERE org_id = ? AND email IS NOT NULL AND email != '' AND ${require("../../shared/numbers/everyone").EVERYONE("donors")}`,   // TRUTH-4: Everyone's rule
    [orgId]);
  const saved = (await query(
    "SELECT id, name, description, segment, created_at, kind, rules FROM audiences WHERE org_id=? ORDER BY LOWER(name)",
    [orgId]).catch(() => [])).filter(r => !A.isVolunteersKeptGroup(r));   // DEFINE-1: one Volunteers audience
  // PARITY-1 Part D — a Group is offered wherever an audience is, counted by
  // its own members (the live rule or the hand-kept list).
  const groupCounts = new Map();
  for (const r of saved.filter(x => x.kind)) {
    const ids = new Set(await GR.memberIds(orgId, GR.shapeGroup(r)));
    groupCounts.set(r.id, donors.filter(d => ids.has(d.id)).length);
  }

  // FIX-49 decision 7: "Major" is the Major giving level, resolved once.
  const { majorIds } = await resolveSegmentSpec({ mode: "major" }, orgId);
  const { lapsedIds } = await resolveSegmentSpec({ mode: "lapsed" }, orgId);
  const segOf = sg => (sg && sg.mode === "major" ? { ...sg, majorIds } : sg && sg.mode === "lapsed" ? { ...sg, lapsedIds } : sg);
  const builtins = A.BUILT_IN_AUDIENCES.map(a => ({
    id: a.id, name: a.name, description: a.description, kind: "builtin", tone: a.tone,
    mode: a.mode, population: a.population || null,   // DEFINE-1: the registry population it is
    count: filterBySegment(donors, segOf({ mode: a.mode })).length,
    // WHERE THESE PEOPLE LIVE. Allie should never have to wonder where her
    // volunteers are kept — an audience names the screen its people are on.
    // FIX-1 D/C — Donors shows donors now, so volunteers live in the
    // Volunteers hub and staff and board under Settings; nobody is on one
    // list any more, so "everyone" names the three places.
    livesOn: a.mode === "everyone" ? { tab: "donors", filter: null, label: "Donors, Volunteers, and Settings for staff and board" }
           : a.mode === "donors" ? { tab: "donors", filter: "donor", label: "Donors" }
           : a.mode === "volunteers" ? { tab: "volunteers", filter: null, label: "Volunteers" }
           : a.mode === "staff_board" ? { tab: "settings", filter: null, label: "Settings, under Organization" }
           : { tab: "donors", filter: a.mode, label: "Donors, filtered to " + a.name.toLowerCase() },
  }));

  const custom = saved.map(r => {
    const seg = typeof r.segment === "string" ? JSON.parse(r.segment || "{}") : (r.segment || {});
    return {
      id: r.id, name: r.name, description: r.description || "", kind: r.kind ? "group" : "saved", tone: "greenMid",
      // DEFINE-1: the registry population it is: a group by a registry rule, or a saved "Lapsed" (Lapsing or lapsed, donorStatus.quietIds).
      population: r.kind === "dynamic" ? require("../../shared/numbers/populations").byRules(typeof r.rules === "string" ? JSON.parse(r.rules || "{}") : r.rules)
        : !r.kind && seg.mode === "lapsed" ? "lapsing_or_lapsed" : null,
      groupKind: r.kind || null,
      mode: r.kind ? "audience" : seg.mode, segment: r.kind ? { mode: "audience", audienceId: r.id } : seg, created_at: r.created_at,
      count: r.kind ? groupCounts.get(r.id) : filterBySegment(donors, segOf(seg)).length,
      livesOn: { tab: "donors", filter: seg.mode, label: "Donors" },
    };
  });

  // COUNTS-1: each audience's number is the campaign builder's count (audienceReach.js).
  const list = [...builtins, ...custom];
  const reach = await require("./audienceReach").audienceReach(orgId, list.map(x => x.segment || { mode: x.mode }), { query, resolveSegmentSpec, filterBySegment });
  // TRUTH-6: All donors is the Donors count (the same people: not deleted or
  // erased, a donor), and any difference is said (archived people are in
  // Donors and never mailed).
  const dRows = (await query(`SELECT *, ${require("../../shared/numbers/isDonor").HAS_GIVEN("donors")} AS has_given FROM donors WHERE org_id = ? AND deleted_at IS NULL AND erased_at IS NULL`, [orgId])).filter(d => require("../../shared/numbers/isDonor").isDonorRow(d));   // FLOWS-18
  const dc = { n: dRows.length, archived: dRows.filter(d => d.archived_at).length };
  const sayCannot = c => c.map(g => `${g.count.toLocaleString()} ${(AUDIENCE_WORDS[g.reason] || (() => `can't get it (${g.reason.replace(/_/g, " ")})`))(g.count)}`).join(" · ");
  return {
    audiences: list.map((x, i) => {
      const r = reach[i];
      const differs = x.mode === "donors" && dc && dc.n !== r.members
        ? ` Donors counts ${dc.n.toLocaleString()}: ${dc.archived ? `${dc.archived.toLocaleString()} archived ${dc.archived === 1 ? "person is" : "people are"} in Donors and never mailed` : `${Math.abs(dc.n - r.members).toLocaleString()} ${dc.n - r.members === 1 ? "person" : "people"} differ`}.` : "";
      return { ...x, withEmail: x.count, count: r.reach, inSegment: r.inSegment, members: r.members, cannot: r.cannot,
        donorsCount: x.mode === "donors" && dc ? dc.n : undefined,
        sentence: `${r.members.toLocaleString()} ${r.members === 1 ? "person" : "people"} · ${r.reach.toLocaleString()} can get this email${r.cannot.length ? `: ${sayCannot(r.cannot)}` : ""}.${differs}` };
    }),
    // The reach line. DISTINCT people, not the sum of the audiences — a
    // volunteer who gives is in two of them and must be one person here.
    // COUNTS-1: it is "Everyone with an email"'s builder count, the same number
    // its card shows; withEmail is everyone on file with an address.
    reach: (() => { const i = list.findIndex(x => x.mode === "everyone"); return i >= 0 ? reach[i].reach : donors.length; })(),
    withEmail: (() => { const i = list.findIndex(x => x.mode === "everyone"); return i >= 0 && reach[i].inSegment != null ? reach[i].inSegment : donors.length; })(),
  };
}

app.get("/audiences", requireAuth, wrap(async (req, res) => {
  res.json(await audienceRoster(req.user.orgId));
}));

app.post("/audiences", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const A = await audienceMod();
  const v = A.validateAudience(req.body || {});
  if (!v.ok) return res.status(400).json({ error: v.errors[0], errors: v.errors });
  const seg = A.segmentFor({ mode: v.mode, stages: req.body.stages, tiers: req.body.tiers });
  const id = newId("aud");
  try {
    await run(`INSERT INTO audiences (id, org_id, name, description, segment, created_by, created_by_name)
               VALUES (?,?,?,?,?,?,?)`,
      [id, req.user.orgId, v.name, v.description || null, JSON.stringify(seg),
       req.user.userId, req.user.name || req.user.email || null]);
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "You already have an audience called that." });
    throw err;
  }
  const [row] = await query("SELECT * FROM audiences WHERE id=?", [id]);
  res.status(201).json(row);
}));

app.patch("/audiences/:id", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const A = await audienceMod();
  const [existing] = await query("SELECT * FROM audiences WHERE id=? AND org_id=?",
    [req.params.id, req.user.orgId]);
  if (!existing) return res.status(404).json({ error: "Not found" });
  const prev = typeof existing.segment === "string" ? JSON.parse(existing.segment || "{}") : existing.segment;
  const v = A.validateAudience({
    name: req.body.name !== undefined ? req.body.name : existing.name,
    description: req.body.description !== undefined ? req.body.description : existing.description,
    mode: req.body.mode !== undefined ? req.body.mode : prev.mode,
    stages: req.body.stages !== undefined ? req.body.stages : prev.stages,
    tiers: req.body.tiers !== undefined ? req.body.tiers : prev.tiers,
  });
  if (!v.ok) return res.status(400).json({ error: v.errors[0], errors: v.errors });
  const seg = A.segmentFor({ mode: v.mode,
    stages: req.body.stages !== undefined ? req.body.stages : prev.stages,
    tiers: req.body.tiers !== undefined ? req.body.tiers : prev.tiers });
  let said = null;
  try {
    ({ said } = await require("../core/ownRules").around("audiences", req, existing.id, () => run("UPDATE audiences SET name=?, description=?, segment=?, updated_at=NOW() WHERE id=? AND org_id=?",
      [v.name, v.description || null, JSON.stringify(seg), req.params.id, req.user.orgId])));
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "You already have an audience called that." });
    throw err;
  }
  const [row] = await query("SELECT * FROM audiences WHERE id=?", [req.params.id]);
  res.json({ ...row, ...(said ? { waits: said } : {}) });
}));

// A campaign already sent keeps its recipient rows, so history is intact.
// A DRAFT pointing at this audience now resolves to nobody rather than to
// everybody — resolveSegmentSpec returns an empty manual list for a missing
// audience, which is the BUILD-88c rule held at the one place it matters.
// TRASH-1 item 3: through the one remove (removal.js, kind "group"), into the trash.
app.delete("/audiences/:id", requireAuth, wrap(async (req, res) =>
  require("../../routes/removal").removeThrough(req, res, "group", req.params.id, { deleted: true })));
async function hubMailState(orgId) {
  const [org] = await query("SELECT id, name, emails_enabled, onboarded_at, org_kind FROM orgs WHERE id=?", [orgId]).catch(() => []);
  const d = mailPolicy.orgMailDecision(org || null, mailPolicy.CATEGORY.DONOR);
  if (!d.send) return { sends: false, sentence: mailPolicy.REASON_SENTENCE[d.reason] || "Email is not going out from this organization right now." };
  const ident = await orgSendingIdentity(orgId).catch(() => null);
  return { sends: true, from: ident ? ident.from : null, sentence: ident ? `Your email goes out from ${ident.from}.` : null };
}

// FIX-40 · AUDIENCE, COUNTED BY THE RULES A CAMPAIGN SENDS BY. The tab used to
// filter the whole donor list in the browser with rules of its own: "All
// Donors" was everyone with an email (volunteers and staff too, 1,206 against
// 1,158 donors), and "Lapsed" read a status nothing sets (0). Each segment is
// now filterBySegment's, over the same people audienceRoster counts (everyone
// with an email). FIX-51: "Lapsing or lapsed" is the one lapse rule
// (lapseRule.js), read from the tags themselves (donorStatus.quietIds), so it
// is exactly the Lapsing people plus the Lapsed people. A volunteer coordinator gets no giving column
// (VOL-2's rule).
const POPS = require("../../shared/numbers/populations");   // DEFINE-1's registry, read by the server
// COMMS-3: the card's definition is audienceView.js's; this adds which group it is not.
function lapsedNotReengage() {
  const re = POPS.population("reengage");
  return `Not the same group as ${re.name} on Donors, which leaves out the Lapsing and counts people with no email. ${re.sentence}`;
}
app.get("/communications/audience", requireAuth, wrap(async (req, res) => {
  // COMMS-3: the reach bar, the six cards (each with its count, its dollars and, at 0, why) and
  // each person's status pill, last gift and Lifetime, built once (server/outreach/audienceView.js).
  const body = await require("./audienceView").audienceView({ query }, req.user.orgId, { coordinator: req.user.role === "volunteer_coordinator" });
  // RULES-1: Lapsing or lapsed names which group it is not.
  const lap = body.segments.find(s => s.id === "lapsed");
  if (lap) lap.definition += " " + lapsedNotReengage();
  res.json(body);
}));

app.get("/communications/hub", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [roster, campaigns, seqs] = await Promise.all([
    audienceRoster(orgId),
    query(`SELECT id, name, subject, status, recipient_count, open_count, sent_at, created_at
             FROM campaigns WHERE org_id=? ORDER BY COALESCE(sent_at, created_at) DESC LIMIT 6`, [orgId]),
    query(`SELECT s.id, s.name, s.status,
                  (SELECT COUNT(*) FROM sequence_enrollments e WHERE e.sequence_id=s.id AND e.status='active') AS active
             FROM sequences s WHERE s.org_id=? AND s.trigger <> 'onboarding'
            ORDER BY s.created_at DESC LIMIT 5`, [orgId]).catch(() => []),
  ]);
  // FIX-40 · THE TOTALS COUNT EVERY SENT EMAIL CAMPAIGN, not the six newest
  // rows the Recent sends list shows. With six drafts newer than the one appeal
  // that went out, Overview said 0 emails sent while Analytics said 180. Both
  // now read campaignStats over the same rows (shared/campaignKind.js).
  const CK = await import("../../shared/campaignKind.js");
  const every = await require("../mail/campaignDelivery").withDelivery(orgId, await query(   // FIX-72: how many each went to, as its history counts
    `SELECT id, status, subject, body, sent_at, scheduled_at, recipient_count, open_count, goal_amount, email_blocks
       FROM campaigns WHERE org_id=?`, [orgId]));
  const cs = CK.campaignStats(every);
  const totalSent = cs.totalSent;
  const mail = await hubMailState(orgId);
  const totalOpen = cs.totalSentRows.reduce((n, c) => n + (Number(c.open_count) || 0), 0);
  // COMMS-1: none can get a campaign email because the switch is off: say where it is.
  const TURN = require("./campaignTurnOn");
  const campaignTurnOn = TURN.turnOnNote({ off: await TURN.campaignEmailsOff(query, orgId).catch(() => false), isAdmin: TURN.isAdminReq(req) });
  res.json({
    ...roster,
    mail,
    campaignTurnOn,
    campaigns: await require("../mail/campaignDelivery").withDelivery(orgId, campaigns),
    sequences: seqs.map(s => ({ ...s, active: parseInt(s.active, 10) || 0 })),
    stats: {
      totalSent,
      openRate: totalSent > 0 ? Math.round(totalOpen / totalSent * 100) : null,
      // COUNTS-1: running is turned on AND able to send, every sequence, never the newest five.
      ...await require("./sequenceCounts").sequencesRunning(query, orgId, { mailSends: mail.sends }).then(r => ({ activeSequences: r.running, sequencesSentence: r.sentence })),
    },
  });
}));

app.post("/campaigns/:id/send", requireAuth, YES.onlyYes, checkWriteAccess, wrap(async (req, res) => {
  const campaigns = await query(
    "SELECT * FROM campaigns WHERE id = ? AND org_id = ?",
    [req.params.id, req.user.orgId]
  );
  // FIX-164: from the editor, the press carries the version on her screen beside who and how many.
  const version = VER.sentVersion(req.body && req.body.expect && req.body.expect.version);
  if (!campaigns.length) return version ? VER.refuseDeleted(req, res) : res.status(404).json({ error: "Campaign not found" });
  const campaign = campaigns[0];
  if (campaign.status === "sending") return sendTheRest(req, res, campaign);
  if (version && VER.hasGone(campaign)) return VER.refuseGone(req, res);
  if (version && version !== await VER.versionOf(campaign)) return VER.refuseOlder(req, res, { query, now: campaign, version });
  if (campaign.status === "sent") return res.status(400).json({ error: "Campaign already sent" });
  if (campaign.retired_at) return res.status(409).json(RETIRED);
  // BUILD-94 Part 4 — NO ADDRESS, NO SEND. Before the recipients are resolved,
  // before anything is marked sending: nothing in bulk leaves without one.
  const addrGate = await bulkSendAddressGate(req.user.orgId);
  if (!addrGate.ok) return res.status(400).json({ error: addrGate.reason, message: addrGate.message });
  // EMAIL-1 — A TEMPLATE CAMPAIGN WITH A HOLE IN IT IS REFUSED WHOLE: a
  // picture with no alt text, a field Steward does not fill, no footer.
  // FIX-322: where nobody has to approve, one that waits from before goes when somebody presses Send.
  if (campaign.status === "awaiting_approval" && await YES.approvalFirst(req.user.orgId)) {
    return res.status(400).json({ error: "awaiting_approval", message: "This campaign is waiting for approval. Approve it first, then it can go." });
  }
  const pre = await emailCompose.campaignPreflight(campaign, req.user.orgId);
  if (!pre.ok) return res.status(400).json({ error: "email_not_ready", message: pre.message, problems: pre.problems });

  const orgs = await query("SELECT * FROM orgs WHERE id = ?", [req.user.orgId]);
  const org = orgs[0];
  // The send's list is the server's, always: the segment resolved here, never
  // a list from the browser. FIX-132: it is the count's own answer, and the
  // number sent back is the emails this press will send: one for each address
  // the campaign hasn't used yet (server/outreach/onePerAddress.js).
  // FIX-181: what the group says is read in the same moment as the list, and the list mailed is that one.
  // FIX-322: `check` asks everything a send asks and sends nothing. The press that turns Campaign emails on asks it first, as if they were on.
  const check = !!req.body && req.body.check === true;
  const turnsOn = check ? await require("./campaignTurnOn").sendTurnsOn(query, req, await orgMaySendEmail(req.user.orgId), campaign.id) : null;
  const { said, aud } = await PEOPLE.together(campaign, req.user.orgId, campaignAudience, { asIfOn: !!turnsOn });
  const WHO = require("./whoGetsIt"), now = await WHO.whoGetsIt(campaign, req.user.orgId, aud, said), recipientCount = now.count;
  // FIX-154: she said yes to these people and this many. If either has changed since, nothing goes and she is asked again.
  if (!WHO.stillSo(req.body && req.body.expect, now)) {
    req.audit && req.audit.skip && req.audit.skip("who gets it changed, so nothing was sent");
    return res.status(409).json({ error: "audience_changed", message: "Who gets this changed, so nothing was sent.", ...now, ...(turnsOn ? { turnsOn } : {}) });
  }
  if (check) { req.audit.skip("asked before it goes, so nothing was sent"); return res.json({ ready: true }); }

  // Mark as sending and respond immediately (non-blocking).
  // HARDEN-1: the mark is a CLAIM. Two presses of Send (a double-click, a
  // retry after a lost answer, a second tab) both read 'draft', both marked it
  // sending and both ran the loop below, so every donor got the campaign
  // twice. One UPDATE now decides which press sends; the other is told it is
  // already going.
  // FIX-201: the mark, who it goes to and the worker's job are one save, so it is never "sending" with nobody to send it.
  // FIX-164: what goes is the campaign read above. A save landing since then would be marked sent with words nobody was
  // sent, so with a version the row is asked once more under its lock.
  const { claimed, newer } = await withAmbientTransaction(async () => {
    if (version) {
      const [now] = await query("SELECT * FROM campaigns WHERE id=? AND org_id=? FOR UPDATE", [campaign.id, req.user.orgId]);
      if (now && !VER.hasGone(now) && version !== await VER.versionOf(now)) return { newer: now };
    }
    const claimed = await query(
      `UPDATE campaigns SET status='sending', updated_at=NOW()
        WHERE id=? AND org_id=? AND COALESCE(status,'') NOT IN ('sent','sending')
        RETURNING id`, [campaign.id, req.user.orgId]);
    if (claimed.length) await SEND.keep(campaign, aud, actor(req), recipientCount);
    return { claimed };
  });
  if (newer) return VER.refuseOlder(req, res, { query, now: newer, version });
  if (!claimed.length) return alreadyGoing(req, res);
  res.json({ queued: true, recipientCount });
}));

// ── FIX-201 · ONE THAT STOPPED PARTWAY ─────────────────────────────────────
// Whoever may send an email may send the rest of it, or end it (YES.onlyYes).
function alreadyGoing(req, res) {
  req.audit && req.audit.skip && req.audit.skip("a second press of Send changes nothing");
  return res.status(409).json({ error: "already_sending", message: "This campaign is already going out. Nothing was sent twice." });
}
async function sendTheRest(req, res, campaign) {
  const orgId = req.user.orgId, rest = await SEND.stopped(orgId, campaign.id);
  if (!rest) return alreadyGoing(req, res);
  if (campaign.retired_at) return res.status(409).json(RETIRED);
  const addrGate = await bulkSendAddressGate(orgId);
  if (!addrGate.ok) return res.status(400).json({ error: addrGate.reason, message: addrGate.message });
  const gate = await orgMaySendEmail(orgId);
  if (!gate.send) return res.status(400).json({ error: "mail_off", message: "Donor mail is off in Settings, so nothing was sent. Turn it on, then send the rest." });
  const now = await restAnswer(req, rest), expect = req.body && req.body.expect;
  if (!require("./whoGetsIt").stillSo(expect, now)) {
    req.audit.skip("who gets it changed, so nothing was sent");
    return res.status(409).json({ error: "audience_changed", message: "Who gets this changed, so nothing was sent.", ...now });
  }
  if (req.body && req.body.check === true) { req.audit.skip("asked before it goes, so nothing was sent"); return res.json({ ready: true }); }
  const TURN = require("./campaignTurnOn");
  if (await TURN.campaignEmailsOff(query, orgId)) return res.status(400).json({ error: "campaign_emails_off", message: `${TURN.OFF_SENTENCE} ${TURN.ASK}` });
  if (!(await SEND.goOn(rest, actor(req), now.count))) return alreadyGoing(req, res);
  res.json({ queued: true, recipientCount: now.count });
}
app.post("/campaigns/:id/end-send", requireAuth, YES.onlyYes, checkWriteAccess, wrap(async (req, res) => {
  const [mine] = await query("SELECT id FROM campaigns WHERE id = ? AND org_id = ?", [req.params.id, req.user.orgId]);
  if (!mine) return res.status(404).json({ error: "Campaign not found" });
  const rest = await SEND.stopped(req.user.orgId, req.params.id);
  if (!rest || !(await SEND.end(rest, actor(req)))) {
    req.audit.skip("it isn't stopped any more");
    return res.status(409).json({ error: "not_stopped", message: "This email isn't stopped any more, so nothing was changed." });
  }
  res.json({ ended: true });
}));
}

module.exports = { routers, mount };
