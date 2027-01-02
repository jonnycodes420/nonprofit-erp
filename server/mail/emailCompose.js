// emailCompose.js · EMAIL-1. ONE EMAIL, RENDERED FOR ONE PERSON.
//
// shared/emailBlocks.js is pure: it turns blocks, a brand, fields and links
// into HTML and text. This module is the seam that READS those inputs for a
// real organisation and a real person, so the campaign send, "Send me a test",
// a journey step's draft and the review queue's "Start from a template" all
// fill a template the same way:
//
//   brand   the org's one brand, read at render time by buildEmailContext
//           (routes/emailTemplates.js), never stored on the template
//   fields  first_name, last_name, last_gift_amount, last_gift_date,
//           campaign, give_link, org_name
//   links   the public video page, the org's events and giving pages
//
// THE GIVE LINK carries the person's name and email in the URL FRAGMENT, never
// the query string (docs/decisions/portal-and-donor-network.md): a fragment is
// not sent to a server, not written to an access log and not passed on in a
// Referer. Donate.jsx reads it, fills the empty fields and clears it.
//
// Nothing here sends. The send path takes the html, puts the footer where the
// renderer left FOOTER_SLOT, and goes through the wrapped resend client and
// donorMailDecision exactly as before.
"use strict";

const { query } = require("../../db");
const { publicAppUrl } = require("../shared/publicUrl");
const UNFILLED = require("../../shared/numbers/unfilled");   // FIX-277
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex

// Server functions this module needs but cannot require (they live in
// server.js). server.js calls configure() once at boot.
const deps = { displayNameCase: null };
function configure(d) { Object.assign(deps, d || {}); }

let _blocks = null;
async function blocksMod() {
  if (!_blocks) _blocks = await import("../../shared/emailBlocks.js");
  return _blocks;
}

const toArray = v => {
  if (Array.isArray(v)) return v;
  if (typeof v === "string" && v.trim()) { try { const a = JSON.parse(v); return Array.isArray(a) ? a : []; } catch { return []; } }
  return [];
};

// A campaign is a template campaign when it carries blocks.
function hasBlocks(campaign) { return toArray(campaign && campaign.email_blocks).length > 0; }

