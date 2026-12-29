// server/give/portal.js — the donor portal: the session, the magic link, express giving, the dashboard, receipts and recurring self-service.
//
// SPLIT-3: moved VERBATIM from routes/give.js. Nothing in it changed.
//
// routes/give.js mounts it: each router below sits inside give.js's r0 or r1 at the
// place its routes held in the one file, so Express tries them in the same order.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") (scripts/lib/readSource.js).
const express = require("express");
const { storedCentsOr0 } = require("../money/cents");   // IMPORT-11: a stored amount, read exactly; none is 0
const NUMBERS = require("../../shared/numbers");   // NUMBERS-3: one core, many faces (the portal's numbers are the profile's)
const ItemRefs = require("../donors/itemRefs");   // THREAD-2: names in staff email are links
const { CAMPAIGN_GIFT_MATCH, PUBLIC_BAR_GRANTS, NOT_DELETED } = require("../money/campaignMatch");   // NUMBERS-1: which gifts count toward a campaign
const { newId, randomHex } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex

const routers = {
  r1: express.Router(),
};

const { lockKept } = require("../db/query");
function mount(ctx) {
const {
  brandEmailHeaderHtml, buildCardUpdateUrl, clearPortalCookie, crypto, displayNameCase, donateLimiter,
  DONOR_ACCOUNTS_ENABLED, donorFacingOrgName, donorMailDecision, donorSendOpts,
  ensureRecurringGiftProduct, escapeHtml, escHtmlWf, foldEmail, fromWithDisplayName, logRecurringChange,
  matchImpactUpdates, notifyUserOnce, orgSendingIdentity, orgTime, orgToday, orgTz, parseCrop,
  parsePortalCookies, PORTAL_COOKIE, portalCardTheme, portalLinkEmailLimiter, portalLinkIpLimiter,
  portalMutationLimiter, portalTimeline, publicAppUrl, query, ratesMod, RECOVERY_SECRET, resend,
  resolvePortalPagePublic, run, sendDonorLifecycleEmail, setPortalCookie, sha256hex, smartAmountsMod, stripe,
  toCents, toDollars, withAdvisoryLock, wrap,
} = ctx;

// One org lookup for every portal route: slug → org row + portal settings.
// Returns null for unknown slug OR a disabled portal (indistinguishable).
// FIX-20 Part 7: { membership: true } is the membership page's sign-in, which
// works whether or not the org's donor portal is on. It opens only the routes
// that pass it (request-link with a membership return path, verify of a
// membership link, give-default); every portal screen keeps the default.
async function portalOrgBySlug(slug, { membership = false } = {}) {
  if (!slug || typeof slug !== "string" || slug.length > 120) return null;
  const rows = await query(
    `SELECT o.*, ps.enabled AS portal_enabled, ps.display_name AS portal_display_name,
            COALESCE(ps.logo_url, ps.logo_data) AS portal_logo, COALESCE(ps.header_image_url, ps.header_image_data) AS portal_header_image,
            ps.primary_color, ps.accent_color, ps.footer_text AS portal_footer,
            ps.contact_email AS portal_contact, o.ein AS portal_ein,
            ps.powered_by, ps.min_recurring_cents, ps.network_listed,
            ps.background_tint, ps.button_color, ps.type_pairing, ps.card_style,
            ps.header_focal_x, ps.header_focal_y, ps.header_crop
     FROM orgs o ${membership ? "LEFT JOIN" : "JOIN"} portal_settings ps ON ps.org_id = o.id
     WHERE o.org_slug = ?${membership ? "" : " AND ps.enabled = true"}`, [slug]);
  return rows[0] || null;
}

// FIX-20 Part 7: where a membership sign-in link brings the member back to.
// Never an address from the request: the only answer is this org's own
// membership page, built here from the slug, or null.
function membershipReturnPath(slug, raw) {
  const own = `/give/${slug}?memberships`;
  return raw === own ? own : null;
}

function portalThemePayload(org) {
  const clean = (v, cap) => (typeof v === "string" ? v.slice(0, cap) : null);
  return {
    orgSlug: org.org_slug,
    displayName: clean(org.portal_display_name, 120) || displayNameCase(org.name),
    logo: org.portal_logo || org.logo_data || null,
    headerImage: org.portal_header_image || null,
    // BUILD-59 — normalized focal point (0..1, center default) honored by the
    // banner render via object-position. Clamped defensively.
    headerFocal: {
      x: Math.min(1, Math.max(0, Number(org.header_focal_x ?? 0.5) || 0.5)),
      y: Math.min(1, Math.max(0, Number(org.header_focal_y ?? 0.5) || 0.5)),
    },
    // BUILD-61 — non-destructive crop rect (or null → focal fallback).
    headerCrop: parseCrop(org.header_crop),
    ...portalCardTheme(org),
    footerText: clean(org.portal_footer, 500),
    contactEmail: clean(org.portal_contact, 200),
    einLine: require("../org/einLine").einLineOf(org.portal_ein),   // MONEY-4: orgs.ein, the one EIN
    poweredBy: org.powered_by === true,
    minRecurringCents: Number(org.min_recurring_cents) || 500,
    giveSlug: org.stripe_account_id ? org.org_slug : null, // R-6: reuse the existing public giving page
  };
}

async function portalAudit(orgId, donorId, email, action, req, meta) {
  await run(
    `INSERT INTO portal_audit_log (id,org_id,donor_id,email,action,ip,meta) VALUES (?,?,?,?,?,?,?)`,
    [newId("pal"), orgId, donorId || null, email || null, action,
     (req && req.ip) || null, meta ? JSON.stringify(meta) : null]
  ).catch(e => console.error("[portal] audit write failed:", e.message));
}

// The donor records a portal session may see: exact-email matches in THAT org
// only (P-6). Multiple records for one email all belong to the session.
async function portalDonorsFor(orgId, email) {
  return query(
    `SELECT * FROM donors WHERE org_id = ? AND LOWER(email) = ? AND deleted_at IS NULL ORDER BY created_at ASC`,
    [orgId, String(email).toLowerCase()]);
}

// ── Session middleware (P-4) ───────────────────────────────────────────────
// Cookie-only. A staff JWT in Authorization is IGNORED here, exactly as the
// portal cookie is ignored by requireAuth — proven by the differential sweep.
const requirePortalSession = portalSession();
// FIX-20 Part 7: the membership page reads its member through this one, so a
// member signed in from the membership page is known there with the portal off.
const requireMembershipSession = portalSession({ membership: true });
function portalSession(opts = {}) { return (req, res, next) => {
  (async () => {
    const raw = parsePortalCookies(req)[PORTAL_COOKIE];
    if (!raw || raw.length > 300) return res.status(401).json({ error: "portal_auth" });
    const rows = await query(
      `SELECT * FROM portal_sessions WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > NOW()`,
      [sha256hex(raw)]);
    if (!rows.length) return res.status(401).json({ error: "portal_auth" });
    const sess = rows[0];
    const org = await portalOrgBySlug(req.params.orgSlug, opts);
    if (!org) return res.status(401).json({ error: "portal_auth" });
    if (sess.org_id) {
      // Tenant pinning: an org-scoped session is scoped to ONE org — a valid
      // session used against another org's slug is a 401, never a data leak (S-2).
      if (org.id !== sess.org_id) return res.status(401).json({ error: "portal_auth" });
      req.portal = { session: sess, org, email: sess.email };
    } else if (sess.donor_account_id && DONOR_ACCOUNTS_ENABLED) {
      // BUILD-46: an account-wide session (org_id NULL) opens an org's portal
      // ONLY when (a) the account holds an ACTIVE link to that org and (b) the
      // org is network-listed (an opted-out org keeps its standalone portal —
      // reachable by magic link — but is invisible to dashboard sessions).
      // The link's via_email drives the same donor resolution the org-scoped
      // path uses, so the org portal behaves identically either way.
      const links = await query(
        `SELECT via_email FROM donor_account_links
         WHERE account_id = ? AND org_id = ? AND unlinked_at IS NULL LIMIT 1`,
        [sess.donor_account_id, org.id]);
      if (!links.length || org.network_listed !== true) return res.status(401).json({ error: "portal_auth" });
      req.portal = { session: sess, org, email: links[0].via_email, accountId: sess.donor_account_id };
    } else {
      return res.status(401).json({ error: "portal_auth" });
    }
    require("../db/orgScope").name(org.id);   // FIX-99
    run(`UPDATE portal_sessions SET last_seen_at = NOW() WHERE id = ?`, [sess.id]).catch(() => {});
    next();
  })().catch(next);
}; }

// ── Magic-link email ───────────────────────────────────────────────────────
async function sendPortalMagicLinkEmail(org, email, token, returnTo = null) {
  const theme = portalThemePayload(org);
  // FIX-20 Part 7: a membership sign-in lands back on the membership page it
  // was asked from (returnTo is only ever membershipReturnPath's answer). The
  // token rides the fragment either way, and the page POSTs it.
  const link = returnTo
    ? `${publicAppUrl()}${returnTo}#signin=${token}`
    : `${publicAppUrl()}/portal/${org.org_slug}/verify#token=${token}`; // fragment: never sent in Referer (S-4)
  const orgName = escHtmlWf(theme.displayName);
  const html = await brandEmailHeaderHtml(org.id) + `
    <div style="font-family:Georgia,'Times New Roman',serif;max-width:520px;margin:0 auto;padding:24px;color:#0f1a12;">
      <p>Here is your secure sign-in link for your ${returnTo ? "membership" : "giving history"} with ${orgName}:</p>
      <p style="text-align:center;margin:28px 0;">
        <a href="${link}" style="background:${theme.primary};color:${theme.primaryFg};text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:700;display:inline-block;">${returnTo ? "Back to membership" : "View my giving"}</a>
      </p>
      <p style="font-size:13px;color:#555;">This link works once and expires in 15 minutes. If you didn't request it, you can safely ignore this email.</p>
      ${theme.contactEmail ? `<p style="font-size:13px;color:#555;">Questions? Write to <a href="mailto:${escHtmlWf(theme.contactEmail)}">${escHtmlWf(theme.contactEmail)}</a>.</p>` : ""}
    </div>`;
  // BUILD-46 §1.1: magic-link sends ride the queued, failure-visible path
  // (retried on the tick, surfaced on /health) — no more console-only failure.
  // The stored html is final-rendered, so a retry resends it verbatim; a link
  // that expires before a retry lands is harmless (the donor re-requests).
  await sendDonorLifecycleEmail("magic_link", email, `Your sign-in link · ${theme.displayName}`, html, (await orgSendingIdentity(org.id)).from); // FIX-65: the org's sender (sign-in mail has no org gate, so no orgId)
}

// Donor-facing confirmation for every money mutation (R-8). Transactional —
// sent on the ORG's letterhead, no unsubscribe footer, suppression does not
// block it (a donor must always learn their schedule changed).
async function sendPortalMutationEmail(org, { id, email }, subject, bodyText) {
  if (!process.env.RESEND_API_KEY) return;
  const theme = portalThemePayload(org);
  const html = await brandEmailHeaderHtml(org.id) + `
    <div style="font-family:Georgia,'Times New Roman',serif;max-width:520px;margin:0 auto;padding:24px;color:#0f1a12;">
      <p>${escHtmlWf(bodyText)}</p>
      <p style="font-size:13px;color:#555;">You can review your giving anytime: <a href="${publicAppUrl()}/portal/${org.org_slug}">${escHtmlWf(theme.displayName)} donor portal</a>.</p>
      ${theme.contactEmail ? `<p style="font-size:13px;color:#555;">Questions? Write to <a href="mailto:${escHtmlWf(theme.contactEmail)}">${escHtmlWf(theme.contactEmail)}</a>.</p>` : ""}
    </div>`;
  try {
    // BUILD-88c C.1 — the org's own identity, resolved once.
    const ident = await orgSendingIdentity(org.id);
    const { error: sendErr } = await resend.emails.send({
      from: ident.from,
      ...(ident.replyTo ? { replyTo: ident.replyTo } : {}),
      to: email, subject: `${subject} · ${theme.displayName}`, html,
      _stewardOrgId: org.id, _stewardKind: "portal_change", _stewardDonorId: id,   // MAIL-1: the org's mail policy applies
    });
    if (sendErr) console.error("[portal] mutation email error:", sendErr.message);
  } catch (e) { console.error("[portal] mutation email failed:", e.message); }
}

// ── §6.3 drift wire — cancel/pause → the org hears about it in minutes ─────
async function portalDriftAlert(org, donor, sub, action, detail) {
  try {
    const officers = await query(
      `SELECT id, name, email FROM users WHERE org_id = ? AND id = ?`, [org.id, donor.assigned_to || ""]);
    let officer = officers[0];
    if (!officer) {
      const admins = await query(
        `SELECT id, name, email FROM users WHERE org_id = ? AND role = 'admin' ORDER BY created_at ASC LIMIT 1`, [org.id]);
      officer = admins[0];
    }
    if (!officer) return;
    const verb = action === "recurring_cancel" ? "canceled" : "paused";
    const amt = sub.amount != null ? `$${Number(sub.amount).toLocaleString()}/${sub.interval || "month"}` : "a recurring gift";
    // High-priority task due TODAY, donor-linked — the "needs you today" item.
    // ORG_TZ_SEAM_OK — "today" here MUST be the ORG's civil date, because
    // /dashboard/today filters tasks with orgToday(org). This used to be
    // localDateKey(new Date()) (the PROCESS zone, UTC in prod), so a cancel
    // between UTC midnight and the org's midnight — 20:00–00:00 EDT — stamped
    // the task with TOMORROW's org date and the officer's day view did not
    // show it on the evening it was created. That is precisely the save window
    // this wire exists to open. Guarded under TZ=UTC in tests/date-seam.js §7.
    await run(
      `INSERT INTO tasks (id,org_id,title,due,priority,type,donor_id,assigned_to,assigned_to_name,created_by,created_by_name)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [newId("t"), org.id,
       `${donor.name} ${verb} their ${amt} recurring gift: reach out today`,
       orgToday(await orgTz(org.id)), "high", "donor", donor.id, officer.id, officer.name || "",
       "system:portal-drift", "Donor portal"]);
    const subj = `${donor.name} ${verb} their recurring gift`;
    // THREAD-2: the person and the monthly gift are links, one button opens
    // her. The detail used to print " Not set " where an em dash had been
    // codemodded out; it is in brackets now.
    const L = await ItemRefs.links(), base = publicAppUrl();
    const person = { kind: "person", id: donor.id, name: donor.name, email: donor.email };
    const body = `<p><strong>${L.refLinkHtml(person, base)}</strong> just ${verb} their ${L.refLinkHtml({ kind: "plan", id: sub.id, donorId: donor.id }, base, { label: amt })} recurring gift from the donor portal${detail ? " (" + escHtmlWf(detail) + ")" : ""}.</p>
      <p>A cancellation the org learns about in minutes is a save opportunity. Suggested next step: a personal call or note today, thank them for their giving, ask nothing, and learn what changed.</p>
      ${L.refButtonHtml(person, base)}`;
    await notifyUserOnce({
      org, userId: officer.id, email: officer.email,
      eventKey: `portal:${action}:${sub.id}`, channel: "portal_drift",
      prefKind: "portfolio_gifts", subject: subj, bodyHtml: body,
    });
  } catch (e) { console.error("[portal] drift alert:", e.message); }
}
let app = routers.r1;

// ── Public: portal config (the login page's theme) ─────────────────────────
app.get("/portal/:orgSlug/config", wrap(async (req, res) => {
  const org = await portalOrgBySlug(req.params.orgSlug);
  if (!org) {
    // POLISH-4: a portal switched off still names the org and points to its
    // giving page (both already public on that page), never a bare refusal.
    const [o] = typeof req.params.orgSlug === "string" && req.params.orgSlug.length <= 120
      ? await query("SELECT name, org_slug FROM orgs WHERE org_slug = ?", [req.params.orgSlug]) : [];
    return res.status(404).json({ error: "portal_not_found", ...(o ? { orgName: o.name, give: `/give/${o.org_slug}` } : {}) });
  }
  // BUILD-54 §4 — the PUBLISHED page, resolved for public view. Null when the
  // org never published one (client renders the BUILD-45 fixed layout).
  // Public resolution carries ZERO donor data by construction: the mygiving
  // widget resolves to nothing (client shows a sign-in prompt) and the impact
  // widget resolves org-wide updates only.
  const page = await resolvePortalPagePublic(org);
  res.json({ theme: portalThemePayload(org), page });
}));

// ── P-1/P-2/P-3: request a magic link ──────────────────────────────────────
app.post("/portal/:orgSlug/request-link", portalLinkIpLimiter, portalLinkEmailLimiter, wrap(async (req, res) => {
  // FIX-20 Part 7: asked from the membership page, the link is a membership
  // link: it works with the portal off and brings the member back there.
  const returnTo = membershipReturnPath(req.params.orgSlug, req.body?.returnTo);
  const org = await portalOrgBySlug(req.params.orgSlug, { membership: !!returnTo });
  if (!org) return res.status(404).json({ error: "portal_not_found" });
  const email = String(req.body?.email || "").trim().toLowerCase();
  // P-2 — identical response AND timing for known and unknown emails: respond
  // first, do the lookup + send asynchronously.
  res.json({ received: true, message: "If we have this address on file, a sign-in link is on its way." });
  if (!email || email.length > 320 || !email.includes("@")) return;
  (async () => {
    const donors = await portalDonorsFor(org.id, email);
    await portalAudit(org.id, donors[0]?.id || null, email, "link_requested", req, { matched: donors.length > 0 });
    if (!donors.length) return;
    // Re-request invalidates any live prior link (P-1).
    await run(
      `UPDATE portal_magic_links SET superseded_at = NOW()
       WHERE org_id = ? AND email = ? AND used_at IS NULL AND superseded_at IS NULL
         AND purpose IN ('portal','membership')`, [org.id, email]);
    const token = crypto.randomBytes(32).toString("base64url"); // 256-bit CSPRNG
    await run(
      // GIVE-2 §4 — the purpose is stamped rather than defaulted, so the one
      // table's two kinds of link are explicit at both ends.
      `INSERT INTO portal_magic_links (id,org_id,email,token_hash,expires_at,requested_ip,purpose)
       VALUES (?,?,?,?, NOW() + INTERVAL '15 minutes', ?, ?)`,
      [newId("pml"), org.id, email, sha256hex(token), req.ip || null, returnTo ? "membership" : "portal"]);
    await sendPortalMagicLinkEmail(org, email, token, returnTo);
  })().catch(e => console.error("[portal] link request failed:", e.message));
}));


// ═══════════════════════════════════════════════════════════════════════════
//  GIVE-2 §4 · EXPRESS GIVING — A RETURNING DONOR GIVES IN ONE TAP
// ═══════════════════════════════════════════════════════════════════════════
//
// A donor who ticked "Remember me" has a payment method saved on THE ORG'S OWN
// Stripe account (the webhook wrote down which one). This is the path that lets
// them use it again without typing a card number, and the whole of its security
// model is: prove you still control the address the card was saved under.
//
//   1. POST /express/:orgSlug/request-link   an email, and the same answer for
//      every address whether or not Steward has it on file.
//   2. POST /express/:orgSlug/open           the link's token, consumed ONCE.
//      A POST and not a GET because consuming a single-use token is a change of
//      state, and every link in an email must survive GET and HEAD with zero
//      writes.
//   3. POST /express/:orgSlug/charge         the amount, against the saved
//      method, on the org's own account.
//
// WHY THE LINKS LIVE IN `portal_magic_links`. Expiry, single use and
// supersede-on-re-request are three things to get wrong and that table already
// gets them right. `purpose` keeps the two kinds apart at both ends: an express
// link can never open the portal and a portal link can never charge a card.
//
// WHAT STEWARD NEVER HAS. A card number, an expiry or a CVC, at any point in
// this flow. It holds Stripe's id for the customer and Stripe's id for the
// method, and the brand and last four digits so a person can recognise their
// own card. The charge is made by handing those ids back to Stripe.
//
// AND IT IS STILL ONE GIFT PATH. This route creates a PaymentIntent and nothing
// else. The gift is written by the same `/stripe/webhook` handler that writes
// every other online gift, from the same metadata, through `recordGift`. No
// second writer, and a redelivered event is still a no-op on the payment
// intent's id.

// A twenty-minute, signed, server-only claim that THIS browser just proved it
// controls the donor's email. Same HMAC construction as the recovery and
// reconnect tokens. It is deliberately not a cookie and not a session row: it
// buys exactly one thing (giving again to the org that saved the card) and it
// expires on its own, so there is nothing to revoke and nothing to leave behind.
const EXPRESS_SESSION_MINUTES = 20;
function signExpressSession(donorId, orgId) {
  const payload = Buffer.from(JSON.stringify({
    donorId, orgId, k: "express",
    exp: Math.floor(Date.now() / 1000) + EXPRESS_SESSION_MINUTES * 60,
  })).toString("base64url");
  const sig = crypto.createHmac("sha256", RECOVERY_SECRET).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}
function verifyExpressSession(token) {
  if (!token || typeof token !== "string" || !token.includes(".")) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = crypto.createHmac("sha256", RECOVERY_SECRET).update(payload).digest("base64url");
  const a = Buffer.from(sig), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const d = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (d.k !== "express" || !d.donorId || !d.orgId) return null;
    if (!Number.isFinite(d.exp) || d.exp * 1000 < Date.now()) return null;
    return d;
  } catch { return null; }
}

// The org, and the five rate columns the gross-up needs. One query, because a
// donation path is not a place to make two.
async function expressOrg(orgSlug) {
  const [org] = await query(
    `SELECT id, name, org_slug, plan, stripe_account_id, stripe_connected, cover_fees_enabled, cover_fees_start_checked,
            fee_rate_card_pct, fee_rate_card_flat_cents,
            fee_rate_ach_pct, fee_rate_ach_flat_cents, fee_rate_ach_cap_cents
       FROM orgs WHERE org_slug = ?`, [orgSlug]);
  if (!org || !org.stripe_connected || !org.stripe_account_id) return null;
  return org;
}

// A donor is eligible for express giving when they have a saved method on THIS
// org's account. Matched on exact email, the one way this codebase links a
// person, and never on a name.
async function expressDonorByEmail(orgId, email) {
  // `donors` carries ONE name column and a salutation; there is no `first_name`
  // and the first cut of this query asked for one, which 500'd the whole open.
  const [d] = await query(
    `SELECT id, name, salutation, email, stripe_customer_id, express_pm_id, express_pm_brand,
            express_pm_last4, last_gift_amount
       FROM donors
      WHERE org_id = ? AND LOWER(email) = LOWER(?) AND deleted_at IS NULL
        AND stripe_customer_id IS NOT NULL AND express_pm_id IS NOT NULL
      ORDER BY updated_at DESC LIMIT 1`, [orgId, email]);
  return d || null;
}

app.post("/express/:orgSlug/request-link", portalLinkIpLimiter, portalLinkEmailLimiter, wrap(async (req, res) => {
  const org = await expressOrg(req.params.orgSlug);
  if (!org) return res.status(404).json({ error: "not_found" });
  const email = String(req.body?.email || "").trim().toLowerCase();
  // IDENTICAL RESPONSE AND IDENTICAL TIMING for an address on file and one that
  // is not — the portal's own P-2 rule. "We have no card for you" is a fact
  // about somebody else's giving that this route is not entitled to disclose.
  res.json({ received: true,
    message: "If there is a saved card for this address, a one-tap giving link is on its way." });
  if (!email || email.length > 320 || !email.includes("@")) return;
  (async () => {
    const donor = await expressDonorByEmail(org.id, email);
    if (!donor) return;
    await run(
      `UPDATE portal_magic_links SET superseded_at = NOW()
        WHERE org_id = ? AND email = ? AND used_at IS NULL AND superseded_at IS NULL
          AND purpose = 'express'`, [org.id, email]);
    const token = crypto.randomBytes(32).toString("base64url");   // 256-bit CSPRNG
    await run(
      `INSERT INTO portal_magic_links (id,org_id,email,token_hash,expires_at,requested_ip,purpose)
       VALUES (?,?,?,?, NOW() + INTERVAL '15 minutes', ?, 'express')`,
      [newId("pml"), org.id, email, sha256hex(token), req.ip || null]);
    await sendExpressLinkEmail(org, donor, token);
  })().catch(e => console.error("[give] express link request failed:", e.message));
}));

// THE LINK GOES TO THE APP, not to the API. A provider or a mail client follows
// an https link with no bearer token and lands on a page; the page then calls
// the API. (INT-OAUTH learned this the hard way in the other direction.)
async function sendExpressLinkEmail(org, donor, token) {
  if (!process.env.RESEND_API_KEY) return false;
  const decision = await donorMailDecision("express_link", donor.email, org.id, { donorId: donor.id });
  if (!decision.send) { console.log(`[give] express link refused (${decision.reason})`); return false; }
  const orgName = await donorFacingOrgName(org.id, org.name);
  const url = `${publicAppUrl()}/give/${encodeURIComponent(org.org_slug)}?express=${encodeURIComponent(token)}`;
  const first = String(donor.name || "").trim().split(/\s+/)[0] || "there";
  const card = donor.express_pm_last4
    ? `${donor.express_pm_brand ? displayNameCase(donor.express_pm_brand) : "card"} ending ${donor.express_pm_last4}`
    : "the card you saved";
  const body = `Hello ${first},\n\nHere is your one-tap giving link for ${orgName}. It uses the ${card}, and it works once, for the next fifteen minutes.\n\n${url}\n\nIf you did not ask for this, nothing has happened and you can ignore it.`;
  try {
    // FIX-15 Part 3: this spread a Promise (donorSendOpts is async and takes
    // the org id, not an identity), so the message carried no From and no org
    // tag, and the provider refused every one while the result went unread.
    const out = await resend.emails.send({
      ...(await donorSendOpts(org.id, donor.email, "express_link")), _stewardDonorId: donor.id || null,
      to: donor.email,
      subject: `Your one-tap giving link for ${orgName}`,
      html: `${await brandEmailHeaderHtml(org.id)}<div style="font-family:Georgia,serif;font-size:16px;line-height:1.6;color:#0F1A12">
        <p>Hello ${escapeHtml(first)},</p>
        <p>Here is your one-tap giving link for ${escapeHtml(orgName)}. It uses the ${escapeHtml(card)}, and it works once, for the next fifteen minutes.</p>
        <p><a href="${escapeHtml(url)}" style="display:inline-block;background:#0D5C3A;color:#FFFFFF;padding:12px 20px;border-radius:6px;text-decoration:none">Give again</a></p>
        <p style="color:#5a6b5f;font-size:14px">If you did not ask for this, nothing has happened and you can ignore it.</p>
      </div>`,
      text: body,
    });
    if (out && out.error) { console.error("[give] express link refused:", out.error.message); return false; }
    return true;
  } catch (e) { console.error("[give] express link email failed:", e.message); return false; }
}

// A POST, because it CONSUMES the single-use link. The answer carries what the
// one-tap screen needs and nothing else: a first name, the card the donor will
// recognise, and their own amount ladder.
app.post("/express/:orgSlug/open", portalLinkIpLimiter, wrap(async (req, res) => {
  const org = await expressOrg(req.params.orgSlug);
  if (!org) return res.status(404).json({ error: "not_found" });
  const token = String(req.body?.token || "");
  if (!token || token.length > 300) return res.status(400).json({ error: "invalid_link" });
  const rows = await query(
    `UPDATE portal_magic_links SET used_at = NOW()
      WHERE token_hash = ? AND org_id = ? AND used_at IS NULL AND superseded_at IS NULL
        AND expires_at > NOW() AND purpose = 'express'
      RETURNING email`,
    [sha256hex(token), org.id]);
  if (!rows.length) {
    return res.status(400).json({ error: "invalid_link",
      message: "That link has expired or was already used. Ask for a fresh one." });
  }
  const donor = await expressDonorByEmail(org.id, rows[0].email);
  if (!donor) return res.status(400).json({ error: "no_saved_card", message: "There is no saved card for this address any more." });
  const S = await smartAmountsMod();
  const R = await ratesMod();
  const ladder = S.ladderFromLastGift(storedCentsOr0(donor.last_gift_amount));
  res.json({
    session: signExpressSession(donor.id, org.id),
    expiresInMinutes: EXPRESS_SESSION_MINUTES,
    firstName: String(donor.name || "").trim().split(/\s+/)[0] || "",
    orgName: await donorFacingOrgName(org.id, org.name),
    card: { brand: donor.express_pm_brand || null, last4: donor.express_pm_last4 || null },
    amountsCents: ladder ? ladder.amountsCents : S.ladderFromDistribution([]).amountsCents,
    amountsSentence: ladder ? ladder.sentence : "",
    defaultIndex: ladder ? ladder.defaultIndex : 0,
    coverFeesEnabled: org.cover_fees_enabled !== false,
    coverFeesStartChecked: org.cover_fees_start_checked === true,   // HOTFIX-FEE
    coverFeeRateSentence: R.rateSentence(R.orgRates(org).card),
    definition: "One tap uses the card you saved with this organization. Steward never sees your card number.",
  });
}));

app.post("/express/:orgSlug/charge", donateLimiter, wrap(async (req, res) => {
  if (!stripe) return res.status(503).json({ error: "Stripe not configured" });
  const org = await expressOrg(req.params.orgSlug);
  if (!org) return res.status(404).json({ error: "not_found" });
  const sess = verifyExpressSession(req.body?.session);
  if (!sess || sess.orgId !== org.id) {
    return res.status(401).json({ error: "expired", message: "That one-tap window has closed. Ask for a fresh link." });
  }
  const [donor] = await query(
    `SELECT id, name, email, stripe_customer_id, express_pm_id
       FROM donors WHERE id = ? AND org_id = ? AND deleted_at IS NULL`, [sess.donorId, org.id]);
  if (!donor || !donor.stripe_customer_id || !donor.express_pm_id) {
    return res.status(400).json({ error: "no_saved_card" });
  }
  const baseCents = toCents(req.body?.amount);
  if (baseCents === null || baseCents < 100) return res.status(400).json({ error: "Minimum donation is $1" });
  const R = await ratesMod();
  const feesCovered = req.body?.coverFees === true && org.cover_fees_enabled !== false;
  const amountCents = feesCovered ? R.grossUpCents(baseCents, R.orgRates(org).card) : baseCents;

  // A FUND THE REQUEST NAMES IS CHECKED AGAINST THIS ORG, and a donor who
  // designated nothing has designated nothing (`defaultFund: false` is the
  // webhook's own rule and it still applies).
  let fundId = req.body?.fundId ? String(req.body.fundId) : null;
  if (fundId) {
    const ok = await query("SELECT id FROM fin_funds WHERE id=? AND org_id=?", [fundId, org.id]);
    if (!ok.length) fundId = null;
  }
  const metadata = {
    donor_email: donor.email || "",
    donor_name: donor.name || "",
    fund_id: fundId || "",
    frequency: "once",
    campaign_id: "",
    giving_page_id: "",
    peer_fundraiser_id: "",
    org_id: org.id,
    cover_fees: feesCovered ? "true" : "",
    base_amount_cents: feesCovered ? String(baseCents) : "",
    event_level_id: "", event_qty: "", event_hold_id: "", event_member_price: "",
    event_guests: "", event_dietary: "", membership_level_id: "",
    show_name_to_fundraiser: "",
    utm_medium: "express",
    remember_me: "",
  };
  try {
    const pi = await stripe.paymentIntents.create({
      amount: amountCents,
      currency: "usd",
      customer: donor.stripe_customer_id,
      payment_method: donor.express_pm_id,
      // ON SESSION: the donor is sitting in front of the page. Stripe may still
      // ask their bank for a step-up, and the branch below hands that case back
      // to the ordinary form rather than pretending the gift went through.
      off_session: false,
      confirm: true,
      // A one-tap gift may not silently open a hosted page in a context that
      // cannot show one.
      automatic_payment_methods: { enabled: true, allow_redirects: "never" },
      receipt_email: donor.email || undefined,
      description: `Donation to ${await donorFacingOrgName(org.id, org.name)}`,   // POLISH-9
      metadata,
      statement_descriptor_suffix: undefined,
    }, { stripeAccount: org.stripe_account_id });

    if (pi.status === "succeeded" || pi.status === "processing") {
      // THE GIFT IS NOT WRITTEN HERE. `payment_intent.succeeded` on the
      // connected account writes it, through `recordGift`, from this metadata —
      // one gift path, and a redelivery is a no-op on the payment intent's id.
      return res.json({ ok: true, status: pi.status, amountCents,
        message: pi.status === "processing"
          ? "Thank you. Your gift is on its way; your bank takes a few days to settle it."
          : "Thank you." });
    }
    // requires_action / requires_payment_method — the saved card needs the
    // donor's bank to say yes, or has stopped working. Either way the ordinary
    // form is where that conversation happens.
    return res.status(409).json({ error: "needs_card", status: pi.status,
      message: "Your bank needs to confirm this one. Please give the usual way just this once." });
  } catch (e) {
    console.error("[give] express charge failed:", e.message);
    return res.status(400).json({ error: "charge_failed",
      message: "That card did not go through. Please give the usual way and it will save the new one." });
  }
}));

// ── S-4: token is POST-consumed, atomically single-use ─────────────────────
app.post("/portal/:orgSlug/verify", portalLinkIpLimiter, wrap(async (req, res) => {
  const org = await portalOrgBySlug(req.params.orgSlug, { membership: true });
  if (!org) return res.status(404).json({ error: "portal_not_found" });
  const token = String(req.body?.token || "");
  if (!token || token.length > 300) return res.status(400).json({ error: "invalid_link" });
  // Atomic consume: UPDATE … RETURNING wins exactly once even under a
  // parallel replay of the same link.
  const rows = await query(
    // GIVE-2 §4 — AND IT IS A PORTAL LINK. An express-giving link is in the
    // same table and must never open the portal: it was emailed to prove that
    // somebody controls an address well enough to charge a card they already
    // saved, which is not the same claim as "show me my giving history".
    `UPDATE portal_magic_links SET used_at = NOW()
     WHERE token_hash = ? AND org_id = ? AND used_at IS NULL AND superseded_at IS NULL AND expires_at > NOW()
       AND (purpose = 'membership' OR (purpose = 'portal' AND ?::boolean))
     RETURNING email`,
    // FIX-20 Part 7: a membership link (asked from the membership page) signs
    // in with the portal off; a portal link still needs the portal on.
    [sha256hex(token), org.id, org.portal_enabled === true]);
  if (!rows.length) return res.status(400).json({ error: "invalid_link", message: "That link has expired or was already used. Request a fresh one." });
  const email = rows[0].email;
  const sessToken = crypto.randomBytes(32).toString("base64url");
  const maxAgeSec = 30 * 24 * 3600;
  // BUILD-46: both auth paths mint the same session — a magic-link sign-in by
  // an email that belongs to a verified donor account (primary or verified
  // alias) carries the account id, so the one cookie also opens the dashboard.
  // Flag-gated; with accounts off this is exactly the BUILD-45 session.
  let sessAccountId = null;
  if (DONOR_ACCOUNTS_ENABLED) {
    const acct = await query(
      `SELECT id FROM donor_accounts WHERE email = ? AND email_verified_at IS NOT NULL
       UNION
       SELECT account_id AS id FROM donor_account_aliases WHERE email = ? AND verified_at IS NOT NULL
       LIMIT 1`, [email, email]);
    sessAccountId = acct[0]?.id || null;
  }
  await run(
    `INSERT INTO portal_sessions (id,org_id,email,token_hash,expires_at,ip,donor_account_id)
     VALUES (?,?,?,?, NOW() + INTERVAL '30 days', ?, ?)`,
    [newId("psn"), org.id, email, sha256hex(sessToken), req.ip || null, sessAccountId]);
  setPortalCookie(res, sessToken, maxAgeSec);
  const donors = await portalDonorsFor(org.id, email);
  await portalAudit(org.id, donors[0]?.id || null, email, "session_created", req);
  for (const d of donors) await portalTimeline(org.id, d.id, "Portal: donor signed in", "login");
  res.json({ ok: true });
}));

app.post("/portal/:orgSlug/logout", wrap(async (req, res) => {
  const raw = parsePortalCookies(req)[PORTAL_COOKIE];
  if (raw) await run(`UPDATE portal_sessions SET revoked_at = NOW() WHERE token_hash = ?`, [sha256hex(raw)]).catch(() => {});
  clearPortalCookie(res);
  res.json({ ok: true });
}));

app.get("/portal/:orgSlug/session", requirePortalSession, wrap(async (req, res) => {
  res.json({ email: req.portal.email });
}));

// BUILD-61 Part 4 — the returning-donor default, done SAFELY. This is
// requirePortalSession-authed: identity is already established (the donor is
// signed in to THEIR OWN portal for THIS org) and the arrangement returned is
// their own. The anonymous /give page never calls a donor-varying endpoint, so
// a public give page is byte-identical whether or not the email behind it has
// ever given (pinned in tests/org-blindness.test.js). Returns the donor's
// current recurring arrangement (frequency + intended base amount) or null.
app.get("/portal/:orgSlug/give-default", requireMembershipSession, wrap(async (req, res) => {
  const { org, email } = req.portal;
  const donors = await portalDonorsFor(org.id, email);
  // PARITY-1 E: the give form says who is signed in. The donor's OWN first
  // name, read through their own session, or their email when no record has a
  // name. Nothing here is anybody else's.
  const firstName = donors.length ? String(donors[0].first_name || String(donors[0].name || "").split(" ")[0] || "").trim() : "";
  const signedInAs = firstName || email;
  if (!donors.length) return res.json({ arrangement: null, signedInAs, membership: null, prefill: { firstName: "", lastName: "", email } });
  // PARITY-2 Part 1: the membership page asks who is here so a member sees
  // their own level and expiry on its card, and Join or Renew needs no typing.
  // Every value is this session's own: the email it signed in with, and the
  // record(s) that email already is in this org.
  const d0 = donors[0];
  const nameParts = String(d0.name || "").trim().split(/\s+/);
  const prefill = { firstName: nameParts[0] || "", lastName: nameParts.slice(1).join(" "), email };
  const [mem] = await query(
    `SELECT m.level_id, m.status, m.expires_on, l.name AS level_name, l.term, l.active,
            EXISTS (SELECT 1 FROM recurring_subscriptions rs WHERE rs.org_id=m.org_id AND rs.donor_id=m.donor_id
                     AND rs.membership_level_id=m.level_id AND rs.status IN ('active','recovered','past_due','recovering')) AS auto_renew
       FROM memberships m JOIN membership_levels l ON l.id=m.level_id AND l.org_id=m.org_id
      WHERE m.org_id = ? AND m.donor_id = ANY(?) AND m.status IN ('active','grace')
      ORDER BY m.starts_on DESC LIMIT 1`, [org.id, donors.map(d => d.id)]);
  const membership = mem ? { levelId: mem.level_id, levelName: mem.level_name, status: mem.status,
                             expiresOn: mem.expires_on || null, term: mem.term, autoRenew: mem.auto_renew === true,
                             forSale: mem.active !== false } : null;
  const rows = await query(
    `SELECT amount, cover_fee_amount, interval FROM recurring_subscriptions
     WHERE org_id = ? AND donor_id = ANY(?) AND status IN ('active','recovered','past_due','recovering')
     ORDER BY updated_at DESC NULLS LAST, created_at DESC LIMIT 1`,
    [org.id, donors.map(d => d.id)]);
  if (!rows.length) return res.json({ arrangement: null, signedInAs, membership, prefill });
  const s = rows[0];
  // BUILD-73 Part 2 — was Math.max(1, Math.round(amount - cover_fee_amount)).
  // This figure is shown to the DONOR as what they currently give, and it seeds
  // the change-my-amount form, so rounding it told a $33.33/mo donor they give
  // $33 and would then have changed their subscription to exactly that. Cents
  // are kept; the floor stays $1.00, expressed in cents.
  const baseCentsNow = Math.max(100, (storedCentsOr0(s.amount)) - (storedCentsOr0(s.cover_fee_amount)));
  res.json({ signedInAs, membership, prefill, arrangement: { frequency: s.interval === "year" ? "annual" : "monthly", amount: toDollars(baseCentsNow) } });
}));

// ── §3 — the dashboard: every figure from the SAME gifts ledger the CRM
//    reports read (org-scoped, live SUMs; no parallel computation) ──────────
app.get("/portal/:orgSlug/me", requirePortalSession, wrap(async (req, res) => {
  const { org, email } = req.portal;
  const donors = await portalDonorsFor(org.id, email);
  if (!donors.length) return res.json({ email, theme: portalThemePayload(org), empty: true });
  const donorIds = donors.map(d => d.id);

  // BUILD-54 §1 — impact matching, the account nudge, and the audit write
  // ride the same parallel batch as the data reads (they only need donorIds/
  // email, all known here). This endpoint is the donor's first paint.
  // ORG_TZ_SEAM_OK — the portal's lookback windows are civil dates in the
  // ORG's calendar, not the Postgres session zone.
  const _portalToday = orgToday(await orgTz(org.id));
  const [totals, , gifts, receipts, recurring, pledges, household, impact, accountNudge, , campaignSpotlights, thankYouRows] = await Promise.all([
    // NUMBERS-3: one core, many faces (shared/numbers/donorTotals.js). Every
    // figure here is the one the profile shows: money is hard credit only,
    // Lifetime carries an imported total, the first gift counts the old
    // system's, and This year is the org's fiscal year to today.
    (async () => NUMBERS.donorTotals.donorTotals(query, { ...(await orgTz(org.id)), id: org.id }, donorIds, { byYear: true }))(),
    null,
    query(
      `SELECT g.id, g.date, g.amount, g.type, COALESCE(c.donor_facing_name, c.name, g.campaign) AS campaign,
              ${require("../shared/publicFacts").DONOR_FUND_NAME("f")} AS fund, g.stripe_payment_id IS NOT NULL AS online,   -- FIX-82 item 3
              g.recurring_subscription_id IS NOT NULL AS recurring,
              r.id AS receipt_id, r.receipt_number
       FROM gifts g
       LEFT JOIN campaigns c ON c.id = g.campaign_id AND c.org_id = g.org_id
       LEFT JOIN fin_funds f ON f.id = g.fund_id AND f.org_id = g.org_id
       LEFT JOIN receipts r ON r.gift_id = g.id AND r.org_id = g.org_id AND r.voided_at IS NULL AND r.type = 'gift'
       WHERE g.org_id = ? AND g.donor_id = ANY(?) AND ${NUMBERS.money.MONEY("g")}
       ORDER BY g.date DESC NULLS LAST, g.created_at DESC NULLS LAST, g.id DESC LIMIT 500`,
      [org.id, donorIds]),
    query(
      `SELECT id, type, receipt_number, amount, tax_year, created_at, gift_id
       FROM receipts WHERE org_id = ? AND donor_id = ANY(?) AND voided_at IS NULL AND ${require("../receipts/statementOut").DONOR_MAY_SEE("receipts")}
       ORDER BY created_at DESC LIMIT 100`,
      [org.id, donorIds]),
    query(
      `SELECT id, donor_id, amount, interval, status, failure_count, paused_at, resume_at,
              canceled_at, stripe_subscription_id, created_at
       FROM recurring_subscriptions WHERE org_id = ? AND donor_id = ANY(?) AND status NOT IN ('incomplete','incomplete_expired') ORDER BY created_at DESC`,
      [org.id, donorIds]),
    query(
      `SELECT p.id, p.amount, p.due_date, p.status, p.notes,
              COALESCE(pp.paid,0) AS paid_amount, GREATEST(p.amount - COALESCE(pp.paid,0), 0) AS balance
       FROM pledges p
       LEFT JOIN (SELECT pledge_id, SUM(amount) AS paid FROM gifts WHERE org_id = ? AND pledge_id IS NOT NULL AND ${NUMBERS.money.MONEY("gifts")} GROUP BY pledge_id) pp
         ON pp.pledge_id = p.id
       WHERE p.org_id = ? AND p.donor_id = ANY(?) ORDER BY p.due_date ASC`,
      [org.id, org.id, donorIds]),
    (async () => {
      // P-6 — household/soft-credit renders in a SEPARATE labeled section:
      // the family's combined giving, never mixed into the donor's own totals.
      const hhIds = [...new Set(donors.map(d => d.household_id).filter(Boolean))];
      if (!hhIds.length) return null;
      const [hh] = await query(`SELECT id, name FROM households WHERE id = ? AND org_id = ?`, [hhIds[0], org.id]);
      if (!hh) return null;
      const [sum] = await query(
        `SELECT COALESCE(SUM(g.amount),0) AS combined
         FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
         WHERE g.org_id = ? AND d.household_id = ? AND ${NUMBERS.money.LIVE("d")} AND ${NUMBERS.money.MONEY("g")}`,
        [org.id, hh.id]);
      return { name: hh.name, combined: parseFloat(sum.combined) || 0 };
    })(),
    matchImpactUpdates(org.id, donorIds),
    // BUILD-46 §1.3 — the migration nudge, never a wall: a magic-link donor is
    // PROMPTED to create an account/password; ignoring it forever is fine.
    // null when the flag is off (prod default) so BUILD-45 clients see nothing,
    // AND null when the org hasn't opted into donor-dashboard listing
    // (network_listed) — an unlisted org's portal stays entirely its own page,
    // with no mention of a cross-org account. `email` is the donor's own
    // verified session address, returned so the signup link can carry it.
    DONOR_ACCOUNTS_ENABLED && org.network_listed === true ? (async () => {
      const em = foldEmail(email);
      const acct = await query(
        `SELECT id, password_hash FROM donor_accounts WHERE email = ? AND email_verified_at IS NOT NULL
         UNION SELECT a.id, a.password_hash FROM donor_accounts a JOIN donor_account_aliases al ON al.account_id = a.id
         WHERE al.email = ? AND al.verified_at IS NOT NULL LIMIT 1`, [em, em]);
      return { exists: acct.length > 0, hasPassword: !!acct[0]?.password_hash, email };
    })() : Promise.resolve(null),
    portalAudit(org.id, donorIds[0], email, "dashboard_viewed", req),
    // BUILD-54 §2 — campaign spotlights: campaigns THIS donor gave to (same
    // 24-month window + campaign_id-OR-name attribution rule as the impact
    // matcher — extended, not forked) that carry ORG-AUTHORED donor-facing
    // content. A campaign with no content never appears here (never
    // fabricate); goal figures are computed ONLY when the org opted that
    // campaign's thermometer public, and are goal/raised only — never donor
    // counts, never other donors' gifts.
    query(
      `SELECT c.id, COALESCE(c.donor_facing_name, c.name) AS name, c.donor_description, c.donor_story,
              c.hero_image_url, c.hero_crop, c.hero_focal_x, c.hero_focal_y, c.goal_progress_public, c.goal_amount,
              CASE WHEN c.goal_progress_public THEN
                COALESCE((SELECT SUM(g2.amount) FROM gifts g2
                          WHERE g2.org_id = c.org_id AND ${CAMPAIGN_GIFT_MATCH("g2", "c")}), 0)
              + ${PUBLIC_BAR_GRANTS("c")}
              END AS raised
       FROM campaigns c
       WHERE c.org_id = ?
         AND (c.donor_description IS NOT NULL OR c.donor_story IS NOT NULL OR c.hero_image_url IS NOT NULL)
         AND EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = c.org_id AND g.donor_id = ANY(?)
                     AND (g.campaign_id = c.id OR g.campaign = c.name) AND ${require("../../shared/numbers/money").GIFT("g")}
                     AND g.date >= ?)
       ORDER BY c.created_at DESC LIMIT 6`,
      [org.id, donorIds, orgTime.addDays(_portalToday, -730)]),   // ORG_TZ_SEAM_OK
    // §2 thank-you state — the donor's most recent campaign-attributed gift
    // in the last 30 days, shown ONLY when the campaign carries org-authored
    // copy (no content → the gift shows the campaign name and nothing more).
    query(
      `SELECT g.amount, g.date, COALESCE(c.donor_facing_name, c.name) AS campaign_name, c.donor_description
       FROM gifts g JOIN campaigns c ON c.org_id = g.org_id AND (g.campaign_id = c.id OR g.campaign = c.name)
       WHERE g.org_id = ? AND g.donor_id = ANY(?) AND c.donor_description IS NOT NULL AND ${require("../../shared/numbers/money").GIFT("g")}
         AND g.date >= ?
       ORDER BY g.date DESC NULLS LAST, g.id DESC LIMIT 1`,
      [org.id, donorIds, orgTime.addDays(_portalToday, -30)]),    // ORG_TZ_SEAM_OK
  ]);

  // Stripe display details (card last-4, next charge) — display-only, and the
  // dashboard degrades gracefully when Stripe is unreachable. One live Stripe
  // API call per active-ish subscription — in PARALLEL (BUILD-54 §1: these
  // were serial, ~300ms each on the donor's first paint).
  const recurringOut = await Promise.all(recurring.map(async (s) => {
    let last4 = null, nextCharge = null;
    if (stripe && org.stripe_account_id && ["active", "past_due", "recovering", "recovered", "paused"].includes(s.status)) {
      try {
        const sub = await stripe.subscriptions.retrieve(s.stripe_subscription_id,
          { expand: ["default_payment_method"] }, { stripeAccount: org.stripe_account_id });
        last4 = sub.default_payment_method?.card?.last4 || null;
        // FIX-89 item 3: the org's day, as the confirmation and the plan list say it, wherever this API version keeps it.
        const ends = require("../billing/stripeDates").periodEndOf(sub);
        if (ends && !["canceled", "paused"].includes(s.status)) nextCharge = orgTime.orgDayOf(ends, org);
      } catch { /* display-only — omit */ }
    }
    return {
      id: s.id, amount: parseFloat(s.amount) || 0, interval: s.interval || "month",
      status: s.status, pausedAt: s.paused_at, resumeAt: s.resume_at, resumeOn: orgTime.orgDayOf(s.resume_at, org), canceledAt: s.canceled_at,
      cardLast4: last4, nextChargeDate: nextCharge,
      paymentHistory: gifts.filter(g => g.online).slice(0, 12)
        .map(g => ({ date: g.date, amount: parseFloat(g.amount) || 0 })),
    };
  }));

  const byYear = totals.byYear;
  res.json({
    email,
    theme: portalThemePayload(org),
    donorName: displayNameCase(donors[0].name),
    giving: {
      ytd: totals.thisYear,
      byYear,
      lifetime: totals.lifetime,
      giftCount: totals.gifts,
      firstGiftDate: totals.first,
      largestGift: totals.largest,
    },
    gifts: gifts.map(g => ({
      id: g.id, date: g.date, amount: parseFloat(g.amount) || 0, type: g.type,
      campaign: g.campaign || null, fund: g.fund || null, online: g.online === true,
      recurring: g.recurring === true, // BUILD-64 Part 4 — mark recurring gifts in the history
      receiptId: g.receipt_id || null, receiptNumber: g.receipt_number || null,
    })),
    receipts: receipts.map(r => ({
      id: r.id, type: r.type, number: r.receipt_number, amount: parseFloat(r.amount) || 0,
      taxYear: r.tax_year, date: r.created_at,
    })),
    recurring: recurringOut,
    pledges: pledges.map(p => ({
      id: p.id, amount: parseFloat(p.amount) || 0, dueDate: p.due_date, status: p.status,
      paid: parseFloat(p.paid_amount) || 0, balance: parseFloat(p.balance) || 0,
    })),
    household,
    impact,
    // §2 — org-authored campaign content only; empty array when none.
    campaigns: campaignSpotlights.map(c => ({
      id: c.id, name: c.name,
      description: c.donor_description || null,
      story: Array.isArray(c.donor_story) ? c.donor_story : null,
      heroImage: c.hero_image_url || null,
      heroCrop: parseCrop(c.hero_crop),
      heroFocal: { x: Math.min(1, Math.max(0, Number(c.hero_focal_x ?? 0.5) || 0.5)), y: Math.min(1, Math.max(0, Number(c.hero_focal_y ?? 0.5) || 0.5)) },
      // Goal figures ONLY when the org opted this campaign public — and only
      // goal/raised/percent, never donor counts.
      goal: c.goal_progress_public === true ? {
        amount: parseFloat(c.goal_amount) || 0,
        raised: parseFloat(c.raised) || 0,
        percent: (parseFloat(c.goal_amount) || 0) > 0
          ? Math.min(100, Math.round(((parseFloat(c.raised) || 0) / parseFloat(c.goal_amount)) * 100)) : null,
      } : null,
    })),
    thankYou: thankYouRows.length ? {
      amount: parseFloat(thankYouRows[0].amount) || 0,
      date: thankYouRows[0].date,
      campaignName: thankYouRows[0].campaign_name,
      description: thankYouRows[0].donor_description,
    } : null,
    account: accountNudge,
  });
}));

// Engagement signal: viewed an impact update — timeline only, never an alert.
app.post("/portal/:orgSlug/impact/:updateId/viewed", requirePortalSession, wrap(async (req, res) => {
  const { org, email } = req.portal;
  const [u] = await query(`SELECT id, title FROM impact_updates WHERE id = ? AND org_id = ?`, [req.params.updateId, org.id]);
  if (!u) return res.status(404).json({ error: "not_found" });
  const donors = await portalDonorsFor(org.id, email);
  for (const d of donors) await portalTimeline(org.id, d.id, `Portal: viewed impact update · ${u.title}`, "impact_view");
  res.json({ ok: true });
}));

// ── S-9 — receipts stream the EXISTING stored PDF, session-scoped ──────────
app.get("/portal/:orgSlug/receipts/:id/pdf", requirePortalSession, wrap(async (req, res) => {
  const { org, email } = req.portal;
  const donors = await portalDonorsFor(org.id, email);
  const donorIds = donors.map(d => d.id);
  const [r] = await query(
    `SELECT * FROM receipts WHERE id = ? AND org_id = ? AND donor_id = ANY(?) AND voided_at IS NULL AND ${require("../receipts/statementOut").DONOR_MAY_SEE("receipts")}`,
    [req.params.id, org.id, donorIds.length ? donorIds : [""]]);
  if (!r || !r.pdf_data) return res.status(404).json({ error: "not_found" });
  await portalAudit(org.id, r.donor_id, email, "receipt_downloaded", req, { receiptId: r.id });
  const buf = Buffer.from(r.pdf_data, "base64");
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="receipt-${r.receipt_number || r.id}.pdf"`);
  res.send(buf);
}));

