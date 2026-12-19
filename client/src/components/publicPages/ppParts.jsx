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
