// routes/emailTemplates.js · EMAIL-1. EMAIL TEMPLATES, BUILT FROM BLOCKS.
//
//   GET  /email-templates                  the org's saved templates + the starters not yet saved
//   POST /email-templates                  {starterKey} or {copyOf}: a new saved template
//   PUT  /email-templates/:id              name, subject, preheader, blocks (validated); a draft when in use
//   GET  /email-templates/:id/usage        what a publish would change: live journeys that draft from it
//   POST /email-templates/:id/publish      the waiting draft becomes the template
//   POST /email-templates/:id/discard-draft
//   POST /email-templates/:id/archive      hide it (Undo is /restore)
//   POST /email-templates/:id/restore
//   POST /email-templates/:id/preview      {device, dark} -> {html, problems}, the org's live brand, sample fields
//   POST /email-templates/:id/test         send me a test: to the caller only, through the campaign test's gates
//   POST /email-templates/:id/draft-ai     {instructions?} -> proposed words, never saved by itself
//   POST /email-export                     {blocks, subject, as?} -> the email as HTML, a sample unsubscribe line (BUILDER-2A)
//   GET  /watch/:orgSlug/:provider/:videoId  the public "Steward video page" an email's video links to
//
// THE RULES IT KEEPS. Steward prepares and a person sends: nothing here mails a
// donor. The test goes to the person pressing the button, kind campaign_test,
// so it waits for onboarding exactly like the campaign test, and the demo org
// gets the rendered email back with the sentence instead of a send. The model
// proposes words through aiClient.js (thinking off, end_turn or nothing), and
// the client shows them for approval; this file never saves them. Every write
// is recorded by middleware/auditTrail.js: nothing here writes an audit row.
// A GET writes nothing, the watch page included.
"use strict";
const NUMBERS = require("../shared/numbers");
const GP = require("../server/mail/giftPreview");   // NUMBERS-8 item 6: no gift, no thank-you for one   // NUMBERS-3: a merge field's last gift is the profile's
const express = require("express");
const { publicAppUrl } = require("../server/shared/publicUrl");
const { aiGate, anthropicFor, recordAiFallback } = require("../server/ai/aiClient");
const mailPolicy = require("../server/mail/mailPolicy");
const SPH = require("../server/shared/startPhotos");   // FIX-68: every photo slot starts with a real photo
const TW = require("../server/mail/testSendWords");
const { newId } = require("../server/shared/newId");   // IDS-1: every new row id is prefix + 20 hex
const EX = require("../server/mail/emailEditorExtras");   // DONOR-3: the receipt line, a thank-you's look, Before it sends, shorter headlines

const routers = { r0: express.Router() };

let EB = null, LIB = null, PW = null, PP = null, BK = null, CS = null, VOC = null, MG = null;
let donorFieldsRef = null;   // BUILDER-3: set by mount, read by the review link (server/mail/emailTogether.js)
const donorFieldsFor = (...a) => donorFieldsRef(...a);
const READY = Promise.all([
  import("../shared/emailBlocks.js").then(m => { EB = m; }),
  import("../shared/emailMerge.js").then(m => { MG = m; }),   // BUILDER-3: block ids, and a save from an older rev merged
  // FIX-30: the two older stores the bridge reads from.
  import("../shared/brandKit.js").then(m => { BK = m; }),
  import("../shared/emailTemplates.js").then(m => { CS = m; }),
  import("../shared/vocabulary.js").then(m => { VOC = m; }),
  import("../shared/emailTemplateLibrary.js").then(m => { LIB = m; }),
  import("../shared/pageWidgets.js").then(m => { PW = m; }),
  import("../shared/publicPage.js").then(m => { PP = m; }),
]);

const DRAFT_MODEL = "claude-opus-5";
const ID_RE = /^et_(?:[a-f0-9]{12}|[a-f0-9]{20})$/;   // IDS-1: old 12-hex ids and new 20-hex ids
const VIDEO_ID = { youtube: /^[A-Za-z0-9_-]{6,20}$/, vimeo: /^\d{6,12}$/ };
const clip = (v, n) => String(v == null ? "" : v).slice(0, n);
const { spokenFirst: firstName } = require("../shared/spokenName.cjs");   // FIX-212: an email address is nobody's first name

// JOURNEYS-3 · set when the routes mount (it needs their helpers).
let starterTemplateImpl = null, pictureImpl = null;
async function ensureStarterTemplate(orgId, starterKey, who) {
  return starterTemplateImpl ? starterTemplateImpl(orgId, starterKey, who) : null;
}
let C = null;   // the mounted context; buildEmailContext needs query and the brand resolver

// The URL an email's video links to: Steward's own page for it, on the app
// domain (vercel.json rewrites /watch/ to the API).
function videoPageUrl(orgSlug, provider, videoId) {
  return `${publicAppUrl()}/watch/${encodeURIComponent(orgSlug || "org")}/${provider}/${encodeURIComponent(videoId)}`;
}

// ── THE ONE RENDER CONTEXT ─────────────────────────────────────────────────
// The brand and links for renderEmail, read live for one org. Exported so the
// campaign and sequence send paths render with exactly what the preview used.
async function buildEmailContext(orgId) {
  await READY;
  const { query, resolveOrgBrandTheme, portalCardTheme } = C;
  const [org] = await query(`SELECT o.id, o.name, o.org_slug, o.website, o.legal_name, o.ein, o.receipt_address, ps.primary_color, ps.accent_color, ps.button_color, ps.type_pairing, ps.social_links, ps.email_style
                                FROM orgs o LEFT JOIN portal_settings ps ON ps.org_id = o.id WHERE o.id=?`, [orgId]);
  const theme = await resolveOrgBrandTheme(orgId).catch(() => null) || {};
  const card = portalCardTheme(org || {});
  const app = publicAppUrl();
  const brand = {
    band: theme.band || card.primary, bandFg: theme.bandFg || card.primaryFg,
    accent: theme.accent || card.accent, accentFg: theme.accentFg || card.accentFg,
    buttonColor: card.buttonColor, buttonFg: card.buttonFg,
    typePairing: card.typePairing,
    // A base64 logo is not sent in an email (many inboxes block data images);
    // only an asset URL rides as the header's src. Without one the header is the name.
    logoUrl: theme.logoAbsUrl || null,
    displayName: theme.displayName || (org && org.name) || "",
    socialLinks: (org && org.social_links) || {},   // BUILDER-2A: the Social block reads Brand's links
    emailStyle: (org && org.email_style) || null,   // BUILDER-3: the house style (Styles tab), under each block's own
    // DONOR-3 item 4: the receipt line's facts, and why it can't be true when it can't (YEAREND-2's rule).
    receipt: EX.receiptFacts(org, C.receiptsReady ? await C.receiptsReady() : null),
  };
  const events = await query(
    `SELECT id, name, date, public_slug FROM events WHERE org_id=? ORDER BY date DESC NULLS LAST LIMIT 500`, [orgId]);
  const pages = await query(
    `SELECT id, title, slug, image_url, design->>'look' AS look FROM giving_pages WHERE org_id=? AND COALESCE(page_kind,'give') = 'give' ORDER BY created_at DESC LIMIT 500`, [orgId]);
  const evMap = new Map(events.map(e => [e.id, e]));
  const gpMap = new Map(pages.map(p => [p.id, p]));
  const slug = org && org.org_slug;
  const volunteerTo = slug ? await require("../server/public/shortLinks").volunteerTarget(query, slug) : null;
  const links = {
    assetBase: app,
    videoPage: (provider, videoId) => videoPageUrl(slug, provider, videoId),
    event: id => {
      const e = evMap.get(id);
      if (!e) return null;
      const d = e.date instanceof Date ? require("../shared/numbers/orgTime").civilOf(e.date).slice(0, 10) : String(e.date || "").slice(0, 10);
      const pretty = d ? new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }) : "";
      return { name: e.name, date: pretty, url: e.public_slug ? `${app}/e/${encodeURIComponent(e.public_slug)}` : "" };
    },
    givingPage: id => {
      const p = gpMap.get(id);
      if (!p || !slug) return null;
      return { title: p.title, url: `${app}/give/${encodeURIComponent(slug)}/${encodeURIComponent(p.slug)}`, image: p.image_url || null };
    },
  };
  return {
    brand, links,
    giveLink: slug ? `${app}/give/${encodeURIComponent(slug)}` : "",
    volunteerLink: volunteerTo ? app + volunteerTo : "",   // FIX-306: her volunteer page itself
    website: org && /^https?:\/\//i.test(String(org.website || "")) ? org.website : "",
    orgName: brand.displayName,
    events, pages,
  };
}

