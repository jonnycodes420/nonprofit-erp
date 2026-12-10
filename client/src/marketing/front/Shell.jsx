// LANDING-6 item 1 · THE SHELL. The marketing front door is one shell: the nav, the fade between
// pages, the footer and the booking path come from here and nowhere else. Every page of the
// marketing site (the five front-door pages and the older ones that left the nav) renders inside it.
//
//   Nav     the wordmark; Who we are, How we help, The Steward way, with a gold underline that
//           slides to the current tab; then Book a conversation and, at the far right, Log in.
//           (Talk with us is not a tab: the button already goes to /book.) Transparent over a
//           hero, a dark blurred bar once you scroll. Below 900px a Menu sheet.
//   Fade    every page change covers the page in ink with a 460px circle of three photos
//           crossfading under a white "Steward" in a thin gold ring (about 0.36s in), changes the
//           page under it, then clears (about 0.26s out). The first visit of a session plays the
//           same moment once, about 1.3s, before the page opens. Sections rise and fade in as
//           they enter the viewport.
//   Magnet  every Book a conversation button and the gold See open times button lean a few
//           pixels toward the cursor and glow gold, on devices that hover (data-mag).
//   Footer  the wordmark, the three tabs, Book a conversation and Log in, "Wilmore, Kentucky.
//           Photos from Unsplash."
//
// prefers-reduced-motion turns all of it off (front.css, and reduce() below). No inline script:
// the site's CSP allows only hashed ones, so all of this is React.
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { copyrightLine } from "../../../../shared/legalEntity.js";
import { picSrc } from "./pics";

export const BOOK_HREF = "/book";   // every "Book a conversation" goes here, the one booking page
export const LOGIN_HREF = "/login";
export const TABS = [["/about", "Who we are"], ["/how-we-help", "How we help"], ["/steward-way", "The Steward way"]];
export const FADE_IN_MS = 360, FADE_OUT_MS = 260, FIRST_MS = 1300;
const WIPE_PICS = ["paint", "sort", "swing"];
const SEEN = "stw_seen";   // sessionStorage: the first-visit moment has played in this tab

const useIso = typeof window === "undefined" ? useEffect : useLayoutEffect;
export const reduce = () => typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// The current page tells the shell whether it opens on a photo (the nav stays clear over it).
const ShellCtx = createContext({ front: false });
export const useShell = () => useContext(ShellCtx);

export const Wordmark = ({ className = "", ...rest }) => <span className={"sf mark " + className} {...rest}>Steward</span>;

// When the cover lifts (performance.now() time), so Home's opening circle shoots in after it, not under it.
let openAt = 0;
export const opensAt = () => openAt;
// The first page of a session opens behind the moment, once.
function firstVisit() {
  if (typeof window === "undefined" || reduce()) return false;
  try { if (window.sessionStorage.getItem(SEEN)) return false; window.sessionStorage.setItem(SEEN, "1"); return true; } catch { return false; }
}

