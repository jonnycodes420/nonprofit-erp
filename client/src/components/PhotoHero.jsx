// components/PhotoHero.jsx · COMMS-4 item 6. HOW HOME AND EVERY HUB OPEN.
//
// The org's own photo (Brand and photos, else the real photo Steward picked for its kind of
// work: GET /org/hero) under the one ink gradient (T.heroInk), with the page's title and its
// first line in cream. Home, Communications, Fundraising, Volunteers and Events each pass
// their own title and line; none of them draws a header of its own.
//
// Its height is set before the photo arrives, so nothing under it moves. The gradient is drawn
// over ink, so the words are readable while the photo loads, and if it never does. Home says `wait`
// until its own reads are in: on a slow phone the photo took the line its numbers were waiting for.
import { useEffect, useState } from "react";
import { apiFetch } from "../api";
import { useChanged } from "../lib/changes";
import { T } from "./shared";

const FONT = "'DM Serif Display',Georgia,serif";
// Read once a visit, then shown at once on every hub; a new photo or brand reads it again.
let kept = null, asked = null, seen = null;   // seen: the photo already drawn this visit, so the next hub neither waits nor fades
const read = () => (asked = asked || apiFetch("/org/hero").then(r => (kept = (r && r.photo) || null)).catch(() => null).finally(() => { asked = null; }));

// The photo at about twice the width it is shown at, at most: a phone does not download a desktop's. One of
// Steward's comes with its address; the org's own is a path on this site (lib/assetUrl.js says where that is
// off the live site). Said here in one line because that file would be one more download on Home's first look.
const HERE = import.meta.env.VITE_ASSET_ORIGIN || (import.meta.env.PROD ? "" : import.meta.env.VITE_API_URL || "http://localhost:5601");
const sized = url => `${url[0] === "/" ? HERE : ""}${url}?w=${window.innerWidth <= 768 ? 800 : 1600}`;

// `gutter` is the side padding of the page it sits in, undone so the photo runs edge to edge.
const CSS = `
.photo-hero{position:relative;overflow:hidden;background:${T.ink};display:flex;align-items:flex-end;height:210px;box-sizing:border-box;margin:calc(-1 * var(--hero-top,20px)) calc(-1 * var(--page-r,var(--hero-gutter))) 20px calc(-1 * var(--hero-gutter));padding:0 var(--page-r,var(--hero-gutter)) 24px var(--hero-gutter);}
.photo-hero[data-tall="1"]{height:250px;}
.dash-root>.photo-hero{margin-bottom:4px!important;}
[data-testid="atlas-notes"]~*{--hero-top:0px;}   /* Atlas's note sits above the page: the photo starts under it */
.photo-hero img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:50% 32%;}
.photo-hero-ink{position:absolute;inset:0;background:${T.heroInk};}
.photo-hero-in{position:relative;width:100%;margin:0 auto;display:flex;align-items:flex-end;gap:20px;}
.photo-hero h1{font-family:${FONT};font-weight:400;font-size:40px;line-height:1.1;letter-spacing:-0.01em;margin:0;color:${T.inkInverse};overflow-wrap:anywhere;text-wrap:balance;}
.photo-hero-line{font-size:15.5px;line-height:1.45;margin-top:8px;color:${T.inkInverse};max-width:640px;min-height:1.45em;}
.photo-hero-act{flex-shrink:0;display:flex;align-items:center;gap:16px;}
.photo-hero-phone{display:none;}
@media (max-width:768px){
  .photo-hero,.photo-hero[data-tall="1"]{--hero-gutter:16px!important;height:170px;margin-bottom:14px;padding-bottom:18px;}
  .dash-root>.photo-hero{--hero-top:16px;margin-bottom:0!important;}
  .photo-hero h1{font-size:30px;}
  .photo-hero-in{flex-wrap:wrap;gap:8px 16px;}
  .photo-hero-line{font-size:14px;margin-top:5px;}
  .photo-hero-desk{display:none;}
  .photo-hero-phone{display:inline;}
}`;

export function useHeroPhoto() {
  const [photo, setPhoto] = useState(kept);
  const load = () => read().then(setPhoto);
  useEffect(() => { if (!kept) load(); }, []);
  useChanged(["org"], c => { if (!c || !c.kinds || c.kinds.has("org")) load(); });   // a gift changes every number here, and no photo
  return photo;
}

export default function PhotoHero({ title, line = "", phoneLine = null, actions = null, gutter = 32, tall = false, inner = null, titleProps = {}, lineProps = {}, testid = "photo-hero", wait = false }) {
  const photo = useHeroPhoto();
  const [broken, setBroken] = useState(null);   // the address that didn't load
  return (
    <header className="photo-hero" data-testid={testid} data-tall={tall ? "1" : undefined} data-hero-photo={photo && broken !== photo.url ? (photo.stock ? "stock" : "own") : "none"} style={{ "--hero-gutter": gutter + "px" }}>
      <style>{CSS}</style>
      {photo && broken !== photo.url && (!wait || seen === photo.url) && <img src={sized(photo.url)} alt="" style={{ opacity: seen === photo.url ? 1 : 0 }} onLoad={e => { if (seen === photo.url) return; seen = photo.url; e.currentTarget.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 350, fill: "forwards" }); }} onError={() => setBroken(photo.url)} />}
      <div className="photo-hero-ink" />
      <div className="photo-hero-in" style={inner ? { maxWidth: inner } : undefined}>
        <div style={{ flex: "1 1 auto", minWidth: 0 }}>
          <h1 {...titleProps}>{title}</h1>
          <div className="photo-hero-line" {...lineProps}>{phoneLine ? <><span className="photo-hero-desk">{line}</span><span className="photo-hero-phone">{phoneLine}</span></> : line}</div>
        </div>
        {actions && <div className="photo-hero-act">{actions}</div>}
      </div>
    </header>
  );
}
