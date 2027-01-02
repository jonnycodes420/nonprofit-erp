// StewardEditor.jsx · EDITOR-1. THE ONE EDITOR FOR ANYTHING A DONOR SEES.
//
// The giving page editor (GIVE-3) made into a shell every donor-facing thing
// opens in: giving pages, event pages, every email. The same five parts, in
// the same places, whatever is being edited:
//
//   Top bar     Back, the item's name and type badge, Phone / Desktop (and
//               any extra toggle the type needs, Dark mode for email), what
//               the draft is doing ("Draft autosaves"), the quiet actions
//               (History, Revert to published, Send me a test) and ONE primary
//               action (Publish, Save, Send to 212).
//   Left rail   every setting, in sections that fold. About 320 px wide, and
//               it scrolls on its own.
//   Preview     the thing itself, which is where it is edited: text is typed
//               where it shows, a picture is clicked to replace it or set its
//               focus, a block shows its handles when the pointer is on it.
//               One preview at a time; the toggle changes its width.
//   Right rail  only when the type needs one: what it is checked against, who
//               it goes to, what is held and why.
//
// Below 900 px the rails are sheets opened from the top bar and the preview
// fills the screen. The shell owns none of the item's state: each editor
// passes its sections, its preview and its actions, and keeps its own saves.
//
// BUILDER-1 · THE BUILDER LAYOUT (layout="builder"), every email from 24 Nov,
// on Jonathan's word (mockup D). The same shell, laid out as an email builder:
//
//   Top bar     white, with the same parts (Back, name and badge, Desktop /
//               Phone, the editor's tools such as Preview as and Undo / Redo,
//               the quiet actions, ONE emerald primary).
//   Path line   where the selection sits ("Email › Body › Image").
//   Left pane   what can be added: the editor's tabs (Elements, Blocks, Fields).
//   Canvas      the thing itself on cream, typed in and clicked to select.
//   Right pane  settings for what is selected, or for the whole thing.
//
// Below 900 px both panes are sheets, as the rails are. Pages keep the rails
// layout for now; a page editor moves to the builder by passing layout too.
import { useState, useEffect, useLayoutEffect, useRef } from "react";
import { T } from "./shared";
import { CanvasBox } from "../lib/stayIn";   // FIX-298: one `main` a page
import { apiFetch } from "../api";
import { readPicture, pictureSrc, focusOf } from "./Picture";
import { uploadPicture, PHOTO_ACCEPT } from "./PhotoField";
import { PaneTabs } from "./email-builder/controls";   // FIX-69: the one left-pane tab row both editors wear

