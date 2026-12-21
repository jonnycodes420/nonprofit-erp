// client/src/components/gifts/ConfirmAmount.jsx · HONEST-16 item 1. A gift saved through "Save anyway?" says so on its
// own row, and one press says the amount is right (POST /gifts/:id/confirm-amount, server/donors/giftConfirm.js).
// FIX-66: until then it is in no total and no suggested ask (shared/numbers/countsInTotals.js).
import { useState } from "react";
import { T } from "../shared";
import { apiFetch } from "../../api";
import { errorMessage } from "../../lib/domainError";

export default function ConfirmAmount({ giftId, isReadOnly, onDone }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const go = async () => {
    if (busy) return;
    setBusy(true); setErr("");
    try { await apiFetch(`/gifts/${encodeURIComponent(giftId)}/confirm-amount`, { method: "POST" }); onDone && onDone(); }
    catch (e) { setErr(errorMessage(e, "That could not be saved.")); setBusy(false); }
  };
  return (
    <div data-testid="dp-gift-unconfirmed" style={{ fontSize: 11, fontWeight: 600, color: T.ink, whiteSpace: "normal", maxWidth: 220, lineHeight: 1.4, marginTop: 2 }}>
      <span data-testid="dp-gift-not-counted" style={{ display: "block", fontWeight: 700 }}>Not confirmed · not in any total</span>
      No total and no ask uses it until someone confirms the amount.{" "}
      {!isReadOnly && <button type="button" data-testid="dp-gift-confirm-amount" onClick={go} disabled={busy}
        style={{ background: "none", border: "none", padding: 0, color: T.greenText, fontSize: 11, fontWeight: 700, textDecoration: "underline", textUnderlineOffset: 2, cursor: busy ? "default" : "pointer", fontFamily: "inherit" }}>
        {busy ? "Saving…" : "The amount is right"}</button>}
      {err && <span role="alert" style={{ display: "block" }}>{err}</span>}
    </div>
  );
}