function Nav({ front, solidAt }) {
  const { pathname } = useLocation();
  const [solid, setSolid] = useState(!front);
  const [open, setOpen] = useState(false);
  const tabs = useRef(null), line = useRef(null);
  const cur = TABS.find(t => t[0] === pathname);

  useEffect(() => {
    if (!front) { setSolid(true); return undefined; }
    const on = () => setSolid(window.scrollY > solidAt());
    on();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    return () => { window.removeEventListener("scroll", on); window.removeEventListener("resize", on); };
  }, [front, solidAt, pathname]);
  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    if (!open) return undefined;
    const k = e => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [open]);

  // The underline slides between tabs: it is one element, moved under the current one.
  const place = useCallback(() => {
    const u = line.current, box = tabs.current;
    if (!u || !box) return;
    const a = cur && box.querySelector(`a[href="${cur[0]}"]`);
    if (!a) { u.style.opacity = "0"; return; }
    const pad = parseFloat(getComputedStyle(a).paddingLeft) || 16;
    u.style.opacity = "1"; u.style.left = (a.offsetLeft + pad) + "px"; u.style.width = (a.offsetWidth - 2 * pad) + "px";
  }, [cur]);
  useIso(() => { place(); }, [place]);
  useEffect(() => {
    window.addEventListener("resize", place);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(place).catch(() => {});
    return () => window.removeEventListener("resize", place);
  }, [place]);

  return <>
    <header className={"fd nav" + (solid ? " solid" : "")} data-front-nav><div className="wrap">
      <Link className="home" to="/" aria-label="Steward home"><Wordmark /></Link>
      <nav className="tabs" ref={tabs} aria-label="Pages"><span className="uline" ref={line} aria-hidden="true" />
        {TABS.map(([h, t]) => <Link key={h} to={h} className={cur && cur[0] === h ? "act" : undefined} aria-current={cur && cur[0] === h ? "page" : undefined}>{t}</Link>)}
      </nav>
      <div className="right">
        <Link className="btn" to={BOOK_HREF} style={{ minHeight: 44 }} data-front-book data-mag>Book a conversation</Link>
        <Link className="login" to={LOGIN_HREF} data-front-login>Log in</Link>
      </div>
      <button className="menu" type="button" aria-expanded={open ? "true" : "false"} aria-controls="fd-sheet" onClick={() => setOpen(o => !o)}>Menu</button>
    </div></header>
    <nav className="fd sheet" id="fd-sheet" aria-label="Pages" hidden={!open}>
      <Link to="/" className={pathname === "/" ? "act" : undefined}>Home</Link>
      {TABS.map(([h, t]) => <Link key={h} to={h} className={pathname === h ? "act" : undefined}>{t}</Link>)}
      <Link to={BOOK_HREF} className={pathname === BOOK_HREF ? "act" : undefined} data-front-book>Book a conversation</Link>
      <Link to={LOGIN_HREF} data-front-login>Log in</Link>
    </nav>
  </>;
}

function Footer() {
  return <footer className="fd foot" data-front-footer><div className="wrap">
    <p className="big sf mark" aria-hidden="true">Steward</p>
    <div className="r">
      <nav aria-label="Pages">{TABS.map(([h, t]) => <Link key={h} to={h}>{t}</Link>)}<Link to={BOOK_HREF} data-front-book>Book a conversation</Link><Link to={LOGIN_HREF} data-front-login>Log in</Link></nav>
      <span>Wilmore, Kentucky. Photos from Unsplash.</span>
    </div>
    <div className="legal"><span>{copyrightLine()}</span><Link to="/privacy">Privacy</Link><Link to="/terms">Terms</Link><Link to="/security">Security</Link><Link to="/legal/accessibility">Accessibility</Link></div>
  </div></footer>;
}

// Sections rise and fade in as they enter the viewport; photos marked data-par drift with the scroll.
function useMotion(pathname) {
  useEffect(() => {
    const root = document.querySelector(".fd-root");
    if (!root) return undefined;
    const still = reduce();
    const els = [...root.querySelectorAll("[data-rv]")];
    let io = null;
    if (still || typeof IntersectionObserver === "undefined") els.forEach(el => el.classList.add("in"));
    else {
      io = new IntersectionObserver(es => es.forEach(en => { if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); } }), { threshold: 0.12 });
      els.forEach(el => io.observe(el));
    }
    root.classList.add("fd-rv");
    const par = still ? [] : [...root.querySelectorAll("[data-par]")];
    let raf = 0;
    const move = () => {
      raf = 0;
      const H = window.innerHeight;
      for (const el of par) {
        const r = el.getBoundingClientRect(), k = +el.dataset.par;
        if (r.bottom < -H || r.top > 2 * H) continue;
        el.style.setProperty("--py", `${((r.top / H) * k - (k < 0 ? 40 : 0)).toFixed(1)}px`);
      }
    };
    const on = () => { if (!raf) raf = requestAnimationFrame(move); };
    if (par.length) { move(); window.addEventListener("scroll", on, { passive: true }); }
    return () => { if (io) io.disconnect(); window.removeEventListener("scroll", on); if (raf) cancelAnimationFrame(raf); };
  }, [pathname]);
}

