// LANDING-6 item 6 · "IN THEIR WORDS". The quote, who said it and the partner logos are read from
// GET /public/site-partners, which a super-admin fills on /ops → Site partners. Nothing here names
// a customer: the repo is public, so their words and logos live only in the database.
//
// Filled: one large quote over the stained glass, then a slow-drifting row of cream logos between
// two thin lines, fading at both edges and pausing on hover. Empty, or unreadable: nothing at all,
// on every page. Never a placeholder quote or a "Partner logo" box.
import { useEffect, useRef, useState } from "react";
import { API } from "../../lib/apiBase";
import { Pic } from "./pics";
import { reduce } from "./Shell";

// The marked figure counts up from 0 once, when it scrolls into view (1.6s, easing out). Only a
// real figure Jonathan marked on /ops counts; under reduced motion it simply shows.
function Count({ f }) {
  const el = useRef(null);
  useEffect(() => {
    const node = el.current;
    if (!node || reduce() || typeof IntersectionObserver === "undefined") return undefined;
    let raf = 0;
    const io = new IntersectionObserver(es => es.forEach(en => {
      if (!en.isIntersecting) return;
      io.disconnect();
      const t0 = performance.now(), D = 1600;
      const step = now => {
        const k = Math.min(1, (now - t0) / D), v = Math.round(f.to * (1 - Math.pow(1 - k, 3)));
        node.textContent = f.pre + v.toLocaleString("en-US") + f.post;
        if (k < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    }), { threshold: 0.6 });
    io.observe(node);
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [f]);
  return <span className="cnt" ref={el} data-count={f.to}>{f.text}</span>;
}
// A run of the quote, with the marked figure (its first appearance in the whole quote) counting.
function Words({ text, f }) {
  if (!f || !text.includes(f.text)) return text;
  const i = text.indexOf(f.text);
  return <>{text.slice(0, i)}<Count f={f} />{text.slice(i + f.text.length)}</>;
}

let once = null;   // one read per visit, shared by every page that shows the section
export function readPartners() {
  if (!once) once = fetch(API + "/public/site-partners").then(r => (r.ok ? r.json() : null)).catch(() => null);
  return once;
}
export const _forget = () => { once = null; };

export function hasPartners(d) { return !!d && (!!(d.quote && d.quote.lead) || (Array.isArray(d.logos) && d.logos.length > 0)); }

export default function Voices() {
  const [d, setD] = useState(null);
  useEffect(() => {
    let alive = true;
    readPartners().then(x => { if (alive) setD(x); });
    return () => { alive = false; };
  }, []);
  if (!hasPartners(d)) return null;
  const q = d.quote && d.quote.lead ? d.quote : null;
  const logos = d.logos || [];
  // The row drifts half its length and starts over, so it carries the logos at least twice and
  // enough times to be wider than any screen.
  const times = logos.length ? Math.max(2, 2 * Math.ceil(8 / logos.length)) : 0;
  const row = Array.from({ length: times }, (_, n) => logos.map(l => ({ ...l, key: n + "-" + l.id }))).flat();
  return <section className="voices" aria-label="In their words" data-partners={logos.length} data-partner-quote={q ? "1" : "0"}>
    <div className="vbg" aria-hidden="true"><Pic k="glass" sizes="100vw" /></div>
    <div className="wrap">
      <span className="lbl">In their words</span>
      {q && <figure className="q" data-quote="partner">
        <blockquote className="sf" data-quote="partner">&ldquo;<Words text={q.lead} f={q.figure} />{q.gold && <em className="g"><Words text={q.gold} f={q.figure && !q.lead.includes(q.figure.text) ? q.figure : null} /></em>}&rdquo;</blockquote>
        {q.who && <figcaption>{q.who}</figcaption>}
      </figure>}
      {logos.length > 0 && <div className="logos" aria-label={"Partners: " + logos.map(l => l.alt).join(", ")} style={q ? undefined : { marginTop: 0 }}>
        <div className="lm"><div className="lt">
          {row.map((l, i) => <span key={l.key} aria-hidden={i >= logos.length ? "true" : undefined}>
            <img src={API + l.src} alt={i < logos.length ? l.alt : ""} width={l.width} height={l.height} loading="lazy" decoding="async" />
          </span>)}
        </div></div>
      </div>}
    </div>
  </section>;
}
