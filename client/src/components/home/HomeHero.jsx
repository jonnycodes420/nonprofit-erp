// home/HomeHero.jsx · HUB-1 item 2 and 3 (approved by Jonathan, 20 Dec; mockup home-wallpaper.png). HOW HOME OPENS.
//
// The org's photo fills Home's whole background as wallpaper: darker at the top behind the greeting, fading into
// cream by about two thirds down, with no banner block and no hard edge. The five, the panel and the right-hand
// cards sit on it as white cards with a soft shadow (WALL_CSS, read by Dashboard.jsx on Home only). The photo is
// the one GET /org/hero answers (lib/orgPhoto.js): the one Change photo chose, a 4K landscape for a demo org, the
// org's own from Brand and photos, else the real one picked for its kind of work. Never a flat color.
//
// Home is the only screen with a photo. A hub opens with its title on cream (shared.jsx HubTitle), and no other
// screen gets a photo header unless Jonathan approved a mockup of that exact screen (tests/clickability.test.js).
//
// Change photo (admins only; nobody else sees it) sits quietly at the top right of Home's main area and opens the
// picker from Brand and photos. It loads that picker only when pressed: Home's first look is on its budget.
import { lazy, Suspense, useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { retryImport } from "../../lib/lazyRetry";
import { heroPriority, heroSrc, setOrgPhoto, sizedPhoto, useHeroPhoto } from "../../lib/orgPhoto";
import { takePhotoStep } from "../../lib/photoStep";
import { T, alpha } from "../shared";

const MediaPicker = lazy(() => retryImport(() => import("../MediaPicker")));
const PhotoStep = lazy(() => retryImport(() => import("./PhotoStep")));   // THREAD-4: the setup step, loaded only when asked
const FONT = "var(--font-serif)";
const act = { background: "transparent", border: "none", padding: 0, color: T.inkInverse, fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", textDecoration: "underline", textUnderlineOffset: 3, textShadow: "0 1px 2px rgba(15,26,18,0.45)" };
let seen = null;   // the photo already drawn this visit: coming back to Home neither waits nor fades

// The wallpaper, and the cards that sit on it. `.home-walled` is Home's dash-root.
// FIX-74 item 2: the fade behind the greeting holds at 60% ink down past the date line (about a quarter of the
// wall, desktop and phone), so white words meet 4.5:1 even over a pure-white sky: 60% ink over white is
// luminance 0.18, and (1.05 / 0.23) = 4.6. It eases off below the words, so the land still shows above the cards.
export const WALL_CSS = `
.home-walled{position:relative;isolation:isolate;}
.home-walled>:not(.home-wall){position:relative;z-index:1;}
.home-wall{position:absolute;top:0;left:0;right:0;height:max(720px,100vh);z-index:0;overflow:hidden;background:${T.ground};pointer-events:none;}
.home-wall img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:50% 40%;}
.home-wall-shade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(var(--t-shade,15,26,18),0.64) 0%,rgba(var(--t-shade,15,26,18),0.6) 27%,rgba(var(--t-shade,15,26,18),0.3) 36%,rgba(var(--t-shade,15,26,18),0.06) 42%,rgba(var(--t-shade,15,26,18),0) 47%),linear-gradient(180deg,${alpha(T.ground, "00")} 46%,${alpha(T.ground, "8c")} 57%,${alpha(T.ground, "e6")} 65%,${T.ground} 71%);}
.home-wall img[data-lift]{top:-26%;height:126%;}
.home-wall img.home-wall-blur{filter:blur(24px);transform:scale(1.06);}   /* PHOTO-1: the tiny copy, under the sharp one until it lands */   /* a landscape: its sky is the top half, so the land rises into the gap between the greeting and the cards */
.home-greet{width:100%;max-width:1152px;margin:0 auto;box-sizing:border-box;padding:56px 0 min(124px,14vh);position:relative;}
.home-greet h1{font-family:${FONT};font-weight:400;font-size:52px;line-height:1.08;letter-spacing:-0.015em;margin:0;color:${T.inkInverse};text-shadow:0 1px 12px rgba(var(--t-shade,15,26,18),0.35);overflow-wrap:anywhere;text-wrap:balance;}
.home-greet-line{font-size:16.5px;line-height:1.5;margin-top:12px;color:${T.inkInverse};max-width:640px;min-height:1.5em;text-shadow:0 1px 6px rgba(var(--t-shade,15,26,18),0.45);}
.home-greet-act{position:absolute;top:8px;right:0;display:flex;align-items:center;gap:18px;}
.home-walled .home-shell{background:transparent;border:none;overflow:visible;gap:24px;}
.home-walled .home-shell-top{gap:24px;}
.home-walled .home-shell-top>:first-child,.home-walled .home-shell-lower{background:${T.white};border-radius:16px;box-shadow:0 1px 2px rgba(var(--t-shade,15,26,18),0.06),0 10px 30px rgba(var(--t-shade,15,26,18),0.12);}
.home-walled .home-shell-lower{border-top:none;padding-top:32px;}
.home-walled .home-rail{background:transparent;border:none;padding:0;}
.home-walled .home-rail [data-testid="home-rail"]>*{box-shadow:0 1px 2px rgba(var(--t-shade,15,26,18),0.06),0 10px 30px rgba(var(--t-shade,15,26,18),0.12);border-color:transparent;}
@media (min-width:1100px){.home-walled .home-shell-top{column-gap:24px;}}
@media (max-width:768px){
  .home-wall{height:max(560px,85vh);}
  .home-greet{padding:20px 0 14px;}
  .home-greet h1{font-size:34px;}
  .home-greet-line{font-size:14.5px;margin-top:6px;}
  .home-greet-act{position:static;margin-top:12px;flex-wrap:wrap;}
  .home-walled .home-rail{padding:0!important;}
  .home-walled .ask-try{color:${T.inkInverse}!important;text-shadow:0 1px 6px rgba(15,26,18,0.6);}   /* on a phone the Ask box sits on the photo */
}`;

// The photo, behind everything on Home. FIX-78: it waits for nothing on the page. It used to wait for every read
// the right column makes (`wait`), so it came a second after the greeting, over plain grey. Its address is asked for
// as the app loads (lib/heroPhotoEarly.js), the picture downloads at low priority so Home's numbers still go first
// on a slow phone, and it fades in as soon as it decodes. One already in the browser's memory (the usual morning)
// is drawn at once, with no fade.
export function HomeWallpaper() {
  const hero = useHeroPhoto();
  const [broken, setBroken] = useState([]);   // the addresses that didn't load
  // PHOTO-1: the cut that covers the screen (lib/heroPhotoEarly.js heroSrc). One that doesn't load (a browser that
  // draws no AVIF) gives way to the same photo the old way, then (FIX-82 item 1) to Steward's own, never the gradient.
  const own = hero ? [heroSrc(hero), hero.cuts && sizedPhoto(hero.url)].filter(Boolean) : [];
  const src = [...own, hero && hero.fallback && sizedPhoto(hero.fallback)].filter(Boolean).find(t => !broken.includes(t)) || null;
  const mine = own.includes(src), lift = mine && hero.landscape ? "" : undefined;
  const now = el => { if (el && src && seen !== src && el.complete && el.naturalWidth) { seen = src; el.style.opacity = "1"; } };
  return (
    <div className="home-wall" aria-hidden="true" data-testid="home-wallpaper" data-hero-photo={src ? (hero.stock || !mine ? "stock" : "own") : "none"}>
      {src && mine && hero.blur && seen !== src && <img className="home-wall-blur" src={hero.blur} alt="" data-lift={lift} data-testid="home-wallpaper-blur" />}
      {src && <img key={src} ref={now} src={src} alt="" decoding="async" fetchpriority={heroPriority()} data-lift={lift} style={{ opacity: seen === src ? 1 : 0 }}
        onLoad={e => { if (seen === src) return; seen = src; e.currentTarget.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 350, fill: "forwards" }); }}
        onError={() => setBroken(b => [...b, src])} />}
      <div className="home-wall-shade" />
    </div>
  );
}

