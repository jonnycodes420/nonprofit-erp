// client/scripts/home-photos.mjs · PHOTO-1 item 1. HOME'S PHOTOS, SERVED FROM THE APP'S OWN ADDRESS.
//
// Every size of Steward's own photos is cut once, in the repo, by scripts/ops/photo-cuts.js into assets/home-photos/
// (images over 500 KB live under assets/, arch-check's big-images rule). This copies them into the build at
// /photos/home/, so Vercel serves them through its CDN. Each name carries a hash of its source, so the address changes
// when the file does, and vercel.json caches /photos/home/ for good.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const from = path.join(here, "..", "..", "assets", "home-photos");
const to = path.join(here, "..", "dist", "photos", "home");
fs.mkdirSync(to, { recursive: true });
let n = 0;
for (const f of fs.readdirSync(from)) if (f.endsWith(".avif")) { fs.copyFileSync(path.join(from, f), path.join(to, f)); n++; }
if (!n) { console.error("home-photos: no cuts in assets/home-photos (run node scripts/ops/photo-cuts.js)"); process.exit(1); }
console.log(`home-photos: ${n} of Home's photo cuts copied into dist/photos/home`);
