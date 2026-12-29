// LANDING-6 item 2 · HOME (/). Word for word from the approved prototype.
//
// LANDING-7 (sunrise) · the hero is one still photo, chosen at random from the hero set once per
// page load, before the first render (a refresh may show another; it never changes while the page
// is open). The prerender draws no photo: its first frame is the ink the sunrise starts from, and
// only the photo the browser picks is ever requested. On the first Home of a page load it opens
// like a sunrise (front.css, about 4.5 s, CSS only): black, through deep amber into gold, then the
// photo; the headline, subline, buttons and nav rise in after it. prefers-reduced-motion shows the
// finished screen at once. The headline's last word turns in gold, on the same line, its box
// easing to the new word's width while the word fades out and in (the mockup's code).
// Then the scroll-lit line, "You can't steward what you can't see.", In their words, the
// thousand hats and three doors into How we help. No prices (Jonathan's rule).
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Pic } from "./pics";
import Voices from "./Voices";
import { BOOK_HREF, reduce } from "./Shell";

// The hero set (the photos the opening circle cycled through before LANDING-7), each with its words.
const HERO = {
  paint: "Volunteers painting a wall",
  sort: "Hands sorting donations",
  service: "A Sunday gathering",
  signin: "A volunteer with a sign-in sheet",
  swing: "A child on a swing",
  first: "A child painting",
};
const WORDS = ["relationships", "resources", "time"];
const FILL = "Generosity is a #relationship. Most tools treat it like a transaction.";
// One pick and one sunrise per page load: clicking around inside the site keeps both.
let pick = null, rose = false;
const heroPick = () => {
  if (typeof window === "undefined") return null;   // the prerender: no photo, the sunrise's ink
  if (!pick) { const keys = Object.keys(HERO); pick = keys[Math.floor(Math.random() * keys.length)]; }
  return pick;
};

// The turning word: the mockup's timing. Out (fade, blur), the box eases to the next word's width,
// then the next word fades in.
function useTurningWord(rot, meas) {
  const [wi, setWi] = useState(0), [out, setOut] = useState(false);
  useEffect(() => {
    const wd = t => { meas.current.textContent = t; return meas.current.getBoundingClientRect().width; };
    const fit = i => { if (rot.current) rot.current.style.width = wd(WORDS[i]) + "px"; };
    let i = 0;
    fit(0);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => fit(i));
    const onResize = () => fit(i);
    window.addEventListener("resize", onResize);
    const timers = [];
    const t = reduce() ? 0 : setInterval(() => {
      i = (i + 1) % WORDS.length;
      setOut(true);
      timers.push(setTimeout(() => fit(i), 250));
      timers.push(setTimeout(() => { setWi(i); setOut(false); }, 700));
    }, 3200);
    return () => { clearInterval(t); timers.forEach(clearTimeout); window.removeEventListener("resize", onResize); };
  }, [rot, meas]);
  return [wi, out];
}

function Hero() {
  const [k] = useState(heroPick);
  const [rising] = useState(() => !rose);
  const rot = useRef(null), meas = useRef(null);
  const [wi, out] = useTurningWord(rot, meas);
  useEffect(() => { rose = true; }, []);
  return <section className={"hero" + (rising ? " rising" : "")} aria-label="Opening">
    {k && <Pic k={k} eager alt={HERO[k]} />}
    <div className="dawn" aria-hidden="true" /><div className="sun" aria-hidden="true" />
    <div className="hcopy">
      <h1 className="sf">Steward your <em className={"rot" + (out ? " out" : "")} ref={rot} data-rot>{WORDS[wi]}</em><span className="meas" ref={meas} aria-hidden="true" /></h1>
      <p className="hsub">so your mission can thrive. We serve the nonprofits that serve others, with a CRM, stewardship and an Executive Partner in your corner.</p>
      <div className="hcta"><Link className="btn" to={BOOK_HREF} data-mag>Book a conversation</Link><Link className="btn ghost" to="/how-we-help">See how we help</Link></div>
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
    <Hero />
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
        <p>Let us take some of it off your plate and give you a few good nights&rsquo; sleep back. We come alongside you and turn our solutions into relationships that last.</p>
      </div>
    </div></section>
    <section className="doors"><div className="wrap" data-rv>
      <span className="lbl">How we help</span>
      <div className="g">
        <Link className="door" to="/how-we-help"><Pic k="valley" sizes="(max-width: 860px) 90vw, 400px" style={{ objectPosition: "50% 20%" }} /><div><b>The CRM</b><small>Know who needs you today, and why.</small></div></Link>
        <Link className="door" to="/how-we-help"><Pic k="barn" sizes="(max-width: 860px) 90vw, 400px" style={{ objectPosition: "55% 45%" }} /><div><b>Stewardship</b><small>We move you in, and we never leave.</small></div></Link>
        <Link className="door" to="/how-we-help"><Pic k="ridge" sizes="(max-width: 860px) 90vw, 400px" style={{ objectPosition: "50% 35%" }} /><div><b>Executive Partner</b><small>A seasoned fundraiser in your corner.</small></div></Link>
      </div>
      <div className="next"><span><small>Next</small><Link to="/about">Who we are</Link></span><Link className="btn" to={BOOK_HREF} data-mag>Book a conversation</Link></div>
    </div></section>
  </>;
}
