// publicPages/PagePicture.jsx · FIX-68. A PICTURE OF THE PAGE, DRAWN BY THE PAGE.
//
// A template, a row in Public pages and the card on Memberships, Giving pages, Volunteers
// and Events all show the page itself: the same parts a donor's page is made of (pages/looks),
// at a desktop's width, scaled down to the card. So the picture can't show a photo, a colour
// or a word the page would not. An email's picture is the email, from the server's one
// renderer, in a frame that runs no script.
//
// This file is the frame only, so the screens that use it stay small: what draws inside
// (PagePictureDraw.jsx) loads when a picture first comes near the screen, and its photos
// load at the size shown.
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { apiFetch } from "../../api";
import { useChanged } from "../../lib/changes";
import { loadPageDrawing } from "../../lib/publicPageParts";
import { retryImport } from "../../lib/lazyRetry";
import { T } from "../shared";

const Draw = lazy(() => retryImport(loadPageDrawing));
const PAGE_W = 1240, EMAIL_W = 640;

// True once the element has come near the screen: what is drawn or read for it waits until then.
export function useNear(ref) {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (near || !el) return undefined;
    if (typeof IntersectionObserver !== "function") { setNear(true); return undefined; }
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) setNear(true); }, { rootMargin: "240px" });
    io.observe(el);
    return () => io.disconnect();
  });
  return near;
}

// children(stageHeight) draws at `stage` px wide; the frame shows it at the width it has.
function Frame({ stage, ratio, label, testid, style, children, ...data }) {
  const ref = useRef(null);
  const [w, setW] = useState(0);
  const near = useNear(ref);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const size = () => setW(el.clientWidth);
    size();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(size) : null;
    if (ro) ro.observe(el);
    return () => { if (ro) ro.disconnect(); };
  }, []);
  return (
    <div ref={ref} role="img" data-theme="light" aria-label={label} data-testid={testid} {...data}
      style={{ position: "relative", width: "100%", aspectRatio: ratio, overflow: "hidden", borderRadius: 10, border: "1px solid " + T.hair, background: T.bg, ...style }}>
      {near && w > 0 && (
        <div aria-hidden="true" inert="" style={{ position: "absolute", top: 0, left: 0, width: stage, height: `${(100 * stage) / w}%`, overflow: "hidden", transform: `scale(${w / stage})`, transformOrigin: "0 0", pointerEvents: "none", userSelect: "none" }}>
          {children}
        </div>
      )}
    </div>
  );
}

// picture: { look, headline, lede, cta, photo } as the server states it (server/give/pageCards.js).
// sample: the org's whole giving page (GET /public-pages/templates), for a look's full picture.
export function PagePicture({ picture, brand, sample = null, ratio = "4 / 3", label, style, testid = "page-picture" }) {
  return (
    <Frame stage={PAGE_W} ratio={ratio} label={label} testid={testid} style={style} data-look-thumb={(picture && picture.look) || "classic"}>
      {picture && <Suspense fallback={null}><Draw picture={picture} brand={brand || {}} sample={sample} /></Suspense>}
    </Frame>
  );
}

// path: the email's own picture (a saved email, a campaign, an automatic one); else a starter's.
export function EmailPicture({ starterKey, path = null, ratio = "4 / 3", label, style }) {
  const from = path || `/email-templates/starters/${encodeURIComponent(starterKey)}/picture`;
  const [seen, setSeen] = useState(false);
  const [html, setHtml] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!seen) return undefined;
    let on = true; setHtml(""); setFailed(false);   // another path is another email, or its newer version: never the old picture under it
    apiFetch(from)
      .then(r => { if (on) setHtml((r && r.html) || ""); }).catch(() => { if (on) setFailed(true); });
    return () => { on = false; };
  }, [seen, from]);
  return (
    <Frame stage={EMAIL_W} ratio={ratio} label={label} testid="email-picture" style={style} data-email-picture={failed ? "failed" : html ? "ready" : "loading"}>
      <Mounted then={() => setSeen(true)} />
      {failed ? <div style={{ padding: 40, fontSize: 28, color: T.ink3, fontFamily: "inherit" }}>This picture didn't load. The email still opens.</div>
        : html ? <iframe title={label} srcDoc={html} sandbox="allow-same-origin" tabIndex={-1} scrolling="no" style={{ width: EMAIL_W, height: "100%", border: 0, display: "block", background: T.onFill }} /> : null}
    </Frame>
  );
}
function Mounted({ then }) { useEffect(() => { then(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  return null; }

// One kind's cards and the brand they wear: GET /public-pages/cards.
export function usePageCards(kind, topics = ["org", "volunteer"], key = "", when = true) {
  const [state, setState] = useState({ loading: true, brand: null, cards: [] });
  const load = () => { if (when) apiFetch(`/public-pages/cards?kind=${kind}`).then(d => setState({ loading: false, brand: d.brand, cards: d.cards || [] })).catch(() => setState(s => ({ ...s, loading: false }))); };
  useEffect(load, [kind, key, when]);   // eslint-disable-line react-hooks/exhaustive-deps
  useChanged(topics, load);
  return state;
}
