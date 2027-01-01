// GiftConfirm.jsx · ATLAS-15 item 2. "TAP TO RECORD" ASKS FIRST.
//
// Jarvis (3 Dec): "One click on Record: no confirmation dialog, no amount confirmation ... It created a real
// $6,345 gift." Record now opens this step: the amount (hers to correct), the date, the person, the fund and the
// words the suggestion came from. Nothing is written until Confirm; the server reads the amount again with the
// shared reader and records through the Add Gift route (recordGift). Then the standard Undo toast.
// A look-alike suggestion (same person, same amount to the dollar, within three days) is named here with its
// choice: record this one and let the other go, or keep both as two gifts.
import { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { Modal, T } from "../shared";
import { offerUndo } from "../EditHistory";
import DateInput from "../inputs/DateInput";
import { useLiveRead } from "../../lib/liveRead";
import { askConfirm } from "../ConfirmDialog";
import { sendAsking, SAME_PLEDGE } from "../../lib/farOutside";   // SAFE-5 item 1: far outside the pattern asks first
import AmountInput from "../inputs/AmountInput";   // FIX-70 item 4: the one money box
import { amountsOk } from "../../lib/amountInput";
import { NO_FUND_LABEL } from "../../../../shared/giftWords.js";   // FIX-90 item 4: one word for it

const field = { width: "100%", boxSizing: "border-box", border: "1px solid " + T.bg3, borderRadius: 8, padding: "8px 10px", fontSize: 14, fontFamily: "inherit", color: T.ink, background: T.white };
const btn = primary => ({ background: primary ? T.greenDk : T.white, color: primary ? T.onFill : T.ink, border: "1px solid " + (primary ? T.greenLine : T.bg3),
  borderRadius: 8, padding: "8px 14px", fontSize: 13.5, fontWeight: 700, cursor: "pointer", minHeight: 36, fontFamily: "inherit" });
const said = e => (e && (e.sentence || (e.body && e.body.sentence) || e.message)) || "That didn't go through.";

export function GiftConfirm({ actionId, onClose, onDone }) {
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [kept, setKept] = useState(null);   // "They're two gifts" empties the look-alikes until the next read
  // The step re-reads when a gift changes anywhere: the same gift recorded meanwhile says so here, before Confirm.
  const read = useLiveRead("atlas.gift-confirm", ["gift", "person"], () => apiFetch(`/atlas/actions/${encodeURIComponent(actionId)}/confirm`), [actionId]);
  const sheet = read.data && read.data.sheet;
  const s = sheet ? (kept ? { ...sheet, alike: [] } : sheet) : null;
  const pledge = !!(s && s.kind === "pledge");   // ATLAS-21 item 1: a pledge asks first too; its date is the day it is due
  useEffect(() => { if (sheet && !amount) { setAmount(sheet.amount); setDate(sheet.date); } }, [sheet]);   // eslint-disable-line react-hooks/exhaustive-deps
  const loadErr = read.error ? said(read.error) : "";
  const post = (path, body) => apiFetch(path, { method: "POST", body: JSON.stringify(body || {}) });
  async function confirm() {
    if (!amountsOk(amount)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    setBusy(true); setErr("");
    try {
      const r = await sendAsking(a => post(`/atlas/actions/${encodeURIComponent(actionId)}/yes`, { confirm: { amount, date }, cardToken: s && s.token, ...a }), askConfirm);
      if (!r) { setBusy(false); return; }   // "Go back": nothing recorded
      if (r === SAME_PLEDGE) { setErr(`The ${amount} pledge was already on file, so nothing was recorded. Press Cancel, then Not now or Dismiss, to let this suggestion go.`); setBusy(false); return; }   // FIX-246
      const twins = (s && s.alike) || [];
      for (const t of twins) await post(`/atlas/actions/${encodeURIComponent(t.id)}/no`).catch(() => {});   // the same gift: the look-alike goes
      offerUndo({ message: `Recorded the ${amount} ${pledge ? "pledge" : "gift"} from ${s && s.donor ? s.donor.name : "them"}.`,
        undoAction: async () => { const x = await post(`/atlas/actions/${encodeURIComponent(actionId)}/undo`); onDone && onDone(x); return x; } }, "gift");
      onDone && onDone(r);
      onClose();
    } catch (e) { setErr(said(e)); }
    setBusy(false);
  }
  async function keepBoth() {
    setBusy(true); setErr("");
    try { for (const t of (s && s.alike) || []) await post(`/atlas/actions/${encodeURIComponent(t.id)}/separate`); setKept(true); }
    catch (e) { setErr(said(e)); }
    setBusy(false);
  }
  const row = (label, value, testid) => (
    <div style={{ display: "grid", gridTemplateColumns: "92px 1fr", gap: 10, alignItems: "center" }}>
      <span style={{ fontSize: 12.5, color: T.ink3, fontWeight: 700 }}>{label}</span>
      <span data-testid={testid} style={{ fontSize: 14, color: T.ink }}>{value}</span>
    </div>
  );
  return (
    <Modal onClose={onClose} zIndex={700} title={pledge ? "Record this pledge?" : "Record this gift?"} subtitle="Check each part. Nothing is recorded until you confirm." ariaLabel={pledge ? "Confirm the pledge" : "Confirm the gift"}>
      {!s && !err && !loadErr && <div style={{ fontSize: 13.5, color: T.ink3 }}>Reading the suggestion…</div>}
      {s && (
        <div data-testid="gift-confirm" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {row("Amount", <AmountInput data-testid="gift-confirm-amount" aria-label="Amount" value={amount} onChange={e => setAmount(e.target.value)} style={field} />)}
          {row(pledge ? "Due" : "Date", <DateInput data-testid="gift-confirm-date" aria-label={pledge ? "Due" : "Date"} value={date} max={pledge ? undefined : s.date} onChange={e => setDate(e.target.value)} style={field} />)}
          {row("From", s.donor ? s.donor.name : "Nobody on file", "gift-confirm-donor")}
          {!pledge && row("Fund", s.fund ? s.fund.name : NO_FUND_LABEL, "gift-confirm-fund")}
          {row("Came from", <i>{s.sourceWords}</i>, "gift-confirm-source")}
          {(s.alike || []).length > 0 && (
            <div data-testid="gift-confirm-alike" style={{ background: T.bg, borderRadius: 8, padding: "10px 12px", fontSize: 13.5, color: T.ink }}>
              <b>{s.alike.length === 1 ? "Another suggestion looks like this one" : `${s.alike.length} other suggestions look like this one`}</b>
              {s.alike.map(t => <div key={t.id} style={{ marginTop: 4 }}>{t.line}{t.source ? <> · <i>"{t.source}"</i></> : null}</div>)}
              <div style={{ marginTop: 6 }}>Confirm records one gift and lets the other go. If they are two gifts, keep both and confirm each.</div>
              <div style={{ marginTop: 8 }}><button type="button" data-testid="gift-confirm-keep-both" disabled={busy} onClick={keepBoth} style={btn(false)}>They're two gifts</button></div>
            </div>
          )}
        </div>
      )}
      {(err || loadErr) && <div role="alert" style={{ marginTop: 10, fontSize: 13.5, color: T.ink }}>{err || loadErr}</div>}
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 16 }}>
        <button type="button" data-testid="gift-confirm-cancel" onClick={onClose} disabled={busy} style={btn(false)}>Cancel</button>
        <button type="button" data-testid="gift-confirm-yes" onClick={confirm} disabled={busy || !s} title={!s ? "Waits until the suggestion has been read" : undefined} style={btn(true)}>Confirm and record</button>
      </div>
    </Modal>
  );
}
