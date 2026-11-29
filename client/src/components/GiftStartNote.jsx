// GiftStartNote.jsx · JOURNEYS-5. A gift left unfinished, on the Thread.
//
// The row's step is the drafted note (GET /gift-starts/:id/draft). "Read the
// note" opens it to change, Send (an admin's press, POST /gift-starts/:id/send)
// or Dismiss (POST /gift-starts/:id/dismiss). Nothing is sent without that
// press; sending marks the step done and dismissing takes it off the Thread.
// The dialog is the Fundraising list's own (StartedNotFinished.jsx), loaded
// only when it opens, so Home's first look carries none of it.
import { lazy, Suspense, useState } from "react";
import { T } from "./shared";
import { apiFetch } from "../api";

const NoteModal = lazy(() => import("./StartedNotFinished").then(m => ({ default: m.NoteModal })));

export function GiftStartActions({ t, isReadOnly, onChanged }) {
  const [open, setOpen] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const show = async () => {
    setOpen(true);
    // The role this browser signed in with; the send route checks it again on the server.
    try { setIsAdmin((JSON.parse(localStorage.getItem("npe_user") || "null") || {}).role === "admin"); } catch { setIsAdmin(false); }
  };
  const dismiss = async () => {
    try { await apiFetch(`/gift-starts/${encodeURIComponent(t.giftStartId)}/dismiss`, { method: "POST", body: "{}" }); } catch { /* the list reloads either way */ }
    setOpen(false); onChanged();
  };
  return (
    <>
      <button type="button" className="attn-row-action" data-testid="thread-gift-start-note" onClick={show} disabled={isReadOnly}
        style={{ background: T.greenDk, border: "1.5px solid " + T.greenDk, borderRadius: 8, padding: "7px 14px", color: T.white, fontSize: 12, fontWeight: 700,
                 cursor: isReadOnly ? "not-allowed" : "pointer", whiteSpace: "nowrap", opacity: isReadOnly ? 0.45 : 1 }}>Read the note</button>
      {open && (
        <Suspense fallback={null}>
          <NoteModal row={{ id: t.giftStartId, name: t.donorName, email: (t.refs || []).find(r => r.kind === "person")?.email || "" }}
            isAdmin={isAdmin} isReadOnly={isReadOnly} onClose={() => setOpen(false)}
            onSent={() => { setOpen(false); onChanged(); }} onDismiss={dismiss} />
        </Suspense>
      )}
    </>
  );
}
