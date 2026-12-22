import { useState, useEffect, useRef } from "react";
import { apiFetch } from "../../api";
import { T, SectionLabel } from "../shared";
import { errorMessage } from "../../lib/domainError";
import { useLive } from "../../lib/liveRead";
import AmountInput from "../inputs/AmountInput";   // FIX-70 item 4: the one money box
import { amountsOk } from "../../lib/amountInput";

// HONEST-16 item 1 · the amount above which a typed gift asks "Save anyway?" (server/donors/giftConfirm.js). Empty is
// Steward's own line, and the sentence says what that is today.
export function GiftCheckCard({ isAdmin, isReadOnly }) {
  const [s, setS] = useState(null), [over, setOver] = useState(""), [msg, setMsg] = useState(null), [saving, setSaving] = useState(false);
  const typing = useRef(false);   // a re-read never takes back what is being typed
  const take = r => { setS(r); if (!typing.current) setOver(r.setCents ? String(r.setCents / 100) : ""); };
  const read = () => apiFetch("/settings/gift-check").then(take).catch(() => setS(x => x || false));
  useEffect(() => { read(); }, []);
  useLive("settings.gift-check", ["org", "gift"], read);   // the largest gift on file is in its sentence
  async function save() {
    if (!amountsOk(over)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    setSaving(true); setMsg(null);
    try { const r = await apiFetch("/settings/gift-check", { method: "PUT", body: JSON.stringify({ over }) }); typing.current = false; take(r); setMsg("Saved."); }
    catch (e) { setMsg(errorMessage(e, "That did not save.")); }
    setSaving(false);
  }
  if (!s) return null;
  const off = !isAdmin || isReadOnly;
  return (
    <div data-testid="settings-gift-check" style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 16, padding: "24px 28px", marginBottom: 20 }}>
      <SectionLabel>Gifts that look too big</SectionLabel>
      <div data-testid="gift-check-sentence" style={{ fontSize: 13, color: T.ink3, lineHeight: 1.6, marginTop: 6 }}>{s.sentence}</div>
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "flex-end", marginTop: 14 }}>
        <label style={{ fontSize: 12, color: T.ink3, display: "grid", gap: 4 }}>Ask from this amount ($)
          <AmountInput aria-label="Ask from this amount" data-testid="gift-check-over" value={over} onChange={e => { typing.current = true; setOver(e.target.value); }} disabled={off} maxLength={16} placeholder="Steward decides"
            style={{ border: "1px solid " + T.bg3, borderRadius: 8, padding: "7px 10px", fontSize: 14, width: 160, fontFamily: "inherit" }} /></label>
        {!off && <button type="button" data-testid="gift-check-save" onClick={save} disabled={saving}
          style={{ background: T.greenDk, color: T.onFill, border: "none", borderRadius: 8, padding: "8px 16px", fontWeight: 700, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>{saving ? "Saving" : "Save"}</button>}
      </div>
      {msg && <div role="status" style={{ fontSize: 12.5, color: T.ink3, marginTop: 8 }}>{msg}</div>}
    </div>
  );
}
