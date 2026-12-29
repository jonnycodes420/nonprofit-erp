// ORDER-5 item 3 · /agreement. THE CUSTOMER AGREEMENT, ON ITS OWN PUBLIC PAGE.
//
// The order form links here instead of pasting the Agreement into the order. It renders GET /public/agreement:
// the version on screen is the version (and sha256) an order she signs records. Headings, paragraphs, bold runs
// and the price table, as the markdown has them; nothing is added or dropped. A GET; it writes nothing.
import { useEffect, useState } from "react";
import StewardLogo from "../components/StewardLogo.jsx";
import { apiFetch } from "../api";
import { T } from "../components/shared";

const SERIF = "var(--font-serif)";

function inline(t) {
  return t.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith("**") && p.endsWith("**") ? <strong key={i}>{p.slice(2, -2)}</strong> : <span key={i}>{p.replace(/`/g, "")}</span>));
}

function Table({ lines }) {
  const rows = lines.filter(l => !/^\|\s*:?-{2,}/.test(l)).map(l => l.replace(/^\||\|$/g, "").split("|").map(c => c.trim()));
  const [head, ...body] = rows;
  const cell = { padding: "8px 10px", borderBottom: "1px solid rgba(15,26,18,.12)", textAlign: "left", fontSize: 14 };
  return (
    <div style={{ overflowX: "auto", margin: "8px 0 14px" }}>
      <table style={{ borderCollapse: "collapse", width: "100%" }}>
        <thead><tr>{head.map((h, i) => <th key={i} style={{ ...cell, fontWeight: 700 }}>{inline(h)}</th>)}</tr></thead>
        <tbody>{body.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} style={cell}>{inline(c)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

function Body({ markdown }) {
  return String(markdown).split(/\n\s*\n/).map((para, i) => {
    const t = para.trim();
    if (!t || /^-{3,}$/.test(t)) return null;
    if (t.split("\n").every(l => l.trim().startsWith("|"))) return <Table key={i} lines={t.split("\n").map(l => l.trim())} />;
    if (/^# /.test(t)) return <h1 key={i} style={{ fontFamily: SERIF, fontWeight: 400, fontSize: 32, margin: "0 0 12px" }}>{t.slice(2)}</h1>;
    if (/^#{2,3} /.test(t)) return <h2 key={i} style={{ fontSize: 17, fontWeight: 700, margin: "22px 0 6px" }}>{t.replace(/^#{2,3} /, "")}</h2>;
    if (t.split("\n").every(l => /^\s*[-*] /.test(l))) return <ul key={i} style={{ margin: "0 0 12px", paddingLeft: 22 }}>{t.split("\n").map((l, j) => <li key={j}>{inline(l.replace(/^\s*[-*] /, ""))}</li>)}</ul>;
    return <p key={i} style={{ margin: "0 0 12px" }}>{inline(t.replace(/\s*\n\s*/g, " "))}</p>;
  });
}

export default function AgreementPage() {
  const [doc, setDoc] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => {
    document.title = "Steward Customer Agreement";
    apiFetch("/public/agreement").then(setDoc).catch(e => setErr((e && e.message) || "The Customer Agreement could not be loaded. Try again in a minute."));
  }, []);
  return (
    <div style={{ minHeight: "100vh", background: T.bg, color: T.ink, fontFamily: "var(--font-sans)", fontSize: 15.5, lineHeight: 1.6 }}>
      <div style={{ background: T.inkFill, color: T.onFill, padding: "14px 24px" }}><StewardLogo on="dark" height={34} /></div>
      <main style={{ maxWidth: 760, margin: "0 auto", padding: "28px 16px 64px" }}>
        {err ? <p role="alert" data-testid="agreement-error">{err}</p> : !doc ? <p>Opening the Customer Agreement…</p> : (
          <article data-testid="agreement" data-version={doc.version} style={{ background: T.white, borderRadius: 12, padding: "28px 24px" }}>
            <div style={{ fontSize: 13, color: T.ink2, marginBottom: 14 }} data-testid="agreement-version">Version {doc.version}. This is the version an order you sign today refers to.</div>
            <Body markdown={doc.markdown} />
          </article>
        )}
      </main>
    </div>
  );
}
