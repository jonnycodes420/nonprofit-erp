// AtlasNote.jsx · AGENT-5. A SMALL NOTE WHERE ATLAS ACTED.
//
// AtlasNote sits at the top of a page (Events, Journeys, Communications, the
// gifts To confirm, a donor's profile and Home) and shows what Atlas did there
// that nobody has seen yet, signed, with Undo where it can be undone, and
// anything still waiting for a tap. Once shown it is marked seen (a POST: the
// read never changes anything) and fades; what waits stays until answered.
// AtlasBell (components/AtlasBell.jsx) is the header's bell, and atlas/BellPanel.jsx its list: these lines and the money
// notices. PHOTO-1: this file loads where a note is drawn or the bell opened, not with every first look.
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { apiFetch } from "../api";
import { T } from "./shared";
import { useStewardTold, told } from "../lib/stewardTold";
import { useChanged } from "../lib/changes";   // STALE-1
// COMMS-1 item 4: the dismiss flow loads on the first × (Home's first look stays within perf-app's budget).
const dismissDrafts = (...a) => import("./DraftDismiss").then(m => m.dismissDrafts(...a));
import { linkTarget, followLink } from "../lib/atlas";
import { errorMessage } from "../lib/domainError";
import { openTellSteward } from "./TellStewardOpen";   // FIX-118: a suggestion opens itself
import { retryImport } from "../lib/lazyRetry";
// ATLAS-15 item 2: Record asks first. Loaded only when Record is pressed, so Home's first look stays in its budget.
const GiftConfirm = lazy(() => retryImport(() => import("./atlas/GiftConfirm")).then(m => ({ default: m.GiftConfirm })));

export const TAP = { gift: "Record", pledge: "Record", receipt: "Send both", held_back: "Keep as a note" };
const small = primary => ({ background: primary ? T.greenDk : T.white, color: primary ? T.onFill : T.ink, border: "1px solid " + (primary ? T.greenLine : T.bg3),
  borderRadius: 8, padding: "4px 10px", fontSize: 12.5, fontWeight: 700, cursor: "pointer", minHeight: 30, fontFamily: "inherit" });

// "Marked Undine..." reads "Atlas marked Undine..."; anything else ("Harbor
// Run is on Dec 30...", "$10,000 gift...") keeps its words after a colon.
const VERB = /^(Marked|Added|Drafted|Logged|Noted|Took|Recorded|Sent|Kept|Undid|mentioned)\b/;   // BUILDER-3: "Ada mentioned you on …"
const lower = s => { const t = String(s || ""); return VERB.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t; };

// COMMS-1: a line asking for a draft's review ("Drafted an email to Marlowe")
// names that draft; its × dismisses the draft itself (server/drafts/dismiss.js).
const draftOf = n => (n && n.kind === "draft" && n.waits && n.link && n.link.draftId ? String(n.link.draftId) : null);
// ATLAS-5 (W-1108-Atlas-08X): every other waiting line can be let go. A
// proposal is discarded (nothing written), a tap is its card's No, an
// unanswered question is closed. FIX-134: an email that waits for approval has no Dismiss: it would go on waiting, unseen.
export const letGoPath = n => (!n || !n.waits || n.kind === "campaign" || draftOf(n) ? null : n.kind === "question" ? `/atlas/${encodeURIComponent(n.requestId)}/dismiss-question`
  : n.kind === "mention" ? `/email-comment-mentions/${encodeURIComponent(n.mentionId)}/dismiss` : `/atlas/actions/${encodeURIComponent(n.id)}/dismiss`);   // BUILDER-3: a mention is let go too
export const DISMISS_SAYS = { proposal: "Discard this proposal (nothing is saved)", question: "Dismiss this question", held_back: "Discard this detail", mention: "Dismiss this mention" };

function NoteLine({ n, stayed, onAct, onOpen, busy, onDismiss, onGift }) {
  return (
    <div data-testid="atlas-note" data-kind={n.kind} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", fontSize: 13.5, color: T.ink, lineHeight: 1.45 }}>
      <span style={{ flex: "1 1 240px", minWidth: 0 }}>
        <b>{n.by}</b>{VERB.test(String(n.line || "")) ? " " : ": "}
        {onOpen && (n.opens || linkTarget(n.link))
          ? <button type="button" onClick={() => (n.opens ? openTellSteward(null, { requestId: n.opens }) : onOpen(n.link))} style={{ background: "none", border: "none", padding: 0, font: "inherit", color: T.ink, textAlign: "left", cursor: "pointer", textDecoration: "underline", textDecorationColor: T.bg3, textUnderlineOffset: 3 }}>{lower(n.line)}</button>
          : lower(n.line)}
      </span>
      {n.undoable && <button type="button" data-testid="atlas-note-undo" disabled={busy} onClick={() => onAct(`/atlas/actions/${n.id}/undo`, null, n)} style={small(false)}>Undo</button>}
      {/* POLISH-15 item 5: a saved proposal takes back everything it wrote, by Atlas's own "Undo all of it" path. */}
      {!n.undoable && n.undoAll && n.requestId && <button type="button" data-testid="atlas-note-undo-all" disabled={busy} onClick={() => onAct(`/atlas/${encodeURIComponent(n.requestId)}/undo`, null, n)} style={small(false)}>Undo all</button>}
      {n.waits && TAP[n.kind] && <button type="button" data-testid="atlas-note-tap" disabled={busy} onClick={() => ((n.kind === "gift" || n.kind === "pledge") && onGift ? onGift(n) : onAct(`/atlas/actions/${n.id}/yes`, { cardToken: n.token }))} style={small(true)}>{TAP[n.kind]}</button>}
      {letGoPath(n) && <button type="button" data-testid="atlas-note-letgo" aria-label={DISMISS_SAYS[n.kind] || "Dismiss"} title={DISMISS_SAYS[n.kind] || "Dismiss"} disabled={busy} onClick={() => onAct(letGoPath(n))}
        style={{ ...small(false), minWidth: 30 }}>Dismiss</button>}
      {onDismiss && draftOf(n) && <button type="button" data-testid="atlas-note-dismiss" aria-label="Dismiss this draft" title="Dismiss this draft" disabled={busy} onClick={() => onDismiss([n])}
        style={{ ...small(false), width: 30, padding: 0, color: T.ink3, fontSize: 16, lineHeight: 1 }}>{"\u00d7"}</button>}
      {stayed && <span role="status" data-testid="atlas-note-stayed" style={{ flexBasis: "100%", fontSize: 12.5, color: T.ink }}>{stayed}</span>}
      {n.alikeLine && <span data-testid="atlas-note-alike" style={{ flexBasis: "100%", fontSize: 12.5, color: T.ink3 }}>{n.alikeLine} Record shows both and lets you choose.</span>}
    </div>
  );
}

