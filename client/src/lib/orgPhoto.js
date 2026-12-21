// lib/orgPhoto.js · HUB-1 (was COMMS-4's PhotoHero). THE ORG'S PHOTO, READ ONCE A VISIT.
//
// GET /org/hero (server/org/brandUses.js): the photo Home opens on, as wallpaper (home/HomeHero.jsx). Only Home
// shows it as a header; a hub never does. The Volunteers screen also reads it, for the picture of a page that
// isn't made yet (a page a donor sees always carries a real photo), never as a header.
import { useEffect, useState } from "react";
import { apiFetch } from "../api";
import { useChanged } from "./changes";

// Read once a visit; a new photo or brand ("org") reads it again, and Change photo hands its answer in (setOrgPhoto).
let kept = null, asked = null;
const subs = new Set();
const read = () => (asked = asked || apiFetch("/org/hero").then(r => (kept = (r && r.photo) || null)).catch(() => null).finally(() => { asked = null; }));
export function setOrgPhoto(photo) { kept = photo || null; subs.forEach(f => f(kept)); }

// The photo at about the width it is drawn at, times the screen's sharpness, at most 3840: a phone does not download
// a desktop's. One of Steward's comes with its address; the org's own is a path on this site (lib/assetUrl.js says
// where that is off the live site), said here in one line because that file would be one more download on Home.
const HERE = import.meta.env.VITE_ASSET_ORIGIN || (import.meta.env.PROD ? "" : import.meta.env.VITE_API_URL || "http://localhost:5601");
export const photoWidth = () => { const px = window.innerWidth * Math.min(window.devicePixelRatio || 1, 2); return px <= 800 ? 800 : px <= 1600 ? 1600 : px <= 2400 ? 2400 : 3840; };
export const sizedPhoto = (url, w = photoWidth()) => `${url[0] === "/" ? HERE : ""}${url}?w=${w}`;

export function useHeroPhoto() {
  const [photo, setPhoto] = useState(kept);
  const load = () => read().then(setPhoto);
  useEffect(() => { subs.add(setPhoto); if (!kept) load(); return () => { subs.delete(setPhoto); }; }, []);
  useChanged(["org"], c => { if (!c || !c.kinds || c.kinds.has("org")) load(); });   // a gift changes every number here, and no photo
  return photo;
}
