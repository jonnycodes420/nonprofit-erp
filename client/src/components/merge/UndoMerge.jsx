// merge/UndoMerge.jsx · FIX-275. WHAT UNDOING A MERGE WOULD DO, SAID BEFORE THE PRESS.
//
// One window for every Undo of a merge: who goes back, who stays merged, and where each thing somebody changed since goes. The words come
// from the Undo itself, run and taken back (POST /data-health/merges/:id/look). When it can't be undone yet, it says why, and can only be closed.
import { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { T, Modal } from "../shared";

const lookAt = id => apiFetch(`/data-health/merges/${encodeURIComponent(id)}/look`, { method: "POST", body: "{}" });
const undoIt = id => apiFetch(`/data-health/merges/${encodeURIComponent(id)}/undo`, { method: "POST", body: "{}" });
const btn = (primary, disabled) => ({ background: primary ? T.greenDk : T.white, color: primary ? T.onFill : T.ink2, border: primary ? "none" : "1px solid " + T.bg3, borderRadius: 8,
  padding: "8px 14px", minHeight: 36, fontSize: 13, fontWeight: 700, cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.5 : 1, whiteSpace: "nowrap" });
const p = { margin: "0 0 12px", fontSize: 14, lineHeight: 1.55, color: T.ink };

// Right after a merge: with nothing changed since and nothing newer, it is undone at once ({ done }). Otherwise the window asks first ({ ask }).
export async function undoAtOnce(mergeId) {
  const look = await lookAt(mergeId);
  return look.can && look.plain ? { done: await undoIt(mergeId) } : { ask: look };
}

export function UndoMergeModal({ mergeId, merged, kept, seen = null, onClose, onUndone }) {
  const [look, setLook] = useState(seen);
  const [no, setNo] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!seen) lookAt(mergeId).then(setLook).catch(e => setNo(e.sentence || e.message)); }, [mergeId]);
  const why = no || (look && !look.can ? look.sentence : null), ready = look && !why;
  const undo = async () => {
    setBusy(true);
    try { onUndone(await undoIt(mergeId)); }
    catch (e) { setNo(e.sentence || e.message); setBusy(false); }
  };
  return (
    <Modal onClose={onClose} title={why ? "Not yet" : "Undo this merge?"} width={520}
      footer={<div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button type="button" data-testid="um-close" style={btn(false, false)} onClick={onClose}>{why ? "Close" : "Cancel"}</button>
        {!why && <button type="button" data-testid="um-undo" style={btn(true, !ready || busy)} disabled={!ready || busy} title={!ready ? "Waiting to see what changed since" : undefined} onClick={undo}>{busy ? "Undoing…" : "Undo merge"}</button>}
      </div>}>
      <div data-testid="um-body">
        {!look && !why && <p style={p}>Looking at what changed since…</p>}
        {why && <p role="alert" style={p}>{why}</p>}
        {ready && <>
          <p style={p}><b>{merged}</b> and <b>{kept}</b> go back to two records. Each gets back what was theirs.</p>
          {look.trashed && <p style={p}>The one that came from the Trash goes back there.</p>}
          {look.why && <p style={p}>The one that came from the Trash stays on file, because {look.why}.</p>}
          {look.lines.still.map(s => <p key={s} style={p}>{s}</p>)}
          {look.lines.changed.length > 0 && <>
            <div style={{ fontSize: 13, fontWeight: 800, color: T.ink, marginTop: 4 }}>Changed since the merge</div>
            {look.lines.changed.map(c => (
              <div key={c.what + c.goes} style={{ display: "flex", gap: 14, padding: "9px 0", borderTop: "1px solid " + T.hair, marginTop: 6, fontSize: 13.5, lineHeight: 1.45, color: T.ink }}>
                <div style={{ flex: "0 0 38%", maxWidth: 170, fontWeight: 700, overflowWrap: "anywhere" }}>{c.what}</div><div style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{c.goes}</div>
              </div>
            ))}
          </>}
        </>}
      </div>
    </Modal>
  );
}
