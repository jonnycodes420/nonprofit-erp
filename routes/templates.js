// routes/templates.js — COMMS-2. The brand kit and the template library.
//
// BRAND KIT (Settings): two colours from the safe palette, the signature block,
// the address and the tax language. The logo is the existing PUT /orgs/branding;
// the signer and the address are the columns receipts already read, so a
// receipt and a letter cannot be signed by two different people.
//
// TEMPLATES (Communications → Templates, "Letters and thank-yous"): Steward's
// starting wording for each kind until somebody at the org saves their own,
// which is what marks it reviewed. An unreviewed template cannot be used: it
// shows "Not yet reviewed", it previews, and it waits. A reviewed email becomes
// a DRAFT in Drafts to review for a person to send; a reviewed letter PRINTS.
// Nothing here sends anything.
const NUMBERS = require("../shared/numbers");   // NUMBERS-3: merge fields are the profile's numbers
const express = require("express");
const { newId } = require("../server/shared/newId");   // IDS-1: every new row id is prefix + 20 hex
const routers = { r0: express.Router() };
let factsForImpl = null;
// FIX-279: {{year}} and {{year_total}}. A year-end email is about the year its statement is for, by the Statements page's own rule
// (this one from November, else the one that closed). Every other template says this year.
const yearSaid = (kind, today) => (kind === "year_end" ? String(require("../shared/numbers/statementYear").defaultYear(today)) : String(today).slice(0, 4));

function mount(ctx) {
const { actor, checkWriteAccess, money, orgTime, query, requireAdmin, requireAuth, run, uuid, volunteerSummary, wrap } = ctx;

let B = null;
const READY = import("../shared/brandKit.js").then(m => { B = m; });
const app = routers.r0;
const fmt$ = cents => "$" + (cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
const longDate = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || "")); return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }) : ""; };

async function orgOf(orgId) { const [o] = await query("SELECT * FROM orgs WHERE id=?", [orgId]); return o; }
function kitOf(o) {
  return {
    logo: o.logo_data || null,
    primary: B.isPaletteColour(o.brand_primary) ? o.brand_primary : "#0d5c3a",
    secondary: B.isPaletteColour(o.brand_secondary) ? o.brand_secondary : "#c9a84c",
    signatureName: o.receipt_signature_name || "", signatureTitle: o.receipt_signature_title || "", signatureExtra: o.brand_signature_extra || "",
    address: o.receipt_address || "",
    taxLanguage: o.tax_language || "", taxLanguageDefault: B.DEFAULT_TAX_LANGUAGE(o.legal_name || o.name),
    statementYourYear: o.statement_your_year !== false,
    legalName: o.legal_name || o.name, orgName: o.name,
  };
}

