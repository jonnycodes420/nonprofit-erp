// server/give/volunteerPageLook.js · DONOR-2. THE LOOK AN ORG'S VOLUNTEER PAGE WEARS, FOR THE HOURS PAGE.
//
// A volunteer page is a giving_pages row (Money's table) of kind volunteer. The
// hours page a volunteer logs from (server/volunteers/hoursPage.js, Programs)
// wears the same look and photo; the boot wiring hands it this function
// (server/boot/steps-4.js), so Programs names no Money table.
"use strict";
const ASSET = /^\/portal-assets\/pa_[a-f0-9]{24}$/;

// { look, photo } of the org's newest published volunteer page, or nulls.
async function volunteerPageLook(query, orgId) {
  const [vp] = await query(
    `SELECT design, image_url FROM giving_pages WHERE org_id=? AND page_kind='volunteer' AND status='active'
      ORDER BY published_at DESC NULLS LAST, updated_at DESC LIMIT 1`, [orgId]);
  return { look: (vp && vp.design && vp.design.look) || null, photo: vp && ASSET.test(String(vp.image_url || "")) ? vp.image_url : null };
}

module.exports = { volunteerPageLook };
