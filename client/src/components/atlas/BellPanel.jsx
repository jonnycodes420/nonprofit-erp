// client/src/components/atlas/BellPanel.jsx · FIX-118. NOTIFICATIONS, THE BELL'S OPEN LIST.
//
// What waits for her first, then the days: Today, Yesterday, dates. Each line is an icon, the fact and how it came; the
// whole line is one button that opens its record, and Answer, Dismiss and Undo sit under it. The words, the days and the
// times are the server's (server/atlas/bellPanel.js), so the list and the number on the bell are one set. The heading and
// the foot stay put and the list scrolls between them. Loaded the first time the bell is opened (AtlasBell.jsx).
import { lazy, Suspense, useEffect, useState } from "react";
import { tabUser } from "../../lib/tabSelf";   // FIX-286
import { createPortal } from "react-dom";
import { Gift, CreditCard, FileDown, Undo2, Mic, CircleAlert, Mail } from "lucide-react";
import { T } from "../shared";
import { TAP, letGoPath, DISMISS_SAYS } from "../AtlasNote";
import { openTellSteward } from "../TellStewardOpen";
import { followLink, linkTarget } from "../../lib/atlas";
import { retryImport } from "../../lib/lazyRetry";

const RowsPanel = lazy(() => retryImport(() => import("../MetricBreakdownPanel")));   // the gifts past the 40 it lists
const ICON = { gift: Gift, refund: Undo2, card_failed: CreditCard, import: FileDown, import_undone: Undo2 };
const glyphOf = it => it.kind === "campaign" ? Mail : ICON[it.kind === "more" || it.kind === "job" ? it.of : /^bell:/.test(it.id) ? it.kind : ""] || Mic;
const PAD = 18;
const isPhone = () => window.innerWidth < 1100;   // the width where the bottom tab bar takes over the rail

function Glyph({ of: G, lit }) {
  return <span aria-hidden="true" style={{ flex: "0 0 32px", width: 32, height: 32, borderRadius: 16, background: lit ? T.white : T.wash, display: "flex", alignItems: "center", justifyContent: "center", color: T.ink }}><G size={16} strokeWidth={1.75} /></span>;
}
const btn = (primary, tall) => ({ background: primary ? T.greenDk : T.white, color: primary ? T.onFill : T.ink, border: "1px solid " + (primary ? T.greenLine : T.bg3), borderRadius: 8,
  padding: "0 13px", fontSize: 13.5, fontWeight: 500, cursor: "pointer", minHeight: tall ? 44 : 32, fontFamily: "inherit" });