// ── BRAND KIT ──────────────────────────────────────────────────────────────
// WALKB-1: nothing saved means the signed-in person's own name and title,
// never a name somebody else left behind; a saved signer says it is saved.
async function withSigner(req, kit) {
  const [me] = await query("SELECT name, sign_name, sign_title FROM users WHERE id=? AND org_id=?", [req.user.userId, req.user.orgId]);
  // SETTINGS-1: the check that holds unsigned mail (FIX-75) is the one that answers here, so the dot in Settings and the held letter agree.
  const signer = await require("../server/core/signedBy").signerFor(query, req.user.orgId);
  const saved = !!signer && !signer.missing;
  return { ...kit, signatureSaved: saved,
    signatureDefault: { name: String((me && (me.sign_name || me.name)) || "").trim(), title: String((me && me.sign_title) || "").trim() } };
}
app.get("/brand-kit", requireAuth, wrap(async (req, res) => {
  await READY;
  const o = await orgOf(req.user.orgId);
  res.json(await withSigner(req, { ...kitOf(o), palette: B.PALETTE }));
}));
app.put("/brand-kit", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  await READY;
  const b = req.body || {};
  for (const k of ["primary", "secondary"]) {
    if (b[k] !== undefined && !B.isPaletteColour(b[k])) return res.status(400).json({ error: "Choose a color from the palette: they are the ones that stay readable on paper." });
  }
  const o = await orgOf(req.user.orgId);
  const clip = (v, n) => (v === undefined ? undefined : String(v || "").trim().slice(0, n));
  const next = {
    brand_primary: b.primary !== undefined ? b.primary.toLowerCase() : o.brand_primary,
    brand_secondary: b.secondary !== undefined ? b.secondary.toLowerCase() : o.brand_secondary,
    receipt_signature_name: clip(b.signatureName, 120) ?? o.receipt_signature_name,
    receipt_signature_title: clip(b.signatureTitle, 120) ?? o.receipt_signature_title,
    brand_signature_extra: clip(b.signatureExtra, 200) ?? o.brand_signature_extra,
    receipt_address: clip(b.address, 400) ?? o.receipt_address,
    tax_language: clip(b.taxLanguage, 800) ?? o.tax_language,
    statement_your_year: b.statementYourYear !== undefined ? !!b.statementYourYear : o.statement_your_year !== false,
  };
  if (next.tax_language && next.tax_language !== String(o.tax_language || "").trim()) {   // FIX-277: refused, never left off by itself
    const RM = require("../server/shared/receiptMessage"), left = RM.taxLeftIn(next.tax_language);
    if (left.length) return res.status(400).json({ error: RM.taxRefusal(left) });
  }
  if (req.audit) req.audit.before(Object.fromEntries(Object.keys(next).map(k => [k, o[k] ?? null])));
  await run(`UPDATE orgs SET brand_primary=?, brand_secondary=?, receipt_signature_name=?, receipt_signature_title=?, brand_signature_extra=?,
                             receipt_address=?, tax_language=?, statement_your_year=? WHERE id=?`,
    [next.brand_primary, next.brand_secondary, next.receipt_signature_name || null, next.receipt_signature_title || null,
     next.brand_signature_extra || null, next.receipt_address || null, next.tax_language || null, next.statement_your_year, o.id]);
  if (req.audit) req.audit.after(next);
  res.json(await withSigner(req, { ...kitOf(await orgOf(o.id)), palette: B.PALETTE }));
}));

// FIX-57 · WHO SIGNS IT. The assignee of the task it was opened from (a
// thank-you task's email), else the person opening it. Same org only.
async function signerFor(req) {
  const taskId = String((req.body && req.body.taskId) || "");
  if (taskId) {
    const [t] = await query("SELECT assigned_to FROM tasks WHERE id=? AND org_id=?", [taskId, req.user.orgId]);
    if (t && t.assigned_to) {
      const [u] = await query(`SELECT ${B.SIGN_COLUMNS} FROM users WHERE id=? AND org_id=?`, [t.assigned_to, req.user.orgId]);
      if (u) return u;
    }
  }
  const [me] = await query(`SELECT ${B.SIGN_COLUMNS} FROM users WHERE id=? AND org_id=?`, [req.user.userId, req.user.orgId]);
  return me || null;
}

