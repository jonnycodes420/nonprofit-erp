// client/src/components/gifts/MarkNotThanked.jsx · NUMBERS-11 item 1 (W-1128-Fundraising-T1).
// A gift marked thanked by mistake can be taken back from its own row, for good, after the
// minute of Undo on Home has gone (POST /gifts/:id/not-thanked, server/outreach/giftNotThanked.js):
// the thank-you clears, its draft waits again and its "Thank-you sent." line goes.
import { useState } from "react";
import { T } from "../shared";
import { apiFetch } from "../../api";
import { errorMessage } from "../../lib/domainError";

export default function MarkNotThanked({ giftId, onDone }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const go = async () => {
    if (busy) return;
    setBusy(true); setErr("");
    try { await apiFetch(`/gifts/${encodeURIComponent(giftId)}/not-thanked`, { method: "POST" }); onDone && onDone(); }
    catch (e) { setErr(errorMessage(e, "That could not be saved.")); }
    setBusy(false);
  };
  return (
    <span style={{ display: "inline-flex", flexDirection: "column", alignItems: "center", gap: 2 }}>
      <button type="button" data-testid="dp-gift-not-thanked-btn" onClick={go} disabled={busy}
        style={{ background: "none", border: "none", padding: 0, color: T.ink3, fontSize: 11, textDecoration: "underline", textUnderlineOffset: 2, cursor: busy ? "default" : "pointer", whiteSpace: "nowrap", fontFamily: "inherit" }}>
        {busy ? "Saving…" : "Mark not thanked"}
      </button>
      {err && <span role="alert" style={{ fontSize: 11, color: T.ink }}>{err}</span>}
    </span>
  );
}