function Line({ it, lit, busy, act, open, onGift, tall, stayed }) {
  const go = open(it), letGo = letGoPath(it), record = it.waits && TAP[it.kind];
  const review = it.waits && it.kind === "campaign" && go;   // FIX-134
  const buttons = review || (it.waits && it.opens) || record || letGo || it.undoable || (it.undoAll && it.requestId);
  const words = <>
    <Glyph of={glyphOf(it)} lit={lit} />
    <span style={{ flex: 1, minWidth: 0 }}>
      <span style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 4, overflow: "hidden", fontSize: 15, fontWeight: 500, lineHeight: 1.35, color: T.ink, overflowWrap: "anywhere" }}>{it.title}</span>
      {(it.detail || it.undoUntil) && <span style={{ display: "block", fontSize: 13, lineHeight: 1.4, color: T.ink3, marginTop: 2, overflowWrap: "anywhere" }}>{it.detail}
        {(it.undoable || it.undoAll) && it.undoUntil ? <span data-testid="atlas-bell-undo-until">{` · Undo available until ${new Date(it.undoUntil).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`}</span> : null}</span>}
      {it.alikeLine && <span data-testid="atlas-note-alike" style={{ display: "block", fontSize: 13, lineHeight: 1.4, color: T.ink3, marginTop: 2 }}>{it.alikeLine} Record shows both and lets you choose.</span>}
    </span>
    {lit && <span role="img" aria-label="New" data-testid="atlas-bell-new" style={{ flex: "0 0 8px", width: 8, height: 8, borderRadius: 4, background: T.gold, marginTop: 7 }} />}
  </>;
  const row = { display: "flex", gap: 12, alignItems: "flex-start", width: "100%", boxSizing: "border-box", minHeight: 44, padding: `11px ${PAD}px ${buttons ? 8 : 11}px`, textAlign: "left", font: "inherit", color: T.ink };
  return (
    <div data-testid="atlas-bell-item" data-kind={it.kind} data-waits={it.waits ? "1" : "0"} data-new={lit ? "1" : "0"} style={{ background: lit ? T.wash : T.white, borderTop: "1px solid " + T.hair }}>
      {go ? <button type="button" className="bell-line" data-testid="atlas-bell-open" onClick={go} style={{ ...row, background: "none", border: "none", cursor: "pointer" }}>{words}</button> : <div style={row}>{words}</div>}
      {buttons && <div style={{ display: "flex", gap: 8, flexWrap: "wrap", padding: `0 ${PAD}px 12px ${PAD + 44}px` }}>
        {review && <button type="button" data-testid="atlas-bell-review" disabled={busy} onClick={go} style={btn(true, tall)}>Review</button>}
        {it.waits && it.opens && <button type="button" data-testid="atlas-note-answer" disabled={busy} onClick={go} style={btn(true, tall)}>Answer</button>}
        {record && <button type="button" data-testid="atlas-note-tap" disabled={busy} onClick={() => (it.kind === "gift" || it.kind === "pledge" ? onGift(it) : act(`/atlas/actions/${it.id}/yes`, { cardToken: it.token }))} style={btn(true, tall)}>{record}</button>}
        {it.undoable && <button type="button" data-testid="atlas-note-undo" disabled={busy} onClick={() => act(`/atlas/actions/${it.id}/undo`, null, it.id)} style={btn(false, tall)}>Undo</button>}
        {!it.undoable && it.undoAll && it.requestId && <button type="button" data-testid="atlas-note-undo-all" disabled={busy} onClick={() => act(`/atlas/${encodeURIComponent(it.requestId)}/undo`, null, it.id)} style={btn(false, tall)}>Undo all</button>}
        {letGo && <button type="button" data-testid="atlas-note-letgo" aria-label={DISMISS_SAYS[it.kind] || "Dismiss"} title={DISMISS_SAYS[it.kind] || "Dismiss"} disabled={busy} onClick={() => act(letGo)} style={btn(false, tall)}>Dismiss</button>}
      </div>}
      {stayed && <div role="status" data-testid="atlas-note-stayed" style={{ fontSize: 13, lineHeight: 1.4, color: T.ink, padding: `0 ${PAD}px 12px ${PAD + 44}px`, overflowWrap: "anywhere" }}>{stayed}</div>}
    </div>
  );
}

const both = names => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]);

// FIX-119: the gifts behind an alert whose size is under the bell's (server/core/phone/sources.js).
const phoneRows = ({ cents, mine }) => {
  try {
    const me = tabUser().id;
    return { title: `Gifts of $${(cents / 100).toLocaleString("en-US")} or more${mine ? " from people assigned to you" : ""}`, link: { source: { key: "phone-gifts", params: { size: String(cents), but: me, ...(mine ? { owner: me } : {}) } } } };
  } catch { return null; }
};