// ── THE ORG HALF, read once per send ───────────────────────────────────────
// The brand and links come from routes/emailTemplates.js buildEmailContext,
// the same context the template editor's preview and test use, so what a
// person previews is what each donor gets.
async function orgRenderContext(orgId) {
  const ectx = await require("../../routes/emailTemplates").buildEmailContext(orgId);
  const base = publicAppUrl();
  const m = /\/give\/([^/?#]+)$/.exec(ectx.giveLink || "");
  return {
    orgId, orgSlug: m ? decodeURIComponent(m[1]) : "", orgName: ectx.orgName,
    brand: ectx.brand, links: ectx.links, base, giveBase: ectx.giveLink || "",
  };
}

// ── THE PERSON HALF ────────────────────────────────────────────────────────
function giveLink(ctx, person) {
  const url = ctx.giveBase || `${ctx.base}/give/${encodeURIComponent(ctx.orgSlug)}`;
  if (!person) return url;
  const frag = new URLSearchParams();
  if (person.email) frag.set("email", String(person.email).trim());
  if (person.firstName) frag.set("first_name", person.firstName);
  if (person.lastName) frag.set("last_name", person.lastName);
  const s = frag.toString();
  return s ? `${url}#${s}` : url;
}

function formatMoney(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return "";
  return "$" + v.toLocaleString("en-US", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 });
}
function formatDate(d) {
  if (!d) return "";
  const iso = d instanceof Date ? require("../../shared/numbers/orgTime").civilOf(d).slice(0, 10) : String(d).slice(0, 10);
  const dt = new Date(iso + "T12:00:00Z");
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}

function splitName(name) {
  if (require("../../shared/spokenName.cjs").nameIsAddress(name)) return { firstName: "", lastName: "" };   // FIX-212
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  return { firstName: parts[0] || "", lastName: parts.slice(1).join(" ") };
}

// Fields for a donor row. `campaignName` fills {{campaign}}.
async function personFields(ctx, donor, { campaignName = "", asSent = false } = {}) {
  // FIX-302: nobody is greeted with a spouse who has died. `asSent` shows an email that has gone as it went.
  if (!asSent) donor = await require("../core/livingSpouse").oneGreetable(ctx.orgId, donor);
  const nameCase = deps.displayNameCase || (s => s);
  const { firstName, lastName } = splitName(nameCase(donor && donor.name ? donor.name : ""));
  let last = null;
  if (donor && donor.id) {
    // TRUTH-2: the last gift is the one rule (shared/numbers/lastGift): a
    // refund or a credit row is never anyone's last gift.
    const lg = (await require("../../shared/numbers/lastGift").lastGifts(query, ctx.orgId, [donor.id]).catch(() => new Map())).get(donor.id);
    last = lg ? { amount: lg.cents / 100, date: lg.date } : null;
  }
  return {
    // Empty means "use the renderer's own fallback" ("friend", "your gift").
    // FIX-45: a joint record's first names, "Desmond and Ruth".
    first_name: firstName && donor ? (await import("../../shared/greeting.js")).firstNames({ ...donor, name: nameCase(donor.name) }) : firstName,
    // FIX-46: what "Dear {{donor_name}}" or "Dear {{first_name}}" says.
    greeting: donor && donor.name ? (await import("../../shared/greeting.js")).greetingName({ ...donor, name: nameCase(donor.name) }) : firstName,
    last_name: lastName,
    last_gift_amount: last ? formatMoney(last.amount) : "",
    last_gift_date: last ? formatDate(last.date) : "",
    campaign: campaignName || "",
    give_link: giveLink(ctx, donor ? { email: donor.email, firstName, lastName } : null),
    org_name: ctx.orgName,
  };
}

// Fields for a staff member's test copy: their own name and address, and a
// sample gift so the email reads the way a donor's will.
function sampleFields(ctx, { name, email, campaignName = "" } = {}) {
  const { firstName, lastName } = splitName(name);
  return {
    first_name: firstName || "Margaret",
    greeting: firstName || "Margaret",
    last_name: lastName,
    last_gift_amount: "$250",
    last_gift_date: formatDate(new Date()),
    campaign: campaignName || "",
    give_link: giveLink(ctx, { email, firstName, lastName }),
    org_name: ctx.orgName,
  };
}

// The renderer's problems that stop a send. The contract returns strings; a
// renderer that marks some as advisory ({ message, blocking: false }) is
// honoured, and anything else blocks, because an email with a hole in it is
// not one to send to four thousand people. (renderEmail itself throws in mode
// "send" when it has any problem; render() below turns that into this list.)
function blockingProblems(problems) {
  return (Array.isArray(problems) ? problems : [])
    .filter(p => !(p && typeof p === "object" && p.blocking === false))
    .map(p => (typeof p === "string" ? p : (p && (p.message || p.sentence)) || String(p)));
}

async function render(ctx, { blocks, subject, preheader, fields, mode = "send" }) {
  const B = await blocksMod();
  let out;
  try {
    out = B.renderEmail({
      blocks: toArray(blocks), brand: ctx.brand, fields, preheader: preheader || "",
      subject: subject || "", links: ctx.links, mode,
    });
  } catch (e) {
    // In mode "send" the renderer THROWS on any problem (code EMAIL_NOT_READY)
    // so there is no html to send by mistake. Said here as problems.
    if (e && e.code === "EMAIL_NOT_READY") {
      const problems = blockingProblems(e.problems);
      return { html: "", text: "", images: [], problems: problems.length ? problems : ["The email is not ready."], unfilled: e.unfilled || [], slot: B.FOOTER_SLOT };
    }
    throw e;
  }
  // SENDS-3 item 7: every image it references is one an inbox can show (a WebP goes as its JPEG).
  const EI = require("./emailImages");
  const html = await EI.emailSafeHtml(String((out && out.html) || ""), ctx.orgId, query);
  const images = [];
  for (const im of (out && out.images) || []) images.push({ ...im, src: await EI.emailSafeHtml(String(im.src || ""), ctx.orgId, query, { asHtml: false }) });
  const slots = html.split(B.FOOTER_SLOT).length - 1;
  const problems = blockingProblems(out && out.problems);
  if (mode === "send" && slots !== 1) problems.push("The email has no place for the unsubscribe footer, so it cannot be sent.");
  return { html, text: String((out && out.text) || ""), images, problems, unfilled: (out && out.unfilled) || [], slot: B.FOOTER_SLOT };
}

// The subject line, filled the way the renderer fills the body: a known field
// takes the person's value or the renderer's own fallback, never braces.
async function subjectFor(subject, fields) {
  const B = await blocksMod();
  const defs = new Map((B.EMAIL_MERGE_FIELDS || []).map(f => [f.key, f]));
  // FLOWS-3 (W-1107-Fundraising-17): the subject follows the no-gift rule the
  // body does (shared/giftSentence.js), on the send, the test and the draft.
  const GS = await import("../../shared/giftSentence.js");
  const f = fields || {};
  const hasTotal = !("lifetime_total" in f || "total_giving" in f) || GS.hasValue(f.lifetime_total || f.total_giving);
  const told = GS.withoutMissingGift(String(subject == null ? "" : subject), { hasGift: GS.hasValue(f.last_gift_amount || f.gift_amount), hasTotal, audienceNoGift: f.audience_no_gift === true });   // POLISH-9
  const greeted = (await import("../../shared/greeting.js")).greetMerge(told, fields && fields.greeting);   // FIX-46
  return greeted.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (m, k) => {
    const key = k === "first" ? "first_name" : k === "org" ? "org_name" : k;
    const v = fields && fields[key];
    if (v != null && String(v).trim() !== "") return String(v);
    return defs.has(key) ? defs.get(key).fallback : m;
  });
}

