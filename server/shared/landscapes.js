// server/shared/landscapes.js · HUB-1 item 2. THE LANDSCAPES A DEMO ORG'S HOME OPENS ON.
//
// Jonathan, 20 Dec: demo orgs (Harborlight, the walk org and every seeded sample org) always open Home on a
// beautiful 4K landscape (mountains, coast, fields, forest at golden hour), never animals in cages or people's
// faces. Six, bundled in assets/landscapes/ at full resolution (3840 px wide or more) and served by
// GET /landscapes/:id (routes/stockPhotos.js) as a sized, compressed WebP, so Home still loads fast.
// Every one is under the Unsplash License, with its row, photographer and checks in assets/landscapes/LICENSES.md;
// tests/lib/stockPhotosCheck.js (checkLandscapes) holds the folder, this list and that file together.
//
// An org gets one by `orgs.home_photo = 'landscape:<id>'` (the seeds set it), and a Kind=Demo org with no
// choice of its own gets one by its id (pickFor), so no demo org ever opens on a flat color or a stray photo.
"use strict";
const path = require("path");
const crypto = require("crypto");

const LANDSCAPE_DIR = path.join(__dirname, "..", "..", "assets", "landscapes");

const LANDSCAPES = [
  { id: "mountain-ridges-sunset", file: "mountain-ridges-sunset.jpg", kind: "mountains", alt: "Layered mountain ridges fading into a warm sunset sky", photographer: "Sven Pieren", source: "https://unsplash.com/photos/mountain-ridges-under-warm-sky-ibikgDapcp4", license: "Unsplash License" },
  { id: "coastal-dunes-sunset", file: "coastal-dunes-sunset.jpg", kind: "coast", alt: "Grassy sand dunes above a wide beach at sunset", photographer: "Petr Vyšohlíd", source: "https://unsplash.com/photos/coastal-dunes-and-beach-at-sunset-9fqwGqGLUxc", license: "Unsplash License" },
  { id: "wheat-field-low-sun", file: "wheat-field-low-sun.jpg", kind: "fields", alt: "Green wheat field with the low sun setting behind a line of trees", photographer: "Dean Vallance", source: "https://unsplash.com/photos/green-field-under-blue-and-white-sky-during-sunset-2rINCqTV76g", license: "Unsplash License" },
  { id: "autumn-forest-golden-hour", file: "autumn-forest-golden-hour.jpg", kind: "forest", alt: "Autumn pine forest on rolling hills under a soft golden sky", photographer: "Adi Ulici", source: "https://unsplash.com/photos/a-scenic-view-of-a-forest-at-sunset-04E7-_ehLl4", license: "Unsplash License" },
  { id: "mountain-lake-sunrise", file: "mountain-lake-sunrise.jpg", kind: "lake", alt: "Low sun over a still mountain lake framed by pine trees", photographer: "Colin Lloyd", source: "https://unsplash.com/photos/the-sun-shines-on-a-mountain-lake-surrounded-by-pine-trees-4x8EBg02E6I", license: "Unsplash License" },
  { id: "golden-rolling-hills", file: "golden-rolling-hills.jpg", kind: "hills", alt: "Golden rolling hills with scattered oaks under a clear evening sky", photographer: "Spencer DeMera", source: "https://unsplash.com/photos/golden-rolling-hills-with-trees-1_Ut5JP1Q_E", license: "Unsplash License" },
];

// The widths a screen may ask for. A phone takes 800, a laptop 1600, a big or sharp screen 2400 or 3840.
const WIDTHS = [800, 1600, 2400, 2880, 3840];   // PHOTO-1: 2880, a laptop at 2x
// THREAD-4: the morning email's cut of a landscape (GET /landscapes/:id?mail=1): 1200 by 560 JPEG, a 600 px column at 2x.
const MAIL = Object.freeze({ width: 1200, height: 560, quality: 72 });
const byId = id => LANDSCAPES.find(l => l.id === id) || null;
const pickFor = orgId => LANDSCAPES.length ? LANDSCAPES[crypto.createHash("sha1").update(String(orgId)).digest()[0] % LANDSCAPES.length] : null;
const widthFor = w => WIDTHS.includes(Number(w)) ? Number(w) : 1600;

module.exports = { LANDSCAPES, LANDSCAPE_DIR, WIDTHS, MAIL, byId, pickFor, widthFor };
