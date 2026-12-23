// server/shared/photoCuts.js · PHOTO-1 item 1. THE CUTS OF STEWARD'S OWN PHOTOS, MADE AHEAD OF TIME.
//
// scripts/ops/photo-cuts.js cuts every size of Steward's landscapes and stock photos once, in the repo, and lists
// them in photoCuts.json. Nothing here runs sharp: a request reads a file that is already there.
//
//   home(key)        Home's cuts of `landscape:<id>` or `stock:<id>`: { width, height, cuts: { 800: "/photos/home/…" … },
//                    blur }. The /photos/ files are the app's own (assets/home-photos/, copied into the client's build, served by Vercel's CDN);
//                    the API never serves them.
//   mailFile(id)     a landscape's morning-email cut (JPEG), a path on this server, or null
//   pageFile(id, w)  a stock photo's cut for a donor page at width w (480, 800; 1600 from an original), or null
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
let M = null;
const manifest = () => (M = M || (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, "photoCuts.json"), "utf8")); } catch { return { home: {}, mail: {}, page: {} }; } })());

function home(key) {
  const h = manifest().home[key];
  return h ? { width: h.width, height: h.height, cuts: h.cuts, blur: h.blur } : null;
}
const exists = rel => (rel && fs.existsSync(path.join(ROOT, rel)) ? path.join(ROOT, rel) : null);
const mailFile = id => exists(manifest().mail[id]);
const pageFile = (id, w) => exists((manifest().page[id] || {})[String(w)]);

module.exports = { home, mailFile, pageFile };
