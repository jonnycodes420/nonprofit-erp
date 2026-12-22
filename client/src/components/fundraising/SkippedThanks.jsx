// SAFE-4 item 1 · SKIPPED THANK-YOUS, EACH WITH RESTORE.
//
// Fleet (4 to 5 Dec): once Skip's toast was gone there was no path back to the draft. This list,
// under the thank-yous on Acknowledgments, reads GET /thank-yous/skipped (server/outreach/
// skippedThanks.js): every skipped draft whose gift still waits, whoever skipped it. Restore is
// POST /thank-yous/:id/unskip, the same call as the toast's Undo and Recent changes' Bring back;
// the draft goes back in the list above (THANK_YOUS_CHANGED re-reads it).
import { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { errorMessage } from "../../lib/domainError";
import { displayDate } from "../../../../shared/displayDate";
import { useLive } from "../../lib/liveRead";

const THANK_YOUS_CHANGED = "steward:thank-yous-changed";   // ThankYouDrafts' event (not imported: it imports this file)
const btn = { borderRadius: 8, padding: "6px 12px", fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" };

export function SkippedThanks({ isReadOnly = false, roTip }) {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(null);
  const load = () => apiFetch("/thank-yous/skipped").then(setData).catch(() => setData({ drafts: [], count: 0 }));
  useEffect(() => {
    load();
    const on = () => load();
    window.addEventListener(THANK_YOUS_CHANGED, on);
    return () => window.removeEventListener(THANK_YOUS_CHANGED, on);
  }, []);
  useLive("comms.thank-yous-skipped", ["draft"], () => load());   // a skip anywhere else (Home, the profile, Atlas) shows here
  const restore = async d => {
    setBusy(d.id); setMsg("");
    try {
      await apiFetch(`/thank-yous/${encodeURIComponent(d.id)}/unskip`, { method: "POST" });
      setMsg(d.donorName ? `${d.donorName}'s thank-you is back in the list to send.` : "The thank-you is back in the list to send.");
      try { window.dispatchEvent(new Event(THANK_YOUS_CHANGED)); } catch { /* no window */ }
      await load();
    } catch (e) { setMsg(errorMessage(e, "That draft was not restored.")); }
    setBusy(null);
  };
  // The last one restored empties the list; its sentence still shows, so the click is answered.
  if (!data || !data.count) return msg ? <div role="status" data-testid="ty-skipped-msg" style={{ fontSize: 12.5, color: T.ink }}>{msg}</div> : null;
  const n = data.count;
  return (
    <section data-testid="ty-skipped" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <button type="button" data-testid="ty-skipped-toggle" aria-expanded={open} onClick={() => { if (!open) load(); setOpen(x => !x); }}
        style={{ alignSelf: "flex-start", background: "none", border: "none", padding: 0, cursor: "pointer", fontFamily: "inherit",
          fontSize: 13, fontWeight: 700, color: T.ink, textDecoration: "underline", textUnderlineOffset: 2 }}>
        Skipped ({n.toLocaleString("en-US")})
      </button>
      {open && <>
        <div style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5 }}>{data.sentence}</div>
        <div style={{ background: T.white, border: "1px solid " + T.hair, borderRadius: 12 }}>
          {data.drafts.map((d, i) => (
            <div key={d.id} data-testid="ty-skipped-row" style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 14px", borderTop: i ? "1px solid " + T.hair : "none", flexWrap: "wrap" }}>
              <div style={{ flex: "1 1 260px", minWidth: 0, fontSize: 13, color: T.ink }}>
                {d.sentence}
                <div style={{ fontSize: 12, color: T.ink3 }}>Skipped {displayDate(String(d.skippedAt || "").slice(0, 10))}{d.by ? ` by ${d.by}` : ""}.</div>
              </div>
              <button type="button" data-testid="ty-skipped-restore" disabled={isReadOnly || busy === d.id} title={isReadOnly ? roTip : undefined}
                onClick={() => restore(d)} style={{ ...btn, background: T.white, border: "1px solid " + T.greenLine, color: T.greenText }}>{busy === d.id ? "Restoring…" : "Restore"}</button>
            </div>
          ))}
        </div>
      </>}
      {msg && <div role="status" data-testid="ty-skipped-msg" style={{ fontSize: 12.5, color: T.ink }}>{msg}</div>}
    </section>
  );
}
