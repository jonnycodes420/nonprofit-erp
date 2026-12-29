// FIX-122 · /developers, how to build on Steward. Every word, field and example comes from
// shared/apiDocs.js, which tests/fix122-api-docs.test.js holds to the server. Nothing is typed here.
import { Fragment, useEffect, useRef, useState } from "react";
import { HERO, SECTIONS, printJson } from "../../../../shared/apiDocs.js";
import { SCOPES } from "../../../../shared/apiScopes.js";
import { A, Hero } from "../lib";

// The file's three marks: `code`, **bold** and [a link](/path). **`bold code`** is a name to look for in a message.
function Words({ children }) {
  return children.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/).map((s, i) => {
    if (s.startsWith("`")) return <code key={i}>{s.slice(1, -1)}</code>;
    if (s.startsWith("**`")) return <b key={i} className="dev-mono">{s.slice(3, -3)}</b>;
    if (s.startsWith("**")) return <b key={i}>{s.slice(2, -2)}</b>;
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(s);
    return link ? <A key={i} href={link[2]}>{link[1]}</A> : <Fragment key={i}>{s}</Fragment>;
  });
}

// Where a long address may wrap: after a slash, before anything else. (No lookbehind: an older Safari can't read one.)
const breakable = text => text.split(/\/(?=\w)/).map((s, i, all) => <Fragment key={i}>{s}{i < all.length - 1 && <>/<wbr /></>}</Fragment>);

// "Copied" is said only once the text is on the clipboard, and for two seconds. A line that is too long
// wraps, so nothing is cut off, and Copy still copies it whole.
function Code({ title, text }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); } catch { return; /* the text stays selectable */ }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="dev-code">
      <div className="dev-code-h"><span>{title}</span>
        <button type="button" onClick={copy} aria-label={(copied ? "Copied: " : "Copy: ") + title}>{copied ? "Copied" : "Copy"}</button></div>
      <pre aria-label={title}>{breakable(text)}</pre>
      <span className="vh" role="status">{copied ? "Copied" : ""}</span>
    </div>
  );
}
const Answer = ({ a }) => <Code title={`Steward answers · ${a.status}`} text={printJson(a.body)} />;
const Examples = ({ r }) => (
  <div className="dev-ex">
    {r.example && <Code title={r.example.title} text={r.example.text} />}
    {r.answer && <Answer a={r.answer} />}
    {r.sends && <Code title={r.sends.title} text={r.sends.header + "\n\n" + printJson(r.sends.body)} />}
  </div>
);
const Note = ({ children }) => <p className="dev-note"><Words>{children}</Words></p>;

function Request({ r }) {
  return (
    <div className="dev-req dev-two">
      <div>
        <h3><span>{r.method}</span> <code>{r.paths[0]}</code></h3>
        <p className="dev-needs">Needs <b>{SCOPES[r.scope].label}</b></p>
        {r.text && <p className="dev-p"><Words>{r.text}</Words></p>}
        {r.more && <p className="dev-p"><Words>{r.more}</Words></p>}
        {r.fields && <>
          <h4>{r.fieldsTitle}</h4>
          <dl>{r.fields.map(f => (
            <div key={f.names.join()}><dt><code>{f.names.join(", ")}</code>{f.needed && <> <em>needed</em></>}</dt><dd>{f.says}</dd></div>
          ))}</dl>
        </>}
        {r.note && <Note>{r.note}</Note>}
      </div>
      <Examples r={r} />
    </div>
  );
}

function Section({ s }) {
  return (
    <section id={s.id} aria-labelledby={s.id + "-h"} className="dev-sec">
      <h2 className="mix" id={s.id + "-h"}>{s.title}</h2>
      {s.lede && <p className="dev-lede">{s.lede}</p>}
      {s.steps && (
        <div className="dev-two">
          <div>
            <ol className="dev-steps">{s.steps.map(t => <li key={t}><p><Words>{t}</Words></p></li>)}</ol>
            <p className="dev-p"><Words>{s.text}</Words></p>
            <Note>{s.note}</Note>
          </div>
          <Examples r={s.request} />
        </div>
      )}
      {s.permissions && (
        <dl className="dev-perms">{s.permissions.map(p => (
          <div key={p.key}><dt><b>{p.label}</b> <code>{p.key}</code></dt><dd>{p.says}</dd></div>
        ))}</dl>
      )}
      {s.after && <p className="dev-after">{s.after}</p>}
      {(s.requests || []).map(r => <Request r={r} key={r.method + r.paths[0]} />)}
      {s.refusals && (
        <div className="dev-two">
          <dl className="dev-codes">{s.refusals.map(x => <div key={x.code}><dt>{x.code}</dt><dd>{x.says}</dd></div>)}</dl>
          <div className="dev-ex"><Code title={`${s.refusal.title} · ${s.refusal.status}`} text={printJson(s.refusal.body)} /></div>
        </div>
      )}
      {(s.paragraphs || []).map(t => <p className="dev-p wide" key={t}><Words>{t}</Words></p>)}
    </section>
  );
}

// The section being read: the last one whose top has passed under the bar. At the foot of the page the last few
// can't rise that far, so it is the one the reader asked for, or the last.
function useReading() {
  const [id, setId] = useState(SECTIONS[0].id);
  useEffect(() => {
    let raf = 0;
    const look = () => {
      raf = 0;
      const past = SECTIONS.filter(s => (document.getElementById(s.id)?.getBoundingClientRect().top ?? Infinity) <= 160);
      const foot = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      const asked = SECTIONS.slice(past.length).find(s => "#" + s.id === window.location.hash);
      setId((foot && past.length ? asked || SECTIONS[SECTIONS.length - 1] : past[past.length - 1] || SECTIONS[0]).id);
    };
    const on = () => { if (!raf) raf = requestAnimationFrame(look); };
    look();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("scroll", on); window.removeEventListener("resize", on); };
  }, []);
  return id;
}

export function Developers() {
  const reading = useReading();
  return <>
    <Hero eyebrow={HERO.eyebrow} crumbs={[["Platform", "/platform"], ["Connections", "/connections"], ["Developers"]]} h={HERO.title} lede={HERO.lede} noCta />
    <div className="wrap dev">
      <nav className="dev-nav" aria-labelledby="dev-nav-h">
        <p id="dev-nav-h">On this page</p>
        <ul>{SECTIONS.map(s => <li key={s.id}><a href={"#" + s.id} aria-current={reading === s.id ? "location" : undefined}>{s.title}</a></li>)}</ul>
      </nav>
      <div className="dev-main">{SECTIONS.map(s => <Section s={s} key={s.id} />)}</div>
    </div>
  </>;
}
