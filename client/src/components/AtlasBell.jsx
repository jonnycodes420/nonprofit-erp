// AtlasBell.jsx · AGENT-5, the header's bell (moved out of AtlasNote.jsx by PHOTO-1). Everything Atlas did, newest
// first, each line opening its place, and a count of only what waits on a person (atlas_actions, routes/atlas.js).
// The bell and its count ship with every page; its list (AtlasNote.jsx's AtlasBellList) loads when the bell is
// pointed at, focused or opened, so Home's first look on a phone does not download it.
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { apiFetch } from "../api";
import { T } from "./shared";
import { useStewardTold, told } from "../lib/stewardTold";
import { noteServerChanges, useChanged } from "../lib/changes";   // STALE-1
import { followLink, useAtlasName } from "../lib/atlas";
import { openTellSteward } from "./TellStewardOpen";
import { retryImport } from "../lib/lazyRetry";
// ATLAS-15 item 2: Record asks first. Loaded only when Record is pressed.
const GiftConfirm = lazy(() => retryImport(() => import("./atlas/GiftConfirm")).then(m => ({ default: m.GiftConfirm })));
const listFile = () => retryImport(() => import("./AtlasNote"));
const BellList = lazy(() => listFile().then(m => ({ default: m.AtlasBellList })));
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
  const name = useAtlasName();
  const [data, setData] = useState({ waiting: 0, items: [] });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [gift, setGift] = useState(null);   // ATLAS-15: the suggestion being confirmed
  const bellRef = useRef(null);
  const closeRef = useRef(null);
  const load = () => readBell().then(setData).catch(() => {});
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, []);
  useStewardTold(() => load());
  useChanged(["draft"], c => { if (c.source !== "worker") load(); });   // COMMS-1: the count drops at once
  useChanged(["gift", "import"], () => load());   // FIX-77 item 4: a gift, a refund or an import rings it without waiting a minute
  // ATLAS-5 (W-1108-Atlas-08): the panel closes with Escape, its ×, and a click
  // anywhere outside it (the header included), and focus goes back to the bell.
  const close = () => { setOpen(false); setTimeout(() => { if (bellRef.current) bellRef.current.focus(); }, 0); };
  useEffect(() => {
    if (!open) return undefined;
    const onKey = e => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    const onDown = e => { const panel = document.querySelector('[data-testid="atlas-bell-list"]'); if (panel && !panel.contains(e.target) && !(bellRef.current && bellRef.current.contains(e.target))) close(); };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, true);
    return () => { document.removeEventListener("keydown", onKey, true); document.removeEventListener("pointerdown", onDown, true); };
  }, [open]);
  const act = async (path, body) => { setBusy(true); try { await apiFetch(path, { method: "POST", body: JSON.stringify(body || {}) }); told(); await load(); } catch { /* unchanged */ } setBusy(false); };
  const go = link => { const t = followLink(link); if (t && onNavigate) { setOpen(false); onNavigate(t[0], t[1]); } };
  const answer = n => { setOpen(false); openTellSteward(null, { requestId: n.requestId }); };
  const n = data.waiting || 0;
  return (
    <div style={{ position: "relative" }}>
      <button ref={bellRef} type="button" data-testid="atlas-bell" aria-label={n ? `${name}: ${n} waiting for you` : `What ${name} did`} aria-expanded={open} onPointerEnter={loadList} onFocus={loadList} onClick={() => { if (open) close(); else { setOpen(true); load(); } }}
        style={{ position: "relative", background: "none", border: "none", cursor: "pointer", padding: 6, color: T.inkInverse, display: "inline-flex" }}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {n > 0 && <span data-testid="atlas-bell-count" style={{ position: "absolute", top: 0, right: 0, minWidth: 16, height: 16, borderRadius: 8, background: T.gold, color: T.ink, fontSize: 10.5, fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 4px" }}>{n}</span>}
      </button>
      {open && <Suspense fallback={null}><BellList data={data} name={name} n={n} busy={busy} act={act} go={go} answer={answer} onGift={setGift} close={close} closeRef={closeRef} /></Suspense>}
      {gift && <Suspense fallback={null}><GiftConfirm actionId={gift.id} onClose={() => setGift(null)} onDone={() => { told(); load(); }} /></Suspense>}
    </div>
  );
}
