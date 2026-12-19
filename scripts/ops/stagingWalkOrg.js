// scripts/ops/stagingWalkOrg.js · FIX-68 item 8. THE STAGING WALK ORG LOOKS LIKE A CUSTOMER.
//
// staging-seed.js calls this: in the whole rebuild, and alone with --dress-walk-only on the walk org that is
// already there (nothing is torn down; its people, gifts, pages and accounts stay).
//
//   dressWalkOrg     a made-up nonprofit: name, mission, legal name, EIN, address, signer, a logo and its light
//                    version, four brand colors, and twelve photos with true alt text in its photo library.
//                    Run it twice and nothing is doubled.
//   tidyWalkTitles   rows in the walk org whose title is a run's code (walkNames.js isRunCoded) get a readable
//                    one. Their ids and slugs keep the code, so anything that looks them up still does.
//
// Everything is invented. The EIN starts with 09, a prefix the IRS has never assigned, so it can be no one's.
// The photos are the bundled stock photos (assets/stock/LICENSES.md), stored here as the org's own library.
// The logo files are Steward's own drawing (scripts/demo-assets/README.md).
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const NAMES = require("../lib/walkNames");

const ROOT = path.join(__dirname, "..", "..");
const sha = b => crypto.createHash("sha256").update(b).digest("hex");
const BY = "system:staging-seed", BY_NAME = "Staging seed";

const IDENTITY = {
  name: "Alderwick Woods Trust",
  legalName: "Alderwick Woods Trust, Inc.",
  ein: "09-5550142",
  address: "14 Millrace Lane, Alderwick, VT 05000",
  mission: "We keep Alderwick Woods open to everyone: cleared trails, clean streams, and free days outdoors for every child in the valley.",
  signer: { name: "Rowena Hartsfield", title: "Executive Director" },
  contact: "hello@alderwickwoods.example.org",
  // The ground, button and paper read on every look. No accent can read on a dark ground and a light paper both
  // (4.5:1 against each needs a pure black and a pure white), so Morning and Editorial deepen this one.
  colors: { ground: "#16261E", accent: "#E0A458", button: "#B5532A", paper: "#F8F4EA" },
};
const PHOTOS = [   // file under assets/stock, title, what it shows
  ["community/park-cleanup.jpg", "Clean-up morning", "Volunteers in blue shirts filling trash bags among birch trees, one smiling at the camera"],
  ["community/forest-cleanup.jpg", "Checking off the list", "A volunteer with a clipboard while others bag litter in the woods"],
  ["community/volunteer-sign-in.jpg", "Signing in", "A gloved hand filling in a volunteer sign-in sheet outdoors"],
  ["outdoors/pine-trail.jpg", "The Pine Loop", "A narrow trail through tall pines and bright green undergrowth"],
  ["outdoors/green-woods.jpg", "Early light", "Morning sun through green woods onto a path"],
  ["outdoors/misty-forest-light.jpg", "After the rain", "Sunbeams through mist between tall trees"],
  ["outdoors/shaded-path.jpg", "The shaded path", "A dirt path under leafy trees on a sunny day"],
  ["outdoors/red-earth-trail.jpg", "The ridge trail", "A red-earth trail between tall tree trunks"],
  ["kids/hammock-in-the-woods.jpg", "Camp week", "Four children around a hammock strung between trees"],
  ["kids/rope-swing.jpg", "The rope swing", "A child hanging from a rope swing while another child watches"],
  ["kids/friends-in-tall-grass.jpg", "Free day outdoors", "Three small children in tall grass at the edge of the woods"],
  ["kids/running-in-spring.jpg", "First warm day", "A child in a lilac jacket leaping off a rock onto the grass"],
];

async function storePng(q, org, file, kind) {
  const buf = fs.readFileSync(path.join(ROOT, file));
  const { width, height } = await require("sharp")(buf).metadata();
  const id = "pa_" + sha(`${org}|${kind}|image/png|`).slice(0, 8) + sha(buf).slice(0, 16);
  await q(`INSERT INTO portal_assets (id,org_id,kind,content_type,bytes,width,height,storage,data,is_public) VALUES ($1,$2,$3,'image/png',$4,$5,$6,'db',$7,TRUE)
           ON CONFLICT (id) DO UPDATE SET deleted_at = NULL, is_public = TRUE`, [id, org, kind, buf.length, width, height, buf.toString("base64")]);
  return `/portal-assets/${id}`;
}

