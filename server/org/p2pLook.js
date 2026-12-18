// server/org/p2pLook.js · DONOR-2 item 4 (F8). A FUNDRAISER'S PAGE WEARS ITS PARENT PAGE'S LOOK.
//
// A supporter's page (/give/:org/:page/:fundraiser) is drawn in the look its
// giving page wears. The look (its tokens after the org's colours, the mark,
// the hero, the truth of every line) comes from the one builder every giving
// page uses (givingPagePublicPayload, then server/give/lookPayload.js), so a
// fundraiser's page can never print a line the parent page would not. Read
// only when the parent wears one of the four looks: a Classic page's
// fundraisers draw exactly as they did, and their payload is unchanged.
//
// What the fundraiser's page takes from it: the look, the design (its impact
// lines and its layers, shared/pageLayers.js OTHER_SECTIONS.p2p) and the form
// spec (the amounts). The raised figure, the goal and the supporters are the
// fundraiser's own, already on the payload; only the look's tax line and
// receipt line are read from look.truth.
"use strict";

async function p2pLook({ query, gpOrgSql, gpPageSql, givingPagePublicPayload }, orgId, page) {
  const key = page && page.design && typeof page.design === "object" ? page.design.look : null;
  if (!key || key === "classic") return null;
  const [[org], [row]] = await Promise.all([query(gpOrgSql("o.id = ?"), [orgId]), query(gpPageSql("gp.id = ?"), [page.id])]);
  if (!org || !row) return null;
  const out = await givingPagePublicPayload(org, row, {});
  const gp = out && out.givingPage;
  if (!gp || !gp.look || gp.look.key === "classic") return null;
  return { look: gp.look, design: gp.design || null, form: gp.form || null };
}

module.exports = { p2pLook };