// ── FACTS FOR A PERSON ─────────────────────────────────────────────────────
// Every merge field's value for one donor, from their own record.
// EDITOR-1: the email editor's "Preview as" fills a one-person email with
// this same person's facts, so what it shows is what their draft would say.
factsForImpl = async (orgId, donorId, signerUserId, kind = null) => {
  const org = await orgOf(orgId);
  const [signer] = signerUserId ? await query(`SELECT ${B.SIGN_COLUMNS} FROM users WHERE id=? AND org_id=?`, [signerUserId, orgId]).catch(() => []) : [];
  return factsFor(org, donorId, signer || null, kind);
};
async function factsFor(org, donorId, signer = null, kind = null) {
  const [d] = await query("SELECT * FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL", [donorId, org.id]); if (d) await require("../server/core/livingSpouse").greetable(org.id, [d]);
  if (!d) return null;
  const year = yearSaid(kind, orgTime.orgToday(org));
  // TRUTH-6 (W-1110-Fundraising-19): first, last and largest from
  // shared/numbers/giftFacts.js; the template's own {{gift_amount}} is the gift
  // its kind is about (the first-gift thank-you quoted the latest as the first).
  const GF = require("../shared/numbers/giftFacts");
  const facts = await GF.giftFacts(query, org.id, d.id);
  const pick = facts[GF.giftOfKind(kind)];
  const last = pick ? { amount: (pick.cents / 100).toFixed(2), date: pick.date, tribute_type: pick.tributeType, tribute_name: pick.tributeName,
    fund: await require("../server/shared/publicFacts").giftFundName(org.id, pick.id) } : null;
  // FIX-301: a letter names a gift of stock or goods and never gives a figure for it; one nobody has described is left blank, so the
  // letter waits for its description. "Preview as" (no kind) shows what a campaign sends, which still says the amount.
  const ids = [...new Set(Object.values(facts).filter(Boolean).map(f => f.id))];
  const property = kind ? await require("../server/core/propertyWords").ofGifts(query, org.id, ids) : new Map();
  const sum = f => (property.has(f.id) ? property.get(f.id).given : fmt$(f.cents));
  const gf = (k, what) => (facts[k] ? (what === "date" ? longDate(facts[k].date) : sum(facts[k])) : "");
  // NUMBERS-3: {{lifetime_total}} is the profile's Lifetime (an imported total
  // included, credit rows out) and {{year_total}} the calendar year's money,
  // which is what the year-end statement it fills says ("in {{year}}"). One
  // core, many faces: shared/numbers/donorTotals.js.
  const T = await NUMBERS.donorTotals.donorTotals(query, org, [d.id], { byYear: true });
  // FIX-301: and neither total gives the value of property away: "$20 in money and 1 gift of property".
  const S = kind ? await require("../shared/numbers/totalsSaid").totalsSaid(query, org.id, d.id) : null;
  const tot = { life: String(T.lifetime), yr: String((T.byYear.find(y => y.year === year) || { total: 0 }).total) };
  const [sub] = await query(`SELECT amount::text AS amount FROM recurring_subscriptions WHERE org_id=? AND donor_id=? AND status='active' LIMIT 1`, [org.id, d.id]).catch(() => []);
  const [ev] = await query(
    `SELECT e.name FROM event_attendees a JOIN events e ON e.id = a.event_id WHERE a.org_id=? AND a.donor_id=?
        AND (a.status='attended' OR a.checked_in_at IS NOT NULL) ORDER BY e.date DESC NULLS LAST LIMIT 1`, [org.id, d.id]);
  const [vh] = await query(`SELECT COALESCE(SUM(ROUND(hours*100)),0)::int AS hh FROM volunteer_shifts WHERE org_id=? AND person_id=? AND LEFT(date,4)=? AND ${require("../shared/numbers/served").SERVED(null, orgTime.orgToday(org))}`, [org.id, d.id, year]);
  const c = v => money.toCents(String(v ?? "0")) ?? 0;
  const k = kitOf(org);
  const yr = S ? S.year(year, c(tot.yr), fmt$) : c(tot.yr) > 0 ? fmt$(c(tot.yr)) : "", life = S ? S.life(c(tot.life), fmt$) : c(tot.life) > 0 ? fmt$(c(tot.life)) : "";
  // FIX-279: a DRAFT says which gift and which total, not how much: filled each time it is read (server/core/draftText.js). A
  // preview and a printed letter say the amounts. A monthly amount has no key.
  const K = require("../shared/numbers/draftRender"), gk = x => (x ? K.giftKey(x.id) : "");
  const keys = { gift_amount: gk(pick), first_gift_amount: gk(facts.first), last_gift_amount: gk(facts.last), largest_gift_amount: gk(facts.largest),
    lifetime_total: life ? "{{total_giving}}" : "", year_total: yr ? K.yearKey(year) : "" };
  return {
    keys, unsure: !!(S && S.unsure), goods: [...property.values()].map(p => p.given).filter(Boolean), donor: { id: d.id, name: d.name, mailBack: require("../server/donors/addressMark").held(d), email: d.email || "", address: [d.address, [d.city, d.state, d.zip].filter(Boolean).join(" ")].filter(Boolean).join("\n") },
    values: {
      first_name: (await import("../shared/greeting.js")).firstNames(d) || "", full_name: d.name || "",
      greeting: (await import("../shared/greeting.js")).greetingName(d) || "",
      gift_amount: pick ? sum(pick) : "", gift_date: last ? longDate(last.date) : "", fund: last && last.fund ? last.fund : "",
      first_gift_amount: gf("first"), first_gift_date: gf("first", "date"),
      last_gift_amount: gf("last"), last_gift_date: gf("last", "date"),
      largest_gift_amount: gf("largest"), largest_gift_date: gf("largest", "date"),
      tribute: last && last.tribute_name ? `${/memor/i.test(last.tribute_type || "") ? "in memory of" : "in honor of"} ${last.tribute_name}` : "",
      year, year_total: yr, lifetime_total: life,
      monthly_amount: sub ? fmt$(c(sub.amount)) : "", event_name: ev ? ev.name : "",
      volunteer_hours: vh && vh.hh ? String(vh.hh / 100) : "",
      org_name: org.name, signature: B.senderSignature(org, signer).text, org_address: k.address, tax_language: k.taxLanguage || k.taxLanguageDefault,
    },
  };
}