// The send's HTML: the footer goes where the renderer left its slot, exactly
// once, and the open pixel follows. No brand header on top: the header block
// IS the header.
function withFooter(rendered, footerHtml, pixelHtml = "") {
  const i = rendered.html.indexOf(rendered.slot);
  if (i < 0) return null;
  return rendered.html.slice(0, i) + footerHtml + rendered.html.slice(i + rendered.slot.length) + pixelHtml;
}

// One sentence for a refusal, naming the first problem.
function refusalSentence(problems) {
  const first = problems[0] || "The email is not ready.";
  const more = problems.length > 1 ? ` (and ${problems.length - 1} more)` : "";
  return `This email cannot go out yet: ${first.replace(/\.$/, "")}${more}. Nothing was sent.`;
}

// Before a campaign is sent, scheduled or approved, and before the first person: read it once with sample
// fields. A problem that is in the blocks (a picture with no alt, a field Steward does not fill) is in
// everybody's copy. FIX-277: a plain campaign is read too, and so is the version a person who has never
// given gets, or half the people would have had the email by the time theirs was refused.
async function campaignPreflight(campaign, orgId) {
  if (!hasBlocks(campaign)) return plainPreflight(campaign);
  const ctx = await orgRenderContext(orgId);
  const fields = sampleFields(ctx, { name: "Margaret Chen", email: "margaret@example.com", campaignName: campaign.name });
  const problems = new Set(), unfilled = new Set();
  for (const f of [fields, { ...fields, last_gift_amount: "", last_gift_date: "" }]) {
    const r = await render(ctx, { blocks: campaign.email_blocks, subject: campaign.subject, preheader: campaign.preheader, fields: f, mode: "send" });
    r.problems.forEach(p => problems.add(p)); r.unfilled.forEach(x => unfilled.add(x));
  }
  return answer([...problems], [...unfilled]);
}
// `unfilled`: the fields nobody filled, as she wrote them. Empty when only something else is wrong.
const answer = (problems, unfilled) => (problems.length ? { ok: false, problems, unfilled, message: refusalSentence(problems) } : { ok: true, unfilled: [] });

// FIX-277: the fields a plain campaign fills. The send (legacyCampaignBody) and the check below both fill with this, so a
// field the send fills is never refused, and one it doesn't fill is never missed. Two steps, in this order: the name after
// "Dear" or "Hi" ({{donor_name}}, {{full_name}} or {{name}}, shared/greeting.js), then the list, spelled exactly.
const PLAIN_FIELDS = ["first_name", "last_name", "donor_name", "org_name", "gift_amount", "last_gift_amount", "total_giving", "year"];
// `greeting` is the name to greet and `valueOf(field)` the words, both already escaped for where they go.
async function plainFiller(greeting, valueOf) {
  const { greetMerge } = await import("../../shared/greeting.js");
  return words => PLAIN_FIELDS.reduce((s, f) => s.replaceAll(`{{${f}}}`, () => valueOf(f)), greetMerge(words, greeting));
}

