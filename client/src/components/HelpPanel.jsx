// HelpPanel.jsx — HELP-1. The "?" on every page.
//
// Opens beside the page, without leaving it, on the article for the screen
// the person is on. SUPPORT-1: the help assistant sits at the top. It answers
// from Steward's own sources and this organization's own facts, cites them,
// ends on the screen to go to, and "Talk to Jonathan" is one tap. It only
// reads; the screen button takes the person where they do it themselves.
//
// SPLIT-6: the articles are data, not code. They are two JSON files
// (shared/help/articles.json, HELP-1's; shared/help/docs.json, SUPPORT-1's,
// built from docs/help), served as static files and fetched when the panel
// first opens, so no bundle carries the article text. The help center on the
// website and the server's Ask Steward read the same two files.
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiFetch } from "../api";
import { T } from "./shared";
import { SupportChat } from "./SupportChat";
import articlesUrl from "../../../shared/help/articles.json?url";
import docsUrl from "../../../shared/help/docs.json?url";

// Both files, once per page load; a failed fetch is tried again on the next open.
let helpData = null;
function loadHelp() {
  if (!helpData) {
    const get = url => fetch(url).then(r => { if (!r.ok) throw new Error("help " + r.status); return r.json(); });
    helpData = Promise.all([get(articlesUrl), get(docsUrl)])
      .then(([articles, docs]) => ({ articles, docs }))
      .catch(e => { helpData = null; throw e; });
  }
  return helpData;
}

const box = { background: T.white, borderRadius: 14, padding: "14px 16px" };
const label = { fontSize: 11, color: T.ink3, fontWeight: 700 };
const btn = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "7px 12px", fontSize: 13, fontWeight: 700, color: T.ink, cursor: "pointer", fontFamily: "inherit" };

// The article written for exactly this screen wins over one that covers it
// along with others (Auctions has its own now, beside Fundraising's).
export function articleForScreen(screen, { articles, docs }) {
  const s = String(screen || "");
  return docs.find(a => (a.screens || []).includes(s))
    || articles.find(a => (a.screens || []).includes(s))
    || articles.find(a => (a.screens || []).includes(s.split(":")[0]))
    || null;
}

export function Article({ a, onFeedback }) {
  const [voted, setVoted] = useState(null);
  if (!a) return null;
  const vote = v => { setVoted(v); apiFetch("/help/feedback", { method: "POST", body: JSON.stringify({ slug: a.slug, helpful: v }) }).catch(() => {}); onFeedback && onFeedback(v); };
  return (
    <div data-testid="help-article" data-slug={a.slug}>
      <div style={{ fontFamily: "var(--font-serif)", fontSize: 24, color: T.ink, lineHeight: 1.15 }}>{a.title}</div>
      {a.summary && <div style={{ fontSize: 14, color: T.ink3, margin: "6px 0 12px", lineHeight: 1.5 }}>{a.summary}</div>}
      {(a.sections || []).map((s, i) => (
        <div key={i} style={{ marginBottom: 12 }}>
          {s.h && <div style={{ fontSize: 14, fontWeight: 700, color: T.ink, marginBottom: 4 }}>{s.h}</div>}
          {(s.p || []).map((p, k) => <p key={k} style={{ fontSize: 14, color: T.ink2, lineHeight: 1.55, margin: "0 0 6px" }}>{p}</p>)}
          {s.steps && <ol style={{ margin: 0, paddingLeft: 20, fontSize: 14, color: T.ink2, lineHeight: 1.55 }}>{s.steps.map((st, k) => <li key={k}>{st}</li>)}</ol>}
        </div>
      ))}
      <div style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: T.ink3, marginTop: 6 }}>
        {voted === null ? <>Did this help?
          <button type="button" onClick={() => vote(true)} style={btn}>Yes</button>
          <button type="button" onClick={() => vote(false)} style={btn}>No</button></>
          : <span>Thank you.{voted ? "" : " Ask above, or talk to Steward, and we will help."}</span>}
      </div>
    </div>
  );
}

export function HelpPanel({ screen, onClose }) {
  // help: null while the articles load, false if they could not, else { articles, docs }
  const [help, setHelp] = useState(null);
  const [current, setCurrent] = useState(null);
  useEffect(() => {
    let live = true;
    loadHelp().then(h => { if (!live) return; setHelp(h); setCurrent(articleForScreen(screen, h)); }).catch(() => { if (live) setHelp(false); });
    return () => { live = false; };
  }, [screen]);
  const navigate = useNavigate();
  const send = (path, body) => apiFetch(path, { method: "POST", body: JSON.stringify(body) });
  const openRoute = route => { onClose && onClose(); navigate(route); };
  // Every article the help center has: HELP-1's, and SUPPORT-1's written in docs/help.
  const openArticle = slug => setCurrent((help ? [...help.articles, ...help.docs] : []).find(a => a.slug === slug) || current);
  return (
    <div role="dialog" aria-label="Help" data-testid="help-panel" onClick={onClose}
      style={{ position: "fixed", inset: 0, background: "rgba(var(--t-shade,15,26,18),0.35)", zIndex: 400, display: "flex", justifyContent: "flex-end" }}>
      <div onClick={e => e.stopPropagation()} style={{ width: "min(460px,100%)", height: "100%", overflowY: "auto", background: T.bg, padding: "20px 16px 40px", boxSizing: "border-box", display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={label}>Help</span>
          <button type="button" onClick={onClose} aria-label="Close help" style={{ background: "none", border: "none", fontSize: 22, color: T.ink3, cursor: "pointer" }}>×</button>
        </div>
        <SupportChat screen={screen} send={send} onOpenRoute={openRoute} onOpenArticle={openArticle} />
        <div style={box}>
          {current ? <Article a={current} />
            : help === null ? <div role="status" style={{ fontSize: 14, color: T.ink3 }}>Loading the article for this screen…</div>
            : help === false ? <div role="alert" style={{ fontSize: 14, color: T.ink3 }}>The help articles didn't load. Ask above, or open the help center.</div>
            : <div style={{ fontSize: 14, color: T.ink3 }}>There is no article for this screen yet. Ask above, or talk to Steward.</div>}
        </div>
        <a href={current ? `/help/${current.slug}` : "/help"} target="_blank" rel="noreferrer" style={{ fontSize: 13, color: T.greenText }}>Open the help center</a>
      </div>
    </div>
  );
}

export default HelpPanel;