// ── TEMPLATES ──────────────────────────────────────────────────────────────
async function templateOf(orgId, kind) {
  const def = B.kindDef(kind);
  if (!def) return null;
  const [row] = await query("SELECT * FROM message_templates WHERE org_id=? AND kind=?", [orgId, kind]);
  return { ...def, subject: row ? row.subject : def.subject, body: row ? row.body : def.body,
    reviewed: !!(row && row.reviewed_at), reviewedAt: row ? row.reviewed_at : null, reviewedBy: row ? row.reviewed_by_name : null };
}
app.get("/templates", requireAuth, wrap(async (req, res) => {
  await READY;
  const out = [];
  for (const def of B.TEMPLATE_KINDS) out.push(await templateOf(req.user.orgId, def.kind));
  res.json({ templates: out, mergeFields: B.MERGE_FIELDS });
}));
app.put("/templates/:kind", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  await READY;
  if (!B.kindDef(req.params.kind)) return res.status(404).json({ error: "Not found" });
  const subject = String((req.body && req.body.subject) || "").trim().slice(0, 200);
  const body = String((req.body && req.body.body) || "").trim().slice(0, 8000);
  if (!subject || !body) return res.status(400).json({ error: "A template needs a subject and a body." });
  const unknown = [...B.unknownFields(subject), ...B.unknownFields(body)];
  if (unknown.length) return res.status(400).json({ error: "unknown_fields", sentence: `These are not merge fields: ${unknown.map(u => "{{" + u + "}}").join(", ")}. Pick fields from the list.` });
  const TL = require("../server/shared/templateLeft"), left = await TL.leftInTemplate(subject, body);   // FIX-277
  if (left.length) return res.status(400).json({ error: "unknown_fields", sentence: TL.refuseSave(left) });
  const who = actor(req);
  const [prior] = await query("SELECT * FROM message_templates WHERE org_id=? AND kind=?", [req.user.orgId, req.params.kind]);
  if (req.audit) req.audit.before(prior ? { subject: prior.subject, body: prior.body } : null);
  await run(`INSERT INTO message_templates (id,org_id,kind,subject,body,reviewed_at,reviewed_by_name,created_by,created_by_name)
             VALUES (?,?,?,?,?,NOW(),?,?,?)
             ON CONFLICT (org_id, kind) DO UPDATE SET subject=EXCLUDED.subject, body=EXCLUDED.body, reviewed_at=NOW(),
               reviewed_by_name=EXCLUDED.reviewed_by_name, updated_at=NOW()`,
    [newId("mt"), req.user.orgId, req.params.kind, subject, body, who.name, who.id, who.name]);
  if (req.audit) { req.audit.after({ subject, body }); req.audit.entity("message_template", req.params.kind, B.kindDef(req.params.kind).label); }
  res.json(await templateOf(req.user.orgId, req.params.kind));
}));

// PREVIEW against a real person of the org's choosing. Unsaved edits can be
// previewed too: pass subject/body.
app.post("/templates/:kind/preview", requireAuth, wrap(async (req, res) => {
  await READY;
  const t = await templateOf(req.user.orgId, req.params.kind);
  if (!t) return res.status(404).json({ error: "Not found" });
  const org = await orgOf(req.user.orgId);
  const signer = await signerFor(req);
  const f = await factsFor(org, String((req.body && req.body.donorId) || ""), signer, req.params.kind);
  if (!f) return res.status(404).json({ error: "Choose one of your people to preview against." });
  const s = B.renderTemplate(req.body && req.body.subject != null ? req.body.subject : t.subject, f.values);
  const b = B.renderTemplate(req.body && req.body.body != null ? req.body.body : t.body, f.values);
  res.json({ donor: f.donor, subject: s.text, body: b.text, missing: [...new Set([...s.missing, ...b.missing])],
    unknown: [...new Set([...s.unknown, ...b.unknown])], brand: kitOf(org), reviewed: t.reviewed, channel: t.channel,
    // FIX-56/57: the signer's own signature, else Brand's; with neither the screen says where to add one.
    signatureFromBrand: B.senderSignature(org, signer).fromBrand, signatureFrom: B.senderSignature(org, signer).from });
}));