// FIX-277: what a plain campaign would still show once its fields are filled. "Dear ," is left to the send gate, as before.
async function plainPreflight(campaign) {
  const { leftInEmail, NO_NAME } = require("../shared/emailLeft"), fill = await plainFiller("x", () => "x");   // the send's own
  const left = new Set();
  for (const w of [campaign.subject, campaign.body]) {
    for (const raw of UNFILLED.unfilledAfter(w, fill)) left.add(raw);
    for (const raw of await leftInEmail(fill(w || ""))) if (!NO_NAME.test(raw)) left.add(raw);
  }
  return answer([...left].map(raw => `${UNFILLED.wouldReach([raw])} Replace it with a field or take it out.`), [...left]);
}

// FIX-277: a draft whose time has gone. The send looked at it then, or would have: when words nobody filled are why it
// can't go, opening it says so. Read from the campaign as it is, so taking the words out is all it takes.
async function missedTime(campaign) {
  if (campaign.status !== "draft" || !campaign.scheduled_at || new Date(campaign.scheduled_at) > new Date()) return null;
  const { unfilled } = await campaignPreflight(campaign, campaign.org_id);
  return unfilled.length ? `This didn't go out at its time. ${UNFILLED.wouldReach(unfilled)}` : null;
}

// A template, read for an org, never another's.
async function templateFor(orgId, templateId) {
  if (!templateId) return null;
  // FIX-30: a one-person email (a receipt, a statement; starter_key person_*)
  // is not offered here. Its fields are one person's gift and year, which a
  // campaign, a batch or another draft cannot fill; it is drafted from its own
  // page in Templates.
  const [t] = await query(
    `SELECT * FROM email_templates WHERE id=? AND org_id=? AND archived_at IS NULL
        AND COALESCE(starter_key, '') NOT LIKE 'person\\_%'`, [String(templateId), orgId]);
  if (!t) return null;
  const SB = require("../core/signedBy");   // FIX-75 item 3: signed by the Brand kit's signer when it is drawn
  return { ...t, blocks: SB.signBlocks(t.blocks, await SB.signerFor(query, orgId)) };
}

// The template's words for one person, as plain text: what a draft holds.
async function templateTextFor(orgId, template, donor, { campaignName = "" } = {}) {
  const ctx = await orgRenderContext(orgId);
  const fields = await personFields(ctx, donor, { campaignName });
  const r = await render(ctx, { blocks: template.blocks, subject: template.subject, preheader: template.preheader, fields, mode: "preview" });
  return { subject: await subjectFor(template.subject, fields), body: r.text.replace(/\n{3,}/g, "\n\n").trim(), problems: r.problems };
}

// AUTO-1 · WHICH MERGE FIELDS THIS PERSON CANNOT FILL. A send that would
// read "Dear friend" because the record has no first name, or show a field
// Steward does not know, is held for that person rather than sent.
async function templateMergeGaps(orgId, template, donor) {
  const B = await blocksMod();
  const known = new Set([...(B.EMAIL_MERGE_FIELDS || []).map(f => f.key), "greeting", "donor_name", "last_name"]);
  const ctx = await orgRenderContext(orgId);
  const fields = await personFields(ctx, donor);
  const raw = String(template.subject || "") + " " + JSON.stringify(template.blocks || []);
  const gaps = [];
  for (const m of raw.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)) {
    const key = m[1] === "first" ? "first_name" : m[1] === "org" ? "org_name" : m[1] === "donor_name" ? "greeting" : m[1];
    if (!known.has(key)) gaps.push({ token: m[1], kind: "unknown" });
    else if (fields[key] == null || String(fields[key]).trim() === "") gaps.push({ token: m[1], kind: "empty" });
  }
  return [...new Map(gaps.map(g => [g.token, g])).values()];
}