// ── §4 — recurring self-service. Every mutation is a D-series money path:
//    Stripe-FIRST (if Stripe fails the mutation fails — Steward must never
//    claim a schedule changed while Stripe keeps charging), serialized per
//    subscription (R-7), audit-logged, confirmed by email, mirrored into the
//    CRM timeline, drift-wired to the org (§6.3). ─────────────────────────
async function portalOwnedSub(req) {
  const { org, email } = req.portal;
  const donors = await portalDonorsFor(org.id, email);
  const donorIds = donors.map(d => d.id);
  if (!donorIds.length) return { error: 404 };
  const [sub] = await query(
    `SELECT * FROM recurring_subscriptions WHERE id = ? AND org_id = ? AND donor_id = ANY(?) AND status NOT IN ('incomplete','incomplete_expired')`,
    [req.params.subId, org.id, donorIds]);
  if (!sub) return { error: 404 }; // foreign/unknown → indistinguishable 404 (S-2)
  const donor = donors.find(d => d.id === sub.donor_id) || donors[0];
  return { sub, donor };
}

// R-2 — pause (optional auto-resume date). Stripe pause_collection produces
// zero charges while paused; dunning already excludes non-past_due statuses.
app.post("/portal/:orgSlug/recurring/:subId/pause", portalMutationLimiter, requirePortalSession, wrap(async (req, res) => {
  const { org, email } = req.portal;
  const found = await portalOwnedSub(req);
  if (found.error) return res.status(404).json({ error: "not_found" });
  const { sub, donor } = found;
  let resumeAt = null;
  if (req.body?.resumeDate) {
    const d = orgTime.chosenDayInstant(req.body.resumeDate, org);
    if (!d || isNaN(d) || d <= new Date() || d > new Date(Date.now() + 366 * 86400e3)) {
      return res.status(400).json({ error: "bad_resume_date", message: "Resume date must be in the next 12 months." });
    }
    resumeAt = d;
  }
  const resumeOn = resumeAt ? orgTime.orgDayOf(resumeAt, org) : null;
  await withAdvisoryLock(`portal-sub:${sub.id}`, async () => {
    const [cur] = await query(`SELECT status FROM recurring_subscriptions WHERE id = ?`, [sub.id]);
    if (!cur || !["active", "recovered", "past_due", "recovering"].includes(cur.status)) {
      return res.status(409).json({ error: "not_pausable", message: "This gift can't be paused in its current state." });
    }
    if (!stripe || !org.stripe_account_id) return res.status(503).json({ error: "stripe_unavailable" });
    await lockKept();   // FIX-197
    await stripe.subscriptions.update(sub.stripe_subscription_id, {
      pause_collection: { behavior: "void", ...(resumeAt ? { resumes_at: Math.floor(resumeAt.getTime() / 1000) } : {}) },
    }, { stripeAccount: org.stripe_account_id });
    await run(
      `UPDATE recurring_subscriptions SET status='paused', paused_at=NOW(), resume_at=?, next_dunning_at=NULL, updated_at=NOW() WHERE id=?`,
      [resumeAt, sub.id]);
    await portalAudit(org.id, donor.id, email, "recurring_pause", req, { subId: sub.id, resumeAt });
    await logRecurringChange(org.id, sub.id, donor.id, "paused",
      { oldAmount: parseFloat(sub.amount) || null, interval: sub.interval, actor: "donor" });
    await portalTimeline(org.id, donor.id, `Portal: paused their $${Number(sub.amount).toLocaleString()}/${sub.interval || "month"} recurring gift${resumeAt ? ` until ${resumeOn}` : ""}`, "recurring_pause");
    portalDriftAlert(org, donor, sub, "recurring_pause", resumeAt ? `auto-resumes ${resumeOn}` : "no resume date set").catch(() => {});
    sendPortalMutationEmail(org, { id: donor.id, email }, "Your recurring gift is paused",
      `Your $${Number(sub.amount).toLocaleString()}/${sub.interval || "month"} recurring gift is paused${resumeAt ? ` and will resume automatically on ${resumeOn}` : ""}. No charges will occur while paused.`).catch(() => {});
    res.json({ ok: true, status: "paused", resumeAt });
  });
}));

