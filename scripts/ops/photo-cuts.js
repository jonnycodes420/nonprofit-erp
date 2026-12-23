#!/usr/bin/env node
// scripts/ops/photo-cuts.js · PHOTO-1 item 1. EVERY SIZE OF STEWARD'S OWN PHOTOS IS MADE AHEAD OF TIME.
//
// Jonathan, 22 Dec: Home's photo was slow (1,903 ms on the server for one landscape: sharp cut it on the first request
// and kept it only in memory, so every deploy threw them all away) and soft (Steward's stock photos were 1,400 px wide,
// stretched to twice that on a laptop). Now every size a screen asks for is cut once, here, and kept in the repo:
//
//   home   each landscape (assets/landscapes/) and each group's Home photo (shared/stockPhotos.js HOME_STOCK, cut from
//          its 3,840 px original in assets/stock/originals/) at 800, 1600, 2400, 2880 and 3840 wide (never enlarged),
//          AVIF, in assets/home-photos/, which the client build copies to /photos/home/ (client/scripts/home-photos.mjs), so
//          Vercel serves them from the app's own address, through its CDN. Each file
//          name carries a hash of its source and its settings, so the address changes when the file does and can be
//          cached for good. With each, a tiny copy (`blur`, a data URI of a few hundred bytes) Home draws blurred in
//          its first frame.
//   mail   each landscape's morning-email cut (THREAD-4: 1200 by 560 JPEG), assets/landscapes/mail/, served by the API.
//   page   each stock photo at 480 and 800 (and 1600 from an original) as JPEG, assets/stock/cuts/, the sizes a donor
//          page asks /stock-photos/full/:id for (FIX-82), served by the API.
//
// The list of every cut is server/shared/photoCuts.json, which the server reads (server/shared/photoCuts.js).
//
//   node scripts/ops/photo-cuts.js           make what is missing or stale, write the manifest, remove stale files
//   node scripts/ops/photo-cuts.js --check   change nothing; exit 1 naming anything missing or stale
//                                            (tests/lib/stockPhotosCheck.js checkPhotoCuts runs the same check)
//
// AVIF at quality 60 against WebP at 82 (measured 22 Dec on the three skies, 3840 wide): mountain-ridges-sunset
// 251 KB against 302 KB, coastal-dunes 601 against 900, mountain-lake 621 against 887, PSNR equal or better, and on
// a contrast-stretched crop of the sky WebP shows its 16 px blocks as bands where AVIF stays smooth.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.join(__dirname, "..", "..");
const MANIFEST = path.join(ROOT, "server", "shared", "photoCuts.json");
const HOME_DIR = path.join(ROOT, "assets", "home-photos");   // only this script writes here; the client build copies it to /photos/home/
const MAIL_DIR = path.join(ROOT, "assets", "landscapes", "mail");
const PAGE_DIR = path.join(ROOT, "assets", "stock", "cuts");
const STOCK_DIR = path.join(ROOT, "assets", "stock");

const SETTINGS = Object.freeze({
  home: { widths: [800, 1600, 2400, 2880, 3840], format: "avif", quality: 60, effort: 4 },
  blur: { width: 32, format: "webp", quality: 40 },
  mail: { width: 1200, height: 560, quality: 72 },          // server/shared/landscapes.js MAIL
  page: { widths: [480, 800], originalWidths: [1600], quality: 72 },   // routes/stockPhotos.js stockAt
});

const sha = (...parts) => { const h = crypto.createHash("sha1"); for (const p of parts) h.update(p); return h.digest("hex"); };

// Every photo with its source file. The catalogs are the server's own.
async function sources() {
  const L = require(path.join(ROOT, "server", "shared", "landscapes.js"));
  const SP = await import(path.join(ROOT, "shared", "stockPhotos.js"));
  const home = [
    ...L.LANDSCAPES.map(l => ({ key: `landscape:${l.id}`, id: l.id, file: path.join(L.LANDSCAPE_DIR, l.file) })),
    ...SP.GROUP_KEYS.map(g => SP.homeStockFor(g)).map(p => ({ key: `stock:${p.id}`, id: p.id, file: path.join(STOCK_DIR, p.original) })),
  ];
  const mail = L.LANDSCAPES.map(l => ({ id: l.id, file: path.join(L.LANDSCAPE_DIR, l.file) }));
  const page = SP.STOCK_PHOTOS.map(p => ({ id: p.id, rel: p.file, file: path.join(STOCK_DIR, p.original || p.file), original: !!p.original }));
  return { home, mail, page };
}