function mount(ctx) {
C = ctx;
const {
  actor, checkWriteAccess, query, run, requireAuth, uuid, wrap,
  unsubscribeEmailFooterHtml, orgSendingIdentity, resend, orgMaySendEmail, demoMailNote, videoLimiter, donorFacingOrgName,
} = ctx;
const app = routers.r0;

// FIX-30 · A ONE-PERSON EMAIL'S FIELDS are the brand kit's (COMMS-2): its
// gift, its year, its tax lines. The fallback is the bracketed name the
// draft path prints when a person has nothing on file.
// SWEEP-3: the org's own address is never "[org address]" (FIX-57's rule for
// letters, now the email editor's too): left out, and the preview says where to add it.
const personFieldDefs = () => BK.MERGE_FIELDS.map(f => ({ key: f.key, label: f.label, sample: f.sample, fallback: f.key === "org_address" ? "" : `[${f.key.replace(/_/g, " ")}]` }));
const shape = r => {
  const personKind = LIB.personKindOf(r.starter_key);
  return {
    id: r.id, starterKey: r.starter_key || null, name: r.name, purpose: r.purpose,
    subject: r.subject, preheader: r.preheader, blocks: MG ? MG.withIds(Array.isArray(r.blocks) ? r.blocks : []) : (Array.isArray(r.blocks) ? r.blocks : []),
    rev: Number(r.rev || 0),   // BUILDER-3: a save names the rev it started from
    archived: !!r.archived_at, archivedAt: r.archived_at || null,
    createdByName: r.created_by_name || null, createdAt: r.created_at, updatedAt: r.updated_at,
    // FIX-39: words saved while the template was in use, waiting for Publish.
    hasDraft: !!r.draft, draft: r.draft && MG && Array.isArray(r.draft.blocks) ? { ...r.draft, blocks: MG.withIds(r.draft.blocks) } : (r.draft || null), draftSavedAt: r.draft_saved_at || null, draftByName: r.draft_by_name || null,
    // FIX-30: a one-person email names its kind, and types its own fields.
    ...(personKind ? { personKind, mergeFields: personFieldDefs().map(f => ({ token: `{{${f.key}}}`, label: f.label })) } : {}),
  };
};
// The org's own words for one kind: saved ones if somebody saved them, else Steward's.
async function personWords(orgId, kind) {
  const def = BK.kindDef(kind);
  const [row] = await query("SELECT subject, body FROM message_templates WHERE org_id=? AND kind=?", [orgId, kind]);
  return { label: def.label, subject: row ? row.subject : def.subject, body: row ? row.body : def.body };
}
// The sample person for a one-person email's preview: the brand kit's samples,
// with the org's own name, signature, address and tax lines.
async function personSample(orgId, person) {
  const [o] = await query(`SELECT name, legal_name, receipt_signature_name, receipt_signature_title, brand_signature_extra,
                                  receipt_address, tax_language FROM orgs WHERE id=?`, [orgId]);
  const v = Object.fromEntries(BK.MERGE_FIELDS.map(f => [f.key, f.sample]));
  // FIX-56: the sender's signature, never the brand kit's sample person.
  // FIX-57: her own from My profile first (person is the signed-in user).
  const sig = BK.senderSignature(o, person).text;
  const GR = await import("../shared/greeting.js");
  return { ...v, first_name: GR.firstNames(person) || v.first_name, greeting: GR.greetingName(person) || v.first_name, full_name: person.name || v.full_name,
    org_name: (o && o.name) || v.org_name, signature: sig, org_address: (o && o.receipt_address) || "",
    tax_language: (o && o.tax_language) || BK.DEFAULT_TAX_LANGUAGE((o && (o.legal_name || o.name)) || "") };
}
// A campaign starter, in this org's name and words, as the six are offered on
// the campaign screen.
async function campaignStarter(orgId, key) {
  const [org] = await query("SELECT name, vocabulary_json FROM orgs WHERE id=?", [orgId]);
  const vocab = (() => { try { return org && org.vocabulary_json ? JSON.parse(org.vocabulary_json) : null; } catch { return null; } })();
  const orgName = await donorFacingOrgName(orgId, (org && org.name) || "").catch(() => (org && org.name) || "");
  return CS.templatesFor({ orgName, t: VOC.makeT(vocab) }).find(x => x.key === key) || null;
}
const starterShape = s => ({ starterKey: s.key, name: s.name, purpose: s.purpose, subject: s.subject, preheader: s.preheader, blocks: s.blocks, starter: true });

// FIX-75 item 3: a template's signature block is drawn with the Brand kit's signer, never the name stored when it was
// started (server/core/signedBy.js signBlocks): "Walk Account" over a "Your title" placeholder was the fleet's read.
async function templateRow(orgId, id) {
  if (!ID_RE.test(String(id || ""))) return null;
  const [r] = await query(`SELECT * FROM email_templates WHERE id=? AND org_id=?`, [id, orgId]);
  if (!r) return null;
  const SB = require("../server/core/signedBy"), signer = await SB.signerFor(query, orgId);
  return { ...r, blocks: SB.signBlocks(r.blocks, signer), ...(Array.isArray(r.draft_blocks) ? { draft_blocks: SB.signBlocks(r.draft_blocks, signer) } : {}) };
}
// FIX-57: the starter's signature block is the sender's, as she signs in My
// profile (name, title, photo), else her account name.
// FIX-75 item 3: no longer the account's name; the Brand kit's signer is drawn into every template (templateRow above).
const signLines = u => ({ name: "", title: "", photo: (u && u.sign_photo) || null });
async function signerOf(orgId, who) {
  const [u] = who && who.id ? await query(`SELECT ${BK.SIGN_COLUMNS} FROM users WHERE id=? AND org_id=?`, [who.id, orgId]) : [];
  return signLines(u && { ...u, sign_photo: await require("../server/core/signedBy").photoHere(query, u.sign_photo, orgId) });   // FIX-172: only a photo of this organization's
}
async function me(req) {
  const [u] = await query(`SELECT ${BK.SIGN_COLUMNS}, email FROM users WHERE id=? AND org_id=?`, [req.user.userId, req.user.orgId]);
  return u || {};
}
// The signed-in person as the sample donor: their own name, and their own
// last gift if they are on the donor file under the same address.
async function sampleFields(orgId, person, ectx) {
  let lastAmount = "$250", lastDate = "March 3, 2026";
  if (person.email) {
    const [g] = await query(
      `SELECT g.amount, g.date FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
        WHERE g.org_id=? AND lower(d.email)=lower(?) AND d.deleted_at IS NULL AND g.date IS NOT NULL AND ${NUMBERS.money.GIFT("g")}
        ORDER BY ${NUMBERS.lastGift.LAST_GIFT_ORDER} LIMIT 1`, [orgId, person.email]).catch(() => []);
    if (g) {
      lastAmount = "$" + Number(g.amount || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/\.00$/, "");
      const d = g.date instanceof Date ? require("../shared/numbers/orgTime").civilOf(g.date).slice(0, 10) : String(g.date || "").slice(0, 10);
      if (d) lastDate = new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
    }
  }
  return {
    first_name: firstName(person.name) || "Margaret", greeting: firstName(person.name) || "Margaret",
    last_gift_amount: lastAmount, last_gift_date: lastDate,
    campaign: "your next appeal", give_link: ectx.giveLink, org_name: ectx.orgName,
  };
}
// Starter buttons with no link get the org's own: its volunteer page, its website.
function fillStarterLinks(blocks, ectx) {
  return blocks.map(b => {
    if (!b || b.type !== "button" || b.url) return b;
    if (b.action === "volunteer" && ectx.volunteerLink) return { ...b, url: ectx.volunteerLink };
    if (b.action === "readmore" && ectx.website) return { ...b, url: ectx.website };
    return b;
  });
}
function renderFor(row, ectx, fields, mode, extraFields) {
  return EB.renderEmail({
    blocks: row.blocks || [], brand: ectx.brand, fields, links: ectx.links,
    subject: row.subject || "", preheader: row.preheader || "", mode, extraFields,
  });
}

// ── THE LIBRARY ────────────────────────────────────────────────────────────
app.get("/email-templates", requireAuth, wrap(async (req, res) => {
  await READY;
  const orgId = req.user.orgId;
  const rows = await query(`SELECT * FROM email_templates WHERE org_id=? ORDER BY archived_at IS NOT NULL, updated_at DESC`, [orgId]);
  const saved = new Set(rows.filter(r => !r.archived_at && r.starter_key).map(r => r.starter_key));
  res.json({
    templates: rows.map(shape),
    starters: LIB.EMAIL_STARTERS.filter(s => !saved.has(s.key)).map(starterShape),
    mergeFields: EB.EMAIL_MERGE_FIELDS.map(f => ({ token: f.token, label: f.label })),
    blockTypes: PW.widgetsForSurface("email").filter(w => w.menu !== false).map(w => ({ key: w.key, label: w.label, hint: w.hint, defaults: w.defaults, ...(w.roles ? { roles: w.roles } : {}) })),   // BUILDER-2A: menu, roles
  });
}));

// JOURNEYS-3 · A ready-made journey's step names an email by its starter
// (`failed_card`, `membership_renewal`). The org's own saved copy is used when
// it has one; otherwise one is saved from the starter, signed by whoever made
// the journey. It writes a template and nothing else: no draft, no send.
pictureImpl = async (req, row) => {   // COMMS-4: a saved email or a campaign, as its card shows it
  await READY;
  const p = await previewHtml(req, row);
  return { html: EB.previewScheme(p.html, false), subject: p.subject };
};
starterTemplateImpl = async function (orgId, starterKey, who = {}) {
  await READY;
  const s = LIB.starterByKey(String(starterKey || ""));
  if (!s) return null;
  const [had] = await query(`SELECT id FROM email_templates WHERE org_id=? AND starter_key=? AND archived_at IS NULL ORDER BY created_at LIMIT 1`,
    [orgId, s.key]);
  if (had) return had.id;
  const ectx = await buildEmailContext(orgId);
  const id = newId("et");
  await run(`INSERT INTO email_templates (id, org_id, starter_key, name, purpose, subject, preheader, blocks, created_by, created_by_name)
             VALUES (?,?,?,?,?,?,?,?::jsonb,?,?)`,
    [id, orgId, s.key, s.name, s.purpose, s.subject || "", s.preheader || "",
     JSON.stringify(await SPH.fillEmailPhotos(LIB.withPhotoSlot(fillStarterLinks(LIB.signStarterBlocks(s.blocks, await signerOf(orgId, who)), ectx)), orgId, s.key, { store: true })), who.id || null, who.name || null]);
  return id;
};

// FIX-68 · ONE PLACE SAYS WHAT A STARTER OPENS AS. Opening one saves this; its picture in
// Templates draws this; so the picture is the email she gets. Every photo slot is filled
// (her library, then Steward's photos), and an email with no slot of its own gets one under
// the header. store: false names the photos without keeping them, for the picture's GET.
async function starterBase(req, key, { store = false, base = "" } = {}) {
  const orgId = req.user.orgId;
  const personKind = LIB.personKindOf(key), campaignKey = LIB.campaignKeyOf(key);
  let out = null;
  if (personKind) {
    const w = await personWords(orgId, personKind);
    if (w) out = { starter_key: key, name: w.label, purpose: "person", subject: w.subject, preheader: "", blocks: LIB.personBlocksFromText(personKind, w.body) };
  } else if (campaignKey) {
    const c = await campaignStarter(orgId, campaignKey);
    if (c) out = { starter_key: key, name: c.label, purpose: c.blurb || "appeal", subject: c.subject, preheader: "", blocks: LIB.campaignBlocksFromHtml(campaignKey, CS.normalizeMergeFields(c.body)) };
  } else {
    const s = LIB.starterByKey(key);
    if (s) out = { starter_key: s.key, name: s.name, purpose: s.purpose, subject: s.subject, preheader: s.preheader,
      blocks: fillStarterLinks(require("../server/core/signedBy").signBlocks(LIB.signStarterBlocks(s.blocks, signLines(await me(req))), await require("../server/core/signedBy").signerFor(query, orgId)), await buildEmailContext(orgId)) };
  }
  if (out) out.blocks = await SPH.fillEmailPhotos(LIB.withPhotoSlot(out.blocks), orgId, key, { store, base });
  return out;
}

// FIX-68 · A STARTER'S PICTURE: the email itself, drawn by the one renderer with this
// org's brand, words and photos. Reading only: nothing is saved and no photo is stored.
app.get("/email-templates/starters/:key/picture", requireAuth, wrap(async (req, res) => {
  await READY;
  const row = await starterBase(req, String(req.params.key), { base: `${req.protocol}://${req.get("host")}` });
  if (!row) return res.status(404).json({ error: "unknown_starter", sentence: "That starting point is not one Steward has." });
  if (!EX.isThankYou(LIB.personKindOf(row.starter_key))) row.blocks = await require("../server/org/pageLook").wearing(req.user.orgId, row.blocks);   // COMMS-4: as "Use this" will make it
  const p = await previewHtml(req, row);
  res.json({ html: EB.previewScheme(p.html, false), subject: p.subject });
}));

app.post("/email-templates", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  await READY;
  const orgId = req.user.orgId;
  const b = req.body || {};
  let base;
  if (b.starterKey) {
    const key = String(b.starterKey);
    if (LIB.personKindOf(key) || LIB.campaignKeyOf(key)) {
      // FIX-30: one saved template per bridged email. Opening it twice opens the same one.
      const [had] = await query(`SELECT * FROM email_templates WHERE org_id=? AND starter_key=? AND archived_at IS NULL ORDER BY created_at LIMIT 1`, [orgId, key]);
      if (had) return res.json({ template: shape(had), existing: true });
    }
    // FIX-322: "Use this" on Templates (`reuse`) opens the copy it made before while nobody has changed it, never a second one.
    // A copy she changed is hers, under Your saved emails and letters, and the picture she pressed is Steward's own.
    if (b.reuse === true) {
      const [same] = await query(`SELECT * FROM email_templates WHERE org_id=? AND starter_key=? AND archived_at IS NULL AND COALESCE(rev,0)=0 AND updated_at=created_at
        ORDER BY created_at DESC LIMIT 1`, [orgId, key]);
      if (same) { if (req.audit) req.audit.skip("opened the copy already made"); return res.json({ template: shape(same), existing: true }); }
    }
    base = await starterBase(req, key, { store: true });
    if (!base) return res.status(400).json({ error: "unknown_starter", sentence: "That starting point is not one Steward has." });
  } else if (b.copyOf) {
    const src = await templateRow(orgId, b.copyOf);
    if (!src) return res.status(404).json({ error: "Template not found" });
    if (LIB.personKindOf(src.starter_key)) return res.status(409).json({ error: "one_person_email",
      sentence: "A one-person email has one version, the one every draft uses. Change it instead of copying it." });
    // A copy of a bridged campaign starter is the org's own email, not the starter.
    base = { starter_key: LIB.campaignKeyOf(src.starter_key) ? null : src.starter_key, name: clip(`${src.name} (copy)`, 120), purpose: src.purpose,
             subject: src.subject, preheader: src.preheader, blocks: src.blocks || [] };
  } else {
    return res.status(400).json({ error: "starter_or_copy", sentence: "Start from one of the emails, or copy one of yours." });
  }
  const id = newId("et");
  const who = actor(req);
  await run(`INSERT INTO email_templates (id, org_id, starter_key, name, purpose, subject, preheader, blocks, created_by, created_by_name)
             VALUES (?,?,?,?,?,?,?,?::jsonb,?,?)`,
    [id, orgId, base.starter_key || null, base.name, base.purpose || "appeal", base.subject || "", base.preheader || "",
     JSON.stringify(b.starterKey && !EX.isThankYou(LIB.personKindOf(base.starter_key)) ? await require("../server/org/pageLook").wearing(orgId, base.blocks || []) : base.blocks || []), who.id, who.name]);   // COMMS-4: a new email starts in the org's look; a thank-you wears its page's
  if (req.audit) req.audit.entity("email_template", id, base.name);
  res.status(201).json({ template: shape(await templateRow(orgId, id)) });
}));