// R-3 — resume (explicit; Stripe-side auto-resume also lands here via webhook).
app.post("/portal/:orgSlug/recurring/:subId/resume", portalMutationLimiter, requirePortalSession, wrap(async (req, res) => {
  const { org, email } = req.portal;
  const found = await portalOwnedSub(req);
  if (found.error) return res.status(404).json({ error: "not_found" });
  const { sub, donor } = found;
  await withAdvisoryLock(`portal-sub:${sub.id}`, async () => {
    const [cur] = await query(`SELECT status FROM recurring_subscriptions WHERE id = ?`, [sub.id]);
    if (!cur || cur.status !== "paused") return res.status(409).json({ error: "not_paused" });
    if (!stripe || !org.stripe_account_id) return res.status(503).json({ error: "stripe_unavailable" });
    await lockKept();   // FIX-197
    await stripe.subscriptions.update(sub.stripe_subscription_id, { pause_collection: "" }, { stripeAccount: org.stripe_account_id });
    await run(`UPDATE recurring_subscriptions SET status='active', paused_at=NULL, resume_at=NULL, updated_at=NOW() WHERE id=?`, [sub.id]);
    await portalAudit(org.id, donor.id, email, "recurring_resume", req, { subId: sub.id });
    await logRecurringChange(org.id, sub.id, donor.id, "resumed",
      { newAmount: parseFloat(sub.amount) || null, interval: sub.interval, actor: "donor" });
    await portalTimeline(org.id, donor.id, `Portal: resumed their $${Number(sub.amount).toLocaleString()}/${sub.interval || "month"} recurring gift`, "recurring_resume");
    sendPortalMutationEmail(org, { id: donor.id, email }, "Your recurring gift has resumed",
      `Your $${Number(sub.amount).toLocaleString()}/${sub.interval || "month"} recurring gift is active again. Thank you for your continued support.`).catch(() => {});
    res.json({ ok: true, status: "active" });
  });
}));