// FIX-322: paper leaves as it prints, so a letter's words are saved by a person first (`saved`). An email's draft waits, unreviewed, for
// somebody to read and send, so Steward's starting words are fine in one: nobody has to change a word to get on.
async function usable(req, res, saved = true) {
  const t = await templateOf(req.user.orgId, req.params.kind);
  if (!t) { res.status(404).json({ error: "Not found" }); return null; }
  if (saved && !t.reviewed) { res.status(409).json({ error: "not_reviewed", sentence: "This template is still in Steward's starting words. Read it, change what you like and save it, then use it." }); return null; }
  const TL = require("../server/shared/templateLeft"), left = await TL.leftInTemplate(t.subject, t.body);   // FIX-277: saved before it was refused
  if (left.length) { res.status(409).json({ error: "unfilled_fields", sentence: TL.refuseUse(left) }); return null; }
  const org = await orgOf(req.user.orgId);
  const f = await factsFor(org, String((req.body && req.body.donorId) || ""), await signerFor(req), req.params.kind);
  if (!f) { res.status(404).json({ error: "Choose one of your people." }); return null; }
  const s = B.renderTemplate(t.subject, f.values), b = B.renderTemplate(t.body, f.values);
  const missing = [...new Set([...s.missing, ...b.missing])];
  // FIX-57: the org's address is the org's to add, not a fact about the donor.
  if (missing.includes("org_address")) { res.status(409).json({ error: "missing_fields", missing, sentence: "Add your mailing address in Settings (Brand kit, Address) first. A receipt never goes out without it." }); return null; }
  if (f.unsure && missing.includes("lifetime_total")) { res.status(409).json({ error: "missing_fields", missing, sentence: `${f.donor.name}'s total from before Steward may count a gift of property, so this letter can't say what they gave in money. Choose another template, or take the total out of this one.` }); return null; }
  if (missing.length) { res.status(409).json({ error: "missing_fields", missing, sentence: `${f.donor.name} has nothing on file for: ${missing.map(m => m.replace(/_/g, " ")).join(", ")}. Choose another template or fill those in first.` }); return null; }
  const keyed = { ...f.values, ...f.keys };
  return { t, org, f, subject: s.text, body: b.text, draft: { subject: B.renderTemplate(t.subject, keyed).text, body: B.renderTemplate(t.body, keyed).text } };
}

// AN EMAIL becomes a draft for a person to read and send.
app.post("/templates/:kind/draft", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  await READY;
  const u = await usable(req, res, false); if (!u) return;
  if (!u.f.donor.email) return res.status(409).json({ error: "no_email", sentence: `${u.f.donor.name} has no email address on file. Print it as a letter instead.` });
  // FLOWS-12 item 6 (W-1114-Fundraising-19X): "Make a draft for Margaret Chen"
  // did nothing visible. A person who already has a draft of this kind waiting
  // gets the reason, and makes a second only by asking to replace the first.
  const orgId = req.user.orgId;
  const [held] = await query(`SELECT id, ((created_at) AT TIME ZONE ${orgTime.orgTzSql("?")})::date::text AS day FROM milestone_drafts
     WHERE org_id=? AND donor_id=? AND status='pending_review' AND milestone_key LIKE ? ORDER BY created_at DESC LIMIT 1`,
    [orgId, orgId, u.f.donor.id, `template:${u.t.kind}:%`]);
  const replace = !!(req.body && req.body.replace === true);
  if (held && !replace) {
    const DD = await import("../shared/displayDate.js");
    return res.status(409).json({ error: "draft_exists", draftId: held.id, day: held.day,
      sentence: `${u.f.donor.name} already has a draft from ${DD.displayDate(held.day)}. Open it or replace it.` });
  }
  const who = actor(req), id = newId("md");
  if (held) await run("UPDATE milestone_drafts SET status='dismissed' WHERE id=? AND org_id=? AND status='pending_review'", [held.id, orgId]);
  await run(`INSERT INTO milestone_drafts (id,org_id,donor_id,milestone_key,subject,body,status,source,words_rule,created_by,created_by_name)
             VALUES (?,?,?,?,?,?,'pending_review','template',?,?,?)`,
    [id, orgId, u.f.donor.id, `template:${u.t.kind}:${Date.now()}`, u.draft.subject, u.draft.body, require("../shared/numbers/draftRender").WORDS_RULE, who.id, who.name]);
  res.status(201).json({ draftId: id, replaced: held ? held.id : null,
    sentence: `${held ? "The new draft replaces the earlier one. " : ""}A draft to ${u.f.donor.name} is waiting in Drafts to review. Nothing has been sent.` });
}));