function ChangePhoto() {
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState("");
  const [small, setSmall] = useState(false);   // PHOTO-1: the photo she chose is under 2,000 px wide
  // THREAD-4 item 4: the setup list's "Pick a photo" opens the step here, on Home, whichever screen asked.
  const [step, setStep] = useState(() => takePhotoStep());
  useEffect(() => { const on = () => { if (takePhotoStep()) setStep(true); }; window.addEventListener("steward:photo-step", on); return () => window.removeEventListener("steward:photo-step", on); }, []);
  const pick = async item => {
    setOpen(false); setErr(""); setSmall(false);
    try { const r = await apiFetch("/org/home-photo", { method: "POST", body: JSON.stringify({ mediaId: item.id }) }); setOrgPhoto(r && r.photo); setSmall(!!(r && r.photo && !r.photo.stock && r.photo.width && r.photo.width < 2000)); }
    catch (e) { setErr((e && e.sentence) || "The photo didn't change. Try again in a moment."); }
  };
  return <>
    <button type="button" data-testid="home-change-photo" onClick={() => setOpen(true)} style={act}>Change photo</button>
    {err && <span role="alert" style={{ ...act, textDecoration: "none", fontWeight: 600 }}>{err}</span>}
    {small && !err && <span data-testid="home-photo-small" style={{ ...act, textDecoration: "none", fontWeight: 600, cursor: "default" }}>This photo is small, so it may look soft on a big screen.</span>}
    {open && <Suspense fallback={null}><MediaPicker kind="photo" onPick={pick} onClose={() => setOpen(false)} /></Suspense>}
    {step && <Suspense fallback={null}><PhotoStep onClose={() => setStep(false)} /></Suspense>}
  </>;
}

export default function HomeHero({ greeting, firstName, day, orgName, scoped, editMode, enterEdit, cancelEdit, saveEdit, resetLayout, layoutReady, isAdmin }) {
  const actions = !scoped ? <a href="/print/notes?print=1" target="_blank" rel="noopener" data-testid="home-print-notes" style={act}>Print this week's notes</a>
    : editMode ? <>
        <button type="button" onClick={resetLayout} style={act}>Reset to default</button>
        <button type="button" onClick={cancelEdit} style={act}>Cancel</button>
        <button type="button" onClick={saveEdit} style={act}>Done</button>
      </> : <button type="button" onClick={enterEdit} disabled={!layoutReady} title={layoutReady ? undefined : "Waiting for your layout to load"} aria-label="Edit Home layout, reorder or hide sections" style={{ ...act, visibility: layoutReady ? undefined : "hidden" }}>Edit</button>;
  return (
    <header className="home-greet" data-testid="home-greeting">
      <h1 data-testid="home-greeting-line">{`${greeting}${firstName ? (greeting === "Hi" ? ` ${firstName}` : `, ${firstName}`) : ""}`}</h1>
      <div className="home-greet-line"><span className="home-day">{day}</span>{orgName && <span data-testid="home-org-name"> · {orgName}</span>}</div>
      <div className="home-greet-act">{actions}{isAdmin && <ChangePhoto />}</div>
    </header>
  );
}