// R-1 — change amount. Server re-prices authoritatively: integer minor units
// end-to-end, floored at the org's configured minimum; effective next charge
// (proration_behavior none — no proration in v1).
app.post("/portal/:orgSlug/recurring/:subId/amount", portalMutationLimiter, requirePortalSession, wrap(async (req, res) => {
  const { org, email } = req.portal;
  const found = await portalOwnedSub(req);
  if (found.error) return res.status(404).json({ error: "not_found" });
  const { sub, donor } = found;
  const cents = Number(req.body?.amountCents);
  const minCents = Number(org.min_recurring_cents) || 500;
  if (!Number.isInteger(cents) || cents < minCents || cents > 10000000) {
    return res.status(400).json({ error: "bad_amount", message: `Amount must be at least $${(minCents / 100).toFixed(2)}.` });
  }
  await withAdvisoryLock(`portal-sub:${sub.id}`, async () => {
    const [cur] = await query(`SELECT status, amount FROM recurring_subscriptions WHERE id = ?`, [sub.id]);
    if (!cur || !["active", "recovered", "paused"].includes(cur.status)) {
      return res.status(409).json({ error: "not_editable", message: "This gift can't be changed in its current state." });
    }
    if (!stripe || !org.stripe_account_id) return res.status(503).json({ error: "stripe_unavailable" });
    const stripeSub = await stripe.subscriptions.retrieve(sub.stripe_subscription_id, {}, { stripeAccount: org.stripe_account_id });
    const item = stripeSub.items?.data?.[0];
    if (!item) return res.status(409).json({ error: "not_editable" });
    // BUILD-57 §2a (real-Stripe finding): subscription updates take price_data
    // with an existing PRODUCT id — product_data is Checkout-only sugar and
    // real Stripe rejects it (the local mock accepted anything, so this
    // donor-facing reprice had never actually worked against real Stripe).
    const productId = await ensureRecurringGiftProduct(org.stripe_account_id, await donorFacingOrgName(org.id, org.name));   // POLISH-9
    await lockKept();   // FIX-197
    await stripe.subscriptions.update(sub.stripe_subscription_id, {
      items: [{ id: item.id, price_data: {
        currency: item.price?.currency || "usd",
        product: productId,
        recurring: { interval: (sub.interval === "year" ? "year" : "month") },
        unit_amount: cents,
      } }],
      proration_behavior: "none",
    }, { stripeAccount: org.stripe_account_id });
    const oldAmt = parseFloat(cur.amount) || 0;
    const newAmt = cents / 100;
    await run(`UPDATE recurring_subscriptions SET amount=?, updated_at=NOW() WHERE id=?`, [newAmt, sub.id]);
    await portalAudit(org.id, donor.id, email, "recurring_amount", req, { subId: sub.id, from: oldAmt, to: newAmt });
    if (Math.abs(newAmt - oldAmt) >= 0.005) {
      await logRecurringChange(org.id, sub.id, donor.id, newAmt > oldAmt ? "amount_up" : "amount_down",
        { oldAmount: oldAmt, newAmount: newAmt, interval: sub.interval, actor: "donor" });
    }
    await portalTimeline(org.id, donor.id, `Portal: changed their recurring gift from $${oldAmt.toLocaleString()} to $${newAmt.toLocaleString()}/${sub.interval || "month"}`, "recurring_amount");
    sendPortalMutationEmail(org, { id: donor.id, email }, "Your recurring gift amount changed",
      `Your recurring gift is now $${newAmt.toLocaleString()}/${sub.interval || "month"} (was $${oldAmt.toLocaleString()}). The new amount takes effect on your next scheduled charge.`).catch(() => {});
    res.json({ ok: true, amount: newAmt });
  });
}));