// ── FIX-39 · WHAT A CHANGE TO THIS TEMPLATE REACHES ─────────────────────────
// Only what reads the template's words LATER is counted, because only that
// changes when it is published. A journey drafts from the template when each
// step opens (journeyTemplateDraft), so a live journey is counted: one that is
// switched on, or still has people in it. A campaign is NOT counted: it copies
// the blocks into campaigns.email_blocks when it is made, so a scheduled
// campaign sends what it holds. Sequence steps remember a template_id but no
// send reads it. A one-person email's words are what every draft of its kind
// starts from; those are drafts a person sends, so not live. Anything already sent never changes.
async function templateUsage(orgId, row) {
  const ref = "template:" + row.id;
  const journeys = await query(
    `SELECT t.id, t.name FROM cultivation_templates t
      WHERE t.org_id=? AND t.archived_at IS NULL
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(t.steps,'[]'::jsonb)) st WHERE st->>'draft' = ?)
        AND (t.journey_enabled = true OR EXISTS (SELECT 1 FROM cultivation_plans p WHERE p.org_id=t.org_id AND p.template_id=t.id AND p.status='active'))
      ORDER BY t.name`, [orgId, ref]);
  const personKind = LIB.personKindOf(row.starter_key);
  const parts = [];
  if (journeys.length) parts.push(`${journeys.length} live ${journeys.length === 1 ? "journey" : "journeys"}`);
  // A one-person email is a draft a person reads and sends, so it is not
  // "live": saving it changes the next draft, which she sees before it goes.
  const live = parts.length > 0;
  const named = journeys.slice(0, 3).map(j => j.name);
  return {
    journeys: journeys.map(j => ({ id: j.id, name: j.name })), campaigns: [], sequences: [],
    personKind: personKind || null, live,
    sentence: live
      ? `Used by ${parts.join(" and ")}${named.length ? ` (${named.join(", ")}${journeys.length > 3 ? " and more" : ""})` : ""}. Saving keeps your changes as a draft; nothing changes until you publish. Emails already sent stay as they were.`
      : personKind
        ? "Saving changes the next one-person draft of this kind, which you read before it goes. Emails already sent stay as they were."
        : "Nothing live uses this template, so saving changes it now. Campaigns keep their own copy and emails already sent stay as they were.",
  };
}

