// donors/MenuPanel.jsx · FIX-102. THE FOUR MENUS ON DONORS, OPENED AND CLOSED ONE WAY.
//
// Import, More lists, Filters and List options are one state in Donors.jsx (`menu`), so two are never open at once.
// On a computer the panel hangs under its button, over the list, and pushes nothing. Below 1024 px it is a sheet from
// the bottom. Either way it closes on Esc, on a press outside and when another opens, and the focus goes back to its
// button. The menu buttons stay above the backdrop (HONEST-9 found one under it), so a second menu is one press away.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { T } from "../shared";

// ── the pieces every menu here is drawn with ────────────────────────────────
export const BTN = { background: T.bg, border: "1px solid " + T.bg3, borderRadius: 10, height: 40, padding: "0 15px", color: T.ink, fontSize: 14, fontWeight: 600, cursor: "pointer", fontFamily: "inherit",
  display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8, whiteSpace: "nowrap", flexShrink: 0, boxSizing: "border-box" };
export const LINK = { background: "none", border: "none", padding: 0, color: T.greenText, fontSize: 14, fontWeight: 600, cursor: "pointer", textDecoration: "underline", textUnderlineOffset: 3, fontFamily: "inherit" };
export const HEAD = { fontSize: 13, fontWeight: 600, color: T.ink3 };
const SEP = "1px solid " + T.hair;
const SHEET_Z = 300, BACKDROP_Z = 250, PANEL_Z = 253, BUTTON_Z = 252;

export const Chevron = ({ up = false }) => (
  <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true" style={{ flexShrink: 0, transform: up ? "rotate(180deg)" : "none" }}><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
);

// One line of a menu: its name, a few quiet words under it, a number at the end.
export function MenuItem({ label, hint, end = null, on = false, last = false, ...rest }) {
  return (
    <button type="button" className="dm-item" {...rest} style={{ display: "flex", alignItems: "center", gap: 12, width: "100%", textAlign: "left", background: "none", border: "none", borderBottom: last ? "none" : SEP, borderRadius: 0,
      padding: "9px 0", minHeight: 35, cursor: rest.disabled ? "not-allowed" : "pointer", opacity: rest.disabled ? 0.45 : 1, fontFamily: "inherit", fontSize: "inherit", color: T.ink }}>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: "block", fontSize: "1em", lineHeight: 1.22, fontWeight: 600, overflowWrap: "anywhere", ...(on ? { textDecoration: "underline", textDecorationColor: T.mark, textDecorationThickness: 2, textUnderlineOffset: 4 } : {}) }}>{label}</span>
        {hint && <span style={{ display: "block", fontSize: "0.9em", lineHeight: 1.3, color: T.ink3, marginTop: 1 }}>{hint}</span>}
      </span>
      {end}
    </button>
  );
}

// Two or three choices side by side, the one on filled in.
export function Segments({ label, options, value, onPick, role = "group", height = 34 }) {
  return (
    <div role={role} aria-label={label} style={{ display: "flex", border: "1px solid " + T.bg3, borderRadius: 9, overflow: "hidden", background: T.white }}>
      {options.map((o, i) => { const on = o.value === value; return (
        <button key={o.value} type="button" {...(role === "tablist" ? { role: "tab", "aria-selected": on } : { "aria-pressed": on })} {...(o.props || {})} onClick={() => onPick(o.value)}
          style={{ flex: "1 1 0", minWidth: 0, minHeight: height, padding: "4px 8px", border: "none", borderLeft: i ? "1px solid " + T.bg3 : "none", borderRadius: 0, background: on ? T.bg2 : "transparent",
            color: on ? T.ink : T.ink2, fontSize: 13.5, fontWeight: on ? 700 : 600, cursor: "pointer", fontFamily: "inherit" }}>{o.label}</button>); })}
    </div>
  );
}

// A labelled choice. The arrow is drawn, so it looks the same on every computer; `on` is the darker edge of a filter set.
export function PickBox({ label, on = false, children, ...rest }) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0 }}>
      <span style={HEAD}>{label}</span>
      <span style={{ position: "relative", display: "block", color: T.ink }}>
        <select aria-label={label} data-edge={on ? "own" : undefined} {...rest} style={{ appearance: "none", WebkitAppearance: "none", width: "100%", height: 38, background: T.white, border: "1px solid " + (on ? T.ink : T.bg3), borderRadius: 9, padding: "0 32px 0 12px",
          color: T.ink, fontSize: 14, fontWeight: on ? 600 : 400, cursor: rest.disabled ? "not-allowed" : "pointer", opacity: rest.disabled ? 0.55 : 1, fontFamily: "inherit", textOverflow: "ellipsis", boxSizing: "border-box" }}>{children}</select>
        <span style={{ position: "absolute", right: 12, top: 0, bottom: 0, display: "flex", alignItems: "center", pointerEvents: "none" }}><Chevron /></span>
      </span>
    </label>
  );
}

