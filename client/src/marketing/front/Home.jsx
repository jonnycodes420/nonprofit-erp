// LANDING-6 item 2 · HOME (/). Word for word from the approved prototype.
//
// The opening circle: a circle of photos shoots in and cycles through them fast. Each photo is
// drawn whole inside the circle and centred on it (scaled about the circle's centre, never a slice
// of a full-screen photo). On scroll the circle grows to fill the screen and the cycling slows;
// the headline's last word rotates, and the subline and buttons fade in as the circle opens.
// LANDING-7: it plays once a session. Once it has opened, or the visitor has left Home, Home
// opens on the full photo with the headline and buttons showing (sessionStorage stw_open).
// Then the scroll-lit line, "You can't steward what you can't see.", In their words, the
// thousand hats and three doors into How we help. No prices (Jonathan's rule).
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Pic } from "./pics";
import Voices from "./Voices";
import { BOOK_HREF, reduce, opensAt } from "./Shell";

const CIRCLE = ["paint", "sort", "service", "signin", "swing", "first"];
const WORDS = ["relationships", "resources", "time"];
const FILL = "Generosity is a #relationship. Most tools treat it like a transaction.";
const OPENED = "stw_open";
const wasOpened = () => { try { return typeof window !== "undefined" && !!window.sessionStorage.getItem(OPENED); } catch { return false; } };
const markOpened = () => { try { window.sessionStorage.setItem(OPENED, "1"); } catch { /* private mode: it plays again */ } };
const ease = t => 1 - Math.pow(1 - t, 3);
const back = t => { const c = 1.9; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };

function Opening() {
  const hero = useRef(null), pin = useRef(null), stage = useRef(null);
  const [wi, setWi] = useState(0), [out, setOut] = useState(false);
  const [opened] = useState(wasOpened);

  useEffect(() => {
    if (reduce()) return undefined;
    let t2 = 0;
    const t = setInterval(() => { setOut(true); t2 = setTimeout(() => { setWi(i => (i + 1) % WORDS.length); setOut(false); }, 450); }, 2600);
    return () => { clearInterval(t); clearTimeout(t2); };
  }, []);

  useEffect(() => {
    const still = reduce();
    const born = performance.now();
    const imgs = [...stage.current.querySelectorAll("img")];
    let start = null, cur = 0, last = 0, prog = 0, raf = 0;
    const onScroll = () => {
      const H = window.innerHeight;
      prog = opened ? 1 : still ? 0 : Math.min(1, Math.max(0, window.scrollY / Math.max(1, hero.current.offsetHeight - H * 1.2)));
      if (prog > 0.97) markOpened();
    };
    const frame = now => {
      // Under the first-visit moment or a page change's cover, the circle waits to shoot in.
      if (!opened && now < opensAt()) { start = null; stage.current.style.clipPath = "circle(0px at 50% 33%)"; raf = requestAnimationFrame(frame); return; }
      if (start === null) start = now;
      const W = window.innerWidth, H = window.innerHeight, m = Math.min(W, H);
      const intro = still || opened ? 1 : Math.min(1, (now - start) / 1100);
      const rest = 0.13 * m, full = Math.hypot(W, H) * 0.62;
      // Reduced motion: no shooting in, no cycling, no growing. The circle is simply open.
      const e = still ? 1 : ease(prog);
      const r = intro < 1 ? rest * back(intro) : rest + (full - rest) * e;
      const oy = 33 + 17 * e;
      stage.current.style.clipPath = `circle(${Math.max(0, r).toFixed(1)}px at 50% ${oy.toFixed(2)}%)`;
      if (!still && now - last > 380 + prog * 2600) { imgs[cur].classList.remove("on"); cur = (cur + 1) % imgs.length; imgs[cur].classList.add("on"); last = now; }
      // Each photo is scaled about its own centre so the whole picture sits inside the circle, and
      // moved so that centre is the circle's centre. It grows with the circle until it fills the screen.
      const s0 = Math.min(1, (rest * 2.15) / m);
      const sc = Math.min(1, Math.max(s0 + (1 - s0) * e, (r * 2.15) / m));
      const dy = ((oy - 50) / 100) * H;
      const tf = `translateY(${dy.toFixed(1)}px) scale(${sc.toFixed(4)})`;
      for (const im of imgs) im.style.transform = tf;
      stage.current.style.setProperty("--shade", e.toFixed(3));
      pin.current.style.setProperty("--sub", (still ? 1 : Math.max(0, (prog - 0.55) / 0.35)).toFixed(3));
      pin.current.style.setProperty("--cue", (still ? 0 : Math.max(0, 1 - prog * 6)).toFixed(3));
      if (!still) raf = requestAnimationFrame(frame);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    raf = requestAnimationFrame(frame);
    const redraw = () => { if (still) requestAnimationFrame(frame); };
    window.addEventListener("resize", redraw);
    return () => {
      // Leaving Home counts as having seen the opening (a remount within a moment is React's dev check, not a visit).
      if (performance.now() - born > 800) markOpened();
      cancelAnimationFrame(raf); window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", onScroll); window.removeEventListener("resize", redraw); };
  }, [opened]);

  return <section className={"hero" + (opened ? " open" : "")} ref={hero} aria-label="Opening">
    <div className="pin" ref={pin}>
      <div className="stage" ref={stage} role="img" aria-label="Photos of people serving: volunteers painting a wall, hands sorting donations, a Sunday gathering, a volunteer with a sign-in sheet, a child on a swing, a child painting">
        {CIRCLE.map((k, i) => <Pic key={k} k={k} className={i === 0 ? "on" : undefined} eager={i < 2} style={{ transformOrigin: "50% 50%" }} />)}
      </div>
      <span className="cue" aria-hidden="true">Scroll to open</span>
      <div className="hcopy">
        <h1 className="sf">Steward your <em className={"rot mark" + (out ? " out" : "")} data-rot>{WORDS[wi]}</em></h1>
        <p className="hsub">so your mission can thrive. We serve the nonprofits that serve others, with a CRM, stewardship and consulting.</p>
        <div className="hcta"><Link className="btn" to={BOOK_HREF} data-mag>Book a conversation</Link><Link className="btn ghost" to="/how-we-help">See how we help</Link></div>
      </div>
    </div>
  </section>;
}

// "Generosity is a relationship. Most tools treat it like a transaction." lights word by word as
// it scrolls up the screen, with "relationship" in gold.
function Fill() {
  const ref = useRef(null);
  const words = FILL.split(" ");
  const [lit, setLit] = useState(0);
  useEffect(() => {
    if (reduce()) { setLit(words.length); return undefined; }
    const on = () => {
      const r = ref.current.getBoundingClientRect(), H = window.innerHeight;
      setLit(Math.round(Math.min(1, Math.max(0, (H * 0.85 - r.top) / (r.height + H * 0.35))) * words.length));
    };
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, [words.length]);
  return <p className="fill sf" ref={ref} data-fill>
    {words.map((w, i) => <span key={i} className={[w.startsWith("#") ? "g" : "", i < lit ? "lit" : ""].join(" ").trim() || undefined}>{w.replace(/^#/, "")}{i < words.length - 1 ? " " : ""}</span>)}
  </p>;
}

export default function FrontHome() {
  return <>
    <Opening />
    <section className="who"><div className="wrap" data-rv>
      <span className="lbl">The problem</span>
      <Fill />
      <p className="fsub">With Steward, you serve your donors, your members and your team better.</p>
    </div></section>
    <section className="prob" aria-label="The problem"><div className="bg" data-par="60"><Pic k="fog" alt="" style={{ objectPosition: "50% 40%" }} /></div><div className="wrap" data-rv>
      <span className="lbl">How it happens</span>
      <h2 className="sf">You can&rsquo;t steward <em className="g">what you can&rsquo;t see.</em></h2>
      <p>When every name lives in a different spreadsheet, inbox and memory, the people who matter most fall through the cracks.</p>
    </div></section>
    <Voices />
    <section className="you"><div className="wrap split" data-rv>
      <div className="arch"><Pic k="signin" data-par="-50" sizes="(max-width: 860px) 90vw, 560px" alt="A volunteer signing people in on a clipboard" /></div>
      <div>
        <span className="lbl">You</span>
        <h2 className="sf">You're wearing <em className="g">a thousand hats.</em></h2>
        <p>Director, fundraiser, volunteer coordinator, sometimes bookkeeper. Hundreds of people who believe in the work, and no easy way to see which of them is drifting away.</p>
        <p>Let us take some of it off your plate and give you a few sleepless nights back. We come alongside you and turn our solutions into relationships that last.</p>
      </div>
    </div></section>
    <section className="doors"><div className="wrap" data-rv>
      <span className="lbl">How we help</span>
      <div className="g">
        <Link className="door" to="/how-we-help"><Pic k="valley" sizes="(max-width: 860px) 90vw, 400px" style={{ objectPosition: "50% 20%" }} /><div><b>The CRM</b><small>Know who needs you today, and why.</small></div></Link>
        <Link className="door" to="/how-we-help"><Pic k="barn" sizes="(max-width: 860px) 90vw, 400px" style={{ objectPosition: "55% 45%" }} /><div><b>Stewardship</b><small>We move you in, and we never leave.</small></div></Link>
        <Link className="door" to="/how-we-help"><Pic k="ridge" sizes="(max-width: 860px) 90vw, 400px" style={{ objectPosition: "50% 35%" }} /><div><b>Consulting</b><small>An outside eye and a plan of your own.</small></div></Link>
      </div>
      <div className="next"><span><small>Next</small><Link to="/about">Who we are</Link></span><Link className="btn" to={BOOK_HREF} data-mag>Book a conversation</Link></div>
    </div></section>
  </>;
}
