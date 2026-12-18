// scripts/seed/donor1-looks.js · DONOR-1. HARBORLIGHT WEARS TWO OF THE FOUR LOOKS.
//
// One Evening page (the after-school studio) and one Morning page (Saturdays on
// the water), each in Harborlight's own words and its own library photos: the
// studio, the clay, the choir, the crew. No stock faces. Every other demo
// page stays Classic, as every page made before DONOR-1 does.
"use strict";

const S = "system:seed-demo", SN = "Demo seed";

const PAGES = [
  {
    id: "gp_b72_studio", slug: "after-school-studio", fund: "fund_b72demo_yaa", goal: 12000,
    title: "Every kid deserves somewhere to go at 3:15.",
    story: "Three afternoons a week, the studio on Wharf Street is open to any kid in Salem who wants a wheel, a brush or a seat in the choir. It costs them nothing, because neighbours like you cover it.",
    look: "evening",
    photos: ["med_b72_p03", "med_b72_p15", "med_b72_p01", "med_b72_p02"],
    impact: { 2500: "buys a week of art supplies for 10 kids.", 5000: "covers a month of after-school snacks for the studio.", 10000: "pays for a mentor's training day." },
    words: { formTitle: "Keep the studio open this winter", portraitEyebrow: "From the studio", portraitTitle: "Hands in the clay, every Tuesday.",
             portraitText: "Most of our kids have never touched a wheel before their first week. By spring they are firing their own bowls.",
             tilesIntro: "Each amount, and what it pays for at the studio this year." },
  },
  {
    id: "gp_b72_mornings", slug: "saturday-mornings", fund: "fund_b72demo_sch", goal: 8000,
    title: "Saturday mornings on the water.",
    story: "Every Saturday from May to October, forty kids learn to row from the boathouse at the end of the pier. A scholarship covers the season for a child whose family can't.",
    look: "morning",
    photos: ["med_b72_p07", "med_b72_p08", "med_b72_p03"],   // not p16: its file is a shelter photo though the library calls it the boathouse
    impact: { 5000: "covers one Saturday for a whole crew.", 25000: "puts one child on the water for the season." },
    words: { formTitle: "Give a season on the water", portraitEyebrow: "At the boathouse", portraitTitle: "The first time out past the pier.",
             portraitText: "Coaches say the first morning past the pier is the one the kids remember." },
  },
];

async function seedDonor1Looks(q, ORG) {
  const lib = await q(`SELECT id, alt, '/portal-assets/' || asset_id AS url FROM media_items WHERE org_id=$1 AND kind='photo'`, [ORG]);
  const byId = Object.fromEntries(lib.map(p => [p.id, p]));
  for (const p of PAGES) {
    const photos = p.photos.map(id => byId[id]).filter(Boolean).map(ph => ({ url: ph.url, alt: ph.alt, fx: 0.5, fy: 0.45 }));
    const [hero] = photos;
    const design = { look: p.look, layout: "story", impact: p.impact, lookWords: p.words, photos: photos.slice(1) };
    await q(`INSERT INTO giving_pages (id,org_id,slug,title,goal_amount,story,status,fund_id,image_url,image_meta,design,show_goal,published_at,created_by,created_by_name)
             VALUES ($1,$2,$3,$4,$5,$6,'active',$7,$8,$9::jsonb,$10::jsonb,true,NOW(),$11,$12)
             ON CONFLICT (id) DO UPDATE SET design = EXCLUDED.design, image_url = EXCLUDED.image_url, image_meta = EXCLUDED.image_meta`,
      [p.id, ORG, p.slug, p.title, p.goal, p.story, p.fund, hero ? hero.url : "", JSON.stringify(hero ? { alt: hero.alt, fx: hero.fx, fy: hero.fy } : {}),
       JSON.stringify(design), S, SN]);
  }
  console.log("[seed] DONOR-1: Harborlight's studio page wears Evening, its Saturday mornings page wears Morning; every other page stays Classic");
}

module.exports = { seedDonor1Looks, DONOR1_LOOK_PAGES: PAGES.map(p => p.id) };