app.get("/email-templates/:id/usage", requireAuth, wrap(async (req, res) => {
  await READY;
  const row = await templateRow(req.user.orgId, req.params.id);
  if (!row) return res.status(404).json({ error: "Template not found" });
  res.json(await templateUsage(req.user.orgId, row));
}));

async function saveTemplate(req, res, row, b) {
  await READY;
  const orgId = req.user.orgId;
  let name = b.name != null ? clip(b.name, 120).trim() : row.name;
  if (!name) return res.status(400).json({ error: "name_required", sentence: "Give the template a name." });
  let subject = b.subject != null ? clip(b.subject, 200) : row.subject;
  let preheader = b.preheader != null ? clip(b.preheader, 200) : row.preheader;
  let blocks = row.blocks || [];
  if (b.blocks != null) {
    const v = EB.validateEmailBlocks(b.blocks, PW.typesForSurface("email"));
    if (!v.ok) return res.status(400).json({ error: "invalid_blocks", sentence: v.error });
    blocks = v.blocks;
  }
  for (const s of [name, subject, preheader]) {
    if (/\u2014/.test(s)) return res.status(400).json({ error: "em_dash", sentence: "Use a comma or a full stop instead of a long dash." });
  }
  // BUILDER-3 item 2: every block keeps an id; a save that started from an older rev is merged
  // with what is saved now, block by block; a block someone else is typing in stays theirs; and
  // only an admin adds or changes a code block (server/mail/emailTogether.js).
  let merged = null;
  if (b.blocks != null && b.publish !== true) {
    const P = await require("../server/mail/emailTogether").prepareSave(req, row, b, blocks, { name, subject, preheader });
    if (P.error) return res.status(P.status).json({ error: P.error, sentence: P.sentence });
    blocks = P.blocks; merged = P.merged;
    ({ name, subject, preheader } = P.meta);
  } else if (b.blocks != null) blocks = MG.withIds(blocks);
  // FIX-30 · A ONE-PERSON EMAIL keeps its required tax lines, uses only the
  // fields a draft can fill, and its words go back to the store every draft,
  // journey and sweep reads (message_templates). Saving there is reviewing it,
  // exactly as saving in the old editor was.
  const personKind = LIB.personKindOf(row.starter_key);
  let words = null;
  if (personKind) {
    if (LIB.missingLocked(row.starter_key, blocks).length)
      return res.status(400).json({ error: "locked_block", sentence: "The tax lines are required on this email and can't be removed or changed. They come from your brand kit." });
    words = { subject: subject.trim().slice(0, 200), body: LIB.personTextFromBlocks(blocks).slice(0, 8000) };
    if (!words.subject || !words.body) return res.status(400).json({ error: "words_required", sentence: "This email needs a subject and some words." });
    const unknown = [...new Set([...BK.unknownFields(words.subject), ...BK.unknownFields(words.body)])];
    if (unknown.length) return res.status(400).json({ error: "unknown_fields",
      sentence: `These are not fields a one-person email can fill: ${unknown.map(u => "{{" + u + "}}").join(", ")}. Pick fields from the list.` });
    const TL = require("../server/shared/templateLeft"), left = await TL.leftInTemplate(words.subject, words.body);   // FIX-277
    if (left.length) return res.status(400).json({ error: "unknown_fields", sentence: TL.refuseSave(left) });
  }
  // FIX-39: in use, and not an explicit publish, it waits as a draft.
  const usage = await templateUsage(orgId, row);
  if (usage.live && b.publish !== true) {
    const who = actor(req);
    await run(`UPDATE email_templates SET draft=?::jsonb, draft_saved_at=NOW(), draft_by_name=?, updated_at=NOW(), rev=COALESCE(rev,0)+1 WHERE id=? AND org_id=?`,
      [JSON.stringify({ name, subject, preheader, blocks }), who.name, row.id, orgId]);
    if (req.audit) req.audit.entity("email_template", row.id, name);
    return res.json({ template: shape(await templateRow(orgId, row.id)), draft: true, usage, merged });
  }
  await run(`UPDATE email_templates SET name=?, subject=?, preheader=?, blocks=?::jsonb, draft=NULL, draft_saved_at=NULL, draft_by_name=NULL, updated_at=NOW(), rev=COALESCE(rev,0)+1 WHERE id=? AND org_id=?`,
    [name, subject, preheader, JSON.stringify(blocks), row.id, orgId]);
  // AUTO-1: these words were saved by a person on this org's staff. A
  // super-admin's save does not count, and nothing else ever sets this.
  if (!req.user.isSuperAdmin && !req.headers["x-steward-agent"]) {
    const who = actor(req);
    const [u] = await query(`SELECT name FROM users WHERE id=? AND org_id=?`, [who.id, orgId]).catch(() => []);
    await run(`UPDATE email_templates SET words_saved_by=?, words_saved_by_name=?, words_saved_at=NOW() WHERE id=? AND org_id=?`, [who.id, (u && u.name) || who.name, row.id, orgId]);
  }
  if (personKind) {
    const who = actor(req);
    await run(`INSERT INTO message_templates (id,org_id,kind,subject,body,reviewed_at,reviewed_by_name,created_by,created_by_name)
               VALUES (?,?,?,?,?,NOW(),?,?,?)
               ON CONFLICT (org_id, kind) DO UPDATE SET subject=EXCLUDED.subject, body=EXCLUDED.body, reviewed_at=NOW(),
                 reviewed_by_name=EXCLUDED.reviewed_by_name, updated_at=NOW()`,
      [newId("mt"), orgId, personKind, words.subject, words.body, who.name, who.id, who.name]);
  }
  if (req.audit) req.audit.entity("email_template", row.id, name);
  res.json({ template: shape(await templateRow(orgId, row.id)), draft: false, usage, merged });
}
app.put("/email-templates/:id", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const row = await templateRow(req.user.orgId, req.params.id);
  if (!row) return res.status(404).json({ error: "Template not found" });
  return saveTemplate(req, res, row, req.body || {});
}));

