// scripts/seed/donor2-looks.js · DONOR-2. HARBORLIGHT'S PUBLIC PAGES IN ITS LOOK.
//
// Called once by scripts/ci/seed-demo.js, after the volunteer page is made.
// The volunteer page wears Evening, a membership page in Morning is added,
// the 5K's event page wears Editorial, and three shifts carry the page's own
// settings: ages, a text reminder, asking for hours, and a full shift with no
// waiting list. Made-up content only; every row is Harborlight's.
"use strict";

// q: the seed's query; ORG: org_b72demo; g: the four volunteer photos ({url, alt}).
async function seedDonor2Looks({ q, ORG, g }) {
  const pic = p => ({ url: p.url, alt: p.alt || "" });
  // Shifts: the afternoon clean-up is 14+, asks for hours afterwards; tutoring is
  // 16+ and texts a reminder; the food drive sort is full with no waiting list.
  await q(`UPDATE volunteer_slots SET min_age=CASE id WHEN 'vsl_b72_f1' THEN 14 ELSE 16 END, ask_hours=(id='vsl_b72_f1'), text_reminder=(id='vsl_b72_f2')
            WHERE id IN ('vsl_b72_f1','vsl_b72_f2') AND org_id=$1`, [ORG]);
  await q(`UPDATE volunteer_slots SET waitlist=FALSE WHERE id='vsl_b72_fooddrive' AND org_id=$1`, [ORG]);
  // The volunteer page in Evening.
  await q(`UPDATE giving_pages SET design=$2::jsonb WHERE id='gp_b72vol1' AND org_id=$1`,
    [ORG, JSON.stringify({ look: "evening", photos: g.slice(0, 2).map(pic) })]);
  // A membership page in Morning. Family is the level Harborlight marks; "Most chosen" is only ever counted.
  await q(`UPDATE membership_levels SET highlighted=TRUE WHERE id='mbl_b72_family' AND org_id=$1`, [ORG]);
  const blocks = [
    { id: "wid_7m000001", type: "hero", heading: "Become a member of Harborlight",
      sub: "Members keep the doors open all year: the tutoring room, the Saturday crew's gear, the boat on the water.",
      image: g[2].url, alt: g[2].alt, imageCrop: null, size: "tall" },
    { id: "wid_7m000002", type: "memberlevels", heading: "Become a member" },
    { id: "wid_7m000003", type: "pagefooter" },
  ];
  await q(`INSERT INTO giving_pages (id,org_id,slug,title,story,image_url,status,page_kind,draft,published,draft_updated_at,published_at,created_by,created_by_name,design)
           VALUES ('gp_b72mem1',$1,'members','Become a member','','','active','membership',$2::jsonb,$2::jsonb,NOW(),NOW(),'u_b72demo','Dana Reyes',$3::jsonb)`,
    [ORG, JSON.stringify(blocks), JSON.stringify({ look: "morning", photos: [pic(g[3])] })]);
  // The 5K's event page in Editorial.
  await q(`UPDATE events SET look='editorial' WHERE public_slug='harbor-run' AND org_id=$1`, [ORG]);
}

module.exports = { seedDonor2Looks };
