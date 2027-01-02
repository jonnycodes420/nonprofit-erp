// server/admin/opsPricingRoutes.js · PRICING-2 items 4 and 5. /ops → Pricing (super-admins only).
//
//   GET  /ops/pricing                     every org: its plan, records (with the sentence), the band
//                                         and price they give, its open terms and any band change
//                                         waiting for its renewal
//   POST /ops/pricing/:orgId/terms        { kind, monthlyUsd?, annualUsd?, untilOn?, reason }  sets a term
//   POST /ops/pricing/terms/:id/end       ends one term (it stays in the history)
//   POST /ops/pricing/terms/:id/stripe    a quote's Stripe prices (monthly and annual), created once;
//                                         nothing is charged and no subscription changes
//
// Behind the same door as GET /ops: 404 to anyone who is not a live super-admin.
// The audit middleware writes the row; each write names the org and the term.
"use strict";
const T = require("./priceTerms");
const P = require("../../shared/pricing.js");
const R = require("../../shared/numbers/records");

function mount(app, { query, run, wrap, opsOnly, opsLimiter, withTransaction, runTx, billing }) {
  const actorOf = req => ({ id: req.user.userId, name: String(req.user.name || req.user.email || "super-admin").slice(0, 120) });

  app.get("/ops/pricing", opsLimiter, opsOnly, wrap(async (req, res) => {
    const orgs = await query(`SELECT id, name, plan, COALESCE(org_kind, '') AS kind, subscription_status,
        tier_notice_band, tier_notice_effective_at, tier_notice_count, current_period_end
        FROM orgs ORDER BY (COALESCE(org_kind, '') IN ('demo', 'internal_test', 'fixture')), name`, []);
    const prices = await T.priceOfOrgs(query, orgs.map(o => o.id));
    res.json({
      recordSentence: R.SENTENCE,
      bands: P.BANDS.map(b => ({ id: b.id, label: b.label, maxRecords: b.maxRecords, ...P.bandPrice(b) })),
      quote: P.QUOTE,
      kinds: T.KINDS.map(k => ({ id: k, label: T.KIND_WORDS[k] })),
      rows: orgs.map(o => {
        const p = prices[o.id] || { records: 0, terms: [], price: null };
        const next = o.tier_notice_band && !(p.price && p.price.held) ? (P.bandById(o.tier_notice_band) || P.QUOTE) : null;
        return { id: o.id, name: o.name, kind: o.kind || null, plan: o.plan, planName: P.planLine({ plan: o.plan, price: p.price }).name || P.planDisplayName(o.plan),
          planLine: P.planLine({ plan: o.plan, price: p.price }),
          status: o.subscription_status, records: p.records, price: p.price,
          terms: p.terms.map(t => ({ ...t, label: T.KIND_WORDS[t.kind], sentence: T.termSentence(t) })),
          bandChange: next ? { to: next.id, label: next.label, at: o.tier_notice_effective_at, records: o.tier_notice_count,
            sentence: `Records crossed into ${next.label}. ${next.id === P.QUOTE.id ? "Set a quote for it." : `The new price applies at the renewal${o.tier_notice_effective_at ? ` on ${String(new Date(o.tier_notice_effective_at).toISOString()).slice(0, 10)}` : ""}, never mid-cycle.`}` } : null };
      }),
    });
  }));

  app.post("/ops/pricing/:orgId/terms", opsLimiter, opsOnly, wrap(async (req, res) => {
    const [o] = await query(`SELECT id, name FROM orgs WHERE id = ?`, [req.params.orgId]);
    if (!o) return res.status(404).json({ error: "not_found", message: "No such org." });
    const term = T.readTerm(req.body || {});
    if (term.error) return res.status(400).json(term);
    const row = await T.setTerm({ query, withTransaction, runTx }, o.id, term, actorOf(req));
    if (req.audit) { req.audit.entity("org", o.id, o.name); req.audit.label(`Set ${T.KIND_WORDS[term.kind].toLowerCase()} for ${o.name} on /ops: ${term.reason}`); }
    const p = await T.priceOfOrg(query, o.id);
    res.status(201).json({ ok: true, term: { ...row, label: T.KIND_WORDS[row.kind], sentence: T.termSentence(row) }, price: p && p.price });
  }));

  app.post("/ops/pricing/terms/:id/end", opsLimiter, opsOnly, wrap(async (req, res) => {
    const [t] = await query(`SELECT t.id, t.org_id, t.kind, o.name FROM org_price_terms t JOIN orgs o ON o.id = t.org_id WHERE t.id = ? AND t.ended_at IS NULL`, [req.params.id]);
    if (!t) return res.status(404).json({ error: "not_found", message: "That term is not open." });
    await T.endTerm(run, t.id, actorOf(req));
    if (req.audit) { req.audit.entity("org", t.org_id, t.name); req.audit.label(`Ended ${T.KIND_WORDS[t.kind].toLowerCase()} for ${t.name} on /ops`); }
    const p = await T.priceOfOrg(query, t.org_id);
    res.json({ ok: true, price: p && p.price });
  }));

  // A quote org's price in Stripe. lookup_key makes a second press reuse the
  // first price. It creates prices only: no customer, no subscription, no charge.
  app.post("/ops/pricing/terms/:id/stripe", opsLimiter, opsOnly, wrap(async (req, res) => {
    const [t] = await query(`SELECT id, org_id, kind, monthly_cents, annual_cents, stripe_price_monthly, stripe_price_annual
                               FROM org_price_terms WHERE id = ? AND ended_at IS NULL`, [req.params.id]);
    if (!t) return res.status(404).json({ error: "not_found", message: "That term is not open." });
    if (t.kind !== "quote") return res.status(409).json({ error: "not_a_quote", message: "Only a quote gets its own Stripe price. A band org uses its band's prices." });
    if (t.stripe_price_monthly && t.stripe_price_annual) return res.json({ ok: true, monthly: t.stripe_price_monthly, annual: t.stripe_price_annual, reused: true });
    const stripe = billing && billing().billingStripe;
    if (!stripe) return res.status(503).json({ error: "billing_off", message: "Billing is not configured on this server, so no Stripe price was made." });
    const made = await require("./quotePrice").ensureQuotePrices(stripe, t);
    await run(`UPDATE org_price_terms SET stripe_price_monthly = ?, stripe_price_annual = ? WHERE id = ?`, [made.monthly, made.annual, t.id]);
    if (req.audit) { req.audit.entity("org", t.org_id, null); req.audit.label(`Made the quote's Stripe prices on /ops (nothing charged)`); }
    res.json({ ok: true, ...made });
  }));
}

module.exports = { mount };