// Publish: the waiting words go through the same save (its checks, the
// one-person store), with publish:true, so there is one way words go live.
app.post("/email-templates/:id/publish", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const row = await templateRow(req.user.orgId, req.params.id);
  if (!row) return res.status(404).json({ error: "Template not found" });
  if (!row.draft) return res.status(409).json({ error: "no_draft", sentence: "There is no draft waiting to be published." });
  return saveTemplate(req, res, row, { ...row.draft, publish: true });
}));

app.post("/email-templates/:id/discard-draft", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const row = await templateRow(orgId, req.params.id);
  if (!row) return res.status(404).json({ error: "Template not found" });
  await run(`UPDATE email_templates SET draft=NULL, draft_saved_at=NULL, draft_by_name=NULL WHERE id=? AND org_id=?`, [row.id, orgId]);
  if (req.audit) req.audit.entity("email_template", row.id, row.name);
  res.json({ template: shape(await templateRow(orgId, row.id)) });
}));

for (const [path, archived] of [["archive", true], ["restore", false]]) {
  app.post(`/email-templates/:id/${path}`, requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const orgId = req.user.orgId;
    const row = await templateRow(orgId, req.params.id);
    if (!row) return res.status(404).json({ error: "Template not found" });
    await run(`UPDATE email_templates SET archived_at=${archived ? "NOW()" : "NULL"}, updated_at=NOW() WHERE id=? AND org_id=?`, [row.id, orgId]);
    if (req.audit) req.audit.entity("email_template", row.id, row.name);
    res.json({ template: shape(await templateRow(orgId, row.id)) });
  }));
}

