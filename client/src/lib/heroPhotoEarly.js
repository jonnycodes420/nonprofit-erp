// lib/heroPhotoEarly.js · FIX-78 item 1, PHOTO-1 items 3 and 4. HOME'S PHOTO IS ASKED FOR WHEN THE APP LOADS, AT THE
// SIZE OF THE SCREEN.
//
// FIX-78: GET /org/hero rides in the first bundle (lib/homeReads.js BOOT_BUNDLE), and its answer is kept here for Home
// (lib/orgPhoto.js); when the app opens on Home the photo starts downloading as soon as its address is known.
// PHOTO-1: every size of the photo is made ahead of time (`cuts`, 800 to 3840 wide), and Home takes the first that
// covers the screen's real pixels (on a laptop, what the photo is drawn across: it covers a box taller than the
// screen is wide), never a bigger one than there is. The address Home last drew is remembered on this browser
// (`steward:hero`, for this org only, cleared on sign out by lib/signOutClear.js), and the next visit starts
// downloading it as the page opens, before any data answers. On a laptop it downloads at normal priority; on a phone
// it stays low, so Home's numbers come first and its first look keeps its limit. This file is in the app's first
// download (main.jsx), so it stays small.

// The org's own photo is a path on the API (lib/assetUrl.js says where that is off the live site), said here in one
// line because that file would be one more download on Home. Steward's own cuts (/photos/home/) are the app's own files.
const HERE = import.meta.env.VITE_ASSET_ORIGIN || (import.meta.env.PROD ? "" : import.meta.env.VITE_API_URL || "http://localhost:5601");
const KEY = "steward:hero";
const PHONE = 768;   // HomeHero.jsx WALL_CSS's phone width
const addr = p => (p[0] === "/" && !p.startsWith("/photos/home/") ? HERE : "") + p;
const phone = () => window.innerWidth <= PHONE;
export const heroPriority = () => (phone() ? "low" : "auto");

// The old way, for a photo with no cuts yet (an org's photo chosen before PHOTO-1): the server cuts it on request.
export const photoWidth = () => { const px = window.innerWidth * Math.min(window.devicePixelRatio || 1, 2); return px <= 800 ? 800 : px <= 1600 ? 1600 : px <= 2400 ? 2400 : px <= 2880 ? 2880 : 3840; };
export const sizedPhoto = (url, w = photoWidth()) => `${addr(url)}?w=${w}`;

// The pixels the photo covers: the screen's width, or on a laptop the width a cover crop draws it at (the wall is
// max(720px, 100vh) tall, a landscape's picture 126% of that), times the screen's sharpness.
export function heroPixels(photo) {
  const dpr = window.devicePixelRatio || 1, vw = window.innerWidth;
  if (phone() || !photo || !photo.width || !photo.height) return Math.ceil(vw * dpr);
  const tall = Math.max(720, window.innerHeight) * (photo.landscape ? 1.26 : 1);
  return Math.ceil(Math.max(vw, tall * (photo.width / photo.height)) * dpr);
}
// The address Home draws: the first cut that covers the screen's real pixels, else the biggest there is.
export function heroSrc(photo) {
  if (!photo) return "";
  const ws = Object.keys(photo.cuts || {}).map(Number).sort((a, b) => a - b);
  if (!ws.length) return sizedPhoto(photo.url);
  const need = heroPixels(photo);
  return addr(photo.cuts[ws.find(w => w >= need) || ws[ws.length - 1]]);
}

const orgId = () => { try { return (JSON.parse(localStorage.getItem("npe_org") || "null") || {}).id || ""; } catch { return ""; } };
function remember(photo) {
  try { const org = orgId(); if (org && photo) localStorage.setItem(KEY, JSON.stringify({ org, src: heroSrc(photo), blur: photo.blur || null })); } catch { /* private mode */ }
}
// The photo this browser last drew for this org, or null (another org's is never used).
export function rememberedHero() {
  try { const r = JSON.parse(localStorage.getItem(KEY) || "null"); return r && r.src && r.org && r.org === orgId() ? r : null; } catch { return null; }
}

let early = null;
const warming = [];
function warm(src) {
  if (!src || typeof Image === "undefined" || warming.some(i => i.src.endsWith(src))) return;
  const img = new Image();
  img.fetchPriority = heroPriority();
  img.decoding = "async";
  img.src = src;
  warming.push(img);
}
// As the page opens on Home: the photo this browser drew last time starts downloading before any data answers.
export function warmRemembered(home) { if (home) { const r = rememberedHero(); if (r) warm(r.src); } }

// The photo the first bundle answered, or null when it hasn't (or couldn't).
export const earlyHero = () => early;

// The first bundle has answered (lib/bootReads.js startBootReads). `home`: the app opened on Home, so the photo
// starts downloading now, at the same address Home's <img> asks for, and is in the browser's cache when Home draws.
export function heroLanded(bundle, home) {
  const r = bundle && bundle["/org/hero"];
  const photo = r && r.status === 200 && r.body && r.body.photo;
  if (!photo || !photo.url) return;
  early = photo;
  heroDrawn(photo);
  if (home) warm(heroSrc(photo));
}
// Home drew this photo (or Change photo chose it): the next visit starts with it.
export const heroDrawn = photo => remember(photo);
