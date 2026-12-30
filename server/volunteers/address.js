// server/volunteers/address.js · FIX-306. AN OPPORTUNITY'S PUBLIC ADDRESS NAMES ITS ORGANIZATION.
//
//   /volunteer-with/<organization>/<opportunity>          the page, and /signup under it
//   /volunteer-with/<organization>/apply                  the application form, so no opportunity is given "apply"
//   /volunteer/<word>                                     addresses shared before; still answered, by who holds the word
//
// volPath is the one place that writes the address, and opportunityAt the one public read of an opportunity. It takes
// the organization, always.
"use strict";
const SL = require("../public/shortLinks");
const { orgsAt } = require("../core/orgRow");

const FORM = "apply", FORM_FREE = "apply-1";   // an opportunity saved as "apply" before this is reached at apply-1
const isForm = word => String(word || "").toLowerCase() === FORM;
const publicSlug = slug => (slug === FORM ? FORM_FREE : slug);
const volPath = o => `/volunteer-with/${encodeURIComponent(o.org_slug)}/${encodeURIComponent(publicSlug(o.slug))}`;

// What a new opportunity is called in its address: her words, then -1, -2… until this organization has it free.
async function freeSlug(query, orgId, base) {
  const taken = async s => (await query("SELECT 1 AS x FROM volunteer_opportunities WHERE org_id=? AND slug = ANY(?)",
    [orgId, s === FORM_FREE ? [s, FORM] : [s]])).length > 0;
  let s = publicSlug(base);
  for (let n = 2; n < 60 && await taken(s); n++) s = `${base}-${n}`;
  return s;
}
const orgSlugOf = async (query, orgId) => (await orgsAt(query, { ids: [orgId] }))[0].org_slug;

// The opportunity at this address, or null, with its organization's word in it. is_public is in the WHERE, not
// checked afterwards.
async function opportunityAt(query, orgSlug, oppSlug) {
  const [org] = orgSlug ? await orgsAt(query, { slug: String(orgSlug) }) : [];
  if (!org) return null;
  const slug = String(oppSlug || "");
  const [o] = await query(
    `SELECT * FROM volunteer_opportunities WHERE org_id=? AND slug = ANY(?) AND archived_at IS NULL AND is_public = TRUE
      ORDER BY (slug = ?) DESC LIMIT 1`, [org.id, slug === FORM_FREE ? [slug, FORM] : [slug], slug]);
  return o ? { ...o, org_slug: org.org_slug } : null;
}

// A shift says whose it is: this shift's organization and opportunity, whatever state they are in (the page they
// lead to says what is open). Null for no such shift.
async function ofShift(query, slotId) {
  const [o] = await query(
    `SELECT vo.org_id, vo.slug FROM volunteer_slots s
       JOIN volunteer_opportunities vo ON vo.id = s.opportunity_id AND vo.org_id = s.org_id WHERE s.id=?`, [String(slotId || "")]);
  return o ? { slug: o.slug, org_slug: await orgSlugOf(query, o.org_id) } : null;
}

// Who an address of one word belongs to: every opportunity with that word, and the organization whose own short
// address it is. `cards` are the ones to offer, each with where it leads. `hidden` is true when another organization
// holds the word with nothing public at it now: it is not named, and the page asks rather than opening another.
async function holdersOf(query, word) {
  const w = String(word || "");
  const opps = await query("SELECT org_id, slug, name, (archived_at IS NULL AND is_public IS TRUE) AS open FROM volunteer_opportunities WHERE slug=?", [w]);
  const orgs = await orgsAt(query, { slug: w, ids: opps.map(o => o.org_id) });
  const alone = orgs.length === 1;   // one organization, ever: as its own page would answer
  const cards = [];
  for (const org of orgs) {
    const o = opps.find(x => x.org_id === org.id);
    if (o && o.open && (alone || !org.archived_at)) { cards.push({ orgId: org.id, orgName: org.name, what: o.name, to: volPath({ org_slug: org.org_slug, slug: o.slug }) }); continue; }
    if (org.org_slug !== w || org.archived_at) continue;
    const to = await SL.volunteerTarget(query, w);
    if (to && (alone || to.startsWith("/volunteer-page/") || (await query("SELECT 1 AS x FROM volunteer_recruitment WHERE org_id=? AND published", [org.id])).length))
      cards.push({ orgId: org.id, orgName: org.name, what: "Volunteer page", to });
  }
  return { cards, hidden: cards.length < orgs.length };
}

// ── THE ADDRESSES SHARED BEFORE ──────────────────────────────────────────
// takeSignup is the one sign-up (routes/volunteerScheduling.js); these only say whose page or shift it is.
function mount(app, { ready, query, wrap, donateLimiter, urlencoded, publicPage, brandOf, takeSignup, escapeHtml: esc }) {
  const plain = { band: "#0d5c3a", bandFg: "#fff", displayName: "" };
  // One holds it, go there; more than one, ask.
  app.get("/volunteer/:slug", donateLimiter, wrap(async (req, res, next) => {
    await ready;
    // These belong to other routers; this must not swallow them.
    if (["join", "log", "me", "kiosk", "checkin"].includes(req.params.slug)) return next();
    const { cards, hidden } = await holdersOf(query, req.params.slug);
    res.setHeader("Cache-Control", "no-store");
    // HONEST-3 item 5: no opportunity by that name, and no organization: say so.
    if (!cards.length) return res.status(404).send(publicPage({ title: SL.NOT_FOUND_TITLE, brand: plain, body: SL.notFoundBody() }));
    if (cards.length === 1 && !hidden) return res.redirect(302, cards[0].to);
    for (const c of cards) c.orgName = (await brandOf(c.orgId)).displayName || c.orgName;   // the name her own page shows
    cards.sort((a, b) => a.orgName.localeCompare(b.orgName));
    res.removeHeader("X-Frame-Options");   // it opens inside an organization's own website, like the page it leads to
    res.setHeader("Content-Security-Policy", "frame-ancestors *");
    res.send(publicPage({ title: "Which organization?", brand: plain, body: `
      <div class="card" data-testid="vol-which-org"><h1>Which organization are you helping?</h1><p class="muted">More than one uses this link. Pick yours.</p></div>
      ${cards.map(c => `<div class="card"><h2>${esc(c.orgName)}</h2><p class="muted">${esc(c.what)}</p><a class="btn" href="${esc(c.to)}">See the dates</a></div>`).join("")}` }));
  }));
  app.get("/volunteer/:slug/signup", donateLimiter, wrap(async (req, res) => {
    const o = await ofShift(query, req.query.slot);
    res.setHeader("Cache-Control", "no-store");
    res.redirect(302, o ? `${volPath(o)}/signup?slot=${encodeURIComponent(String(req.query.slot))}` : `/volunteer/${encodeURIComponent(req.params.slug)}`);
  }));
  // A form opened before: its shift says whose it is, and nothing else does.
  app.post("/volunteer/:slug/signup", donateLimiter, urlencoded, wrap(async (req, res) => {
    const at = await ofShift(query, req.body?.slot);
    if (at) return takeSignup(req, res, await opportunityAt(query, at.org_slug, at.slug));
    await ready;
    res.status(404).send(publicPage({ title: "Shift not found", brand: plain,
      body: `<div class="card"><h1>That shift is not here any more.</h1><p class="muted"><a href="/volunteer/${encodeURIComponent(req.params.slug)}">See the other dates</a>.</p></div>` }));
  }));
}

module.exports = { volPath, isForm, freeSlug, orgSlugOf, opportunityAt, mount };
