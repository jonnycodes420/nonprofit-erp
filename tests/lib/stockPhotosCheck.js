// tests/lib/stockPhotosCheck.js · EDITOR-1. THERE IS ALWAYS A PHOTO, AND
// EVERY PHOTO IS LICENSED.
//
//   const S = require("./lib/stockPhotosCheck");
//   await S.checkLicenses();                         // folder <-> LICENSES.md, both ways
//   await S.checkMissionGroups();                    // the mission words pick the right group
//   await S.checkNewRowsGetStock({ base, token });   // a new giving page and a new event start with one
//
// Each throws one Error listing everything wrong, and returns a short summary
// when all is well. How each can fail (plant it to see red): delete a row from
// assets/stock/LICENSES.md, or drop a .jpg in assets/stock/<group>/ without a
// row (checkLicenses); remove "riding" from the animals words in
// shared/stockPhotos.js (checkMissionGroups); take the stockPictureForOrg call
// out of POST /giving-pages in routes/give.js or POST /events in routes/crm.js
// (checkNewRowsGetStock).
"use strict";
const fs = require("fs");
const path = require("path");
const { testNow, civilDay } = require("../clock");

const ROOT = path.join(__dirname, "..", "..");
const STOCK = path.join(ROOT, "assets", "stock");
const shared = () => import(path.join(ROOT, "shared", "stockPhotos.js"));

// Every photo file (thumbnails excluded: they are the same photos, small).
function photoFiles() {
  const out = [];
  for (const g of fs.readdirSync(STOCK, { withFileTypes: true })) {
    if (!g.isDirectory() || ["thumbs", "originals", "cuts"].includes(g.name)) continue;   // PHOTO-1: the same photos, bigger or cut
    for (const f of fs.readdirSync(path.join(STOCK, g.name))) if (!f.startsWith(".")) out.push(`${g.name}/${f}`);
  }
  return out.sort();
}
function licenseRows() {
  const md = fs.readFileSync(path.join(STOCK, "LICENSES.md"), "utf8");
  const lines = md.split("\n");
  const head = (lines.find(l => /^\|\s*File\s*\|/.test(l)) || "").split("|").slice(1, -1).map(x => x.trim().toLowerCase());
  const col = (c, name) => { const i = head.indexOf(name); return i < 0 ? "" : (c[i] || ""); };
  return lines.filter(l => /^\|\s*[a-z]+\/[^|]+\.jpg\s*\|/.test(l)).map(l => {
    const c = l.split("|").slice(1, -1).map(x => x.trim());
    return { file: col(c, "file"), group: col(c, "group"), photographer: col(c, "photographer"), photoId: col(c, "photo id"), source: col(c, "source"),
      license: col(c, "license"), checked: col(c, "checked"), fingerprint: col(c, "fingerprint"), alt: col(c, "alt text") };
  });
}

// FIX-60 · EVERY ROW IS ONE PHOTO, CHECKED ON ITS OWN PAGE. EDITOR-1 wrote the
// rows from search pages. A row now carries the photo's Unsplash ID (the last
// 11 characters of its photo-page URL), the date that page was opened and
// found to name this photographer under the Unsplash License (not Unsplash+),
// and a fingerprint of the image that ID served that day. The file must still
// be that image. No network here: the fingerprint is the offline evidence.
const PER_PHOTO_CHECKS_SINCE = "2026-10-30";
const FINGERPRINT_MAX_BITS = 60; // of 256: the same photo re-encoded is <= 32, two different photos >= 88
async function fingerprint(file) {
  const px = await require("sharp")(file).resize(17, 16, { fit: "fill" }).grayscale().raw().toBuffer();
  let bits = "";
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) bits += px[y * 17 + x] > px[y * 17 + x + 1] ? "1" : "0";
  return BigInt("0b" + bits).toString(16).padStart(64, "0");
}
function bitsApart(a, b) { let v = BigInt("0x" + a) ^ BigInt("0x" + b), n = 0; while (v) { n += Number(v & 1n); v >>= 1n; } return n; }
async function perPhotoProblems(rows, files) {
  const problems = [], seen = new Map();
  const today = civilDay();
  for (const r of rows) {
    if (!/^[A-Za-z0-9_-]{11}$/.test(r.photoId)) { problems.push(`${r.file}: no Unsplash photo ID ("${r.photoId}")`); continue; }
    if (seen.has(r.photoId)) problems.push(`${r.file}: photo ID ${r.photoId} is also ${seen.get(r.photoId)}`);
    seen.set(r.photoId, r.file);
    const m = /^https:\/\/unsplash\.com\/photos\/(?:[a-z0-9-]+-)?([A-Za-z0-9_-]{11})$/.exec(r.source);
    if (!m || m[1] !== r.photoId) problems.push(`${r.file}: source ${r.source} is not the photo page of ${r.photoId}`);
    if (/plus\.unsplash|unsplash\+/i.test(r.source + " " + r.license)) problems.push(`${r.file}: Unsplash+ is not free`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.checked) || r.checked < PER_PHOTO_CHECKS_SINCE || r.checked > today) problems.push(`${r.file}: not checked on its own photo page (Checked "${r.checked}")`);
    if (!/^[0-9a-f]{64}$/.test(r.fingerprint)) problems.push(`${r.file}: no fingerprint of the checked image`);
    else if (files.includes(r.file)) {
      const d = bitsApart(r.fingerprint, await fingerprint(path.join(STOCK, r.file)));
      if (d > FINGERPRINT_MAX_BITS) problems.push(`${r.file}: the file is not the photo that was checked (${d} of 256 bits apart)`);
      const thumb = path.join(STOCK, "thumbs", r.file);
      const dt = fs.existsSync(thumb) ? bitsApart(r.fingerprint, await fingerprint(thumb)) : 0;
      if (dt > FINGERPRINT_MAX_BITS) problems.push(`thumbs/${r.file}: the thumbnail is not the photo that was checked (${dt} of 256 bits apart)`);
    }
  }
  return problems;
}

