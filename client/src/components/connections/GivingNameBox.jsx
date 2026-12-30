// connections/GivingNameBox.jsx · FIX-111 item 1. "WHERE ELSE DO YOUR GIFTS COME IN?"
//
// Above Giving on Connections. She types a name and gets one answer: connect it, upload its report, or a private address
// to paste into it. The names are shared/givingNames.js; one that isn't there gets the sentence that starts with "If",
// because nobody here has checked what it can do. The name she asked for is kept (POST /giving-sources/other).
import { useState } from "react";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { errorMessage } from "../../lib/domainError";
import { findGivingName } from "../../../../shared/givingNames.js";

export const solid = { font: "inherit", fontSize: 14, fontWeight: 700, padding: "9px 18px", minHeight: 40, borderRadius: 9, border: "1px solid " + T.greenLine, background: T.greenDk, color: T.onFill, cursor: "pointer" };
export const quiet = { font: "inherit", fontSize: 14, fontWeight: 700, padding: "9px 16px", minHeight: 40, borderRadius: 9, border: "1px solid " + T.ink, background: T.white, color: T.ink, cursor: "pointer" };
export const field = { font: "inherit", fontSize: 15, minHeight: 42, boxSizing: "border-box", width: "100%", padding: "8px 12px", borderRadius: 9, border: "1px solid " + T.bg3, background: T.white, color: T.ink };
export const words = { background: "none", border: "none", padding: 0, font: "inherit", color: T.ink, fontWeight: 700, textDecoration: "underline", textUnderlineOffset: 3, cursor: "pointer" };

// No logos: the first letter of the name.
export function Letter({ name, size = 38 }) {
  return <span aria-hidden="true" style={{ width: size, height: size, borderRadius: 10, background: T.bg, color: T.ink, display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
    fontFamily: "var(--font-serif)", fontSize: size * 0.55, lineHeight: 1 }}>{(String(name).trim()[0] || "?").toUpperCase()}</span>;
}

// connected(key) -> "on" | "off" | null (not offered here) · onConnect(key), onUpload(), onSetUp(name) -> a promise.
export function GivingNameBox({ connected, onConnect, onOpen, onUpload, onSetUp }) {
  const [typed, setTyped] = useState("");
  const [other, setOther] = useState("");   // the typed name she said is another company
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const name = typed.replace(/\s+/g, " ").trim().slice(0, 60);
  const seen = name.length > 1 && other !== name ? findGivingName(name) : null;
  // One Steward can't connect to on this server is answered as any other company.
  const hit = seen && seen.way === "direct" && !connected(seen.key) ? null : seen;
  const called = hit ? hit.name : name, there = hit && hit.way === "direct" && connected(hit.key) === "on";
  const remember = () => apiFetch("/giving-sources/other", { method: "POST", body: JSON.stringify({ name: called }) }).catch(() => {});
  const setUp = async () => {
    setBusy(true); setError("");
    if (!hit) remember();
    try { await onSetUp(called); } catch (e) { setError(errorMessage(e, "That was not set up.")); setBusy(false); }
  };
  const upload = () => { if (!hit) remember(); onUpload(); };
  const answer = there ? { title: called, line: `Steward is already connected to ${called}.`, buttons: [["Open it", () => onOpen(hit.key), true]] }
    : hit && hit.way === "direct" ? { title: called, line: `Steward connects to ${called} directly.`, buttons: [[`Connect ${called}`, () => onConnect(hit.key), true]] }
    : hit && hit.way === "file" ? { title: called, line: `${called} gives you a report to download. Upload it and Steward matches each gift.`, buttons: [["Upload a file", upload, true]] }
    : hit ? { title: `${called} can send its gifts to Steward`, line: `There is no ready-made connection, so you get a private address to paste into ${called}. Each gift then arrives by itself. You choose which field is which.`, buttons: [[busy ? "Setting it up…" : "Set it up", setUp, true], ["Upload a file instead", upload]] }
    : { title: called, line: `If ${called} can send webhooks, or works with Zapier, it can send its gifts to Steward. You get a private address to give it, and you choose which field is which.`, buttons: [[busy ? "Setting it up…" : "Set it up", setUp, true], ["Upload a file instead", upload]] };
  return (
    <section data-testid="giving-name-box" style={{ background: T.white, border: "1px solid " + T.hair, borderRadius: 14, padding: "20px 22px" }}>
      <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: T.ink }}><label htmlFor="giving-name">Where else do your gifts come in?</label></h3>
      <p id="giving-name-help" style={{ margin: "4px 0 12px", fontSize: 14, color: T.ink3, lineHeight: 1.5 }}>Type the name of any company or tool. Steward tells you the best way to bring its gifts in.</p>
      <input id="giving-name" data-testid="giving-name" aria-describedby="giving-name-help" value={typed} maxLength={60} autoComplete="off" onChange={e => { setTyped(e.target.value); setError(""); }}
        onKeyDown={e => { if (e.key === "Enter" && name.length > 1 && !busy) { e.preventDefault(); answer.buttons[0][1](); } }} style={{ ...field, maxWidth: 620 }} />
      <div role="status" aria-live="polite">
        {name.length > 1 && <div data-testid="giving-name-answer" data-way={hit ? hit.way : "unknown"} style={{ display: "flex", gap: "12px 14px", alignItems: "flex-start", flexWrap: "wrap", borderTop: "1px solid " + T.hair, marginTop: 16, paddingTop: 16 }}>
          <Letter name={called} />
          <div style={{ flex: "1 1 280px", minWidth: 0, fontSize: 14, lineHeight: 1.5 }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: T.ink, overflowWrap: "anywhere" }}>{answer.title}</div>
            <div style={{ color: T.ink3, overflowWrap: "anywhere" }}>{answer.line}</div>
            {hit && !hit.exact && <button type="button" data-testid="giving-name-other" onClick={() => setOther(name)} style={{ ...words, fontSize: 13.5, marginTop: 6, textAlign: "left" }}>I mean another company, “{name}”</button>}
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            {answer.buttons.map(([label, go, first]) => <button key={label} type="button" data-testid={first ? "giving-name-go" : "giving-name-upload"} disabled={busy} onClick={go} style={first ? solid : quiet}>{label}</button>)}
          </div>
        </div>}
        {error && <div data-testid="giving-name-error" style={{ fontSize: 14, color: T.ink, marginTop: 10 }}>{error}</div>}
      </div>
    </section>);
}
