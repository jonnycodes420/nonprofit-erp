// server/site/sitePartnerRoutes.js · LANDING-6 item 6. "In their words" on the website.
//
// PUBLIC (the marketing site reads it; nothing here is a donor's or an org's):
//   GET    /public/site-partners                  { quote: { lead, gold, who } | null, logos: [{ id, alt, width, height, src }] }
//   GET    /public/site-partners/logos/:id.png    a logo's cream PNG (immutable: a new upload is a new id)
// Behind the /ops door (super-admins only; 404 to anyone else):
//   GET    /ops/site-partners                     the quote's fields and every logo
//   PUT    /ops/site-partners/quote               { words, gold, who }  (empty words hide the quote)
//   POST   /ops/site-partners/logos               { file: data URI, name, alt }
//   DELETE /ops/site-partners/logos/:id           takes it off the site (the row and its files stay)
// The audit middleware writes the row for every write.
"use strict";
const S = require("./sitePartners");

function mount(app, { query, wrap, opsOnly, opsLimiter }) {
  const whoOf = req => ({ id: req.user.userId, name: String(req.user.name || req.user.email || "super-admin").slice(0, 120) });
  const send = (res, r, code = 200) => (r.error ? res.status(r.error === "not_found" ? 404 : r.error === "too_large" ? 413 : 400).json(r) : res.status(code).json(r));

  app.get("/public/site-partners", wrap(async (req, res) => {
    res.set("Cache-Control", "public, max-age=60");
    res.json(await S.publicView(query));
  }));
  app.get("/public/site-partners/logos/:file", wrap(async (req, res) => {
    const m = /^(spl_[A-Za-z0-9_-]+)\.png$/.exec(req.params.file);
    const png = m ? await S.logoPng(query, m[1]) : null;
    if (!png) return res.status(404).json({ error: "not_found" });
    res.set({ "Content-Type": "image/png", "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "cross-origin" });
    res.send(png);
  }));

  app.get("/ops/site-partners", opsLimiter, opsOnly, wrap(async (req, res) => res.json({ ok: true, ...(await S.opsView(query)) })));
  app.put("/ops/site-partners/quote", opsLimiter, opsOnly, wrap(async (req, res) => {
    if (req.audit) req.audit.label("the website's partner quote");
    send(res, await S.saveQuote(query, req.body || {}, whoOf(req)));
  }));
  app.post("/ops/site-partners/logos", opsLimiter, opsOnly, wrap(async (req, res) => {
    if (req.audit) req.audit.label("a partner logo on the website");
    send(res, await S.addLogo(query, req.body || {}, whoOf(req)), 201);
  }));
  app.delete("/ops/site-partners/logos/:id", opsLimiter, opsOnly, wrap(async (req, res) => {
    if (req.audit) req.audit.label("a partner logo taken off the website");
    send(res, await S.removeLogo(query, req.params.id, whoOf(req)));
  }));
}

module.exports = { mount };
