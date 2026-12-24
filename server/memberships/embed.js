// server/memberships/embed.js · MEMBERS-3. THE MEMBERSHIP PAGE ON THE ORG'S OWN WEBSITE.
//
// An org pastes ONE line (`embedLine`) and its levels appear on its own site, framed from
// `/embed/memberships/:orgSlug` by the same embed.js that frames a giving form. Everything here is
// a read except the admin's "highlight this level", and money is still priced by /donate from the
// level, never by anything the frame sends.
//
//   joinState         can a supporter Join right now, and if not, the ONE sentence and the step.
//                     Read by the public page (so it never draws a Join that would fail) and by the
//                     Members screen (so the admin sees the same reason). Stripe's rule is
//                     takesGifts.orgTakesGifts, the one /donate itself refuses by.
//   embedLine         the script tag, built on publicAppUrl() so staging hands out staging's line.
//   cleanBack         where "Back to …" on the welcome may point: an http(s) page address, nothing else.
//   joinConfirmation  what the welcome shows after Stripe: the level and its dates, found from the
//                     Checkout session id on the org's OWN connected account. Writes nothing.
//   demoPageHtml      a plain host page for the fleet, served by the API only on staging.
"use strict";
const { formatCents } = require("../money/cents");
const { paidFacts } = require("../core/paidFacts");   // FIX-90 item 3

const { orgTakesGifts } = require("../give/takesGifts");
const { publicAppUrl } = require("../shared/publicUrl");

// The one sentence per reason Join can't work yet. The public page says the first half
// ("Joining online opens soon") to a supporter, who can't fix it; the Members screen says
// what to do, to the admin, who can.
const BLOCKERS = {
  stripe: {
    supporter: org => `Joining online opens once ${org} finishes setting up payments. Please check back soon.`,
    staff: "Join can't take a payment yet: connect Stripe in Settings → Connections, and the Join buttons appear.",
    step: { label: "Connect Stripe", href: "/app/settings?section=connections" },
  },
  levels: {
    supporter: () => "Memberships are not open right now.",
    staff: "Nothing is for sale yet: add a level, or show a hidden one, and your page lists it.",
    step: { label: "Add a level", action: "add-level" },
  },
};

function joinState(org, levelsForSale, displayName) {
  const name = displayName || (org && org.name) || "this organization";
  const key = !orgTakesGifts(org) ? "stripe" : levelsForSale > 0 ? null : "levels";
  if (!key) return { open: true, blocker: null, sentence: null, staffSentence: null, step: null };
  const b = BLOCKERS[key];
  return { open: false, blocker: key, sentence: b.supporter(name), staffSentence: b.staff, step: b.step };
}

// The id rule embed.js itself applies, so the line we hand out is one the script accepts.
const SLUG_RE = /^[A-Za-z0-9_-]{1,64}$/;
function embedLine(orgSlug, levelId = null) {
  if (!SLUG_RE.test(String(orgSlug || ""))) return null;
  const lvl = levelId && SLUG_RE.test(String(levelId)) ? ` data-level="${levelId}"` : "";
  return `<script src="${publicAppUrl()}/embed.js" data-memberships="${orgSlug}"${lvl}></script>`;
}

// "Back to the page they came from", when Steward can know it: the framed page reads its own
// document.referrer (the host's address as the browser chose to tell it, usually the origin) and
// /donate carries it through Stripe. Only an http(s) address survives; no credentials, no
// fragment, at most 300 characters. It is a link the supporter reads before clicking, never a
// redirect.
function cleanBack(raw) {
  const s = String(raw || "").trim();
  if (!s || s.length > 300) return null;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && /^(localhost|127\.0\.0\.1)$/.test(u.hostname))) return null;
  if (u.username || u.password) return null;
  u.hash = "";
  // Steward's own pages are not "where they came from".
  try { if (u.origin === new URL(publicAppUrl()).origin) return null; } catch { /* keep */ }
  return u.toString();
}