// shut() closes the panel and leaves the focus to what opens next; close() hands it back to the bell. fresh: the ids that are
// new to her, kept until the panel closes.
export function BellPanel({ data, stay, fresh, busy, act, onNavigate, shut, onGift, close, closeRef, retry, phoneSize }) {
  const [more, setMore] = useState(() => (phoneSize ? phoneRows(phoneSize) : null));   // the line whose rows are open ("26 more gifts of $250 or more")
  useEffect(() => { if (closeRef.current) closeRef.current.focus(); }, [closeRef]);
  const tall = isPhone(), failed = data.failed || [];
  const to = (tab, opts) => { if (onNavigate) { shut(); onNavigate(tab, opts); } };
  const open = it => (it.opens ? () => { shut(); openTellSteward(null, { requestId: it.opens }); }
    : it.link && it.link.tab === "figure" ? () => setMore(it)
      : linkTarget(it.link) ? () => { shut(); const t = followLink(it.link); if (t && onNavigate) onNavigate(t[0], t[1]); } : null);   // shut first: a gift opens by loading a page, and until it comes the press must show
  if (more) return <Suspense fallback={null}><RowsPanel open onClose={close} title={more.title} source={more.link.source} zIndex={400} onSelectDonor={row => to("donors", { selectDonorId: row.donorId })} /></Suspense>;
  const waits = data.items.filter(i => i.waits), told = data.items.filter(i => !i.waits && (!data.from || i.day >= data.from));
  const days = [...new Set(told.map(i => i.day))].sort().reverse();
  const sections = [["Waiting for you", waits], ...days.map(d => [d === data.today ? "Today" : d === data.yesterday ? "Yesterday" : (data.days || {})[d] || d, told.filter(i => i.day === d)])].filter(([, l]) => l.length);
  // Drawn on the page, not in the header: on a phone the round Atlas button sits over anything in the header.
  return createPortal(
    <div data-testid="atlas-bell-list" role="dialog" aria-label="Notifications"
      style={{ position: "fixed", right: tall ? 12 : 16, top: 58, zIndex: 391, width: tall ? "calc(100vw - 24px)" : 420, maxWidth: 420, maxHeight: tall ? "calc(100dvh - 148px)" : "calc(100vh - 160px)", display: "flex", flexDirection: "column", overflow: "hidden",
        background: T.white, color: T.ink, border: "1px solid " + T.bg3, borderRadius: 14, boxShadow: "0 12px 32px rgba(var(--t-shade,15,26,18),0.18)" }}>
      <div style={{ flex: "none", display: "flex", alignItems: "center", justifyContent: "space-between", padding: `12px 10px 8px ${PAD}px` }}>
        <h2 style={{ margin: 0, fontFamily: "var(--font-serif)", fontSize: 21, fontWeight: 400, color: T.ink }}>Notifications</h2>
        <button ref={closeRef} type="button" data-testid="atlas-bell-close" aria-label="Close" title="Close (Esc)" onClick={close}
          style={{ background: "none", border: "none", cursor: "pointer", color: T.ink, fontSize: 22, lineHeight: 1, minWidth: tall ? 44 : 36, minHeight: tall ? 44 : 36 }}>{"\u00d7"}</button>
      </div>
      <div data-testid="atlas-bell-scroll" style={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", overscrollBehavior: "contain" }}>
        {failed.length > 0 && <div data-testid="atlas-bell-failed" role="status" style={{ display: "flex", gap: 12, alignItems: "flex-start", padding: `11px ${PAD}px`, borderTop: "1px solid " + T.hair }}>
          <Glyph of={CircleAlert} />
          <span style={{ flex: 1 }}>
            <span style={{ display: "block", fontSize: 15, fontWeight: 500, lineHeight: 1.35 }}>{both(failed)} could not be read just now</span>
            <span style={{ display: "block", fontSize: 13, lineHeight: 1.4, color: T.ink3, margin: "2px 0 8px" }}>Everything else here is up to date.</span>
            <button type="button" data-testid="atlas-bell-retry" disabled={busy} onClick={retry} style={btn(false, tall)}>Try again</button>
          </span>
        </div>}
        {!sections.length && !failed.length && <div style={{ fontSize: 14.5, lineHeight: 1.5, color: T.ink3, padding: `6px ${PAD}px 22px` }}>Nothing in the last 14 days. A big gift, a refund, a declined monthly card or a finished import will show here.</div>}
        {sections.map(([name, list]) => (
          <section key={name} aria-label={name}>
            <h3 style={{ margin: 0, fontSize: 13, fontWeight: 500, color: T.ink3, padding: `12px ${PAD}px 6px`, fontFamily: "inherit" }}>{name}</h3>
            {list.map(it => <Line key={it.id} it={it} lit={!it.waits && fresh.has(it.id)} busy={busy} act={act} open={open} onGift={onGift} tall={tall} stayed={stay && stay.id === it.id ? stay.sentence : null} />)}
          </section>))}
      </div>
      <div style={{ flex: "none", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: `12px ${PAD}px`, borderTop: "1px solid " + T.hair }}>
        <span style={{ fontSize: 13, color: T.ink3 }}>The last 14 days</span>
        <button type="button" data-testid="atlas-bell-settings" onClick={() => to("settings", { section: "preferences", subtab: "notifications" })} style={btn(false, tall)}>Choose what shows here</button>
      </div>
    </div>, document.body);
}