// ── PREVIEW ────────────────────────────────────────────────────────────────
// The email as it will look, with the org's brand read now and one of her donors
// as the sample (SWEEP-3; the signed-in person only when asked). The footer slot gets the real MAIL-1 footer for
// the person's own address (it reads; it writes nothing). Dark forces the
// dark block on, so the person can see it without changing their own settings.
// EDITOR-1: `as` is a real person of this org to preview as ("Preview as
// Margaret"): their own name, last gift and, for a one-person email, the facts
// their draft would carry. Reading only. `editable` marks the words and
// fields so the editor can be typed in where they show.
async function previewHtml(req, row, { as = null, editable = false, audienceNoGift = false, starterKey = null, campaign = null } = {}) {
  const orgId = req.user.orgId;
  const person = await me(req);
  const ectx = await buildEmailContext(orgId);
  const personKind = LIB.personKindOf(row.starter_key);
  let fields = personKind ? { ...(await sampleFields(orgId, person, ectx)), ...(await personSample(orgId, person)) } : await sampleFields(orgId, person, ectx);
  let shownAs = null, noGift = null;
  // SWEEP-3: with nobody chosen the preview is one of her donors (the newest
  // giver), never the signed-in staff member ("Dear Allie"). "me" is the
  // explicit Preview as yourself; an org with no donor yet previews as her.
  const picked = !!as && as !== "me";   // NUMBERS-8 item 6: she chose this person (Preview as), not the default
  if (!as) as = await defaultPreviewDonorId(orgId);
  if (as === "me") as = null;
  if (as) {
    const [d] = await query("SELECT * FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL", [String(as), orgId]); if (d) await require("../server/core/livingSpouse").greetable(orgId, [d]);
    if (d) {
      shownAs = { id: d.id, name: d.name, email: d.email || "" };
      // NUMBERS-8 item 6: a real person's gift fields are theirs or empty, never the sample's $250.
      fields = { ...(picked ? GP.withoutSampleGift(fields) : fields),
        ...(await donorFields(orgId, campaign ? await require("../server/outreach/whoIsGreeted").previewedAs(orgId, d, campaign) : d, ectx)) };   // FIX-132: a campaign greets a couple at one address together
      if (personKind) {
        const f = await require("./templates").personFacts(orgId, d.id, req.user.userId, personKind);   // FIX-279: the gift and the year its draft will say
        if (f) for (const [k, v] of Object.entries(f.values)) if (v != null && String(v) !== "") fields[k] = v;
      }
      if (picked) {
        const giverId = await defaultPreviewDonorId(orgId);
        const [giver] = giverId ? await query("SELECT id, name FROM donors WHERE id=? AND org_id=?", [giverId, orgId]) : [];
        noGift = GP.noGiftNotice(row, d, fields, giver ? { id: giver.id, name: giver.name } : null);
      }
    }
  }
  if (audienceNoGift) fields = { ...fields, audience_no_gift: true };   // POLISH-9
  // DONOR-3 item 3: a thank-you with no look of its own wears the look of the page that took the gift.
  const defaultLook = EX.isThankYou(personKind) && shownAs && shownAs.id
    ? await EX.pageLookOf(((await NUMBERS.lastGift.lastGifts(query, orgId, [shownAs.id]).catch(() => new Map())).get(shownAs.id) || {}).pageId, ectx.pages) : null;
  const r = EB.renderEmail({ blocks: row.blocks || [], brand: ectx.brand, fields, links: ectx.links, subject: row.subject || "", preheader: row.preheader || "",
    mode: "preview", extraFields: personKind ? personFieldDefs() : null, editable, defaultLook });
  const footer = await unsubscribeEmailFooterHtml((shownAs && shownAs.email) || person.email || "you@example.org", orgId, "campaign");
  const html = noGift ? GP.noticeHtml(noGift) : r.html.replace(EB.FOOTER_SLOT, footer);   // NUMBERS-8 item 6
  const lint = EB.lintEmailHtml(r.html);
  const noAddress = personKind && !String(fields.org_address || "").trim() && /\{\{\s*org_address\s*\}\}/.test(JSON.stringify(row.blocks || []))
    ? ["Your mailing address is not on file yet, so it is left out here. Add it in Settings, Tax Receipts, and it prints under the signature."] : [];
  // DONOR-3 items 3 and 4: Before it sends, and Steward's starter words still in it.
  const facts = await EX.editorFacts({ blocks: row.blocks || [], subject: row.subject || "", brand: ectx.brand, fields, shownAs,
    defs: personKind ? personFieldDefs() : EB.EMAIL_MERGE_FIELDS, sample: !shownAs, defaultLook,
    starterBlocks: await starterBlocksOf(req.user.orgId, starterKey || row.starter_key).catch(() => null) });
  return { html, noGift, problems: [...r.problems, ...lint.filter(p => !r.problems.includes(p)), ...noAddress], person, fields, ectx, shownAs, facts,
    subject: EB.renderSubject(row.subject || "", fields, personKind ? personFieldDefs() : null),
    fieldInfo: fieldInfoOf(fields, personKind ? personFieldDefs() : EB.EMAIL_MERGE_FIELDS), brand: brandSwatches(ectx.brand) };
}
// DONOR-3 item 3: the words Steward wrote for this email, to say where they still stand.
async function starterBlocksOf(orgId, key) {
  if (!key) return null;
  const kind = LIB.personKindOf(key);
  if (kind) { const def = BK.kindDef(kind); return def ? LIB.personBlocksFromText(kind, def.body) : null; }
  const ck = LIB.campaignKeyOf(key);
  if (ck) { const s = await campaignStarter(orgId, ck); return s ? LIB.campaignBlocksFromHtml(ck, CS.normalizeMergeFields(s.body)) : null; }
  const lib = LIB.starterByKey(key);
  return lib ? lib.blocks : null;
}
// BUILDER-1: each field this email can use, with what it holds for the person
// previewed ("" when it is empty for them) and what the email says instead.
// The Fields tab shows them ("First name · Natalie"). Reading only.
function fieldInfoOf(fields, defs) {
  return defs.map(f => ({ key: f.key, value: fields[f.key] == null ? "" : String(fields[f.key]).slice(0, 200), fallback: String(f.fallback || "") }));
}
// The brand's own colours, for the Style tab's swatches (button, band, accent).
function brandSwatches(b) {
  const hex = v => (typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v : null);
  return { band: hex(b && b.band), bandFg: hex(b && b.bandFg), accent: hex(b && b.accent), button: hex(b && b.buttonColor) };
}
// The donor a preview shows when nobody is chosen: the newest giver, else any donor.
async function defaultPreviewDonorId(orgId) {
  const [d] = await query(`SELECT d.id FROM donors d JOIN gifts g ON g.donor_id=d.id AND g.org_id=d.org_id
                            WHERE d.org_id=? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND COALESCE(d.name,'') <> ''
                            ORDER BY g.date DESC NULLS LAST, g.id LIMIT 1`, [orgId]).catch(() => []);
  if (d) return d.id;
  const [any] = await query(`SELECT id FROM donors WHERE org_id=? AND deleted_at IS NULL AND erased_at IS NULL AND COALESCE(name,'') <> '' ORDER BY created_at, id LIMIT 1`, [orgId]).catch(() => []);
  return any ? any.id : null;
}
// One donor's own fields for an email: first name, the greeting, their last gift.
donorFieldsRef = (...a) => donorFields(...a);   // BUILDER-3: the review link fills one person's fields the same way
async function donorFields(orgId, d, ectx) {
  const GR = await import("../shared/greeting.js");
  // NUMBERS-3: the one last gift (shared/numbers/lastGift.js): a refund or a
  // credit row is never it, two on a day pick the one recorded last, and the
  // old system's last gift stands when nothing on file is as recent.
  const lg = (await NUMBERS.lastGift.lastGifts(query, orgId, [d.id]).catch(() => new Map())).get(d.id);
  const g = lg ? { amount: lg.cents / 100, date: lg.date } : null;
  const out = { first_name: GR.firstNames(d) || firstName(d.name) || "", greeting: GR.greetingName(d) || firstName(d.name) || "", full_name: d.name || "", give_link: ectx.giveLink, org_name: ectx.orgName };
  if (g) {
    out.last_gift_amount = "$" + Number(g.amount || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/\.00$/, "");
    const day = g.date instanceof Date ? require("../shared/numbers/orgTime").civilOf(g.date).slice(0, 10) : String(g.date || "").slice(0, 10);
    if (day) out.last_gift_date = new Date(day + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  } else { out.last_gift_amount = ""; out.last_gift_date = ""; }
  return out;
}

app.post("/email-templates/:id/preview", requireAuth, wrap(async (req, res) => {
  await READY;
  const row = await templateRow(req.user.orgId, req.params.id);
  if (!row) return res.status(404).json({ error: "Template not found" });
  // A preview of unsaved edits: the body may carry the blocks being edited.
  const b = req.body || {};
  const draft = { ...row };
  if (b.blocks != null) {
    const v = EB.validateEmailBlocks(b.blocks, PW.typesForSurface("email"));
    if (!v.ok) return res.status(400).json({ error: "invalid_blocks", sentence: v.error });
    draft.blocks = v.blocks;
  }
  if (b.subject != null) draft.subject = clip(b.subject, 200);
  if (b.preheader != null) draft.preheader = clip(b.preheader, 200);
  const p = await previewHtml(req, draft, { as: b.as || null, editable: b.editable === true });
  const html = EB.previewScheme(p.html, b.dark === true);   // BUILDER-2B: light unless Dark mode is pressed
  res.json({ html, problems: p.problems, device: b.device === "phone" ? "phone" : "desktop", width: b.device === "phone" ? 375 : 600,
    as: p.shownAs || { id: null, name: p.person.name || "" }, noGift: p.noGift || null, subject: p.subject, pastGiving: await pastGivingOf(draft.blocks, p), fieldInfo: p.fieldInfo, brand: p.brand, ...p.facts });
}));

// EDITOR-1 · A CAMPAIGN'S EMAIL, PREVIEWED AS IT IS TYPED. The same render as
// a template's preview, for blocks that are not saved anywhere yet (a new
// campaign, or one being edited), with the campaign's fields. Reading only.
app.post("/email-preview", requireAuth, wrap(async (req, res) => {
  await READY;
  const b = req.body || {};
  const v = EB.validateEmailBlocks(b.blocks || [], PW.typesForSurface("email"));
  if (!v.ok) return res.status(400).json({ error: "invalid_blocks", sentence: v.error });
  const row = { blocks: v.blocks, subject: clip(b.subject || "", 200), preheader: clip(b.preheader || "", 200), starter_key: null };
  const segment = b.campaign === true && b.segment && typeof b.segment === "object" ? b.segment : null;
  const p = await previewHtml(req, row, { as: b.as || null, editable: b.editable === true, audienceNoGift: b.audienceNoGift === true,
    campaign: b.campaign === true ? { segment, email_blocks: row.blocks, subject: row.subject, preheader: row.preheader } : null,
    starterKey: typeof b.starterKey === "string" && /^[a-z0-9_]{1,60}$/.test(b.starterKey) ? b.starterKey : null });   // DONOR-3: the starter-words banner
  if (b.campaignName) p.fields.campaign = clip(b.campaignName, 120);
  const html = EB.previewScheme(p.html, b.dark === true);   // BUILDER-2B: light unless Dark mode is pressed
  const pastGiving = await pastGivingOf(row.blocks, p);
  // FLOWS-15 item 1: previewed as a never-giver this letter leaves out, the answer is that, not the letter.
  if (pastGiving.shownNeverGave && b.campaign === true) {
    const PG = await import("../shared/pastGiving.js");
    if (PG.neverGiverOutcome({ blocks: row.blocks, includeNeverGiven: b.includeNeverGiven === true }) === "left_out")
      return res.json({ html: "", problems: p.problems, as: p.shownAs, subject: p.subject, pastGiving, notSent: PG.notSentSentence(String(p.shownAs.name || "").split(/\s+/)[0]), fieldInfo: fieldInfoOf(p.fields, EB.EMAIL_MERGE_FIELDS), brand: p.brand, ...p.facts });
  }
  res.json({ html, problems: p.problems, as: p.shownAs || { id: null, name: p.person.name || "" }, subject: p.subject, pastGiving, fieldInfo: fieldInfoOf(p.fields, EB.EMAIL_MERGE_FIELDS), brand: p.brand, ...p.facts });
}));

// BUILDER-2A item 5 · EXPORT. The email as one HTML file, for a chosen person
// (`as`, a person of this org) or with sample values, the footer slot filled
// with a sample unsubscribe line (a real send fills it with the person's own).
// Reading only: nothing is saved or sent, and problems come back beside it.
app.post("/email-export", requireAuth, wrap(async (req, res) => {
  await READY;
  const orgId = req.user.orgId;
  const b = req.body || {};
  const v = EB.validateEmailBlocks(b.blocks || [], PW.typesForSurface("email"));
  if (!v.ok) return res.status(400).json({ error: "invalid_blocks", sentence: v.error });
  const ectx = await buildEmailContext(orgId);
  let fields = Object.fromEntries(EB.EMAIL_MERGE_FIELDS.map(f => [f.key, f.sample]));
  fields = { ...fields, greeting: fields.first_name, org_name: ectx.orgName || fields.org_name, give_link: ectx.giveLink || fields.give_link };
  let shownAs = null;
  if (b.as) {
    const [d] = await query("SELECT * FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL", [String(b.as), orgId]); if (d) await require("../server/core/livingSpouse").greetable(orgId, [d]);
    if (!d) return res.status(404).json({ error: "not_found", sentence: "That person is not in your records." });
    shownAs = { id: d.id, name: d.name };
    fields = { ...fields, ...(await donorFields(orgId, d, ectx)) };
  }
  const subject = clip(b.subject || "", 200), preheader = clip(b.preheader || "", 200);
  const r = EB.renderEmail({ blocks: v.blocks, brand: ectx.brand, fields, links: ectx.links, subject, preheader, mode: "preview" });
  const org = String(ectx.orgName || "us").replace(/[<>&"]/g, "");
  const footer = `You are receiving this email from ${org}. <a href="#unsubscribe" target="_blank" style="color:#6b6b64;text-decoration:underline;">Unsubscribe</a>`;
  const html = r.html.replace(EB.FOOTER_SLOT, footer);
  res.json({ html, text: r.text, problems: r.problems, subject: EB.renderSubject(subject, fields), as: shownAs,
    fileName: `${(clip(b.name || subject || "email", 60).replace(/[^A-Za-z0-9 _-]+/g, "").trim() || "email").replace(/\s+/g, "-").toLowerCase()}.html` });
}));
// FLOWS-12 item 1 (W-1114-Fundraising-17): which blocks thank the reader for
// giving, whether each has a first-gift version, and whether the person shown
// has never given. The editor says how many in the audience never have
// (segment-preview's audienceNeverGiven) and flags it (shared/pastGiving.js).
async function pastGivingOf(blocks, p) {
  const PG = await import("../shared/pastGiving.js");
  const shown = p.shownAs && p.shownAs.id ? p.shownAs : null;
  const neverGave = !!shown && !String((p.fields && p.fields.last_gift_amount) || "").trim();
  return { claims: PG.claimsOf(blocks), shownNeverGave: neverGave, shownName: neverGave ? shown.name || null : null };
}

// EDITOR-1 · HISTORY. Every save, publish and discard of this template, from
// the one audit trail (middleware/auditTrail.js), newest first. Reading only.
app.get("/email-templates/:id/history", requireAuth, wrap(async (req, res) => {
  const row = await templateRow(req.user.orgId, req.params.id);
  if (!row) return res.status(404).json({ error: "Template not found" });
  const rows = await query(`SELECT id, created_at, user_name, actor_kind, action, request_method, request_path FROM fin_audit_log
                             WHERE org_id=? AND entity_type='email_template' AND entity_id=? ORDER BY created_at DESC LIMIT 50`, [req.user.orgId, row.id]).catch(() => []);
  const what = r => /\/publish$/.test(r.request_path || "") ? "Published" : /\/discard-draft$/.test(r.request_path || "") ? "Draft thrown away"
    : /\/archive$/.test(r.request_path || "") ? "Archived" : /\/restore$/.test(r.request_path || "") ? "Restored" : r.request_method === "POST" ? "Started" : "Saved";
  res.json({ versions: rows.map(r => ({ id: r.id, at: r.created_at, byName: r.user_name || (r.actor_kind === "system" ? "Steward" : "someone on your team"), what: what(r) })) });
}));

// ── SEND ME A TEST ─────────────────────────────────────────────────────────
// One copy to the person pressing the button, under the org's sending identity,
// kind campaign_test (staff mail: it waits for onboarding, and the demo org
// never sends). Not counted, not on anybody's timeline. Problems do not block
// a test to yourself; they are listed with it, and a send to donors refuses them.
app.post("/email-templates/:id/test", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  await READY;
  const orgId = req.user.orgId;
  const row = await templateRow(orgId, req.params.id);
  if (!row) return res.status(404).json({ error: "Template not found" });
  const person = await me(req);
  const to = String((req.body && req.body.to) || person.email || "").trim();
  if (!to) return res.status(400).json({ error: "No address to send the test to." });
  if (to.toLowerCase() !== String(person.email || "").toLowerCase()) return res.status(403).json({ error: "test_to_self",
    message: "A test goes to you. Sending to somebody else is a send, and it belongs on a campaign." });
  const p = await previewHtml(req, row, { as: "me" });   // a test is to her, as her
  const gate = await orgMaySendEmail(orgId, mailPolicy.categoryOf("campaign_test"), "campaign_test");
  if (!gate.send) {
    const demo = await demoMailNote(orgId, { what: "this test", to });
    return res.json({ sent: false, to, html: p.html, problems: p.problems, reason: gate.reason,
      sentence: demo || mailPolicy.REASON_SENTENCE[gate.reason] || "Nothing was sent." });
  }
  const subj = EB.renderSubject(row.subject || row.name, p.fields, LIB.personKindOf(row.starter_key) ? personFieldDefs() : null) || row.name;
  const identity = await orgSendingIdentity(orgId);
  let delivered = false;
  if (process.env.RESEND_API_KEY) {
    try {
      TW.taken(await resend.emails.send({
        from: identity.from, ...(identity.replyTo ? { replyTo: identity.replyTo } : {}),
        to, subject: `[Test] ${subj}`,
        _stewardOrgId: orgId, _stewardKind: "campaign_test",
        html: p.html,
      }));
      delivered = true;
    } catch (e) {
      console.error("[email-template] test send failed:", e.message);
      // SENDS-3 item 2: a refusal is 409 with its words; only the provider is a 502 (with words too).
      const w = TW.afterError(e, "template");
      return res.status(w.status).json({ ...w.body, message: w.body.message || w.body.sentence });
    }
  }
  res.json({ sent: delivered, to, from: identity.from, problems: p.problems, counted: false,
    sentence: delivered ? TW.wentSentence(to, p.facts && p.facts.checks) : "Email is not configured on this server, so nothing was sent." });
}));

// ── DRAFT WITH AI ──────────────────────────────────────────────────────────
// Proposed words for the text-bearing blocks, from the org's own name, mission
// and the template as it stands. Nothing is saved: the client shows each
// proposal beside the current words and the person applies and saves.
function textSlots(blocks) {
  const slots = [];
  (blocks || []).forEach((b, i) => {
    if (!b) return;
    if (b.type === "hero") { if (b.heading) slots.push({ id: `${i}.heading`, text: b.heading }); if (b.sub) slots.push({ id: `${i}.sub`, text: b.sub }); }
    if (b.type === "richtext") (b.blocks || []).forEach((p, j) => { if (p && p.type !== "ul" && p.text) slots.push({ id: `${i}.blocks.${j}`, text: p.text }); });
    if (b.type === "quote" && b.text) slots.push({ id: `${i}.text`, text: b.text });
    if (b.type === "button" && b.label) slots.push({ id: `${i}.label`, text: b.label });
  });
  return slots;
}
const numbersIn = s => (String(s).match(/\$?\d[\d,.]*/g) || []).map(x => x.replace(/[,.]+$/, ""));
const tokensIn = s => String(s).match(/\{\{\s*[a-zA-Z0-9_]+\s*\}\}/g) || [];

app.post("/email-templates/:id/draft-ai", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  await READY;
  const orgId = req.user.orgId;
  const row = await templateRow(orgId, req.params.id);
  if (!row) return res.status(404).json({ error: "Template not found" });
  const instructions = clip(req.body && req.body.instructions, 600).trim();
  const slots = textSlots(row.blocks);
  const starter = row.starter_key ? LIB.starterByKey(row.starter_key) : null;
  const starterSlots = starter ? new Map(textSlots(LIB.signStarterBlocks(starter.blocks, {})).map(s => [s.id, s.text])) : new Map();
  // The template answer: the starter's own words where this template began
  // from one, otherwise the words as they stand.
  const templateAnswer = (why, whyNot = null) => res.json({ source: "template", ...(whyNot ? { whyNot } : {}),
    proposals: slots.map(s => ({ id: s.id, current: s.text, proposed: starterSlots.get(s.id) || s.text })),
    sentence: `${why} These are the starting words${starter ? ` from "${starter.name}"` : ""}; change any of them yourself. Nothing is saved until you press Save.` });
  if (!slots.length) return res.json({ source: "template", proposals: [], sentence: "There are no words in this template to redraft yet." });
  const gate = await aiGate(orgId);
  // CAMPAIGN-2 item 5: why nothing was drafted, and what to do (server/ai/whyNot.js).
  if (!gate.ok) { const W = require("../server/ai/whyNot"); const wn = W.whyNot(gate.reason, { isAdmin: W.isAdminReq(req) }); return templateAnswer(wn.sentence, wn); }
  const [org] = await query(`SELECT name, mission FROM orgs WHERE id=?`, [orgId]);
  const ectx = await buildEmailContext(orgId);
  const source = [org && org.mission, row.subject, row.preheader, ...slots.map(s => s.text), instructions].join("\n");
  try {
    const msg = await anthropicFor(orgId).messages.create({
      model: DRAFT_MODEL, max_tokens: 1600, thinking: { type: "disabled" },
      system: "You redraft the words of one email for a small nonprofit, in its own voice: warm, plain, short sentences, an invitation and never pressure. "
        + "No exclamation marks, no em dashes, no 'Dear Friend', no markdown. Never invent a fact, a number, an amount, a date, a name or an outcome: use only what the organization and the current words say. "
        + "Keep every {{merge_field}} that appears in a slot, unchanged. Keep each slot about as long as it is now; a button label stays under five words. "
        + "Reply with ONLY a JSON object: {\"slots\":[{\"id\":\"<slot id>\",\"text\":\"<new words>\"}]} with one entry per slot given.",
      messages: [{ role: "user", content:
        `Organization: ${ectx.orgName || (org && org.name) || ""}\nMission: ${(org && org.mission) || "(not recorded)"}\n`
        + `Email: ${row.name} (${row.purpose})\nSubject: ${row.subject}\n`
        + (instructions ? `What the person asked for: ${instructions}\n` : "")
        + `\nSlots:\n${JSON.stringify(slots)}` }],
    });
    if (msg.stop_reason !== "end_turn") { recordAiFallback(req.user.orgId, "email_template.draft_ai", "The draft did not finish, so Steward did not show it."); return templateAnswer("The draft did not finish, so Steward did not show it."); };
    const raw = (msg.content || []).filter(c => c.type === "text").map(c => c.text).join("").trim();
    let parsed = null;
    try { parsed = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, "")); } catch { parsed = null; }
    const got = new Map((parsed && Array.isArray(parsed.slots) ? parsed.slots : []).map(s => [String(s && s.id), String((s && s.text) || "").trim()]));
    const proposals = [];
    for (const s of slots) {
      const t = got.get(s.id);
      if (!t) { recordAiFallback(req.user.orgId, "email_template.draft_ai", "The draft left some of the words out, so Steward set it aside."); return templateAnswer("The draft left some of the words out, so Steward set it aside."); };
      const bad = numbersIn(t).find(n => !source.includes(n.replace(/^\$/, "")));
      const lostToken = tokensIn(s.text).find(k => !t.includes(k));
      const newToken = tokensIn(t).find(k => !tokensIn(s.text).includes(k) && !EB.EMAIL_MERGE_FIELDS.some(f => f.token === k.replace(/\s+/g, "")));
      if (bad || lostToken || newToken || /\u2014/.test(t) || t.length > 4000) {
        recordAiFallback(req.user.orgId, "email_template.draft_ai", "set aside");
        return templateAnswer(`Steward set the written draft aside because it ${bad ? `added a number (${bad}) the record does not hold` : lostToken ? `dropped ${lostToken}` : newToken ? `used ${newToken}, which Steward cannot fill` : "broke the house style"}.`);
      }
      proposals.push({ id: s.id, current: s.text, proposed: t });
    }
    return res.json({ source: "ai", proposals,
      sentence: "Steward proposed these words from your organization's own details and the template as it stands. Read each one; nothing changes until you apply it and press Save." });
  } catch (e) {
    console.warn("[email-template draft-ai] fell back to the template:", e.message);
    if (e && e.code === "ai_off") { const W = require("../server/ai/whyNot"); const wn = W.whyNot(e.reason, { isAdmin: W.isAdminReq(req), said: e.message }); return templateAnswer(wn.sentence, wn); }
    { recordAiFallback(req.user.orgId, "email_template.draft_ai", "Drafting could not be reached just now."); return templateAnswer("Drafting could not be reached just now."); };
  }
}));