export function AtlasNote({ place, id = null, onNavigate, style }) {
  const [notes, setNotes] = useState([]);
  const [fading, setFading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [gift, setGift] = useState(null);   // ATLAS-15: the suggestion being confirmed
  // FIX-198: an Undo that left something on file: the line it was pressed on, kept here with its Undo and the reason.
  const [stay, setStay] = useState(null);
  const timer = useRef(null);
  const load = () => apiFetch(`/atlas/notes?place=${encodeURIComponent(place)}${id ? `&id=${encodeURIComponent(id)}` : ""}`)
    .then(r => { setNotes(r.notes || []); setFading(false); }).catch(() => setNotes([]));
  useEffect(() => { setStay(null); load(); return () => clearTimeout(timer.current); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [place, id]);
  useStewardTold(() => load());
  useChanged(["draft"], () => load());   // COMMS-1: a draft dismissed anywhere leaves the banner
  // Seen once it is on the screen; what does not wait fades a few seconds later.
  useEffect(() => {
    const unseen = notes.filter(n => !n.seenAt).map(n => n.id);
    if (!unseen.length) return;
    apiFetch("/atlas/notes/seen", { method: "POST", body: JSON.stringify({ ids: unseen }) }).catch(() => {});
    if (notes.every(n => !n.waits)) { clearTimeout(timer.current); timer.current = setTimeout(() => setFading(true), 9000); }
  }, [notes]);
  const listed = stay && !notes.some(n => n.id === stay.n.id) ? [stay.n, ...notes] : notes;   // seen, so the read no longer lists it
  if (!listed.length) return null;
  const act = async (path, body, undoing) => {
    setBusy(true); setStay(null);
    try {
      const r = await apiFetch(path, { method: "POST", body: JSON.stringify(body || {}) });
      if (undoing && r.sentence) setStay({ n: r.stayed ? undoing : { ...undoing, undoable: false, undoAll: false }, sentence: r.sentence });   // FIX-240: undone, and what had already gone
      told(); await load();
    } catch (e) { if (undoing) setStay({ n: undoing, sentence: errorMessage(e, "That didn't go through. Try it again.") }); /* the line stays as it was */ }
    setBusy(false);
  };
  const open = onNavigate ? link => { const t = followLink(link); if (t) onNavigate(t[0], t[1]); } : null;
  const shown = fading ? listed.filter(n => n.waits || (stay && n.id === stay.n.id)) : listed;
  const dismiss = async lines => {
    setBusy(true);
    try { if (await dismissDrafts(lines.map(n => ({ kind: "agent", id: draftOf(n) })), { onRestored: () => load() })) await load(); }
    catch { /* the lines stay as they were */ }
    setBusy(false);
  };
  const draftLines = (shown.length ? shown : listed).slice(0, 6).filter(draftOf);
  return (
    <div data-testid="atlas-notes" data-place={place} style={{ background: T.white, border: "1px solid " + T.bg3, borderLeft: "3px solid " + T.mark, borderRadius: 10,
      padding: "10px 14px", display: "flex", flexDirection: "column", gap: 8, transition: "opacity 1.2s", opacity: fading && !shown.length ? 0 : 1, margin: "0 0 14px", ...style }}>
      {(shown.length ? shown : listed).slice(0, 6).map(n => <NoteLine key={n.id} n={n} stayed={stay && stay.n.id === n.id ? stay.sentence : null} busy={busy} onAct={act} onOpen={open} onDismiss={dismiss} onGift={setGift} />)}
      {gift && <Suspense fallback={null}><GiftConfirm actionId={gift.id} onClose={() => setGift(null)} onDone={() => { told(); load(); }} /></Suspense>}
      {draftLines.length >= 2 && (
        <div><button type="button" data-testid="atlas-note-dismiss-all" disabled={busy} onClick={() => dismiss(draftLines)} style={small(false)}>Dismiss all {draftLines.length}</button></div>
      )}
    </div>
  );
}
