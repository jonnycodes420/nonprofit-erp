// server/connections/firstConnection.js · FIX-74 item 5. A FIRST CONNECTION GETS ITS MOMENT, ONCE.
//
// connection_firsts holds one row per (org, tool), written the first time that org connects that tool.
// The INSERT … ON CONFLICT DO NOTHING RETURNING is the decision: of two admins connecting at once, or a
// reconnect a month later, exactly one write ever gets a row back. A browser flag would celebrate again
// for a second admin or a second browser; this cannot.
//
//   markFirst(run/query, orgId, tool, who, { shown })   called by every connect path; true only the first time
//   POST /connections/moments/claim                      a staff screen takes the moments not yet shown (once)
//
// The connect paths: POST /oauth/:provider/complete (QuickBooks, Xero, Square, Mailchimp, Constant Contact,
// Gmail, Outlook), POST /giving-sources (PayPal and Square by key), POST /webhooks with a zapier.com address
// (Zapier, made by Zapier through an API key), and Stripe, which Steward learns is connected only when
// Stripe says charges_enabled: the claim below asks Stripe on the return from its onboarding.
"use strict";

let wordsMod = null;
const words = async () => (wordsMod = wordsMod || await import("../../shared/firstConnection.js"));

// True when this call wrote the org's first row for the tool. `shown`: the screen that connected is
// showing the moment now (the OAuth landing hands it over at once), so it is never claimed again.
async function markFirst(query, orgId, tool, who, { shown = false } = {}) {
  if (!orgId || !tool) return false;
  const rows = await query(
    `INSERT INTO connection_firsts (org_id, tool, shown_at, created_by, created_by_name)
     VALUES (?, ?, ${shown ? "NOW()" : "NULL"}, ?, ?)
     ON CONFLICT (org_id, tool) DO NOTHING RETURNING tool`,
    [orgId, tool, (who && who.id) || "system:connections", (who && who.name) || "Steward"]);
  return rows.length > 0;
}

// The words for an answer: { tool, first, title, line }, or null for a tool with no moment.
async function momentFor(tool, first) {
  return (await words()).momentWords(tool, first);
}

function mount(app, { query, wrap, requireAuth, actor, stripeChargesEnabled }) {
  // Staff only (requireAuth is the staff token; no donor screen calls this). Body { stripe: true } on the
  // return from Stripe's onboarding: Stripe is asked first, and a live account is marked here.
  app.post("/connections/moments/claim", requireAuth, wrap(async (req, res) => {
    const orgId = req.user.orgId;
    let stripe = null;
    if (req.body && req.body.stripe === true) {
      const [o] = await query("SELECT stripe_account_id, stripe_connected FROM orgs WHERE id=?", [orgId]);
      const live = o && o.stripe_connected && stripeChargesEnabled ? await stripeChargesEnabled(o.stripe_account_id) : { ok: false };
      if (live.ok) {
        const first = await markFirst(query, orgId, "stripe", actor(req));
        if (!first) stripe = await momentFor("stripe", false);
      }
    }
    const rows = await query(
      `UPDATE connection_firsts SET shown_at=NOW() WHERE org_id=? AND shown_at IS NULL RETURNING tool`, [orgId]);
    const moments = (await Promise.all(rows.map(r => momentFor(r.tool, true)))).filter(Boolean);
    res.json({ moments: stripe && !moments.some(m => m.tool === "stripe") ? [...moments, stripe] : moments });
  }));
}

module.exports = { mount, markFirst, momentFor };