// A LETTER prints, in the brand kit: logo, primary band, secondary rule,
// signature, address and nothing else.
app.post("/templates/:kind/letter.pdf", requireAuth, wrap(async (req, res) => {
  await READY;
  const u = await usable(req, res); if (!u) return;
  const k = kitOf(u.org), LS = require("../server/shared/unprinted"), to = u.f.donor;
  if (to.mailBack) return res.status(409).json({ error: "mail_came_back", sentence: `Mail to ${to.name}'s address came back, so this letter wasn't made. Correct the address on their record first.` });   // FIX-183
  // FIX-301, FIX-312: a letter whose words the PDF can't print isn't made; the reason says which words. The name counts where it shows.
  const named = to.address || [u.f.values.first_name, u.f.values.full_name, u.f.values.greeting].some(n => n && u.body.includes(n));
  const cant = LS.unprinted(named ? to.name : "", to.address.split("\n")) || (u.f.goods.some(g => u.body.includes(g) && LS.unprinted("", [], [g])) ? LS.GOODS_UNPRINTED : null)
    || LS.unprinted("", [], [u.body, u.org.name, k.address]);
  if (cant) return res.status(409).json({ error: "unprinted", sentence: `${cant}.` });
  const PDFDocument = require("../server/shared/pdfDoc");
  const doc = new PDFDocument({ size: "LETTER", margin: 64 });
  const chunks = []; doc.on("data", c => chunks.push(c));
  const done = new Promise(r => doc.on("end", r));
  const W = doc.page.width;
  doc.rect(0, 0, W, 10).fill(k.primary);
  let y = 40;
  const m = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec(k.logo || "");
  if (m) { try { doc.image(Buffer.from(m[2], "base64"), 64, y, { fit: [150, 48] }); y += 58; } catch { /* a logo pdfkit cannot read is left off */ } }
  doc.font("Helvetica-Bold").fontSize(12).fillColor("#0f1a12").text(u.org.name, 64, y); y = doc.y + 2;
  if (k.address) { doc.font("Helvetica").fontSize(9).fillColor("#5a554f").text(k.address, 64, y); y = doc.y; }
  y += 10; doc.moveTo(64, y).lineTo(W - 64, y).strokeColor(k.secondary).lineWidth(1.5).stroke(); y += 22;
  doc.font("Helvetica").fontSize(10).fillColor("#0f1a12").text(orgTime.formatCivil(orgTime.orgToday(u.org)), 64, y); y = doc.y + 14;
  if (u.f.donor.address) { doc.text(`${u.f.donor.name}\n${u.f.donor.address}`, 64, y); y = doc.y + 18; }
  doc.font("Helvetica").fontSize(11).fillColor("#0f1a12").text(u.body, 64, y, { width: W - 128, lineGap: 3 });
  doc.end(); await done;
  // A printed letter is a disclosure of a person's record: logged as one.
  if (req.audit) { req.audit.action("printed a letter"); req.audit.entity("donor", u.f.donor.id, u.f.donor.name); }
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${u.t.kind}-${u.f.donor.id}.pdf"`);
  res.send(Buffer.concat(chunks));
}));
}

module.exports = { routers, mount, yearSaid, personFacts: (...a) => (factsForImpl ? factsForImpl(...a) : null) };
