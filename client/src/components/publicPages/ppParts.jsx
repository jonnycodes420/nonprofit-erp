// publicPages/ppParts.jsx · DONOR-1. The small pieces every Public pages view uses:
// the type and buttons, the read hook and the tabs. A page's picture is PagePicture.jsx.
import { useState, useEffect, useCallback } from "react";
import { apiFetch } from "../../api";
import { useChanged } from "../../lib/changes";
import { T } from "../shared";
import { errorMessage } from "../../lib/domainError";

export const FONT = "'DM Sans', system-ui, -apple-system, sans-serif";
export const SERIF = "'Lora', Georgia, serif";
export const h1 = { fontFamily: SERIF, fontSize: 30, fontWeight: 600, color: T.ink, margin: "0 0 4px", letterSpacing: "-0.01em" };
export const lede = { fontSize: 14, color: T.ink3, margin: "0 0 18px", lineHeight: 1.5, maxWidth: 720 };
export const eyebrow = { fontSize: 11, fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase", color: T.ink3 };
export const card = { background: T.white, border: "1px solid " + T.bg2, borderRadius: 12, padding: 16 };
export const primaryBtn = { background: T.greenDk, border: "none", borderRadius: 8, padding: "8px 16px", fontSize: 13, fontWeight: 700, color: T.white, cursor: "pointer", minHeight: 38, fontFamily: "inherit" };
export const quietBtn = { background: T.white, border: "1px solid " + T.ink, borderRadius: 8, padding: "7px 14px", fontSize: 13, fontWeight: 700, color: T.ink, cursor: "pointer", minHeight: 38, fontFamily: "inherit" };
export const linkBtn = { background: "none", border: "none", padding: 0, fontSize: 13, fontWeight: 700, color: T.greenDk, cursor: "pointer", fontFamily: "inherit", textDecoration: "underline", textUnderlineOffset: 3 };
export const inp = { width: "100%", boxSizing: "border-box", border: "1px solid " + T.bg3, borderRadius: 8, padding: "8px 10px", fontSize: 13, color: T.ink, background: T.white, fontFamily: "inherit" };

export const post = (path, body) => apiFetch(path, { method: "POST", body: JSON.stringify(body || {}) });
export const put = (path, body) => apiFetch(path, { method: "PUT", body: JSON.stringify(body || {}) });
export const said = (e, fallback) => (e && e.sentence) || errorMessage(e, fallback);

// One read, with its loading and its sentence when it fails. It reads again when a
// change that reaches `topics` lands (a gift, a guest, a page saved here or in the editor),
// so what Public pages shows never stays as it was when the screen opened.
export function useRead(path, topics) {
  const [state, setState] = useState({ loading: true, data: null, err: "" });
  const load = useCallback(() => {
    if (!path) return;
    apiFetch(path)
      .then(d => setState({ loading: false, data: d, err: "" }))
      .catch(e => setState({ loading: false, data: null, err: said(e, "This could not be read. Try again in a moment.") }));
  }, [path]);
  useEffect(() => { load(); }, [load]);
  useChanged(topics, load);
  return [state, load, setState];
}

// The switch at the top and the tabs under Your pages: one segmented row.
export function Segments({ items, value, onChange, label, testid }) {
  return (
    <div role="tablist" aria-label={label} data-testid={testid} style={{ display: "flex", gap: 4, flexWrap: "wrap", borderBottom: "1px solid " + T.bg2, marginBottom: 16 }}>
      {items.map(it => {
        const on = it.key === value;
        return (
          <button key={it.key} type="button" role="tab" aria-selected={on} data-seg={it.key} onClick={() => onChange(it.key)}
            style={{ background: on ? T.bg2 : "transparent", border: "none", borderBottom: "3px solid " + (on ? T.greenDk : "transparent"),
              padding: "9px 14px", fontSize: 14, fontWeight: on ? 700 : 600, color: T.ink, cursor: "pointer", fontFamily: "inherit", minHeight: 40 }}>
            {it.label}{it.count != null && <span style={{ marginLeft: 6, fontSize: 12, fontWeight: 700, color: T.ink3 }}>{it.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

// ── COMMS-4: WHAT EVERY COMMUNICATIONS TAB IS DRAWN WITH ─────────────────────
// Core's, so Money's templates and Outreach's cards, rows and banners look one way.
export const DISPLAY = "'DM Serif Display',Georgia,serif";
export const h2 = { fontFamily: DISPLAY, fontSize: 23, fontWeight: 400, color: T.ink, margin: 0, lineHeight: 1.2 };
export const softCard = { background: T.white, border: "1px solid " + T.bg2, borderRadius: 14 };
export const textBtn = { background: "none", border: "none", padding: 0, fontSize: 13, fontWeight: 700, color: T.greenDk, cursor: "pointer", fontFamily: "inherit", textDecoration: "none", minHeight: 24, display: "inline-flex", alignItems: "center", gap: 4 };

// The state, in one colour each: Live emerald, Draft brass, Scheduled espresso, Sent white in ink, Not open yet white in brass.
const PILL = {
  live: { background: T.greenDk, color: T.white, border: T.greenDk },
  draft: { background: T.gold, color: T.ink, border: T.gold },
  scheduled: { background: T.espresso, color: T.white, border: T.espresso },
  sent: { background: T.white, color: T.ink, border: T.ink },
  waiting: { background: T.white, color: T.ink, border: T.gold },
};
export const pillState = s => (PILL[s] ? s : s === "ended" ? "sent" : "waiting");
export const pillStyle = s => { const p = PILL[pillState(s)]; return { display: "inline-flex", alignItems: "center", gap: 6, background: p.background, color: p.color, border: "1px solid " + p.border, borderRadius: 99, padding: "3px 10px", fontSize: 12, fontWeight: 700, lineHeight: 1.35, flexShrink: 0 }; };
export const PillDot = () => <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: 99, background: "currentColor", flexShrink: 0 }} />;
export function StatePill({ state, children }) {
  return <span data-testid="state-pill" data-state={state} style={pillStyle(state)}><PillDot />{children}</span>;
}

// PAGE or EMAIL, over a picture's top left corner.
export function MediumTag({ medium, children }) {
  return <span className="eyebrow" data-medium={medium} style={{ position: "absolute", top: 10, left: 10, zIndex: 1, background: T.white, color: medium === "page" ? T.greenDk : T.gold700, borderRadius: 6, padding: "3px 8px", fontSize: 11, fontWeight: 800, letterSpacing: "0.07em", margin: 0 }}>{children || (medium === "page" ? "PAGE" : medium === "email" ? "EMAIL" : "LETTER")}</span>;
}

export function Pill({ on, onClick, children, ...rest }) {
  return <button type="button" aria-pressed={on} onClick={onClick} {...rest} style={{ background: on ? T.ink : T.white, color: on ? T.white : T.ink, border: "1px solid " + (on ? T.ink : T.bg3), borderRadius: 99, padding: "6px 14px", fontSize: 13, fontWeight: on ? 700 : 600, cursor: "pointer", fontFamily: "inherit", minHeight: 34, whiteSpace: "nowrap", flexShrink: 0 }}>{children}</button>;
}
export const pillSelect = { border: "1px solid " + T.bg3, borderRadius: 99, padding: "6px 12px", minHeight: 34, fontSize: 13, fontWeight: 600, color: T.ink, background: T.white, fontFamily: "inherit", cursor: "pointer" };

// The decision (WHY-1): what is true, from the org's own rows, and the one step.
export function InkBanner({ children, action, onAction, testid = "comms-banner" }) {
  return (
    <div data-testid={testid} style={{ background: T.ink, color: T.white, borderRadius: 12, padding: "14px 20px", display: "flex", alignItems: "center", gap: "8px 14px", flexWrap: "wrap", marginBottom: 16, fontSize: 14.5, lineHeight: 1.5 }}>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={T.gold} strokeWidth="1.8" strokeLinejoin="round" style={{ flexShrink: 0 }}><path d="M12 3l2.7 5.8 6.3.8-4.6 4.4 1.2 6.3L12 17.2 6.4 20.3l1.2-6.3L3 9.6l6.3-.8z" /></svg>
      <span style={{ flex: "1 1 260px", minWidth: 0 }}>{children}</span>
      {action && <button type="button" data-testid={testid + "-action"} onClick={onAction} style={{ ...textBtn, color: T.gold300, fontSize: 14 }}>{action} &rarr;</button>}
    </div>
  );
}

// Nothing a person reads is a blank space or a spinner that never ends.
export function Failed({ err, retry }) {
  return <div role="alert" style={{ ...card, fontSize: 14, color: T.ink }}>{err} <button type="button" onClick={retry} style={linkBtn}>Try again</button></div>;
}