// THE WELCOME'S FACTS. The session id is the supporter's own secret (the giving confirmation's
// rule, server/give/confirmation.js): nothing about the person comes back, only the level and its
// dates. The session is read from the org's OWN Stripe account, so another org's session id finds
// nothing. Until the webhook has written the membership it answers landed:false.
async function joinConfirmation({ query, stripe }, orgSlug, sessionId) {
  const sid = String(sessionId || "").slice(0, 200);
  if (!sid || !stripe) return null;
  const [o] = await query(`SELECT id, name, stripe_account_id, COALESCE(timezone, 'America/New_York') AS tz FROM orgs WHERE org_slug = ?`, [String(orgSlug || "")]);
  if (!o || !o.stripe_account_id) return null;
  let s;
  try { s = await stripe.checkout.sessions.retrieve(sid, {}, { stripeAccount: o.stripe_account_id }); } catch { return null; }
  const levelId = s && s.metadata && s.metadata.membership_level_id;
  const email = s && ((s.customer_details && s.customer_details.email) || s.customer_email);
  if (!levelId || !email) return null;
  const [l] = await query(`SELECT id, name, term FROM membership_levels WHERE id = ? AND org_id = ?`, [levelId, o.id]);
  if (!l) return null;
  const since = Number(s.created) > 0 ? new Date(Number(s.created) * 1000 - 60000).toISOString() : "1970-01-01T00:00:00Z";
  const [m] = await query(
    `SELECT m.id, m.starts_on::text AS starts_on, m.expires_on::text AS expires_on, m.status, m.gift_id, m.auto_renew_subscription_id
       FROM memberships m JOIN donors d ON d.id = m.donor_id AND d.org_id = m.org_id
      WHERE m.org_id = ? AND m.level_id = ? AND LOWER(d.email) = LOWER(?) AND m.created_at >= ?::timestamptz
      ORDER BY m.created_at ASC LIMIT 1`, [o.id, l.id, email, since]);
  // FIX-90 item 3: what was paid, the number to quote and what happens next, as a gift's confirmation says them
  // (server/give/confirmation.js; drawn by the same giftFactRows). Stripe's own total until the payment's gift is written.
  const renews = s.mode === "subscription";
  const paid = m ? await paidFacts(query, { orgId: o.id, tz: o.tz, giftId: m.gift_id, subscriptionId: m.auto_renew_subscription_id }) : null;
  return {
    amountWords: paid ? paid.amountWords : Number.isInteger(s.amount_total) ? formatCents(s.amount_total) : null,
    reference: paid ? paid.reference : null, referenceKind: paid ? paid.referenceKind : null,
    monthly: renews, nextCharge: renews && paid ? paid.nextCharge : null,
    landed: !!m, orgName: o.name, levelName: l.name, term: l.term,
    startsOn: m ? m.starts_on : null, expiresOn: m ? m.expires_on : null,
    autoRenews: renews,
  };
}

