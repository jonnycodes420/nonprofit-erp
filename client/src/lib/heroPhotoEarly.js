// lib/heroPhotoEarly.js · FIX-78 item 1. HOME'S PHOTO IS ASKED FOR WHEN THE APP LOADS, NOT WHEN HOME DRAWS.
//
// Jonathan, 21 Dec: Home opened on the plain grey ground and the photo came about a second later, because the
// wallpaper waited for every read the right column makes. Now GET /org/hero rides in the shell's bundle
// (lib/homeReads.js SHELL_READS), which leaves with the page, and its answer is kept here for Home
// (lib/orgPhoto.js). When the app opens on Home, the photo itself starts downloading as soon as its address is
// known, at low priority, so Home's numbers still go first on a slow phone. This file is in the app's first
// download (main.jsx), so it stays small: the sizing rule is here, and lib/orgPhoto.js reads it from here.

// The photo at about the width it is drawn at, times the screen's sharpness, at most 3840: a phone does not download
// a desktop's. One of Steward's comes with its address; the org's own is a path on this site (lib/assetUrl.js says
// where that is off the live site), said here in one line because that file would be one more download on Home.
const HERE = import.meta.env.VITE_ASSET_ORIGIN || (import.meta.env.PROD ? "" : import.meta.env.VITE_API_URL || "http://localhost:5601");
export const photoWidth = () => { const px = window.innerWidth * Math.min(window.devicePixelRatio || 1, 2); return px <= 800 ? 800 : px <= 1600 ? 1600 : px <= 2400 ? 2400 : 3840; };
export const sizedPhoto = (url, w = photoWidth()) => `${url[0] === "/" ? HERE : ""}${url}?w=${w}`;

let early = null, warming = null;
// The photo the shell's bundle answered, or null when it hasn't (or couldn't).
export const earlyHero = () => early;

// The shell's bundle has answered (lib/bootReads.js startShellReads). `home`: the app opened on Home, so the photo
// starts downloading now, at the same address Home's <img> asks for, and is in the browser's cache when Home draws.
export function heroLanded(bundle, home) {
  const r = bundle && bundle["/org/hero"];
  const photo = r && r.status === 200 && r.body && r.body.photo;
  if (!photo || !photo.url) return;
  early = photo;
  if (!home || typeof Image === "undefined") return;
  warming = new Image();
  warming.fetchPriority = "low";
  warming.decoding = "async";
  warming.src = sizedPhoto(photo.url);
}