// R-4 — cancel. One optional, skippable reason; NO retention dark patterns.
// The org hears about it in minutes (§6.3) — that is the retention mechanism.
app.post("/portal/:orgSlug/recurring/:subId/cancel", portalMutationLimiter, requirePortalSession, wrap(async (req, res) => {
  const { org, email } = req.portal;
  const found = await portalOwnedSub(req);
  if (found.error) return res.status(404).json({ error: "not_found" });
  const { sub, donor } = found;
  const reason = String(req.body?.reason || "").trim().slice(0, 500) || null;
  await withAdvisoryLock(`portal-sub:${sub.id}`, async () => {
    const [cur] = await query(`SELECT status FROM recurring_subscriptions WHERE id = ?`, [sub.id]);
    if (!cur || cur.status === "canceled") return res.status(409).json({ error: "already_canceled" });
    if (!stripe || !org.stripe_account_id) return res.status(503).json({ error: "stripe_unavailable" });
    await lockKept();   // FIX-197
    await stripe.subscriptions.update(sub.stripe_subscription_id, { cancel_at_period_end: true }, { stripeAccount: org.stripe_account_id });
    await run(
      `UPDATE recurring_subscriptions SET status='canceled', canceled_at=NOW(), next_dunning_at=NULL, updated_at=NOW() WHERE id=?`,
      [sub.id]);
    await run(`UPDATE donors SET stripe_subscription_status='canceled', updated_at=NOW() WHERE id=? AND org_id=?`, [donor.id, org.id]).catch(() => {});
    await portalAudit(org.id, donor.id, email, "recurring_cancel", req, { subId: sub.id, reason });
    await logRecurringChange(org.id, sub.id, donor.id, "canceled_voluntary",
      { oldAmount: parseFloat(sub.amount) || null, interval: sub.interval, actor: "donor" });
    await portalTimeline(org.id, donor.id, `Portal: canceled their $${Number(sub.amount).toLocaleString()}/${sub.interval || "month"} recurring gift${reason ? ` reason: ${reason}` : ""}`, "recurring_cancel");
    portalDriftAlert(org, donor, sub, "recurring_cancel", reason).catch(() => {});
    sendPortalMutationEmail(org, { id: donor.id, email }, "Your recurring gift is canceled",
      `Your $${Number(sub.amount).toLocaleString()}/${sub.interval || "month"} recurring gift is canceled. You won't be charged again. Thank you for everything you've given.`).catch(() => {});
    res.json({ ok: true, status: "canceled" });
  });
}));

// R-5 — update payment method: the EXISTING setup-mode Checkout flow (card
// data never touches Steward). Returns the signed card-update URL.
app.post("/portal/:orgSlug/recurring/:subId/update-card", portalMutationLimiter, requirePortalSession, wrap(async (req, res) => {
  const { org, email } = req.portal;
  const found = await portalOwnedSub(req);
  if (found.error) return res.status(404).json({ error: "not_found" });
  const { sub, donor } = found;
  await portalAudit(org.id, donor.id, email, "card_update_started", req, { subId: sub.id });
  res.json({ url: buildCardUpdateUrl(sub.stripe_subscription_id, org.id) });
}));
}

module.exports = { routers, mount };