// ── A CAMPAIGN FROM A TEMPLATE ─────────────────────────────────────────────
// The campaign keeps the template's BLOCKS, and each person's copy is rendered
// from them at send time (runCampaignSend). `body` holds a preview rendering
// so the older list views that read it still show the words. Reached through
// the one route POST /campaigns/from-template (routes/give.js) when the body
// carries `templateId`; `{ template }` there is the campaign-page starters.
// A route registered twice on one path breaks the tenant matrix, so this is a
// handler the one route calls, not a second registration.
async function templatePreviewHtml(orgId, t, campaignName) {
  const ctx = await orgRenderContext(orgId);
  const fields = {
    first_name: "{{first_name}}", last_name: "{{last_name}}", last_gift_amount: "{{gift_amount}}",
    last_gift_date: "", campaign: campaignName || "", give_link: giveLink(ctx, null), org_name: ctx.orgName,
  };
  const r = await render(ctx, { blocks: t.blocks, subject: t.subject, preheader: t.preheader, fields, mode: "preview" });
  return r.html.split(r.slot).join("");
}

async function campaignFromTemplate(req, res, { run, uuid, actor }) {
  const orgId = req.user.orgId;
  const t = await templateFor(orgId, req.body.templateId);
  if (!t) return res.status(404).json({ error: "template_not_found", message: "That template is not one of yours." });
  const name = String(req.body.name || t.name || "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (!name) return res.status(400).json({ error: "Name required" });
  const who0 = actor(req);
  const { withVersion } = require("../outreach/campaignVersion");   // FIX-164: without it the draft's first save would be unprotected
  // CAMPAIGN-2 item 4: "Start a campaign from this" pressed again (a second click, or Back and
  // press) opens the draft it already made, never a second one. Only a draft this person made
  // from this template in the last 30 minutes, still exactly as it was made, is the same draft.
  if (req.body.reuse === true) {
    const [same] = await query(
      `SELECT * FROM campaigns WHERE org_id=? AND template_id=? AND status='draft' AND created_by=? AND name=?
          AND created_at > NOW() - INTERVAL '30 minutes' AND subject IS NOT DISTINCT FROM ? AND segment = ?
          AND email_blocks = ?::jsonb ORDER BY created_at DESC LIMIT 1`,
      [orgId, t.id, who0.id, name, t.subject || "", JSON.stringify({ mode: "all" }), JSON.stringify(toArray(t.blocks))]).catch(() => []);
    if (same && req.audit) { req.audit.entity("campaign", same.id, name); req.audit.action(`opened the draft already started from the template ${t.name}`); }
    if (same) return res.status(200).json({ ...(await withVersion(same)), reused: true, sentence: `${name} is already a draft from this template, so Steward opened it. Nothing has been sent.` });
  }
  // FIX-125: a copy of a campaign goes to who the campaign went to, with her answer to "Does this email ask for money?".
  const segment = req.body.segment && typeof req.body.segment === "object" && !Array.isArray(req.body.segment) ? { ...req.body.segment } : { mode: "all" };
  // FIX-154: a group's name on the draft is this organization's own, never the request's.
  if (segment.audienceId) {
    const name = await require("../groups/groups").nameOf(orgId, segment.audienceId);
    if (name) segment.audienceName = name; else delete segment.audienceName;
  }
  let body = "";
  try { body = await templatePreviewHtml(orgId, t, name); }
  catch (e) { console.error("[campaigns] template preview:", e.message); }
  const id = newId("cmp");
  const who = who0;
  await run(
    `INSERT INTO campaigns (id,org_id,name,type,subject,preheader,body,email_blocks,template_id,status,segment,
                            recipient_count,open_count,created_by,created_by_name)
     VALUES (?,?,?,?,?,?,?,?::jsonb,?,'draft',?,0,0,?,?)`,
    [id, orgId, name, "appeal", t.subject || "", t.preheader || "", body,
     JSON.stringify(toArray(t.blocks)), t.id, JSON.stringify(segment), who.id, who.name]);
  if (req.audit) { req.audit.entity("campaign", id, name); req.audit.action(`started a campaign from the template ${t.name}`); }
  const [row] = await query("SELECT * FROM campaigns WHERE id=?", [id]);
  return res.status(201).json({ ...(await withVersion(row)), sentence: `${name} is a draft, from the template ${t.name}. Nothing has been sent.` });
}

module.exports = {
  campaignFromTemplate, PLAIN_FIELDS, plainFiller,
  configure, blocksMod, hasBlocks, orgRenderContext, personFields, sampleFields, giveLink,
  render, withFooter, subjectFor, blockingProblems, refusalSentence, campaignPreflight, missedTime, templateFor, templateTextFor, toArray, templateMergeGaps,
};
