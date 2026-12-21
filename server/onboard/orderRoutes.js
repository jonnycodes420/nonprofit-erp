// server/onboard/orderRoutes.js · ORDER-1. THE ORDER ON THE CLOSE LINK.
//
//   POST  /admin/orgs/:id/start-links  { order: {...} }   (startRoutes.js hands an order body here)
//   PATCH /admin/start-links/:id/order                     edit an order she has not signed (version + 1)
//   POST  /admin/start-links/:id/send   { token }          "Review and sign your order", when Jonathan presses Send
//   GET   /admin/start-links/:id/pdf                       the order, signed or not, as a PDF (super-admin)
//   GET   /admin/orders/unsigned                           item 5's dry-run list: paid or closed, no signed order
//   GET   /public/start/:token/order.pdf                   "Download this order as a PDF" (her link is the key)
// The page's read and the signature go through startRoutes.js (/public/start/:token and
// /sign), which call page() and sign() below for a link that carries an order.
//
// A GET never changes state. A signed order is never edited: a change is a new order,
// raised with "replace", which retires the old link and gets a new number.
"use strict";
const express = require("express");
const { newId } = require("../shared/newId");
const { usMobile } = require("../shared/phoneNormal");
const O = require("./order");
const DEAL = require("../admin/sales/orderDeal");
const PAY = require("../../shared/billing/payByCheck");

const routers = { r1: express.Router() };
const ACTOR = "system:onboard/order";
// THE PLANTED DEFECTS (ORDER1_PLANT on the server, TEST_MODE=1, tests only):
//   stale        a signature is taken against an order that changed since she opened it  → order1 §4
//   chargeearly  the card step's subscription has no trial_end (it bills today)            → order1 §5
//   agreepinned  an order shows the Agreement version it was made with, as main did        → agree1 §3
//   agreestuck   signing re-builds the order on the old Agreement version, so an order opened
//                before a version bump can never sign (the reload never matches)           → agree1 §3
// ORDER-5 (ORDER5_PLANT):
//   pasted       the order page carries the Agreement's body again, as main did           → agree1 §3
//   onebox       a signature without the Agreement box is accepted                         → order1 §2
//   twocopies    the signed copy goes at signing as well as when the card is in            → order1 §3, §8
const PLANT = process.env.TEST_MODE === "1" ? process.env.ORDER1_PLANT || "" : "";
const PLANT5 = process.env.TEST_MODE === "1" ? process.env.ORDER5_PLANT || "" : "";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const field = (v, n) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, n);

let deps = null;

const ipOf = req => String(req.headers["x-forwarded-for"] || req.ip || "").split(",")[0].trim().slice(0, 100) || null;
const uaOf = req => String(req.headers["user-agent"] || "").slice(0, 500) || null;
const etYear = at => Number(new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone: "America/New_York" }).format(new Date(at)));

// ── Reading an order ──────────────────────────────────────────────────────
async function snapshotFor(link, at) {
  const { query, orgTzName } = deps;
  const [org] = await query(`SELECT name FROM orgs WHERE id=?`, [link.org_id]);
  const tz = await orgTzName(link.org_id);
  const s = O.buildSnapshot({ order: link.order_json, orderNumber: link.order_number, version: link.order_version,
    orgName: org ? org.name : "", preparedBy: link.created_by_name, preparedAt: link.created_at, tz, at });
  if (PLANT === "agreepinned" && s.agreement) s.agreement = { version: link.order_json.agreementVersion, text: s.agreement.text };
  return s;
}
async function signatureOf(linkId) {
  const [s] = await deps.query(`SELECT * FROM order_signatures WHERE start_link_id=?`, [linkId]);
  return s || null;
}