// What the manifest should say, and the files it names, without encoding anything (fast: one hash per source).
async function plan() {
  const sharp = require("sharp");
  const S = await sources();
  const want = { home: {}, mail: {}, page: {} }, files = [];
  for (const s of S.home) {
    const bytes = fs.readFileSync(s.file);
    const meta = await sharp(bytes).metadata();
    const hash = sha(bytes, JSON.stringify(SETTINGS.home), JSON.stringify(SETTINGS.blur)).slice(0, 10);
    const widths = SETTINGS.home.widths.filter(w => w <= meta.width);
    if (!widths.includes(SETTINGS.home.widths[0])) widths.unshift(SETTINGS.home.widths[0]);
    const cuts = {};
    for (const w of widths) { cuts[w] = `/photos/home/${s.id}.${hash}-${w}.avif`; files.push({ kind: "home", src: s.file, w, out: path.join(HOME_DIR, `${s.id}.${hash}-${w}.avif`) }); }
    want.home[s.key] = { width: meta.width, height: meta.height, hash, cuts, blur: null, _src: s.file };
  }
  for (const s of S.mail) {
    const hash = sha(fs.readFileSync(s.file), JSON.stringify(SETTINGS.mail)).slice(0, 10);
    const rel = `assets/landscapes/mail/${s.id}.${hash}.jpg`;
    want.mail[s.id] = rel;
    files.push({ kind: "mail", src: s.file, out: path.join(ROOT, rel) });
  }
  for (const s of S.page) {
    const hash = sha(fs.readFileSync(s.file), JSON.stringify(SETTINGS.page)).slice(0, 10);
    const base = s.rel.replace(/\.jpg$/, "");
    want.page[s.id] = {};
    for (const w of [...SETTINGS.page.widths, ...(s.original ? SETTINGS.page.originalWidths : [])]) {
      const rel = `assets/stock/cuts/${base}.${hash}-${w}.jpg`;
      want.page[s.id][w] = rel;
      files.push({ kind: "page", src: s.file, w, out: path.join(ROOT, rel) });
    }
  }
  return { want, files };
}

const readManifest = () => { try { return JSON.parse(fs.readFileSync(MANIFEST, "utf8")); } catch { return null; } };
const strip = m => JSON.parse(JSON.stringify(m, (k, v) => (k === "_src" || k === "blur" ? undefined : v)));

// Everything wrong with what is on disk, as sentences. Empty when the cuts are current.
async function problems() {
  const { want, files } = await plan();
  const have = readManifest();
  const out = [];
  if (!have) return ["server/shared/photoCuts.json is missing: run node scripts/ops/photo-cuts.js"];
  if (JSON.stringify(strip({ home: have.home, mail: have.mail, page: have.page })) !== JSON.stringify(strip(want)))
    out.push("server/shared/photoCuts.json is not the cuts of the photos as they are now: run node scripts/ops/photo-cuts.js");
  for (const [k, v] of Object.entries(have.home || {})) if (!/^data:image\/webp;base64,/.test(v.blur || "")) out.push(`${k} has no tiny copy`);
  for (const f of files) if (!fs.existsSync(f.out)) out.push(`${path.relative(ROOT, f.out)} is missing`);
  return out;
}

async function make() {
  const sharp = require("sharp");
  const { want, files } = await plan();
  const old = readManifest() || { home: {} };
  for (const d of [HOME_DIR, MAIL_DIR, PAGE_DIR]) fs.mkdirSync(d, { recursive: true });
  let made = 0;
  for (const f of files) {
    if (fs.existsSync(f.out)) continue;
    fs.mkdirSync(path.dirname(f.out), { recursive: true });
    const img = sharp(f.src).rotate();
    if (f.kind === "home") await img.resize({ width: f.w, withoutEnlargement: true }).avif({ quality: SETTINGS.home.quality, effort: SETTINGS.home.effort }).toFile(f.out);
    else if (f.kind === "mail") await img.resize({ width: SETTINGS.mail.width, height: SETTINGS.mail.height, fit: "cover", position: "centre" }).jpeg({ quality: SETTINGS.mail.quality, mozjpeg: true, progressive: true }).toFile(f.out);
    else await img.resize({ width: f.w, withoutEnlargement: true }).jpeg({ quality: SETTINGS.page.quality, mozjpeg: true }).toFile(f.out);
    made++;
    process.stdout.write(`  made ${path.relative(ROOT, f.out)} (${Math.round(fs.statSync(f.out).size / 1024)} KB)\n`);
  }
  for (const [k, v] of Object.entries(want.home)) {
    v.blur = old.home && old.home[k] && old.home[k].hash === v.hash && old.home[k].blur ? old.home[k].blur
      : "data:image/webp;base64," + (await sharp(v._src).rotate().resize({ width: SETTINGS.blur.width }).webp({ quality: SETTINGS.blur.quality }).toBuffer()).toString("base64");
    delete v._src;
  }
  const manifest = { about: "PHOTO-1: every cut of Steward's own photos, made by scripts/ops/photo-cuts.js. Do not edit by hand.", settings: SETTINGS, ...want };
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 1) + "\n");
  // Files no cut names any more (an old hash) go.
  const keep = new Set(files.map(f => f.out));
  let removed = 0;
  const sweep = dir => { if (!fs.existsSync(dir)) return; for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) sweep(p); else if (!keep.has(p)) { fs.unlinkSync(p); removed++; } } };
  for (const d of [HOME_DIR, MAIL_DIR, PAGE_DIR]) sweep(d);
  console.log(`photo-cuts: ${made} made, ${removed} stale removed, ${files.length} in all`);
}

module.exports = { problems, SETTINGS };

if (require.main === module) {
  (async () => {
    if (process.argv.includes("--check")) {
      const p = await problems();
      if (p.length) { console.error("photo-cuts:\n  " + p.join("\n  ")); process.exit(1); }
      console.log("photo-cuts: every cut is current");
    } else await make();
  })().catch(e => { console.error(e); process.exit(1); });
}