// The fade: a click on any same-site link inside the shell covers the page in ink with the
// wordmark, changes the page under it, then uncovers. Modified clicks, new tabs, other sites,
// downloads and #anchors on the same page are left alone.
// A page change may mount a new shell (the router can swap the whole page), so the "covered"
// state that spans the change lives here, outside any one shell.
let midFade = false;

function useFade(navigate, pathname) {
  const [cover, setCover] = useState(() => midFade || firstVisit());
  const busy = useRef(false);
  useEffect(() => {
    if (!cover) return undefined;
    // Covered on arrival: mid page change (clear after FADE_OUT_MS), or the session's first visit.
    const wait = midFade ? FADE_OUT_MS : FIRST_MS;
    openAt = performance.now() + wait;
    const t = window.setTimeout(() => { midFade = false; busy.current = false; setCover(false); }, wait);
    return () => window.clearTimeout(t);
    // Only on arrival at a page: a cover started by a click here is cleared by the next page.
  }, [pathname]);   // eslint-disable-line react-hooks/exhaustive-deps
  const onClickCapture = useCallback(e => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
    const url = new URL(a.getAttribute("href"), window.location.href);
    if (url.origin !== window.location.origin || /^\/(api|portal-api|account-api|network-api)\//.test(url.pathname)) return;
    if (url.pathname === pathname) {
      if (url.hash || url.search !== window.location.search) return;
      e.preventDefault(); e.stopPropagation();
      window.scrollTo({ top: 0, behavior: reduce() ? "auto" : "smooth" });
      return;
    }
    e.preventDefault(); e.stopPropagation();
    const to = url.pathname + url.search + url.hash;
    if (reduce()) { navigate(to); return; }
    if (busy.current) return;
    busy.current = true;
    setCover(true);
    window.setTimeout(() => { midFade = true; navigate(to); }, FADE_IN_MS);
  }, [navigate, pathname]);
  return { cover, onClickCapture };
}

// The magnet: one listener on the shell moves whichever data-mag button the cursor is over.
function useMagnet() {
  const cur = useRef(null);
  const onMouseMove = useCallback(e => {
    const b = e.target && e.target.closest ? e.target.closest("[data-mag]") : null;
    if (cur.current && cur.current !== b) { cur.current.style.transform = ""; cur.current = null; }
    if (!b || reduce() || !window.matchMedia("(hover: hover)").matches) return;
    const r = b.getBoundingClientRect();
    const x = (e.clientX - r.left - r.width / 2) / r.width, y = (e.clientY - r.top - r.height / 2) / r.height;
    b.style.transform = `translate(${(x * 10).toFixed(1)}px,${(y * 8).toFixed(1)}px)`;
    cur.current = b;
  }, []);
  const onMouseLeave = useCallback(() => { if (cur.current) { cur.current.style.transform = ""; cur.current = null; } }, []);
  return { onMouseMove, onMouseLeave };
}

function Wipe({ cover }) {
  return <div className={"fd wipe" + (cover ? " cover" : "")} aria-hidden="true" data-front-fade={cover ? "cover" : "clear"}>
    <div className="wc">{WIPE_PICS.map(k => <img key={k} src={picSrc(k, 1280)} alt="" decoding="async" />)}<span className="sf">Steward</span></div>
  </div>;
}

export default function FrontShell({ page, front, children }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { cover, onClickCapture } = useFade(navigate, pathname);
  const magnet = useMagnet();
  useMotion(pathname);
  // Home's nav stays clear until the opening circle has opened; an inner page's until its hero
  // is mostly behind you.
  const solidAt = useCallback(() => {
    const H = window.innerHeight;
    const hero = document.querySelector(".fd .hero");
    return pathname === "/" && hero ? hero.offsetHeight - H * 1.1 : H * 0.4;
  }, [pathname]);
  return <ShellCtx.Provider value={{ front }}>
    <div className="fd-root" data-marketing={page} onClickCapture={onClickCapture} {...magnet}>
      <Nav front={front} solidAt={solidAt} />
      <Wipe cover={cover} />
      <main id="top">{front ? <div className="fd">{children}</div> : <div className="mk fd-older">{children}</div>}</main>
      <Footer />
    </div>
  </ShellCtx.Provider>;
}