async function dressWalkOrg(q, org) {
  const I = IDENTITY, c = I.colors;
  await q(`UPDATE orgs SET name=$2, legal_name=$3, ein=$4, receipt_address=$5, mission=$6, receipt_signature_name=$7, receipt_signature_title=$8,
             brand_primary=$9, brand_secondary=$10, logo_data=$11 WHERE id=$1`,
    [org, I.name, I.legalName, I.ein, I.address, I.mission, I.signer.name, I.signer.title, c.ground, c.accent,
      "data:image/png;base64," + fs.readFileSync(path.join(ROOT, "scripts/demo-assets/walk-logo.png")).toString("base64")]);   // receipts and letters print this copy
  const logo = await storePng(q, org, "scripts/demo-assets/walk-logo.png", "logo");
  const light = await storePng(q, org, "scripts/demo-assets/walk-logo-light.png", "logo");
  await q(`INSERT INTO portal_settings (org_id, enabled, display_name, primary_color, brand_ground, accent_color, button_color, background_tint, logo_url, logo_light_url, contact_email, footer_text)
           VALUES ($1, true, $2, $3, $3, $4, $5, $6, $7, $8, $9, $10)
           ON CONFLICT (org_id) DO UPDATE SET display_name=EXCLUDED.display_name, primary_color=EXCLUDED.primary_color, brand_ground=EXCLUDED.brand_ground,
             accent_color=EXCLUDED.accent_color, button_color=EXCLUDED.button_color, background_tint=EXCLUDED.background_tint, logo_url=EXCLUDED.logo_url,
             logo_data=NULL, logo_light_url=EXCLUDED.logo_light_url, contact_email=EXCLUDED.contact_email, footer_text=EXCLUDED.footer_text, updated_at=NOW()`,
    [org, I.name, c.ground, c.accent, c.button, c.paper, logo, light, I.contact, `${I.name} · ${I.address}`]);
  const { storeJpeg } = require("../seed/email1-demo");
  const stored = await Promise.all(PHOTOS.map(([file]) => storeJpeg(q, org, `assets/stock/${file}`)));
  for (const [i, [, title, alt]] of PHOTOS.entries()) {
    const a = stored[i];
    await q(`INSERT INTO media_items (id,org_id,kind,title,alt,asset_id,width,height,created_by,created_by_name) VALUES ($1,$2,'photo',$3,$4,$5,$6,$7,$8,$9)
             ON CONFLICT (id) DO UPDATE SET title=EXCLUDED.title, alt=EXCLUDED.alt, asset_id=EXCLUDED.asset_id, width=EXCLUDED.width, height=EXCLUDED.height, removed_at=NULL`,
      [`med_walk_p${String(i + 1).padStart(2, "0")}`, org, title, alt, a.id, a.width, a.height, BY, BY_NAME]);
  }
  return { name: I.name, photos: PHOTOS.length };
}

// What a screen shows as a title, in the tables a walk can make a row in.
const TITLED = [["giving_pages", "title"], ["events", "name"], ["campaigns", "name"], ["campaigns", "subject"], ["email_templates", "name"], ["email_templates", "subject"],
  ["auctions", "title"], ["auction_items", "title"], ["surveys", "title"], ["audiences", "name"], ["membership_levels", "name"], ["fin_funds", "name"], ["funds", "name"],
  ["appeals", "name"], ["impact_updates", "title"], ["volunteer_opportunities", "name"], ["volunteer_slots", "name"], ["peer_fundraisers", "name"], ["p2p_teams", "name"],
  ["programs", "name"], ["tasks", "title"], ["media_items", "title"], ["saved_reports", "name"], ["saved_dashboards", "name"]];

async function tidyWalkTitles(q, org) {
  const done = [];
  for (const [table, col] of TITLED) {
    const rows = (await q(`SELECT id, ${col} AS t FROM ${table} WHERE org_id=$1 AND ${col} ~* 'walk ' ORDER BY id`, [org])).filter(r => NAMES.isRunCoded(r.t));
    for (const r of rows) {
      const to = NAMES.pageTitle(done.length);
      await q(`UPDATE ${table} SET ${col}=$3 WHERE id=$1 AND org_id=$2`, [r.id, org, to]);
      // a page's hero repeats its title in the blocks; the code has only letters, digits and spaces, so it is the same text in JSON
      if (table === "giving_pages") await q(`UPDATE giving_pages SET draft=replace(draft::text,$3,$4)::jsonb, published=replace(published::text,$3,$4)::jsonb,
          draft_settings=replace(draft_settings::text,$3,$4)::jsonb WHERE id=$1 AND org_id=$2`, [r.id, org, r.t, to]);
      done.push({ table, id: r.id, from: r.t, to });
    }
  }
  // People a walk left behind (a run that stopped before its Undo).
  const people = (await q(`SELECT id, name FROM donors WHERE org_id=$1 AND name ~* '^walk ' ORDER BY id`, [org])).filter(r => NAMES.isRunCoded(r.name));
  for (const [i, r] of people.entries()) {
    const to = NAMES.personName(i);
    await q(`UPDATE donors SET name=$3 WHERE id=$1 AND org_id=$2`, [r.id, org, to]);
    done.push({ table: "donors", id: r.id, from: r.name, to });
  }
  return done;
}

module.exports = { dressWalkOrg, tidyWalkTitles, IDENTITY, PHOTOS };