// ── the button and its panel ────────────────────────────────────────────────
// `menu` is which one is open, `id` is this one's name. `sheet` is the phone layout.
export function Menu({ id, menu, setMenu, label, title, sheet = false, width = 320, align = "right", shift = 0, buttonStyle, buttonProps = {}, wrapStyle, role = "dialog", children }) {
  const open = menu === id;
  const wrap = useRef(null), btn = useRef(null), panel = useRef(null);
  const [at, setAt] = useState({ left: 0, high: 680 });
  const was = useRef(false);
  // The focus goes in when it opens and back to its button when it closes, unless closing it moved the focus somewhere else.
  useEffect(() => {
    if (open) { was.current = true; if (panel.current) panel.current.focus({ preventScroll: true }); return; }
    if (!was.current) return;
    was.current = false;
    if (btn.current && (!document.activeElement || document.activeElement === document.body)) btn.current.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const key = e => {
      if (e.key === "Escape" && !e.defaultPrevented) { setMenu(m => (m === id ? null : m)); return; }
      if (e.key !== "Tab" || !panel.current) return;
      // Tab stays inside the open menu: what is behind it can't be pressed.
      const all = [...panel.current.querySelectorAll("button:not([disabled]),select:not([disabled]),input:not([disabled]),a[href]")].filter(x => x.offsetParent !== null);
      if (!all.length || !panel.current.contains(document.activeElement)) return;
      const end = e.shiftKey ? all[0] : all[all.length - 1];
      if (document.activeElement === end || (e.shiftKey && document.activeElement === panel.current)) { e.preventDefault(); (e.shiftKey ? all[all.length - 1] : all[0]).focus(); }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open, id, setMenu]);
  // A panel that would run off the right edge moves left until it fits, and one too tall for the window scrolls inside.
  useLayoutEffect(() => {
    if (!open || sheet || !wrap.current || !btn.current) return undefined;
    // the panel hangs from the nearest positioned box: the wrap, or (More lists) the whole strip of tabs
    const fit = () => {
      if (!wrap.current || !btn.current) return;
      const base = getComputedStyle(wrap.current).position === "static" ? wrap.current.offsetParent : wrap.current;
      setAt({ left: base ? Math.min(shift, document.documentElement.clientWidth - 16 - width - base.getBoundingClientRect().left) : 0, high: Math.max(260, Math.min(680, window.innerHeight - btn.current.getBoundingClientRect().bottom - 21)) });
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [open, sheet, width, shift]);
  const shut = () => setMenu(null);
  const inside = open && (
    <div ref={panel} tabIndex={-1} role={role} aria-label={title} data-testid={`donors-menu-${id}`} className="no-caps" style={{ outline: "none", background: T.white, color: T.ink, boxSizing: "border-box", overflowY: "auto", overscrollBehavior: "contain", fontFamily: "var(--font-sans)", fontSize: sheet ? 15.5 : 14, ...(sheet
      ? { position: "fixed", left: 0, right: 0, bottom: 0, zIndex: SHEET_Z + 1, maxHeight: "82vh", borderRadius: "18px 18px 0 0", padding: "18px 20px calc(24px + env(safe-area-inset-bottom,0px))" }
      : { position: "absolute", top: "calc(100% + 9px)", ...(align === "left" ? { left: at.left } : { right: 0 }), zIndex: PANEL_Z, width, maxHeight: at.high, border: "1px solid " + T.bg3, borderRadius: 14, boxShadow: T.shadowMd, padding: "17px 20px 18px" }) }}>
      {children}
    </div>
  );
  return (
    <span ref={wrap} style={{ position: "relative", display: "inline-flex", minWidth: 0, ...wrapStyle }}>
      <button ref={btn} type="button" aria-haspopup={role === "menu" ? "menu" : "dialog"} aria-expanded={open} {...buttonProps} onClick={() => setMenu(open ? null : id)}
        style={{ ...BTN, ...(open ? { background: T.bg2 } : {}), ...buttonStyle, ...(menu && !sheet ? { position: "relative", zIndex: BUTTON_Z } : {}) }}>{label}</button>
      {open && !sheet && <div data-testid="donors-menu-backdrop" onClick={shut} style={{ position: "fixed", inset: 0, zIndex: BACKDROP_Z }} />}
      {open && !sheet && inside}
      {open && sheet && createPortal(<>
        <div data-testid="donors-menu-backdrop" onClick={shut} style={{ position: "fixed", inset: 0, zIndex: SHEET_Z, background: "rgba(var(--t-shade,15,26,18),0.45)" }} />
        {inside}
      </>, document.body)}
    </span>
  );
}
