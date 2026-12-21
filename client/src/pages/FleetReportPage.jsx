// SHIP-2 item 2 · /fleet/report: where the fleet posts a walk report from a browser.
// Drawn by NotFoundPage.jsx (the catch-all's own chunk), so main-*.js stays inside its budget.
//
// Plain on purpose: the fleet key (asked once, kept in this tab's sessionStorage only,
// never in the URL), the commit the walk covered (prefilled with staging's commit, which
// this API reads from staging's /health: GET /fleet/staging-commit), and
// the report pasted or picked as a .md file. Submit posts to POST /ops/walk-results, the
// same door the fleet's runner uses, and shows what Steward read: the date, the commit, the
// verdict, the PASS / PARTLY / FAIL counts and every line it could not read.
import { useEffect, useRef, useState } from "react";
import { API } from "../lib/apiBase";
import { dayWords } from "./ops/leadBits";

const INK = "#0F1A12", WHITE = "#FFFFFF", CREAM = "#F0EDE6", EMERALD = "#0D5C3A", BRASS = "#C9A84C";
const KEY_SLOT = "steward_fleet_key";
const SHA_RE = /^[0-9a-f]{40}$/;
const box = { width: "100%", boxSizing: "border-box", padding: "8px 10px", borderRadius: 6, border: `1px solid ${INK}40`, fontFamily: "inherit", fontSize: 14, background: WHITE, color: INK };
const label = { display: "block", fontSize: 14, fontWeight: 600, margin: "16px 0 6px" };
const btn = primary => ({ minHeight: 40, padding: "8px 16px", borderRadius: 8, fontSize: 14, fontWeight: 600, fontFamily: "inherit", cursor: "pointer",
  background: primary ? EMERALD : WHITE, color: primary ? WHITE : INK, border: primary ? 0 : `1px solid ${INK}40` });
const pill = v => ({ display: "inline-block", padding: "1px 10px", borderRadius: 10, fontSize: 13, fontWeight: 700,
  background: v === "PASS" ? EMERALD : v ? BRASS : CREAM, color: v === "PASS" ? WHITE : INK });
const readKey = () => { try { return sessionStorage.getItem(KEY_SLOT) || ""; } catch { return ""; } };