const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// THE FLEET'S HOST PAGE. A page on ANOTHER origin (the API's), with its own background and its
// own type, that pastes the one line exactly as an org would. Staging only: on prod it is a 404.
function demoPageHtml(orgSlug) {
  const line = embedLine(orgSlug);
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Embed demo · a host page that is not Steward</title>
<style>body{margin:0;background:#2b2340;color:#f4efe6;font-family:Georgia,serif}header{padding:28px 24px;max-width:1100px;margin:0 auto}
main{max-width:1100px;margin:0 auto;padding:0 16px 48px}.slot{background:#f4efe6;border-radius:14px;padding:12px}code{font-size:12px;color:#d8cfe8;word-break:break-all}</style>
</head><body><header><h1 style="margin:0 0 6px">The Guild of Made-Up Painters</h1>
<p style="margin:0">A staging-only host page. The membership levels below come from one pasted line:</p><code>${esc(line)}</code></header>
<main><div class="slot">${line}</div></main></body></html>`;
}

function mount(app, ctx) {
  const { query, wrap, requireAuth, requireAdmin, checkWriteAccess, donateLimiter, run, withTransaction, runTx } = ctx;
  const stripe = () => ctx.stripe || null;

  // The Members screen's and Settings' one read: what is still missing between "Memberships on"
  // and "a live page on your website", each step with its control.
  app.get("/memberships/embed", requireAuth, wrap(async (req, res) => {
    const orgId = req.user.orgId;
    const [o] = await query(
      `SELECT o.id, o.name, o.org_slug, o.stripe_connected, o.stripe_account_id, o.stripe_charges_enabled, o.stripe_refused_at,
              ps.display_name FROM orgs o LEFT JOIN portal_settings ps ON ps.org_id = o.id WHERE o.id = ?`, [orgId]);
    if (!o) return res.status(404).json({ error: "Not found" });
    const [n] = await query(`SELECT COUNT(*)::int AS n FROM membership_levels WHERE org_id = ? AND active IS NOT FALSE AND hidden IS NOT TRUE`, [orgId]);
    const forSale = (n && n.n) || 0;
    const js = joinState(o, forSale, String(o.display_name || "").trim() || o.name);
    const app0 = publicAppUrl();
    res.json({
      orgSlug: o.org_slug, levelsForSale: forSale, stripeReady: orgTakesGifts(o), join: js,
      pageUrl: `${app0}/give/${o.org_slug}?memberships`,
      embedUrl: `${app0}/embed/memberships/${o.org_slug}`,
      line: embedLine(o.org_slug),
      lineSentence: "Paste this line where the levels should appear on your website. It shows every level that is for sale and not hidden, in your order, in your brand kit; Join opens Stripe's secure page.",
    });
  }));

  // ONE highlighted level per org, admin only, like everything else about what is for sale. Turning
  // one on turns the others off in the same transaction; `highlighted:false` turns it off.
  app.put("/membership-levels/:id/highlight", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
    const orgId = req.user.orgId, on = req.body && req.body.highlighted !== false;
    const [l] = await query(`SELECT id, name FROM membership_levels WHERE id = ? AND org_id = ?`, [req.params.id, orgId]);
    if (!l) return res.status(404).json({ error: "Not found" });
    await withTransaction(async client => {
      if (on) await runTx(client, `UPDATE membership_levels SET highlighted = false WHERE org_id = ? AND id <> ?`, [orgId, l.id]);
      await runTx(client, `UPDATE membership_levels SET highlighted = ? WHERE id = ? AND org_id = ?`, [on, l.id, orgId]);
    });
    res.json({ ok: true, sentence: on ? `${l.name} is the highlighted level on your membership page.` : `${l.name} is no longer highlighted.` });
  }));

  // The welcome's facts, after Stripe. A GET, and it writes nothing.
  app.get("/give/:orgSlug/membership-confirmation", donateLimiter, wrap(async (req, res) => {
    res.set("Cache-Control", "no-store");
    const c = await joinConfirmation({ query, stripe: stripe() }, req.params.orgSlug, req.query.s);
    if (!c) return res.status(404).json({ error: "not_found" });
    res.json(c);
  }));

  // STAGING ONLY. Anywhere else this path does not exist.
  app.get("/embed-demo.html", wrap(async (req, res) => {
    if (process.env.STEWARD_ENV !== "staging") return res.status(404).send("Not found");
    // No ?org: the test org somebody is using here, which is the one whose background work is switched on (ORG-1).
    const asked = SLUG_RE.test(String(req.query.org || "")) ? String(req.query.org) : null;
    const slug = asked || await require("../orgs/liveOrgs").switchedOnSlug(query);
    if (!slug) return res.status(404).send("Add ?org= and an organization's web address name.");
    res.set("Cache-Control", "no-store");
    res.type("html").send(demoPageHtml(slug));
  }));
  void run;
}

module.exports = { mount, joinState, embedLine, cleanBack, joinConfirmation, demoPageHtml, BLOCKERS, SLUG_RE };