// DONOR-3 item 2: Ask Steward for three shorter headlines (drafts only).
EX.mount(app, { requireAuth, checkWriteAccess, wrap, aiGate, anthropicFor, recordAiFallback, whyNot: C.whyNot });

// ── THE STEWARD VIDEO PAGE ─────────────────────────────────────────────────
// An inbox cannot play video, so an email's video is a thumbnail that links
// here: the org's brand and the player, embedded from an id we parsed and a
// URL we built. Anything that does not parse is a 404. A GET writes nothing.
app.get("/watch/:orgSlug/:provider/:videoId", videoLimiter, wrap(async (req, res) => {
  await READY;
  res.setHeader("Cache-Control", "public, max-age=300");
  res.setHeader("X-Robots-Tag", "noindex");
  const esc = PP.escapeHtml;
  const provider = String(req.params.provider || "");
  const videoId = String(req.params.videoId || "");
  const NEUTRAL = { band: "#1a6b4a", bandFg: "#ffffff", displayName: "", logoDataUri: null, logoAbsUrl: null };
  const notFound = brand => res.status(404).send(PP.publicPage({ title: "Not found", brand: brand || NEUTRAL, footer: "Sent with Steward.",
    body: `<div class="card"><h1>That video is not here.</h1><p class="muted">The link may be incomplete. Ask the organization that sent it for a fresh one.</p></div>` }));
  const slug = String(req.params.orgSlug || "");
  if (!/^[a-z0-9-]{1,80}$/i.test(slug) || !VIDEO_ID[provider] || !VIDEO_ID[provider].test(videoId)) return notFound();
  const [org] = await query(`SELECT id, name FROM orgs WHERE org_slug=?`, [slug]);
  if (!org) return notFound();
  const brand = await C.resolveOrgBrandTheme(org.id).catch(() => null) || NEUTRAL;
  const src = provider === "vimeo"
    ? `https://player.vimeo.com/video/${encodeURIComponent(videoId)}`
    : `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}`;
  const orgName = brand.displayName || org.name || "";
  res.send(PP.publicPage({ title: orgName ? `A video from ${orgName}` : "A video", brand, wide: true, footer: "Sent with Steward.",
    body: `<div class="card"><h1>${orgName ? `A video from ${esc(orgName)}` : "A video"}</h1>
      <div style="position:relative;padding-bottom:56.25%;height:0;overflow:hidden;border-radius:10px;background:#0f1a12">
        <iframe title="Video" src="${esc(src)}" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen
          style="position:absolute;top:0;left:0;width:100%;height:100%;border:0"></iframe>
      </div></div>` }));
}));
}

module.exports = { routers, mount, pictureHtml: (req, row) => pictureImpl(req, row), buildEmailContext, videoPageUrl, ensureStarterTemplate, donorFieldsFor };
