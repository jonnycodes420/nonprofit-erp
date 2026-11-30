// fleet: "/volunteer/harborlight returns Not found on production, while the working page is the non-obvious /volunteer-page/harborlight/volunteer found only through the in-app Share menu."
// fixed by: HONEST-3
// inputs: signed out, open /volunteer/<org slug>; then the in-app Share menu on the volunteer page (made-up data in the test's own org)
//
// An org of this file's own with a published volunteer page. Signed out, /volunteer/<org slug> sends the visitor to
// that page (302), an unknown slug says "We couldn't find that organization" (never a blank Not found), the same for
// /event/<unknown org>/<event>, and the Share menu's page row offers the short link. Before HONEST-3, /volunteer/<slug>
// was only an opportunity address and answered 404.
"use strict";
const { ok, api, q, BASE } = require("../helpers");
const { freshOrg, run } = require("./lib/org");

const ORG = "org_fleet_w1127p01";
const SLUG = "fleet-saltwind-rowing";

run(async () => {
  const tok = await freshOrg(ORG, "Saltwind Rowing (fleet test)", { slug: SLUG });
  await q(`INSERT INTO giving_pages (id,org_id,slug,title,status,page_kind,published,published_at)
           VALUES ('gp_fleet_w1127p01',$1,'help-out','Help out','active','volunteer','[{"type":"text"}]'::jsonb,NOW())`, [ORG]);
  const raw = async p => { const r = await fetch(BASE + p, { redirect: "manual" }); return { status: r.status, to: r.headers.get("location"), html: await r.text() }; };
  const v = await raw(`/volunteer/${SLUG}`);
  ok("/volunteer/<org> opens the org's published volunteer page", v.status === 302 && v.to === `/volunteer-page/${SLUG}/help-out`, { status: v.status, to: v.to });
  const nope = await raw("/volunteer/fleet-no-such-org-w1127");
  ok("an unknown slug says We couldn't find that organization", nope.status === 404 && /We couldn(&#39;|')t find that organization/.test(nope.html), nope.status);
  const ev = await raw("/event/fleet-no-such-org-w1127/harbor-run");
  ok("/event/<unknown org>/<event> says the same", ev.status === 404 && /We couldn(&#39;|')t find that organization/.test(ev.html), ev.status);
  const pages = (await api("GET", "/giving-pages", tok)).body;
  const vp = ((pages && (pages.pages || pages)) || []).find(p => p.id === "gp_fleet_w1127p01");
  ok("the Share menu offers the short link", !!vp && vp.short_url === `/volunteer/${SLUG}`, vp && vp.short_url);
});
