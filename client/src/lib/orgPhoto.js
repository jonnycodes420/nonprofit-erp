// lib/orgPhoto.js · HUB-1 (was COMMS-4's PhotoHero). THE ORG'S PHOTO, READ ONCE A VISIT.
//
// GET /org/hero (server/org/brandUses.js): the photo Home opens on, as wallpaper (home/HomeHero.jsx). Only Home
// shows it as a header; a hub never does. The Volunteers screen also reads it, for the picture of a page that
// isn't made yet (a page a donor sees always carries a real photo), never as a header.
import { useEffect, useState } from "react";
import { apiFetch } from "../api";
import { useChanged } from "./changes";
import { earlyHero, heroDrawn } from "./heroPhotoEarly";

// Read once a visit; a new photo or brand ("org") reads it again, and Change photo hands its answer in (setOrgPhoto).
let kept = null, asked = null;
const subs = new Set();
const read = () => (asked = asked || apiFetch("/org/hero").then(r => { kept = (r && r.photo) || null; if (kept) heroDrawn(kept); return kept; }).catch(() => null).finally(() => { asked = null; }));
export function setOrgPhoto(photo) { kept = photo || null; if (kept) heroDrawn(kept); subs.forEach(f => f(kept)); }

// FIX-78: the sizing rule lives in lib/heroPhotoEarly.js (the app's first download asks for the photo with it).
export { photoWidth, sizedPhoto, heroSrc, heroPriority } from "./heroPhotoEarly";

export function useHeroPhoto() {
  // FIX-78: the shell's bundle has usually answered by the time Home draws, so the photo is in its first frame.
  const [photo, setPhoto] = useState(() => kept || (kept = earlyHero()));
  const load = () => read().then(setPhoto);
  useEffect(() => { subs.add(setPhoto); if (!kept) load(); return () => { subs.delete(setPhoto); }; }, []);
  useChanged(["org"], c => { if (!c || !c.kinds || c.kinds.has("org")) load(); });   // a gift changes every number here, and no photo
  return photo;
}