async function checkLicenses() {
  const SP = await shared();
  const problems = [];
  const files = photoFiles(), rows = licenseRows();
  const rowFiles = new Set(rows.map(r => r.file));
  for (const f of files) if (!rowFiles.has(f)) problems.push(`${f} has no row in LICENSES.md`);
  for (const r of rows) {
    if (!files.includes(r.file)) problems.push(`LICENSES.md names ${r.file}, which is not in assets/stock`);
    if (!SP.STOCK_LICENSES.includes(r.license)) problems.push(`${r.file}: license "${r.license}" is not Unsplash or Pexels`);
    if (!r.photographer || !/^https:\/\/(unsplash\.com|www\.pexels\.com)\//.test(r.source)) problems.push(`${r.file}: photographer or source missing`);
    if (!r.alt) problems.push(`${r.file}: no alt text`);
    if (r.group !== r.file.split("/")[0]) problems.push(`${r.file}: group "${r.group}" is not its folder`);
  }
  problems.push(...await perPhotoProblems(rows, files));
  const byFile = new Map(rows.map(r => [r.file, r]));
  for (const p of SP.STOCK_PHOTOS) {
    const r = byFile.get(p.file);
    if (r && (r.photographer !== p.photographer || r.source !== p.source)) problems.push(`${p.file}: shared/stockPhotos.js credits ${p.photographer} ${p.source}, LICENSES.md ${r.photographer} ${r.source}`);
  }
  const catFiles = new Set(SP.STOCK_PHOTOS.map(p => p.file));
  for (const f of files) if (!catFiles.has(f)) problems.push(`${f} is not in shared/stockPhotos.js`);
  for (const p of SP.STOCK_PHOTOS) {
    if (!files.includes(p.file)) problems.push(`the catalog names ${p.file}, which is not in assets/stock`);
    if (!fs.existsSync(path.join(STOCK, SP.thumbFile(p)))) problems.push(`${p.file} has no thumbnail`);
  }
  for (const g of SP.GROUP_KEYS) if (SP.stockFor(g, 99).length < 3) problems.push(`group ${g} has fewer than 3 photos`);
  if (problems.length) throw new Error("Stock photos and their licenses disagree:\n  " + problems.join("\n  "));
  return { files: files.length, rows: rows.length };
}

// The mapping, decided: riding means horses, so "therapeutic riding for kids
// with disabilities" is Animals and horses (riding, therap and kids score one
// each; the tie goes to the group listed first).
const MISSIONS = [
  ["Therapeutic riding for kids with disabilities", null, "animals"],
  ["A community food pantry for the north side", null, "food"],
  ["Our church feeds the spirit", null, "faith"],
  ["", null, "community"],
  [null, null, "community"],
  ["Transformative arts education for underserved NYC youth", null, "arts"],
  ["After-school mentoring for teens", null, "kids"],
  ["Free clinic care for every patient", null, "health"],
  ["Protecting the river and its watershed", null, "outdoors"],
  ["", "https://www.northshorehumane.org", "animals"],
];
async function checkMissionGroups() {
  const SP = await shared();
  const wrong = MISSIONS.map(([m, w, want]) => [m, w, want, SP.missionGroup(m, w)]).filter(r => r[2] !== r[3]);
  if (wrong.length) throw new Error("missionGroup chose wrong:\n  " + wrong.map(([m, w, want, got]) => `"${m || ""}"${w ? " " + w : ""}: wanted ${want}, got ${got}`).join("\n  "));
  return { checked: MISSIONS.length };
}

// A new giving page and a new event, made through the API as an admin of an
// org, come back with a stock cover: a /portal-assets/ path, meta.stock true,
// alt text, and a photo from the group the org's own mission picks.
async function checkNewRowsGetStock({ base, token, mission, website, q } = {}) {
  const SP = await shared();
  const headers = { "Content-Type": "application/json", Authorization: "Bearer " + token };
  const api = async (m, p, b) => {
    const r = await fetch(base + p, { method: m, headers, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  if (mission === undefined && q) {
    const me = await api("GET", "/me");
    const orgId = me.body && (me.body.org ? me.body.org.id : me.body.orgId);
    const [o] = await q("SELECT mission, website FROM orgs WHERE id=$1", [orgId]);
    mission = o && o.mission; website = o && o.website;
  }
  const group = SP.missionGroup(mission, website);
  const groupAlts = new Set(SP.stockFor(group, 99).map(p => p.alt));
  const problems = [];
  const stamp = testNow().toString(36);

  const gp = await api("POST", "/giving-pages", { title: "Stock check " + stamp });
  if (gp.status !== 201) problems.push(`POST /giving-pages answered ${gp.status}`);
  else {
    const pg = gp.body, meta = pg.image_meta || {};
    if (!/^\/portal-assets\/pa_[a-f0-9]{24}$/.test(pg.image_url || "")) problems.push(`the new giving page has no stored photo (${pg.image_url})`);
    if (meta.stock !== true) problems.push("the new giving page's photo is not marked stock");
    if (!groupAlts.has(meta.alt)) problems.push(`the new giving page's photo is not from ${group} ("${meta.alt}")`);
    const settings = await api("GET", `/giving-pages/${pg.id}/page`);
    const ds = settings.body && (settings.body.draftSettings || settings.body.settings);
    if (!ds || ds.imageUrl !== pg.image_url || !ds.imageMeta || ds.imageMeta.stock !== true) problems.push("the editor's settings do not carry the stock photo and its mark");
  }

  const ev = await api("POST", "/events", { name: "Stock check " + stamp, eventType: "gala", date: "2027-03-14" });
  if (ev.status !== 200) problems.push(`POST /events answered ${ev.status}`);
  else {
    const e = ev.body, meta = e.hero_meta || {};
    if (!/^\/portal-assets\/pa_[a-f0-9]{24}$/.test(e.hero_image_url || "")) problems.push(`the new event has no stored photo (${e.hero_image_url})`);
    if (meta.stock !== true) problems.push("the new event's photo is not marked stock");
    if (!groupAlts.has(meta.alt)) problems.push(`the new event's photo is not from ${group} ("${meta.alt}")`);
    const pic = await api("GET", `/pictures/event_cover/${e.id}`);
    if (!pic.body.picture || pic.body.picture.stock !== true) problems.push("GET /pictures/event_cover does not say the photo is stock");
    // Replacing it with the org's own photo takes the mark away; a client
    // cannot keep "stock" on a photo that is not one.
    const own = await api("POST", "/pictures/upload", { image: await tinyJpeg() });
    if (own.status === 200) {
      await api("PUT", `/pictures/event_cover/${e.id}`, { picture: { url: own.body.url, alt: "Our own", stock: true } });
      const after = await api("GET", `/pictures/event_cover/${e.id}`);
      if (after.body.picture && after.body.picture.stock) problems.push("an uploaded photo kept the stock mark");
    }
  }

  const lib = await api("GET", "/stock-photos");
  if (lib.status !== 200 || lib.body.suggested !== group || !lib.body.groups || lib.body.groups[0].key !== group) problems.push(`GET /stock-photos did not lead with ${group}`);
  else {
    const t = await fetch(base + lib.body.groups[0].photos[0].thumb);
    if (t.status !== 200 || !/image\/jpeg/.test(t.headers.get("content-type") || "")) problems.push("a stock thumbnail did not load");
  }

  if (problems.length) throw new Error("New rows and their stock photos:\n  " + problems.join("\n  "));
  return { group, giving: gp.body && gp.body.id, event: ev.body && ev.body.id };
}

// A small real photo for the upload door (made, not checked in).
async function tinyJpeg() {
  const buf = await require("sharp")({ create: { width: 800, height: 500, channels: 3, background: { r: 13, g: 92, b: 58 } } }).jpeg().toBuffer();
  return "data:image/jpeg;base64," + buf.toString("base64");
}

// HUB-1: the landscapes a demo org's Home opens on. Folder <-> assets/landscapes/LICENSES.md <-> the catalog in
// server/shared/landscapes.js, all three ways; each photo 3840 px wide or more, its row's fingerprint within
// FINGERPRINT_MAX_BITS of the file. Plant to see red: drop a row from that LICENSES.md, or a catalog entry.
async function checkLandscapes() {
  const dir = path.join(ROOT, "assets", "landscapes");
  const files = fs.readdirSync(dir).filter(f => f.endsWith(".jpg")).sort();
  const md = fs.readFileSync(path.join(dir, "LICENSES.md"), "utf8");
  const rows = md.split("\n").filter(l => /^\|\s*[a-z0-9-]+\.jpg\s*\|/.test(l)).map(l => l.split("|").slice(1, -1).map(x => x.trim()));
  const cat = require(path.join(ROOT, "server", "shared", "landscapes.js")).LANDSCAPES;
  const bad = [];
  for (const f of files) if (!rows.find(r => r[0] === f)) bad.push(`${f} has no LICENSES.md row`);
  for (const f of files) if (!cat.find(c => c.file === f)) bad.push(`${f} is not in server/shared/landscapes.js`);
  for (const r of rows) {
    const [file, , photographer, id, source, license, checked, , fp] = r;
    if (!files.includes(file)) { bad.push(`row ${file} has no photo`); continue; }
    if (!photographer || !id || !source.endsWith(id) || license !== "Unsplash License" || !/^\d{4}-\d{2}-\d{2}$/.test(checked)) bad.push(`row ${file} is missing its photographer, ID, source, license or checked day`);
    const meta = await require("sharp")(path.join(dir, file)).metadata();
    if (meta.width < 3840) bad.push(`${file} is ${meta.width} px wide, under 3840`);
    const apart = bitsApart(fp, await fingerprint(path.join(dir, file)));
    if (apart > FINGERPRINT_MAX_BITS) bad.push(`${file} is ${apart} bits from its row's fingerprint`);
  }
  for (const c of cat) if (!files.includes(c.file)) bad.push(`catalog ${c.id} has no photo`);
  if (cat.length !== 6) bad.push(`${cat.length} landscapes in the catalog; the brief says six`);
  if (bad.length) throw new Error(bad.join("; "));
  return `${files.length} landscapes, each with its row, its catalog entry and 3840 px or more`;
}

// PHOTO-1: every photo Home can open on is 3,840 px wide or more, and every size of it is made ahead of time. Home
// opens on a landscape (checked above) or on its group's photo (shared/stockPhotos.js HOME_STOCK), which is cut from
// its original in assets/stock/originals/: that original must be the photo its LICENSES.md row was checked as (within
// FINGERPRINT_MAX_BITS) and at least MIN_HOME_WIDTH wide. And server/shared/photoCuts.json must be the cuts of the
// photos as they are now, with every file it names (scripts/ops/photo-cuts.js --check).
// Plant to see red: point a HOME_STOCK entry at a photo with no original (its 1,400 px copy is all it has), or
// replace an original with a 2,560 px copy, or delete one file in assets/home-photos/.
const MIN_HOME_WIDTH = 3840;
async function checkHomePhotos() {
  const SP = await shared();
  const rows = new Map(licenseRows().map(r => [r.file, r]));
  const bad = [];
  for (const g of SP.GROUP_KEYS) {
    const p = SP.homeStockFor(g);
    if (!p || p.group !== g) { bad.push(`${g}: no Home photo of its own group`); continue; }
    if (!p.original) { bad.push(`${p.id}: Home opens on it, and it has no original (its ${p.file} is 1,400 px)`); continue; }
    const file = path.join(STOCK, p.original);
    if (!fs.existsSync(file)) { bad.push(`${p.id}: ${p.original} is missing`); continue; }
    const meta = await require("sharp")(file).metadata();
    if (meta.width < MIN_HOME_WIDTH) bad.push(`${p.original} is ${meta.width} px wide, under ${MIN_HOME_WIDTH}`);
    const r = rows.get(p.file);
    const apart = r ? bitsApart(r.fingerprint, await fingerprint(file)) : 256;
    if (apart > FINGERPRINT_MAX_BITS) bad.push(`${p.original} is not the photo its LICENSES.md row was checked as (${apart} bits apart)`);
  }
  if (!bad.length) bad.push(...await require("../../scripts/ops/photo-cuts").problems());   // the cuts of the photos above
  if (bad.length) throw new Error(bad.join("; "));
  return `${SP.GROUP_KEYS.length} Home photos at ${MIN_HOME_WIDTH} px or more, every size cut ahead of time`;
}

module.exports = { checkHomePhotos, checkLandscapes, checkLicenses, checkMissionGroups, checkNewRowsGetStock, photoFiles, licenseRows, fingerprint };