export const NARROW_AT = 900;
let stockSeq = 0;   // which of Steward's photos a new photo block takes next
const RAIL_W = 320;
const ED = {
  bar: T.shell, barFg: T.inkInverse, barLine: T.green650, quietFg: T.inkInverse,
  rail: T.ground, railLine: T.hair, canvas: T.green950, sheetScrim: "rgba(var(--t-shade,15,26,18),0.45)",
};
const quiet = on => ({ background: on ? T.green800 : "transparent", color: ED.quietFg, border: "1px solid " + (on ? T.gold : ED.barLine),
  borderRadius: 9, padding: "6px 12px", fontSize: 12.5, fontWeight: 600, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" });
const primaryBtn = disabled => ({ background: disabled ? T.bg2 : T.gold, color: disabled ? T.ink3 : T.onBrass, border: "none", borderRadius: 9, padding: "8px 16px",   // FIX-82: off is a neutral
  fontSize: 13, fontWeight: 700, cursor: disabled ? "not-allowed" : "pointer", fontFamily: "inherit", whiteSpace: "nowrap" });

// Shared bits every rail uses, so the three editors read alike.
export const railLabel = { display: "block", fontSize: 11, fontWeight: 700, color: T.ink3, margin: "10px 0 4px" };
export const railInput = { width: "100%", boxSizing: "border-box", padding: "8px 10px", fontSize: 13, border: "1px solid " + T.bg3, borderRadius: 8, fontFamily: "inherit", color: T.ink, background: T.white };
export const railQuietBtn = { background: T.white, color: T.ink, border: "1px solid " + T.bg3, borderRadius: 8, padding: "6px 12px", fontSize: 12.5, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" };
export const railNote = { fontSize: 12, color: T.ink3, lineHeight: 1.5 };

// CAMPAIGN-2 (Jonathan, staging edd466f: "can not see the top of the screen" after clicking an image
// block). THE EDITOR IS A FIXED-HEIGHT SHELL. It starts under Steward's header and anything above it
// (the staging strip, --steward-strip-h), measured, and is exactly as tall as what is left. Only
// the left pane, the email and the right pane scroll, inside themselves; the shell and its frames
// are pinned at 0, so a scrollIntoView or a focus deep inside can never push the top bar away.
export const SHELL_TOP = "calc(52px + var(--steward-strip-h, 0px))";
export function useShellTop() {
  const [top, setTop] = useState(null);
  useEffect(() => {
    const measure = () => {
      const bar = document.querySelector(".app-topbar");
      const r = bar && bar.getBoundingClientRect();
      // The desktop bar, measured; on a phone it is hidden and the takeover sits under the strip alone.
      setTop(r && r.height > 0 ? Math.max(0, Math.round(r.bottom)) + "px" : bar ? "var(--steward-strip-h, 0px)" : null);
    };
    measure();
    window.addEventListener("resize", measure);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    const bar = document.querySelector(".app-topbar");
    if (ro && bar) ro.observe(bar);
    return () => { window.removeEventListener("resize", measure); if (ro) ro.disconnect(); };
  }, []);
  return top == null ? SHELL_TOP : top;
}
// The style of an editor's outer box: fixed under the header, its own height, never scrolled.
export const shellStyle = top => ({ position: "fixed", top, left: 0, right: 0, height: `calc(100dvh - ${top})`, bottom: "auto", zIndex: 200, overflow: "hidden" });
// FIX-68: the same, for an editor that takes the whole window (a page, an event): everything under
// the staging strip. `inset: 0` put the top bar's first 24 px under the strip.
export const PAGE_SHELL = { position: "fixed", inset: "var(--steward-strip-h, 0px) 0 0 0", display: "flex", flexDirection: "column", overflow: "hidden" };
// FIX-68: while an editor is open the window behind it has nothing to scroll.
let editorsOpen = 0;
function useWindowStill() {
  useEffect(() => {
    const el = document.documentElement;
    if (editorsOpen++ === 0) el.style.overflow = "hidden";
    return () => { if (--editorsOpen === 0) el.style.overflow = ""; };
  }, []);
}
// FIX-68: the shell, and the fixed box around it, stay at scroll 0. Only the panes and the page scroll.
function useShellPinned() {
  const ref = useRef(null);
  useWindowStill();
  useEffect(() => {
    const el = ref.current;
    const offs = [pinShell(el), el && el.parentElement ? pinShell(el.parentElement) : () => {}];
    return () => offs.forEach(f => f());
  }, []);
  return ref;
}
// FIX-68: the top bar never clips. Quiet actions that would push it to a second line fold into
// More, last one first, until it is one line; if it still needs two, it wraps and nothing is cut.
function useFoldingBar(actions, narrow) {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  const bar = actions.filter(a => a && !a.more && !a.beside), more = actions.filter(a => a && a.more);
  const key = [width, narrow, ...bar.map(a => a.label)].join("|");
  const [fold, setFold] = useState({ key: "", n: 0 });
  const n = fold.key === key ? Math.min(fold.n, bar.length) : 0;
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(() => { if (ref.current) setWidth(ref.current.clientWidth); });
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (narrow || !ref.current || n >= bar.length) return;
    const kids = [...ref.current.children].map(c => c.getBoundingClientRect()).filter(b => b.height > 0);
    if (kids.length && Math.max(...kids.map(b => b.top)) >= Math.min(...kids.map(b => b.bottom))) setFold({ key, n: n + 1 });
  });
  // FIX-322: `beside`, the action next to the primary one (Save beside Send). It never folds away.
  return { ref, beside: actions.filter(a => a && a.beside), shown: bar.slice(0, bar.length - n), more: [...bar.slice(bar.length - n), ...more] };
}
// The bars under the top bar: why the one action waits, then what the editor has to say. They keep
// their height, up to a third of the window, so the columns always have the rest.
function NoticeBars({ primary, notice }) {
  const why = primary && primary.disabled && primary.reason && !primary.said;
  if (!why && !notice) return null;
  return (
    <div data-testid="editor-notices" style={{ flexShrink: 0, maxHeight: "34vh", overflowY: "auto", overscrollBehavior: "contain" }}>
      {why && <div data-testid="editor-primary-reason" style={{ background: T.gold50, color: T.ink, fontSize: 12.5, padding: "7px 16px", lineHeight: 1.45, borderBottom: "1px solid " + T.gold300 }}>{primary.reason}</div>}
      {notice}
    </div>
  );
}
// Pins `el` (and every element under it marked data-shell-pin) at scroll 0. Scroll events do not
// bubble, but they do pass through a capturing listener on an ancestor.
export function pinShell(el) {
  if (!el) return () => {};
  const back = e => { const t = e.target; if (t === el || (t && t.nodeType === 1 && t.hasAttribute("data-shell-pin"))) { if (t.scrollTop) t.scrollTop = 0; if (t.scrollLeft) t.scrollLeft = 0; } };
  el.addEventListener("scroll", back, true);
  return () => el.removeEventListener("scroll", back, true);
}
// Scrolls `el` into the middle of its nearest scrolling box, and nothing else (scrollIntoView
// scrolls every box around it, the shell and the page included).
export function scrollWithinPane(el, where = "start") {
  if (!el) return;
  let box = el.parentElement;
  while (box && box !== document.body) { const s = getComputedStyle(box); if (/(auto|scroll)/.test(s.overflowY) && box.scrollHeight > box.clientHeight) break; box = box.parentElement; }
  if (!box || box === document.body) return;
  const off = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
  box.scrollTo({ top: Math.max(0, where === "center" ? off - box.clientHeight / 3 : off - 8), behavior: "smooth" });
}

export function useNarrow(at = NARROW_AT) {
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && window.innerWidth < at);
  useEffect(() => {
    const on = () => setNarrow(window.innerWidth < at);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, [at]);
  return narrow;
}

// One folding section of the left rail. `focus` is a number the parent bumps
// to open this section and bring it into view (a click on the photo in the
// preview opens "Cover photo").
export function RailSection({ id, title, hint, defaultOpen = true, focus = 0, children, testid }) {
  const [open, setOpen] = useState(defaultOpen);
  const ref = useRef(null);
  useEffect(() => {
    if (!focus) return;
    setOpen(true);
    setTimeout(() => scrollWithinPane(ref.current), 40);   // CAMPAIGN-2: its own pane only
  }, [focus]);
  return (
    <section ref={ref} data-rail-section={id} data-testid={testid} style={{ borderBottom: "1px solid " + ED.railLine }}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)}
        style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", background: "none", border: "none", padding: "13px 16px",
          cursor: "pointer", fontFamily: "inherit", textAlign: "left", color: T.ink }}>
        <span style={{ flex: 1, fontSize: 13, fontWeight: 700 }}>{title}</span>
        <span aria-hidden="true" style={{ fontSize: 11, color: T.ink3, transform: open ? "rotate(180deg)" : "none", transition: "transform .15s" }}>{"▾"}</span>
      </button>
      {open && (
        <div style={{ padding: "0 16px 16px" }}>
          {hint && <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5, marginBottom: 8 }}>{hint}</div>}
          {children}
        </div>
      )}
    </section>
  );
}