export default function FleetReportPage() {
  const [key, setKey] = useState(readKey);
  const [keyDraft, setKeyDraft] = useState("");
  const [commit, setCommit] = useState("");
  const [commitFrom, setCommitFrom] = useState(null);
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState(null);   // { ok, body } | { error }
  const pick = useRef(null);

  useEffect(() => {
    document.title = "Post a walk report · Steward";
    const robots = document.createElement("meta");   // not for search
    robots.name = "robots"; robots.content = "noindex";
    document.head.appendChild(robots);
    // The commit staging serves (this API reads staging's /health), not this API's own.
    fetch(`${API}/fleet/staging-commit`, { credentials: "omit" }).then(r => r.json())
      .then(h => { if (SHA_RE.test(h.commit || "")) { setCommit(c => c || h.commit); setCommitFrom({ sha: h.commit, env: h.env || null }); } else setCommitFrom({ sha: null }); })
      .catch(() => setCommitFrom({ sha: null }));
    return () => robots.remove();
  }, []);

  const saveKey = () => { const k = keyDraft.trim(); if (!k) return; try { sessionStorage.setItem(KEY_SLOT, k); } catch { /* private mode: kept in memory */ } setKey(k); setKeyDraft(""); };
  const forgetKey = () => { try { sessionStorage.removeItem(KEY_SLOT); } catch { /* nothing kept */ } setKey(""); };
  const takeFile = async f => {
    if (!f) return;
    if (!/\.md$/i.test(f.name)) { setAnswer({ error: "Pick the report as a .md file." }); return; }
    setText(await f.text()); setFileName(f.name); setAnswer(null);
  };
  const submit = async e => {
    e.preventDefault();
    setBusy(true); setAnswer(null);
    try {
      const r = await fetch(`${API}/ops/walk-results`, { method: "POST", credentials: "omit",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({ commit: commit.trim().toLowerCase(), report: text, ...(fileName ? { fileName } : {}) }) });
      const body = await r.json().catch(() => ({}));
      if (r.status === 401) { forgetKey(); setAnswer({ error: "The fleet key is wrong. Nothing was posted. Enter the key again." }); }
      else if (r.status === 429) setAnswer({ error: "Too many tries. Wait fifteen minutes and post again." });
      else if (!r.ok) setAnswer({ error: body.message || `Steward answered ${r.status}. Nothing was posted.`, body });
      else { setAnswer({ ok: true, body }); setText(""); setFileName(""); }
    } catch { setAnswer({ error: "Steward could not be reached. Nothing was posted." }); }
    finally { setBusy(false); }
  };

  const b = answer && answer.body;
  // Its own ground: the app shell's body is not this page's, so the page sets cream and ink itself.
  return <div style={{ minHeight: "100vh", background: CREAM, color: INK, fontFamily: "'DM Sans', system-ui, sans-serif" }}><main style={{ maxWidth: 760, margin: "0 auto", padding: "32px 20px 64px", color: INK }} data-testid="fleet-report">
    <h1 style={{ fontSize: 24, margin: "0 0 6px" }}>Post a walk report</h1>
    <p style={{ fontSize: 14, opacity: 0.75, margin: 0 }}>For the fleet. The report goes to the Ship card on /ops for the commit you walked, and onto the board, exactly as an import does.</p>

    {!key ? <section style={{ marginTop: 20 }}>
      <label style={label} htmlFor="fleet-key">The fleet key</label>
      <div style={{ display: "flex", gap: 8 }}>
        <input id="fleet-key" data-testid="fleet-key" type="password" autoComplete="off" value={keyDraft} onChange={e => setKeyDraft(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") saveKey(); }} style={box} />
        <button type="button" style={{ ...btn(true), whiteSpace: "nowrap" }} onClick={saveKey} disabled={!keyDraft.trim()} title={!keyDraft.trim() ? "Type the fleet key first." : ""}>Use this key</button>
      </div>
      <p style={{ fontSize: 13, opacity: 0.7, margin: "6px 0 0" }}>Kept in this browser tab only, until you close it.</p>
      {answer && answer.error ? <p role="alert" data-testid="fleet-error" style={{ background: CREAM, borderLeft: `4px solid ${BRASS}`, padding: "8px 12px", borderRadius: 6, fontSize: 14 }}>{answer.error}</p> : null}
    </section> : <form onSubmit={submit} style={{ marginTop: 8 }}>
      <p style={{ fontSize: 13, margin: "12px 0 0" }}>Fleet key entered for this tab. <button type="button" onClick={forgetKey} style={{ background: "none", border: 0, padding: 0, color: EMERALD, textDecoration: "underline", cursor: "pointer", font: "inherit" }}>Forget it</button></p>
      <label style={label} htmlFor="fleet-commit">The commit you walked</label>
      <input id="fleet-commit" data-testid="fleet-commit" value={commit} onChange={e => setCommit(e.target.value)} spellCheck={false} style={{ ...box, fontFamily: "ui-monospace, monospace", fontSize: 13 }} />
      <p style={{ fontSize: 13, opacity: 0.7, margin: "4px 0 0" }}>{!commitFrom ? "Reading /health…" : commitFrom.sha
        ? `${commitFrom.env === "staging" ? "Staging" : "This copy of Steward"} serves ${commitFrom.sha.slice(0, 7)}${commit.trim().toLowerCase() === commitFrom.sha ? " (filled in)" : ""}.`
        : "Staging's commit could not be read; paste it from staging's /health."}</p>
      <label style={label} htmlFor="fleet-text">The report</label>
      <textarea id="fleet-text" data-testid="fleet-text" value={text} onChange={e => { setText(e.target.value); setFileName(""); }} rows={16}
        placeholder={"# Fleet verification, staging, 2026-12-20\n\nSHIP-2 verdict: PASS: …\n- SHIP-2-F1 · PASS · …"} style={{ ...box, fontFamily: "ui-monospace, monospace", fontSize: 13 }} />
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 8 }}>
        <button type="button" style={btn(false)} onClick={() => pick.current && pick.current.click()}>Or pick a .md file</button>
        <input ref={pick} type="file" accept=".md,text/markdown" aria-label="Report file" style={{ display: "none" }} onChange={e => { takeFile(e.target.files && e.target.files[0]); e.target.value = ""; }} />
        {fileName ? <span style={{ fontSize: 13 }}>{fileName}</span> : null}
      </div>
      <div style={{ marginTop: 18 }}>
        <button type="submit" data-testid="fleet-submit" style={btn(true)} disabled={busy || !text.trim() || !SHA_RE.test(commit.trim().toLowerCase())}
          title={!text.trim() ? "Paste the report or pick its .md file." : !SHA_RE.test(commit.trim().toLowerCase()) ? "The commit is the full 40 characters." : ""}>{busy ? "Posting…" : "Post the report"}</button>
        {!SHA_RE.test(commit.trim().toLowerCase()) && commit ? <span style={{ fontSize: 13, marginLeft: 10 }}>The commit is the full 40 characters.</span> : null}
      </div>
      {answer && answer.error ? <div role="alert" data-testid="fleet-error" style={{ marginTop: 16, background: CREAM, borderLeft: `4px solid ${BRASS}`, padding: "8px 12px", borderRadius: 6, fontSize: 14 }}>
        {answer.error}
        {b && b.unread && b.unread.length ? <Unread rows={b.unread} /> : null}
      </div> : null}
    </form>}

    {answer && answer.ok ? <section role="status" data-testid="fleet-read" style={{ marginTop: 20, background: WHITE, border: `1px solid ${INK}1F`, borderRadius: 10, padding: "16px 18px" }}>
      <h2 style={{ fontSize: 17, margin: "0 0 8px" }}>{b.unchanged ? "Already posted: nothing changed" : "Posted. This is what Steward read"}</h2>
      <table style={{ borderCollapse: "collapse", fontSize: 14 }}><tbody>
        <tr><td style={{ padding: "3px 16px 3px 0", fontWeight: 600 }}>Date</td><td data-testid="fleet-read-date">{b.date ? dayWords(b.date) + ", " + b.date.slice(0, 4) : "none named"}</td></tr>
        <tr><td style={{ padding: "3px 16px 3px 0", fontWeight: 600 }}>Commit</td><td data-testid="fleet-read-commit" style={{ fontFamily: "ui-monospace, monospace", fontSize: 13 }}>{b.commit}</td></tr>
        <tr><td style={{ padding: "3px 16px 3px 0", fontWeight: 600 }}>Verdict</td><td><span data-testid="fleet-read-verdict" style={pill(b.verdict)}>{b.verdict}</span></td></tr>
        <tr><td style={{ padding: "3px 16px 3px 0", fontWeight: 600 }}>Lines</td><td data-testid="fleet-read-counts">{b.counts.pass} PASS · {b.counts.partly} PARTLY · {b.counts.fail} FAIL</td></tr>
      </tbody></table>
      {b.unread && b.unread.length ? <Unread rows={b.unread} /> : <p style={{ fontSize: 13, opacity: 0.7, margin: "8px 0 0" }}>Every line with a result was read.</p>}
    </section> : null}
  </main></div>;
}

function Unread({ rows }) {
  return <div data-testid="fleet-unread" style={{ marginTop: 10 }}>
    <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>{rows.length === 1 ? "1 line" : `${rows.length} lines`} not read</div>
    {rows.map(u => <div key={u.line} style={{ fontSize: 13, margin: "2px 0" }}>Line {u.line}: {u.text} <span style={{ opacity: 0.7 }}>({u.why})</span></div>)}
  </div>;
}
