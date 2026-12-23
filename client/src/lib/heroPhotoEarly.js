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
const KEY = "steward:hero", W = [800, 1600, 2400, 2880, 3840];
const addr = p => (p[0] === "/" && !p.startsWith("/photos/home/") ? HERE : "") + p;
const phone = () => innerWidth <= 768;   // HomeHero.jsx WALL_CSS's phone width
export const heroPriority = () => (phone() ? "low" : "auto");

// The old way, for a photo with no cuts yet (an org's photo chosen before PHOTO-1): the server cuts it on request.
export const photoWidth = () => { const px = innerWidth * Math.min(devicePixelRatio || 1, 2); return W.find(w => px <= w) || 3840; };
export const sizedPhoto = (url, w = photoWidth()) => `${addr(url)}?w=${w}`;

// The address Home draws: the first cut that covers the pixels the photo covers (the screen's width, or on a laptop the
// width a cover crop draws it at: the wall is max(720px, 100vh) tall, a landscape's picture 126% of that, times the
// screen's sharpness), else the biggest there is.
export function heroSrc(ph) {
  if (!ph) return "";
  const c = ph.cuts || {}, ws = Object.keys(c).map(Number).sort((a, b) => a - b);
  if (!ws.length) return sizedPhoto(ph.url);
  const need = Math.ceil((phone() || !ph.width || !ph.height ? innerWidth : Math.max(innerWidth, Math.max(720, innerHeight) * (ph.landscape ? 1.26 : 1) * ph.width / ph.height)) * (devicePixelRatio || 1));
  return addr(c[ws.find(w => w >= need) || ws[ws.length - 1]]);
}

const orgId = () => { try { return (JSON.parse(localStorage.getItem("npe_org")) || {}).id || ""; } catch { return ""; } };
let early = null;
const warming = new Set();
function warm(src) {
  if (!src || warming.has(src) || typeof Image === "undefined") return;
  const img = new Image();
  img.fetchPriority = heroPriority();
  img.decoding = "async";
  img.src = src;
  warming.add(src);
}
// As the page opens on Home: the photo this browser drew last time for this org (never another org's) starts
// downloading before any data answers.
export function warmRemembered(home) {
  if (home) try { const r = JSON.parse(localStorage.getItem(KEY)); if (r && r.src && r.org && r.org === orgId()) warm(r.src); } catch { /* private mode */ }
}

// The photo the first bundle answered, or null when it hasn't (or couldn't).
export const earlyHero = () => early;

// Home drew this photo (or Change photo chose it): the next visit starts with it.
export function heroDrawn(ph) {
  try { const org = orgId(); if (org && ph) localStorage.setItem(KEY, JSON.stringify({ org, src: heroSrc(ph), blur: ph.blur || null })); } catch { /* private mode */ }
}

// The first bundle has answered (lib/bootReads.js startBootReads). `home`: the app opened on Home, so the photo
// starts downloading now, at the same address Home's <img> asks for, and is in the browser's cache when Home draws.
export function heroLanded(bundle, home) {
  const r = bundle && bundle["/org/hero"], ph = r && r.status === 200 && r.body && r.body.photo;
  if (!ph || !ph.url) return;
  early = ph;
  heroDrawn(ph);
  if (home) warm(heroSrc(ph));
}