// The preview at the width a donor reads it. Phone is a 390 frame centred on
// the canvas (on a real phone it is simply the screen); desktop fills the pane.
export function DeviceFrame({ device, narrow, children, label, testid = "editor-frame", soft = false }) {
  // FIX-68: the page keeps its whole height. As a flex child it shrank to the frame (and clipped
  // itself), so the canvas had nothing to scroll and everything past the first screen was gone.
  const whole = <div data-testid="editor-frame-page" style={{ flex: "1 0 auto", width: "100%", minWidth: 0, display: "flex", flexDirection: "column" }}>{children}</div>;
  if (device === "phone" && !narrow) {
    return (
      <div data-testid="editor-frame-scroll" style={{ flex: 1, minWidth: 0, minHeight: 0, overflow: "auto", overscrollBehavior: "contain", display: "flex", containerType: "size" }}>
        <div style={{ margin: "auto", padding: 24 }}>
          <div style={{ background: T.inkFill, borderRadius: 40, padding: 10, boxShadow: "0 18px 50px rgba(0,0,0,0.45)" }}>
            <div data-testid={testid} data-device="phone" style={{ width: 390, maxWidth: "calc(100cqw - 68px)", height: "clamp(360px, calc(100cqh - 94px), 844px)",
              background: T.white, borderRadius: 30, overflow: "hidden", display: "flex", flexDirection: "column" }}>
              <div style={{ flex: 1, overflowY: "auto", overscrollBehavior: "contain", minHeight: 0, display: "flex", flexDirection: "column" }}>{whole}</div>
            </div>
          </div>
          {label && <div style={{ textAlign: "center", fontSize: 11, color: T.green200, marginTop: 10 }}>{label}</div>}
        </div>
      </div>
    );
  }
  return (
    <div data-testid={testid} data-device={device} style={{ flex: 1, minWidth: 0, minHeight: 0, overflowY: "auto", overscrollBehavior: "contain", display: "flex", flexDirection: "column", background: T.white,
      ...(soft && !narrow ? { borderRadius: "10px 10px 0 0", boxShadow: "0 4px 24px rgba(var(--t-shade,15,26,18),0.10), 0 0 0 1px rgba(var(--t-shade,15,26,18),0.05)" } : {}) }}>
      {whole}
    </div>
  );
}

function Sheet({ title, onClose, side = "left", children, testid }) {
  return (
    <div role="dialog" aria-label={title} data-testid={testid} style={{ position: "fixed", inset: "var(--steward-strip-h, 0px) 0 0 0", zIndex: 420, display: "flex", justifyContent: side === "left" ? "flex-start" : "flex-end", background: ED.sheetScrim }}
      onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{ width: "min(100vw, 420px)", height: "100%", background: ED.rail, display: "flex", flexDirection: "column", boxShadow: "0 0 30px rgba(0,0,0,0.3)" }}>
        <div style={{ display: "flex", alignItems: "center", padding: "12px 16px", borderBottom: "1px solid " + ED.railLine }}>
          <span style={{ flex: 1, fontSize: 14, fontWeight: 700, color: T.ink }}>{title}</span>
          <button type="button" onClick={onClose} style={{ background: "none", border: "1px solid " + T.bg3, borderRadius: 8, padding: "5px 12px", fontSize: 12.5, fontWeight: 600, cursor: "pointer", fontFamily: "inherit", color: T.ink }}>Done</button>
        </div>
        <div style={{ flex: 1, overflowY: "auto" }}>{children}</div>
      </div>
    </div>
  );
}