// The page's data for an order link, in any state. Before she signs: the order for this
// moment and its hash. After: the snapshot she signed, and the stamp.
async function page(link, state) {
  const sig = await signatureOf(link.id);
  const full = sig ? sig.snapshot : await snapshotFor(link, Date.now());
  // ORDER-5 item 3: the Agreement is linked, never pasted (a signed row from before ORDER-5 may hold its body).
  const snapshot = PLANT5 === "pasted" ? O.withAgreementText(full) : O.forPage(full);
  return {
    order: {
      snapshot, sha256: sig ? sig.snapshot_sha256 : O.shownSha(full),
      updatedOn: !sig && Number(link.order_version) > 1 && link.order_updated_at ? O.updatedWords(link.order_updated_at) : null,
      signed: sig ? { stamp: O.signedStamp(sig.signer_name, sig.signed_at), name: sig.signer_name, title: sig.signer_title, email: sig.signer_email,
        copySent: !!link.copy_sent_at } : null,
      ways: PAY.WAYS, payBy: link.pay_by || null,   // PAYCHECK-1
    },
    state,
  };
}

// ── She signs ─────────────────────────────────────────────────────────────
// Returns { ok } or { status, body }. The link is claimed by its UPDATE, so two tabs
// cannot both sign; the snapshot is re-built for this instant and must hash to what
// her page showed.
async function sign(req, link, b) {
  const { query, run, resend } = deps;
  const name = String(b.name || "").replace(/\s+/g, " ").trim().slice(0, 200);
  const title = String(b.title || "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (name.length < 2) return { status: 400, body: { error: "name_required", message: "Type your full name to sign." } };
  if (!title) return { status: 400, body: { error: "title_required", message: "Type your title." } };
  // ORDER-5 item 2: three boxes, each required: the Agreement, auto-renewal, and the charge to the card.
  // PAYCHECK-1: paying by check, the third box says so and authorizes no charge.
  const boxes = b.boxes || {}, payBy = PAY.isWay(b.payBy) ? b.payBy : "card";
  const agreed = { agreement: boxes.agreement === true, renewal: boxes.renewal === true, [payBy === "check" ? "check" : "charge"]: boxes[payBy === "check" ? "check" : "charge"] === true };
  const missing = Object.keys(agreed).filter(k => !agreed[k] && !(PLANT5 === "onebox" && k === "agreement"));
  if (missing.length) return { status: 400, body: { error: "agree_required", missing,
    message: missing.includes("agreement") ? "Tick the box to say you've read the Customer Agreement." : missing.includes("renewal") ? "Tick the box about renewal." : payBy === "check" ? "Tick the box to say you'll pay by check." : "Tick the box that lets Steward charge the card or bank account you add next." } };
  // The order form's fields, kept on her signature. The organization's name is the order's; a correction she
  // types is kept as she typed it beside it.
  // ONBOARD-6 item 7: the signer's mobile is required, a 10-digit US number. The billing contact's stays optional.
  const mobile = usMobile(b.phone);
  if (!mobile.ok) return { status: 400, body: { error: "phone_required", field: "phone", message: mobile.sentence } };
  const customer = {
    orgName: field(b.orgName, 200), address: field(b.address, 400), phone: mobile.value,
    billingName: field(b.billingName, 200), billingEmail: field(b.billingEmail, 320).toLowerCase(),
  };
  if (customer.billingEmail && !EMAIL_RE.test(customer.billingEmail)) return { status: 400, body: { error: "billing_email_invalid", field: "billingEmail", message: "The billing contact's email isn't a valid email. Leave it blank to use yours." } };
  const now = Date.now();
  const shown = await snapshotFor(link, now);
  if (PLANT === "agreestuck" && shown.agreement) shown.agreement = { ...shown.agreement, version: link.order_json.agreementVersion };
  const sha = O.shownSha(shown);
  if (String(b.sha256 || "") !== sha && PLANT !== "stale") {
    const updated = Number(link.order_version) > 1 && link.order_updated_at;
    return { status: 409, body: { error: "order_changed",
      message: updated ? `This order was updated on ${O.updatedWords(link.order_updated_at)}. Read the new one and sign it.`
        : "The order on this page has changed since you opened it. It has been reloaded; read it again and sign.",
      ...(await page(link, "open")) } };
  }
  // What she signed: the order as shown, with her name and title as she typed them, the fields she filled in,
  // the boxes she ticked, and (ORDER-5) the Agreement's text, so her signed copy is complete.
  const billingEmail = customer.billingEmail || shown.signer.email;
  const snapshot = O.withAgreementText({ ...shown, signer: { ...shown.signer, name, title, phone: customer.phone || "" },
    billingEmail, customer: { ...customer, orgName: customer.orgName || shown.orgName }, agreed, payment: { ...shown.payment, payBy } });
  const snapshotSha256 = O.snapshotSha(snapshot);
  const firstChargeAt = new Date(snapshot.figures.firstChargeAt);
  const sigId = newId("sig"), osgId = newId("osg");
  const signedAt = new Date(now).toISOString();
  const claimed = await query(`UPDATE start_links SET status='signed', signed_at=?, signature_id=?, first_charge_at=?, pay_by=?
                                WHERE id=? AND status='open' AND COALESCE(order_version,1)=? RETURNING id`,
    [signedAt, sigId, firstChargeAt.toISOString(), payBy, link.id, Number(link.order_version) || 1]);
  if (!claimed.length) return { status: 409, body: { error: "already_signed", message: "This order has already been signed, or it changed a moment ago. Reload the page." } };
  const email = link.order_json.signerEmail;
  await run(`INSERT INTO order_signatures (id, org_id, start_link_id, order_number, order_version, snapshot, snapshot_sha256, terms_version,
               signer_name, signer_title, signer_email, signed_at, ip, user_agent, first_charge_at, created_by, created_by_name,
               signed_org_name, mailing_address, signer_phone, billing_name, billing_email, agreed)
             VALUES (?,?,?,?,?,?::jsonb,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?::jsonb)`,
    [osgId, link.org_id, link.id, link.order_number, Number(link.order_version) || 1, JSON.stringify(snapshot), snapshotSha256, O.TERMS_VERSION,
     name, title, email, signedAt, ipOf(req), uaOf(req), firstChargeAt.toISOString(), ACTOR, name,
     snapshot.customer.orgName, customer.address || null, customer.phone || null, customer.billingName || null, billingEmail, JSON.stringify(agreed)]);
  // ONBOARD-1's record too, so Settings → Billing and the paper gate read it like every signature.
  const text = O.snapshotText(snapshot);
  await run(`INSERT INTO start_signatures (id, org_id, start_link_id, signer_name, signer_title, signer_email, signed_at, ip, user_agent,
               agreement_version, text_sha256, rendered_text, price_cents, first_charge_at, created_by, created_by_name)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [sigId, link.org_id, link.id, name, title, email, signedAt, ipOf(req), uaOf(req), `order ${link.order_number} v${Number(link.order_version) || 1} · terms ${O.TERMS_VERSION}${snapshot.agreement ? ` · agreement ${snapshot.agreement.version}` : ""}`,
     O.snapshotSha(snapshot), text, snapshot.figures.priceCents, firstChargeAt.toISOString(), ACTOR, name]);
  if (req.audit) req.audit.summary = `${name} (${title}) signed order ${link.order_number} for ${snapshot.orgName}`;

  // The deal: Signed, with the signed order on it (the PDF opens from the deal's Orders).
  const who = { id: ACTOR, name: `${name} (order link)` };
  try {
    await DEAL.moveTo(deps, link.deal_id, "signed", who);
    await DEAL.quoteSigned(deps, link, { signedAt, name, title });   // SALES-6: a quote sent to sign is now signed
    await DEAL.note(deps, link.deal_id, `Order ${link.order_number} signed. ${O.signedStamp(name, signedAt)}, ${title}. ${snapshot.total.label}: ${snapshot.total.amount}. ${payBy === "check" ? `${PAY.PAYING_BY_CHECK}. ` : ""}The signed PDF is under Orders.`, who);
  } catch (e) { console.error(`[order] ${link.order_number}: the deal did not move:`, e.message); }
  // ORDER-5 item 5: no mail here. The one signed copy goes when the signature AND the card exist
  // (orgs.paper_done_at, signedCopy.sendOnce, called from the card step and from an already-paying org's signing).
  if (PLANT5 === "twocopies") {   // the planted defect: main's copy at signing, as well
    const sigRow = await signatureOf(link.id);
    const pdf = await require("./orderPdf").render(sigRow.snapshot, sigRow);
    await require("./orderMail").signedCopy(resend, { to: [email], snapshot, pdf, orgId: link.org_id, setupUrl: `${deps.publicAppUrl()}/setup` });
  }
  return { ok: true };
}

// The card step's Checkout for an order: subscription mode on the org's own customer, the
// typed price inline on the band's own product, per month or per year, trial_end = the first
// charge. The setup fee is added when Stripe says the card went in (startComplete), tied to
// the subscription's first real invoice: never today.
function checkoutPieces(link, product) {
  const o = link.order_json;
  return {
    lineItem: { quantity: 1, price_data: { currency: "usd", product, unit_amount: link.price_cents, recurring: { interval: o.interval === "year" ? "year" : "month" } } },
    plan: `${link.tier_id}_${o.interval === "year" ? "yearly" : "monthly"}`,
    setupFeeCents: o.setupFeeCents || 0,
  };
}
function confirmation(sig, payBy = (sig.snapshot.payment || {}).payBy) {
  const s = sig.snapshot;
  if (payBy === "check") return `Signed. ${PAY.PAYING_BY_CHECK}. ${s.total.label.replace(/^First charge/, "First invoice")}: ${s.total.amount}, emailed that day. Cancel any time before ${s.figures.firstChargeOn} in Settings and you pay nothing.`;
  return `Signed. Nothing is charged today. ${s.total.label}: ${s.total.amount}. Cancel any time before ${s.figures.firstChargeOn} in Settings and you pay nothing.`;
}

// ── Jonathan makes, edits and sends an order ──────────────────────────────
async function nextNumber(year) {
  const [r] = await deps.query(`SELECT COALESCE(MAX(CAST(split_part(order_number, '-', 3) AS INTEGER)), 0) AS n
                                  FROM start_links WHERE order_number LIKE ?`, [`SW-${year}-%`]);
  return Number(r.n) + 1;
}

// One order row, numbered SW-YYYY-NNNN. `token` may be given (SALES-6: a quote's own link opens its
// order, so the order takes the quote's token); else a new one is made. `expiresAt` caps the 14 days.
async function insertOrder({ orgId, order, dealId, who, token = null, expiresAt = null }) {
  const { run } = deps;
  const SL = require("./startLink");
  const tok = token || SL.newToken();
  const id = newId("stl");
  const year = etYear(Date.now());
  for (let i = 0; i < 5; i++) {
    const candidate = O.orderNumber(year, await nextNumber(year));
    try {
      await run(`INSERT INTO start_links (id, org_id, token_hash, contact_name, contact_email, price_cents, price_basis, tier_id,
                   charge_mode, first_charge_on, note, status, expires_at, created_by, created_by_name,
                   order_number, order_json, order_version, deal_id)
                 VALUES (?,?,?,?,?,?,'order',?, 'days', NULL, NULL, 'open', COALESCE(?::timestamptz, NOW() + make_interval(days => ?)), ?, ?, ?, ?::jsonb, 1, ?)`,
        [id, orgId, SL.sha256("start:" + tok), order.signerName, order.signerEmail, order.priceCents, order.tierId,
         expiresAt, SL.EXPIRES_DAYS, who.id, who.name, candidate, JSON.stringify(order), dealId || null]);
      return { ok: true, id, token: tok, number: candidate };
    } catch (e) { if (e.code !== "23505") throw e; }
  }
  return { error: "order_number_busy", message: "Two orders took the same number at once. Press it again." };
}

// ORDER-2 · ORDER-1's replace rule, finished: the orders a new one retired point at it, so her old link
// opens the new order (startRoutes.linkByToken follows replaced_by while the org and the signer are the
// same). Only an order she has not signed is followed: a signed one keeps its own page.
async function markReplaced(oldIds, newId) {
  const ids = (oldIds || []).filter(id => id && id !== newId);
  if (!ids.length) return;
  await deps.run(`UPDATE start_links SET replaced_by = ? WHERE id = ANY(?) AND signed_at IS NULL`, [newId, ids]);
  // An order that an earlier one already pointed at moves the chain along, so every old link reaches the newest.
  await deps.run(`UPDATE start_links SET replaced_by = ? WHERE replaced_by = ANY(?) AND signed_at IS NULL`, [newId, ids]);
}

// The order her old link should open: follow replaced_by to the newest order for the same org and the
// same signer's email. Null when there is none (the old link then says it was replaced).
async function successorOf(link) {
  let at = link, hops = 0;
  while (at && at.replaced_by && hops++ < 10) {
    const [next] = await deps.query(`SELECT * FROM start_links WHERE id = ?`, [at.replaced_by]);
    if (!next || next.org_id !== link.org_id || String(next.contact_email || "").toLowerCase() !== String(link.contact_email || "").toLowerCase()) return null;
    at = next;
  }
  return at && at !== link ? at : null;
}

// The order a start token opens: its own row, or (ORDER-2) the newest order that replaced it while it
// was unsigned. The row it opens carries `replaces` (the old order's number) for her page to say so.
async function linkForToken(token) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(String(token || ""))) return null;
  const [link] = await deps.query(`SELECT * FROM start_links WHERE token_hash=?`, [require("./startLink").sha256("start:" + token)]);
  if (!link || link.status !== "revoked" || !link.replaced_by || link.signed_at) return link || null;
  const next = await successorOf(link);
  return next ? { ...next, replaces: link.order_number || null } : link;
}

async function create(req, res, org, whoName, { subscribed = false } = {}) {
  const { query, run, publicAppUrl, orgTzName } = deps;
  const SL = require("./startLink");
  const v = O.validateOrder((req.body || {}).order || {});
  if (!v.ok) return res.status(400).json(v);
  // ORDER-3 item 1: an order she can't finish is never made (an org already paying adds no card, so it may).
  const notReady = !subscribed && require("../billing/readiness").refusal();
  if (notReady) return res.status(409).json(notReady);
  const open = await query(`SELECT id FROM start_links WHERE org_id=? AND status IN ('open','signed') AND expires_at > NOW()`, [org.id]);
  if (open.length && !(req.body || {}).replace) {
    return res.status(409).json({ error: "start_link_open", existingLinkId: open[0].id,
      message: `${org.name} already has an open order. Edit it, send that one, or make a new one with "replace" to retire it.` });
  }
  const retired = open.length ? await query(`UPDATE start_links SET status='revoked' WHERE org_id=? AND status IN ('open','signed') RETURNING id, status`, [org.id]) : [];
  if (subscribed) v.order.subscribed = true;   // signing records the order; Stripe billing is left as it is
  const deal = await DEAL.dealForOrg(query, org.id);
  const made = await insertOrder({ orgId: org.id, order: v.order, dealId: deal ? deal.id : null, who: { id: req.user.userId, name: whoName } });
  if (!made.ok) return res.status(409).json(made);
  await markReplaced(retired.map(r => r.id), made.id);
  const { id, token, number } = made;
  const [row] = await query(`SELECT * FROM start_links WHERE id=?`, [id]);
  const snap = await snapshotFor(row, Date.now());
  if (req.audit) req.audit.summary = `Order ${number} made for ${org.name}`;
  res.status(201).json({
    id, url: `${publicAppUrl()}/start/${token}`, path: `/start/${token}`, token, orderNumber: number,
    orgName: org.name, contactName: v.order.signerName, contactEmail: v.order.signerEmail,
    priceUsd: v.order.priceCents / 100, interval: v.order.interval, expiresAt: row.expires_at,
    deal: deal ? { id: deal.id, name: deal.name } : null, snapshot: snap,
    sentence: `Order ${number}. Single use, and it expires ${require("../billing/closeLink").formatChargeDate(row.expires_at, await orgTzName(org.id))}. Nothing is charged when she signs.${deal ? ` The deal "${deal.name}" moves to Signed when she signs.` : " No deal in Sales is linked to this org, so no deal moves."}`,
  });
}

function mount(ctx) {
  deps = ctx;
  const { query, run, wrap, requireAuth, requireSuperAdmin, resend, publicAppUrl } = ctx;
  const app = routers.r1;
  // ORDER-3 item 3: downloading the order is a page load; it never counts toward a limit (the app-wide per-IP ceiling holds).
  const limiter = require("./cardStep").limiters({ query }).page;
  const SL = require("./startLink");

  app.patch("/admin/start-links/:id/order", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
    const [link] = await query(`SELECT * FROM start_links WHERE id=?`, [req.params.id]);
    if (!link || !link.order_json) return res.status(404).json({ error: "not_found", message: "There is no such order." });
    if (link.status !== "open" || new Date(link.expires_at).getTime() <= Date.now()) {
      return res.status(409).json({ error: "order_not_editable", message: link.status === "signed" || link.status === "completed"
        ? `Order ${link.order_number} is signed. A signed order is never edited: make a new order, and it replaces this one.`
        : `Order ${link.order_number} can no longer be edited. Make a new order.` });
    }
    const v = O.validateOrder((req.body || {}).order || {});
    if (!v.ok) return res.status(400).json(v);
    if (link.order_json.subscribed) v.order.subscribed = true;
    const done = await query(`UPDATE start_links SET order_json=?::jsonb, order_version=COALESCE(order_version,1)+1, order_updated_at=NOW(),
                                price_cents=?, tier_id=?, contact_name=?, contact_email=? WHERE id=? AND status='open' RETURNING order_version`,
      [JSON.stringify(v.order), v.order.priceCents, v.order.tierId, v.order.signerName, v.order.signerEmail, link.id]);
    if (!done.length) return res.status(409).json({ error: "order_not_editable", message: "She signed it a moment ago. Make a new order instead." });
    if (req.audit) req.audit.summary = `Order ${link.order_number} edited (version ${done[0].order_version})`;
    res.json({ ok: true, version: done[0].order_version, sentence: `Order ${link.order_number} is now version ${done[0].order_version}. Her link stays the same; if she opened it already, she is told it was updated and signs the new one.` });
  }));

  // Send: Jonathan presses it, with the link he was just shown (only its hash is kept).
  app.post("/admin/start-links/:id/send", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
    const [link] = await query(`SELECT * FROM start_links WHERE id=?`, [req.params.id]);
    if (!link || !link.order_json) return res.status(404).json({ error: "not_found", message: "There is no such order." });
    const token = String((req.body || {}).token || "");
    if (SL.sha256("start:" + token) !== link.token_hash) return res.status(400).json({ error: "token_mismatch", message: "That link isn't this order's. Make the order again to get its link." });
    if (link.status !== "open" || new Date(link.expires_at).getTime() <= Date.now()) return res.status(409).json({ error: "not_open", message: `Order ${link.order_number} is not open to sign.` });
    const notReady = !link.order_json.subscribed && require("../billing/readiness").refusal();   // ORDER-3 item 1
    if (notReady) return res.status(409).json(notReady);
    const [org] = await query(`SELECT name FROM orgs WHERE id=?`, [link.org_id]);
    const mail = await require("./orderMail").requestSign(resend, { to: link.order_json.signerEmail, name: link.order_json.signerName, orgName: org ? org.name : "",
      orderNumber: link.order_number, url: `${publicAppUrl()}/start/${token}`, orgId: link.org_id, preparedBy: link.created_by_name });
    if (mail.sent) await run(`UPDATE start_links SET sent_at=NOW() WHERE id=?`, [link.id]);
    if (req.audit) req.audit.summary = `Order ${link.order_number}: "Review and sign your order" ${mail.sent ? "sent" : "not sent"} to ${link.order_json.signerEmail}`;
    res.json({ ok: true, sent: mail.sent, to: link.order_json.signerEmail,
      sentence: mail.sent ? `Sent to ${link.order_json.signerEmail} only.` : mail.reason });
  }));

  const sendPdf = async (res, link) => {
    const sig = await signatureOf(link.id);
    const snapshot = sig ? sig.snapshot : await snapshotFor(link, Date.now());
    const pdf = await require("./orderPdf").render(snapshot, sig);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="steward-order-${link.order_number}${sig ? "-signed" : ""}.pdf"`);
    res.end(pdf);
  };
  app.get("/admin/start-links/:id/pdf", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
    const [link] = await query(`SELECT * FROM start_links WHERE id=?`, [req.params.id]);
    if (!link || !link.order_json) return res.status(404).json({ error: "not_found" });
    await sendPdf(res, link);
  }));
  app.get("/public/start/:token/order.pdf", limiter, wrap(async (req, res) => {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(String(req.params.token || ""))) return res.status(404).json({ error: "not_found" });
    const link = await linkForToken(req.params.token);
    const state = SL.linkState(link);
    if (!link || !link.order_json || state === "missing" || state === "revoked" || state === "expired") return res.status(404).json({ error: "not_found", message: "This order link can't be used." });
    await sendPdf(res, link);
  }));

  // ITEM 5 · the dry-run list: orgs on a paid plan, or that came through a close or start
  // link, with no signed order. It reads; it writes and sends nothing.
  app.get("/admin/orders/unsigned", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
    const rows = await query(`
      SELECT o.id, o.name, o.plan, o.subscription_status, o.stripe_subscription_id IS NOT NULL AS has_subscription,
             EXISTS (SELECT 1 FROM close_links c WHERE c.org_id = o.id OR c.target_org_id = o.id) AS via_close_link,
             EXISTS (SELECT 1 FROM start_links s WHERE s.org_id = o.id) AS via_start_link,
             (SELECT u.email FROM users u WHERE u.org_id = o.id AND u.role = 'admin' AND u.deactivated_at IS NULL ORDER BY u.created_at LIMIT 1) AS admin_email,
             (SELECT u.name FROM users u WHERE u.org_id = o.id AND u.role = 'admin' AND u.deactivated_at IS NULL ORDER BY u.created_at LIMIT 1) AS admin_name,
             (SELECT json_build_object('id', s.id, 'number', s.order_number, 'status', s.status, 'sentAt', s.sent_at)
                FROM start_links s WHERE s.org_id = o.id AND s.order_json IS NOT NULL AND s.status IN ('open','signed') AND s.expires_at > NOW()
               ORDER BY s.created_at DESC LIMIT 1) AS open_order
        FROM orgs o
       WHERE ${require("../mail/mailPolicy").orgSendsSql("o")}
         AND (o.stripe_subscription_id IS NOT NULL OR o.subscription_status IN ('active','past_due')
              OR EXISTS (SELECT 1 FROM close_links c WHERE c.org_id = o.id OR c.target_org_id = o.id)
              OR EXISTS (SELECT 1 FROM start_links s WHERE s.org_id = o.id))
         AND NOT EXISTS (SELECT 1 FROM order_signatures g WHERE g.org_id = o.id)
       ORDER BY o.name`);
    res.json({ ok: true, dryRun: true, count: rows.length,
      sentence: "Organizations on a paid plan, or that came in through a close link, with no signed order. Nothing here is sent until you press Send on an order.",
      orgs: rows.map(r => ({ id: r.id, name: r.name, plan: r.plan, status: r.subscription_status, adminEmail: r.admin_email, adminName: r.admin_name,
        why: [r.has_subscription || ["active", "past_due"].includes(r.subscription_status) ? "on a paid plan" : null, r.via_close_link ? "came through a close link" : null,
          r.via_start_link ? "has a start link" : null].filter(Boolean).join(", "),
        openOrder: r.open_order || null })) });
  }));
}

module.exports = { routers, mount, page, sign, PLANT5, create, insertOrder, markReplaced, successorOf, linkForToken, checkoutPieces, confirmation, signatureOf, snapshotFor, ACTOR, PLANT };
