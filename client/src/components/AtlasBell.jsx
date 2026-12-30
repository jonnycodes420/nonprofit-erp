// AtlasBell.jsx · AGENT-5, the header's bell (moved out of AtlasNote.jsx by PHOTO-1). FIX-118: its number is what waits on
// her plus what is new since she last opened it (GET /atlas/activity `waiting` and `news`), 99+ past that.
// The bell and its number ship with every page; its list (atlas/BellPanel.jsx) loads when the bell is
// pointed at, focused or opened, so Home's first look on a phone does not download it.
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { apiFetch } from "../api";
import { T } from "./shared";
import { useStewardTold, told } from "../lib/stewardTold";
import { noteServerChanges, useChanged } from "../lib/changes";   // STALE-1
import { retryImport } from "../lib/lazyRetry";
import { errorMessage } from "../lib/domainError";
// ATLAS-15 item 2: Record asks first. Loaded only when Record is pressed.
const GiftConfirm = lazy(() => retryImport(() => import("./atlas/GiftConfirm")).then(m => ({ default: m.GiftConfirm })));
const listFile = () => retryImport(() => import("./atlas/BellPanel"));
const BellPanel = lazy(() => listFile().then(m => ({ default: m.BellPanel })));
const loadList = () => { listFile().catch(() => {}); };

// ── THE BELL ────────────────────────────────────────────────────────────────
// PERF-2: two bells are mounted, the desktop bar's and the phone header's (one
// hidden by CSS), and the read Home parks for them is handed over once. They
// share the read that is in flight, so a phone does not wait on a second.
let bellRead = null;
// STALE-1: its answer carries the org's latest change marks, and a table the
// worker (or anyone) moved since the last answer is announced (lib/changes.js).
const readBell = () => bellRead || (bellRead = apiFetch("/atlas/activity").then(r => { noteServerChanges(r && r.changes); return r; }).finally(() => { bellRead = null; }));
export function AtlasBell({ onNavigate }) {
  const [data, setData] = useState({ waiting: 0, items: [] });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [gift, setGift] = useState(null);   // ATLAS-15: the suggestion being confirmed
  const bellRef = useRef(null);
  const closeRef = useRef(null);
  const showing = useRef(false), fresh = useRef(new Set());   // the new lines keep their dot until the panel closes
  // Shown to her: what is new is seen, up to the newest line drawn (never the clock). Reading alone marks nothing (INV-14).
  const show = d => {
    setData(d);
    if (!showing.current) return;
    (d.items || []).forEach(i => { if (i.fresh) fresh.current.add(i.id); });
    if (d.news > 0 && d.newest) apiFetch("/me/bell-seen", { method: "POST", body: JSON.stringify({ at: d.newest }) }).then(() => setData(x => (x === d ? { ...d, news: 0 } : x))).catch(() => {});
  };
  const load = () => readBell().then(show).catch(() => {});
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, []);
  // FIX-119: "8 gifts came in this hour" on her phone opens the bell. Two are mounted; the one on screen answers, once.
  // `size` is her phone's gift size (and `mine`, only her own people's) when the bell would list other gifts than the alert
  // counted, so the gifts themselves open instead.
  const [asked, setAsked] = useState(null);
  const [stay, setStay] = useState(null);   // FIX-198: { id, sentence }, an Undo that left something on file, said under its line
  useEffect(() => {
    const here = new URL(window.location.href);
    if (here.searchParams.get("bell") !== "1" || !bellRef.current || !bellRef.current.offsetParent) return;
    const cents = Number(here.searchParams.get("size")) || 0, mine = here.searchParams.get("mine") === "1";
    here.searchParams.delete("bell"); here.searchParams.delete("size"); here.searchParams.delete("mine");
    window.history.replaceState(window.history.state, "", here.pathname + here.search + here.hash);
    if (cents > 0) setAsked({ cents, mine });
    showing.current = true; setOpen(true); load();
  }, []);
  useStewardTold(() => load());
  useChanged(["draft"], c => { if (c.source !== "worker") load(); }, null, undefined, { early: true });   // COMMS-1: the count drops at once
  useChanged(["gift", "import"], () => load());   // FIX-77 item 4: a gift, a refund or an import rings it without waiting a minute
  // ATLAS-5 (W-1108-Atlas-08): the panel closes with Escape, its ×, and a click
  // anywhere outside it (the header included), and focus goes back to the bell.
  const shut = () => { showing.current = false; setAsked(null); setStay(null); fresh.current = new Set(); setOpen(false); };
  const close = () => { shut(); setTimeout(() => { if (bellRef.current) bellRef.current.focus(); }, 0); };
  useEffect(() => {
    if (!open) return undefined;
    const onKey = e => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    const onDown = e => { const panel = document.querySelector('[data-testid="atlas-bell-list"]'); if (panel && !panel.contains(e.target) && !(bellRef.current && bellRef.current.contains(e.target))) close(); };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, true);
    return () => { document.removeEventListener("keydown", onKey, true); document.removeEventListener("pointerdown", onDown, true); };
  }, [open]);
  const act = async (path, body, undoing) => {
    setBusy(true); setStay(null);
    try {
      const r = await apiFetch(path, { method: "POST", body: JSON.stringify(body || {}) });
      if (undoing && r.sentence) setStay({ id: undoing, sentence: r.sentence });
      told(); await load();
    } catch (e) { if (undoing) setStay({ id: undoing, sentence: errorMessage(e, "That didn't go through. Try it again.") }); await load(); /* unchanged */ }
    setBusy(false);
  };
  const waiting = data.waiting || 0, news = data.news || 0, n = waiting + news;
  return (
    <div style={{ position: "relative" }}>
      <button ref={bellRef} type="button" data-testid="atlas-bell" aria-label={["Notifications", waiting && `${waiting} waiting`, news && `${news} new`].filter(Boolean).join(", ")} aria-expanded={open} onPointerEnter={loadList} onFocus={loadList} onClick={() => { if (open) { close(); return; } showing.current = true; setOpen(true); show(data); load(); }}
        style={{ position: "relative", background: "none", border: "none", cursor: "pointer", padding: 6, color: T.inkInverse, display: "inline-flex" }}>
        <span style={{ position: "relative", display: "inline-flex" }}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {n > 0 && <span data-testid="atlas-bell-count" style={{ position: "absolute", top: -6, left: 11, minWidth: 16, height: 16, borderRadius: 8, background: T.gold, color: T.onBrass, fontSize: 10.5, fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 4px" }}>{n > 99 ? "99+" : n}</span>}</span>
      </button>
      {open && <Suspense fallback={null}><BellPanel phoneSize={asked} data={data} stay={stay} fresh={fresh.current} busy={busy} act={act} onNavigate={onNavigate} shut={shut} onGift={setGift} close={close} closeRef={closeRef} retry={load} /></Suspense>}
      {gift && <Suspense fallback={null}><GiftConfirm actionId={gift.id} onClose={() => setGift(null)} onDone={() => { told(); load(); }} /></Suspense>}
    </div>
  );
}