// back:      { href } or { onClick }, and `label` ("Back")
// toggles:   [{ id, label, on, onClick }] beside Phone / Desktop (Dark mode)
// actions:   [{ id, label, onClick, active, disabled, testid }] the quiet ones
// primary:   { label, onClick, disabled, reason, testid, said } (`said`: `notice` gives the reason already) the one action
// left:      the rail's sections (RailSection elements)
// right:     the right rail's contents, or null
export default function StewardEditor(props) {
  // HUB-1 item 4: while an editor is open, App folds its left rail to icons and gives it back as it was on leaving.
  // Said with a window event, not a shared module: one more shared file put its name in the entry, over page-budget.
  useEffect(() => {
    const say = n => { window.__stewardEditors = Math.max(0, (window.__stewardEditors || 0) + n); window.dispatchEvent(new Event("steward-editor")); };
    say(1); return () => say(-1);
  }, []);
  return props.layout === "builder" ? <BuilderLayout {...props} /> : <RailsLayout {...props} />;
}
function RailsLayout({
  testid = "steward-editor", kind, back, name, badge, devices = ["phone", "desktop"], device, onDevice,
  toggles = [], status, actions = [], primary, notice, left, leftTitle = "Settings", right, rightTitle = "Status",
  children, fixed = true,
}) {
  const narrow = useNarrow();
  const [sheet, setSheet] = useState(null);   // "left" | "right" | null, below 900 only
  const shellRef = useShellPinned();
  const bar = useFoldingBar(actions, narrow);
  const backEl = back && (back.href
    ? <a data-testid="editor-back" href={back.href} style={{ color: ED.barFg, textDecoration: "none", fontSize: 13, fontWeight: 600, whiteSpace: "nowrap" }}>{"← "}{back.label || "Back"}</a>
    : <button type="button" data-testid="editor-back" onClick={back.onClick} style={{ background: "none", border: "none", color: ED.barFg, fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit", padding: 0, whiteSpace: "nowrap" }}>{"← "}{back.label || "Back"}</button>);
  const deviceBtns = (
    <div role="group" aria-label="Preview width" style={{ display: "flex", gap: 4 }}>
      {!narrow && devices.map(d => (
        <button key={d} type="button" data-testid={"editor-device-" + d} aria-pressed={device === d} onClick={() => onDevice && onDevice(d)} style={quiet(device === d)}>
          {d === "phone" ? "Phone" : d === "desktop" ? "Desktop" : d}
        </button>
      ))}
      {toggles.map(t => (
        <button key={t.id} type="button" data-testid={"editor-toggle-" + t.id} aria-pressed={!!t.on} onClick={t.onClick} style={quiet(!!t.on)}>{t.label}</button>
      ))}
    </div>
  );
  const quietActions = bar.shown.map(a => (
    <button key={a.id} type="button" data-testid={a.testid || "editor-" + a.id} disabled={a.disabled} onClick={a.onClick}
      style={{ ...quiet(!!a.active), opacity: a.disabled ? 0.55 : 1, cursor: a.disabled ? "not-allowed" : "pointer" }}>{a.label}</button>
  ));
  const primaryEl = primary && (
    <button type="button" data-testid={primary.testid || "editor-primary"} data-commit onClick={primary.onClick} disabled={!!primary.disabled}
      title={primary.disabled && primary.reason ? primary.reason : undefined} style={primaryBtn(!!primary.disabled)}>{primary.label}</button>
  );
  // PAGES-1: the shell is exactly the window (100dvh where the browser has it),
  // so each rail scrolls on its own and its last section is always reachable.
  const shell = { height: fixed ? "100%" : "100dvh", flex: fixed ? 1 : undefined, background: ED.canvas, fontFamily: "var(--font-sans)", display: "flex", flexDirection: "column", color: T.ink, minHeight: 0, overflow: "hidden" };
  const moreEl = bar.more.length > 0 && <MoreMenu items={bar.more} look={quiet} />;
  return (
    <div ref={shellRef} data-testid={testid} data-editor-kind={kind} data-shell-pin="" style={shell}>
      {/* ── Top bar ── */}
      <div ref={bar.ref} data-testid="editor-topbar" data-type-app="" style={{ display: "flex", alignItems: "center", gap: 10, padding: narrow ? "8px 12px" : "10px 16px", background: ED.bar, color: ED.barFg, flexWrap: "wrap", flexShrink: 0 }}>
        {backEl}
        <span data-testid="editor-name" title={typeof name === "string" ? name : undefined} style={{ fontFamily: "var(--font-serif)", fontSize: 16, minWidth: 0, maxWidth: narrow ? "52vw" : "max(340px, 28vw)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{name}</span>
        {badge && <span data-testid="editor-badge" style={{ fontSize: 11, fontWeight: 700, background: T.gold, color: T.onBrass, borderRadius: 20, padding: "3px 10px", whiteSpace: "nowrap" }}>{badge}</span>}
        {!narrow && <div style={{ marginLeft: 8 }}>{deviceBtns}</div>}
        <span data-testid="editor-status" style={{ marginLeft: "auto", fontSize: 12, color: T.green200, whiteSpace: "nowrap" }}>{status}</span>
        {!narrow && quietActions}
        {!narrow && moreEl}
        {primaryEl}
        {narrow && (
          <div style={{ display: "flex", gap: 6, width: "100%", flexWrap: "wrap", alignItems: "center" }}>
            {left && <button type="button" data-testid="editor-open-settings" onClick={() => setSheet("left")} style={quiet(sheet === "left")}>{leftTitle}</button>}
            {right && <button type="button" data-testid="editor-open-status" onClick={() => setSheet("right")} style={quiet(sheet === "right")}>{rightTitle}</button>}
            {deviceBtns}
            {quietActions}
            {moreEl}
          </div>
        )}
      </div>
      <NoticeBars primary={primary} notice={notice} />

      <div data-shell-pin="" style={{ flex: 1, display: "flex", minHeight: 0, overflow: "hidden" }}>
        {left && !narrow && (
          <aside data-testid="editor-left-rail" data-type-app="" style={{ width: RAIL_W, flexShrink: 0, background: ED.rail, borderRight: "1px solid " + ED.railLine, overflowY: "auto", overscrollBehavior: "contain", minHeight: 0, maxHeight: "100%", paddingBottom: 40 }}>
            {left}
          </aside>
        )}
        <CanvasBox data-testid="editor-canvas" data-shell-pin="" style={{ flex: 1, minWidth: 0, display: "flex", minHeight: 0, overflow: "hidden" }}>{children}</CanvasBox>
        {right && !narrow && (
          <aside data-testid="editor-right-rail" data-type-app="" style={{ width: RAIL_W, flexShrink: 0, background: ED.rail, borderLeft: "1px solid " + ED.railLine, overflowY: "auto", overscrollBehavior: "contain", minHeight: 0, maxHeight: "100%", paddingBottom: 40 }}>
            {right}
          </aside>
        )}
      </div>
      {narrow && sheet === "left" && left && <Sheet title={leftTitle} onClose={() => setSheet(null)} testid="editor-left-sheet">{left}</Sheet>}
      {narrow && sheet === "right" && right && <Sheet title={rightTitle} side="right" onClose={() => setSheet(null)} testid="editor-right-sheet">{right}</Sheet>}
    </div>
  );
}

// ── BUILDER-1 · THE BUILDER LAYOUT ─────────────────────────────────────────
// Four colours: ink words on white panes, the canvas on cream, emerald for the
// one action and the selection, brass only for the type badge.
const BL = { pane: T.white, line: T.hair, canvas: T.bg, dim: T.ink3 };
const PANE_L = 260, PANE_R = 300;
const bQuiet = on => ({ background: on ? T.inkFill : T.white, color: on ? T.onFill : T.ink, border: "1px solid " + (on ? T.ink : T.bg3), borderRadius: 9,
  padding: "6px 12px", fontSize: 12.5, fontWeight: 600, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" });
// FIX-82 item 2: off, it is a neutral (bg2 with grey words), never emerald faded to a pale green.
const bPrimary = disabled => ({ background: disabled ? T.bg2 : T.green, color: disabled ? T.ink3 : T.onFill, border: "1.5px solid " + (disabled ? T.bg3 : T.green), borderRadius: 9, padding: "7px 16px", fontSize: 13, fontWeight: 700,
  cursor: disabled ? "not-allowed" : "pointer", fontFamily: "inherit", whiteSpace: "nowrap" });
export const builderQuiet = bQuiet;

// ── FIX-69 item 1 · WHAT EVERY BUILDER EDITOR HAS, OWNED BY THE SHELL ─────────
// The email editor and the page editor are one shell with two kinds of document.
// The left pane's tabs, Dark mode and Undo / Redo are drawn here, from props the
// editor passes, so a fix to one editor's controls is a fix to both. Every
// toggle reads the same state the preview is drawn from: the canvas carries
// `data-device` and `data-dark` from the very props the buttons show (item 2).
export const EDITOR_TABS = [{ id: "layers", label: "Layers" }, { id: "elements", label: "Add" }, { id: "fields", label: "Fields" }, { id: "styles", label: "Styles" }];
// before: tabs a document adds in front (a volunteer page's Shifts).
export function EditorTabs({ on, onPick, before = [], testid = "builder-left-tabs" }) {
  return <PaneTabs testid={testid} on={on} onPick={onPick} tabs={[...before, ...EDITOR_TABS]} />;
}
// Undo and Redo, as a curved arrow (a glyph draws differently on every machine).
const Arrow = ({ redo }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style={{ transform: redo ? "scaleX(-1)" : "none" }}>
    <path d="M5.5 3.5 2.5 6.5l3 3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M3 6.5h6.5a4 4 0 0 1 0 8H7" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);
function UndoRedo({ undo }) {
  const btn = on => ({ ...bQuiet(false), padding: "5px 9px", lineHeight: 0, opacity: on ? 1 : 0.45, cursor: on ? "pointer" : "not-allowed" });
  return (
    <div role="group" aria-label="Undo and redo" style={{ display: "inline-flex", gap: 4 }}>
      <button type="button" data-testid="editor-undo" aria-label="Undo" title="Undo (Cmd or Ctrl + Z)" disabled={!undo.canUndo} onClick={undo.onUndo} style={btn(undo.canUndo)}><Arrow /></button>
      <button type="button" data-testid="editor-redo" aria-label="Redo" title="Redo (Shift + Cmd or Ctrl + Z)" disabled={!undo.canRedo} onClick={undo.onRedo} style={btn(undo.canRedo)}><Arrow redo /></button>
    </div>
  );
}

// leftTabs / rightTabs are not the shell's: each pane is whatever the editor
// passes. `tools` sit after Desktop / Phone (Preview as, Undo, Redo); `crumb`
// is the path line; `onCanvasClick` hears a click on the cream around the thing.
// BUILDER-3 · MORE. The quiet actions that don't fit the bar. Closes on Escape and on a click outside.
function MoreMenu({ items, look = bQuiet }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const key = e => { if (e.key === "Escape") setOpen(false); };
    const down = e => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("keydown", key); document.addEventListener("mousedown", down);
    return () => { document.removeEventListener("keydown", key); document.removeEventListener("mousedown", down); };
  }, [open]);
  const active = items.some(a => a.active);
  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button type="button" data-testid="editor-more" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(o => !o)} style={look(open || active)}>More {"\u25BE"}</button>
      {open && <div role="menu" data-testid="editor-more-menu" style={{ position: "absolute", right: 0, top: "calc(100% + 6px)", zIndex: 30, background: T.white, border: "1px solid " + T.bg3, borderRadius: 10,
        boxShadow: "0 12px 32px rgba(var(--t-shade,15,26,18),0.16)", padding: 6, minWidth: 170 }}>
        {items.map(a => (
          <button key={a.id} type="button" role="menuitem" data-testid={a.testid || "editor-" + a.id} disabled={a.disabled} onClick={() => { setOpen(false); a.onClick(); }}
            style={{ display: "block", width: "100%", textAlign: "left", background: a.active ? T.bg : "none", border: "none", borderRadius: 7, padding: "8px 10px", fontSize: 13, fontWeight: 600,
              color: T.ink, cursor: a.disabled ? "not-allowed" : "pointer", fontFamily: "inherit", opacity: a.disabled ? 0.5 : 1 }}>{a.label}{a.active ? " \u2713" : ""}</button>
        ))}
      </div>}
    </div>
  );
}

function BuilderLayout({
  testid = "steward-editor", kind, back, name, badge, devices = ["desktop", "phone"], device, onDevice,
  toggles = [], tools = null, status, actions = [], primary, notice, crumb, left, leftTitle = "Elements", right, rightTitle = "Settings",
  children, onCanvasClick, sheet: sheetAsk, dark = null, undo = null,
}) {
  // FIX-69: Dark mode is the shell's toggle, drawn from the one `dark` the preview reads.
  const allToggles = dark ? [...toggles, { id: "dark", label: "Dark mode", on: !!dark.on, onClick: dark.onToggle }] : toggles;
  const narrow = useNarrow();
  const [sheet, setSheet] = useState(null);
  // CAMPAIGN-2: the shell, and the fixed box around it, never scroll (only the panes and the email do).
  const shellRef = useShellPinned();
  const bar = useFoldingBar(actions, narrow);
  // An editor may ask for a sheet to open ({ side }) or to close ({ side: null }),
  // e.g. Settings from the path line, or the Elements sheet once a tile is added.
  useEffect(() => { if (narrow && sheetAsk) setSheet(sheetAsk.side || null); }, [sheetAsk, narrow]);
  const backEl = back && (
    <button type="button" data-testid="editor-back" aria-label={back.label || "Back"} onClick={back.onClick || (() => { window.location.href = back.href; })} style={{ ...bQuiet(false), padding: "6px 11px" }}>
      {"← "}{back.short || back.label || "Back"}
    </button>);
  const seg = (
    <div role="group" aria-label="Preview width" style={{ display: "inline-flex", border: "1px solid " + T.bg3, borderRadius: 9, overflow: "hidden", background: T.white }}>
      {!narrow && devices.map(d => (
        <button key={d} type="button" data-testid={"editor-device-" + d} aria-pressed={device === d} onClick={() => onDevice && onDevice(d)}
          style={{ border: 0, background: device === d ? T.inkFill : T.white, color: device === d ? T.onFill : T.ink, padding: "6px 12px", fontSize: 12.5, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>
          {d === "phone" ? "Phone" : d === "desktop" ? "Desktop" : d}
        </button>
      ))}
      {allToggles.map(t => (
        <button key={t.id} type="button" data-testid={"editor-toggle-" + t.id} aria-pressed={!!t.on} onClick={t.onClick}
          style={{ border: 0, borderLeft: "1px solid " + T.bg3, background: t.on ? T.inkFill : T.white, color: t.on ? T.onFill : T.ink, padding: "6px 12px", fontSize: 12.5, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>{t.label}</button>
      ))}
    </div>
  );
  // BUILDER-3: an action marked `more` goes in the More menu, so the bar keeps to one line.
  const quietBtn = a => (
    <button key={a.id} type="button" data-testid={a.testid || "editor-" + a.id} disabled={a.disabled} onClick={a.onClick}
      style={{ ...bQuiet(!!a.active), opacity: a.disabled ? 0.5 : 1, cursor: a.disabled ? "not-allowed" : "pointer" }}>{a.label}</button>
  );
  const quietActions = bar.shown.map(quietBtn), besideEl = bar.beside.map(quietBtn);
  const moreEl = bar.more.length > 0 && <MoreMenu items={bar.more} />;
  const primaryEl = primary && (
    <button type="button" data-testid={primary.testid || "editor-primary"} data-commit onClick={primary.onClick} disabled={!!primary.disabled}
      title={primary.disabled && primary.reason ? primary.reason : undefined} style={bPrimary(!!primary.disabled)}>{primary.label}</button>
  );
  const pane = (side, body) => (
    <aside data-testid={side === "left" ? "editor-left-rail" : "editor-right-rail"} data-type-app="" data-pane={side} data-shell-pin=""
      style={{ width: side === "left" ? PANE_L : PANE_R, flexShrink: 0, background: BL.pane, [side === "left" ? "borderRight" : "borderLeft"]: "1px solid " + BL.line,
        overflow: "hidden", minHeight: 0, maxHeight: "100%", display: "flex", flexDirection: "column" }}>
      {body}
    </aside>
  );
  return (
    <div ref={shellRef} data-testid={testid} data-editor-kind={kind} data-layout="builder" data-shell-pin=""
      style={{ height: "100%", overflow: "hidden", flex: 1, background: BL.canvas, fontFamily: "var(--font-sans)", display: "flex", flexDirection: "column", color: T.ink, minHeight: 0 }}>
      <div ref={bar.ref} data-testid="editor-topbar" data-type-app="" style={{ display: "flex", alignItems: "center", gap: 10, padding: narrow ? "8px 12px" : "9px 16px", background: T.white, borderBottom: "1px solid " + BL.line, flexWrap: "wrap", flexShrink: 0 }}>
        {backEl}
        <span data-testid="editor-name" title={typeof name === "string" ? name : undefined} style={{ fontFamily: "var(--font-serif)", fontSize: 19, minWidth: 0, maxWidth: narrow ? "48vw" : "max(300px, 24vw)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{name}</span>
        {badge && <span data-testid="editor-badge" style={{ fontSize: 11.5, fontWeight: 700, background: T.gold500, border: "1px solid " + T.gold, color: T.onBrass, borderRadius: 99, padding: "1px 10px", whiteSpace: "nowrap" }}>{badge}</span>}
        <span style={{ flex: 1 }} />
        {!crumb && <span data-testid="editor-status" style={{ fontSize: 12, color: BL.dim, whiteSpace: "nowrap" }}>{status}</span>}
        {!narrow && seg}
        {!narrow && tools}
        {!narrow && undo && <UndoRedo undo={undo} />}
        {!narrow && quietActions}
        {!narrow && moreEl}
        {!narrow && besideEl}
        {primaryEl}
        {narrow && (
          <div style={{ display: "flex", gap: 6, width: "100%", flexWrap: "wrap", alignItems: "center" }}>
            {left && <button type="button" data-testid="editor-open-settings" onClick={() => setSheet("left")} style={bQuiet(sheet === "left")}>{leftTitle}</button>}
            {right && <button type="button" data-testid="editor-open-status" onClick={() => setSheet("right")} style={bQuiet(sheet === "right")}>{rightTitle}</button>}
            {allToggles.length > 0 && seg}
            {tools}
            {undo && <UndoRedo undo={undo} />}
            {quietActions}
            {moreEl}
            {besideEl}
          </div>
        )}
      </div>
      <NoticeBars primary={primary} notice={notice} />
      {crumb && <div style={{ fontSize: 12.5, color: BL.dim, padding: "7px 18px", background: T.white, borderBottom: "1px solid " + BL.line, flexShrink: 0, display: "flex", gap: 8, alignItems: "center", minHeight: 18 }}>
        <div data-testid="editor-crumb" style={{ display: "flex", gap: 8, alignItems: "center", flex: 1, minWidth: 0 }}>{crumb}</div>
        <span data-testid="editor-status" style={{ fontSize: 12, color: BL.dim, whiteSpace: "nowrap" }}>{status}</span>
      </div>}
      <div data-shell-pin="" style={{ flex: 1, display: "flex", minHeight: 0, overflow: "hidden" }}>
        {left && !narrow && pane("left", left)}
        <CanvasBox data-testid="editor-canvas" data-shell-pin="" data-device={device} data-dark={dark && dark.on ? "1" : "0"} onClick={e => { if (onCanvasClick && e.target === e.currentTarget) onCanvasClick(); }}
          style={{ flex: 1, minWidth: 0, display: "flex", minHeight: 0, overflow: "hidden", background: BL.canvas }}>{children}</CanvasBox>
        {right && !narrow && pane("right", right)}
      </div>
      {narrow && sheet === "left" && left && <Sheet title={leftTitle} onClose={() => setSheet(null)} testid="editor-left-sheet">{left}</Sheet>}
      {narrow && sheet === "right" && right && <Sheet title={rightTitle} side="right" onClose={() => setSheet(null)} testid="editor-right-sheet">{right}</Sheet>}
    </div>
  );
}

// THE PHOTO IN THE RAIL. A thumbnail, Replace (a file of hers), Choose a
// photo (Steward's library and hers), Remove, and the words a screen reader
// says. The focus is set on the photo in the preview, where it is seen.
// value: { url, alt, fx, fy, stock } or null. `stock` says it is one of
// Steward's photos, so the section asks for one of hers.
export function RailPhoto({ value, onChange, name = "", onLibrary, testid = "rail-photo", emptyNote }) {
  const pic = readPicture(value);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const fileRef = useRef(null);
  const take = async file => {
    setBusy(true); setErr("");
    try { const url = await uploadPicture(file); onChange({ url, alt: (pic && !value.stock && pic.alt) || name || "", fx: 0.5, fy: 0.5 }); }
    catch (e) { setErr((e && e.message) || "That photo did not upload. Try another."); }
    finally { setBusy(false); }
  };
  return (
    <div data-testid={testid} data-empty={pic ? "false" : "true"} data-stock={value && value.stock ? "true" : "false"}>
      {pic ? (
        <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
          <img src={pictureSrc(pic, 320)} alt="" style={{ width: 112, aspectRatio: "16 / 9", objectFit: "cover", objectPosition: focusOf(pic), borderRadius: 8, flexShrink: 0, background: T.bg }} />
          <div style={{ minWidth: 0, fontSize: 12, color: T.ink3, lineHeight: 1.45 }}>
            {value && value.stock
              ? <span data-testid={testid + "-stock"}><b style={{ color: T.ink }}>Stock photo</b> · Replace with yours</span>
              : <span>Click the photo in the preview to choose what always shows on a phone.</span>}
          </div>
        </div>
      ) : (
        <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5 }}>{emptyNote || "No photo. The page uses its photo-free layout."}</div>
      )}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
        <button type="button" style={railQuietBtn} disabled={busy} data-testid={testid + "-upload"} onClick={() => fileRef.current && fileRef.current.click()}>{busy ? "Uploading…" : pic ? "Replace" : "Upload"}</button>
        {onLibrary && <button type="button" style={railQuietBtn} disabled={busy} data-testid={testid + "-library"} onClick={onLibrary}>Choose a photo</button>}
        {pic && <button type="button" style={railQuietBtn} disabled={busy} data-testid={testid + "-remove"} onClick={() => onChange(null)}>Remove</button>}
        <input ref={fileRef} type="file" accept={PHOTO_ACCEPT.join(",")} hidden onChange={e => { const f = e.target.files && e.target.files[0]; e.target.value = ""; if (f) take(f); }} />
      </div>
      {pic && (
        <label style={{ ...railLabel, textTransform: "none", letterSpacing: 0, fontSize: 12 }}>Describe the photo
          <input style={{ ...railInput, marginTop: 4, fontWeight: 400 }} value={pic.alt} placeholder={name || "What the photo shows"} data-testid={testid + "-alt"}
            onChange={e => onChange({ ...value, ...pic, alt: e.target.value })} />
        </label>
      )}
      {err && <div role="alert" style={{ fontSize: 12, color: T.ink, marginTop: 4 }}>{err}</div>}
    </div>
  );
}

// THE PHOTO'S TOOLS, IN THE PREVIEW. Laid over the photo: a click sets the
// focus (what a phone's narrower crop keeps), and Replace and Remove sit in
// the corner. Used by every editor whose preview carries a photo.
export function PhotoTools({ has, focus, onFocus, onReplace, onRemove, testid = "photo-tools" }) {
  const pick = e => {
    if (!onFocus) return;
    const r = e.currentTarget.getBoundingClientRect();
    onFocus(Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * 1000) / 1000, Math.round(Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) * 1000) / 1000);
  };
  const chip = { background: T.inkFill, color: T.inkInverse, border: "none", borderRadius: 7, padding: "5px 10px", fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "var(--font-sans)" };
  return (
    <div data-editor-tools="photo" data-editor-only="" data-testid={testid} className="se-photo-tools" onClick={has ? pick : undefined} title={has ? "Click the part of the photo that must always show" : undefined}
      style={{ position: "absolute", inset: 0, cursor: has ? "crosshair" : "default", borderRadius: "inherit" }}>
      {has && focus && <span aria-hidden="true" style={{ position: "absolute", left: `calc(${focus.fx * 100}% - 8px)`, top: `calc(${focus.fy * 100}% - 8px)`, width: 12, height: 12, borderRadius: "50%", border: "2px solid " + T.white, boxShadow: "0 0 0 2px " + T.ink, pointerEvents: "none" }} />}
      <div style={{ position: "absolute", top: 10, right: 10, display: "flex", gap: 6 }} onClick={e => e.stopPropagation()}>
        <button type="button" style={chip} data-testid={testid + "-replace"} onClick={onReplace}>{has ? "Replace photo" : "Add a photo"}</button>
        {has && onRemove && <button type="button" style={chip} data-testid={testid + "-remove"} onClick={onRemove}>Remove</button>}
      </div>
    </div>
  );
}

// A new photo block starts with one of Steward's photos, never an empty box.
export async function stockPhotoForBlock() {
  try {
    const lib = await apiFetch("/stock-photos");
    const group = (lib.groups || []).find(g => g.key === lib.suggested) || (lib.groups || [])[0];
    // Not always the first: a second photo block should not repeat the cover.
    const list = (group && group.photos) || [];
    const first = list.length ? list[(stockSeq++ + 1 + Math.floor(Math.random() * list.length)) % list.length] : null;
    if (!first) return null;
    const used = await apiFetch(`/stock-photos/${encodeURIComponent(first.id)}/use`, { method: "POST", body: "{}" });
    return used && used.url ? { src: used.url, alt: used.alt || first.alt || "" } : null;
  } catch { return null; }
}
