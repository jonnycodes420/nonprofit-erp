// RefundDialog.jsx · MONEY-4 (W-1109-Finance-27). RECORD A REFUND.
//
// A gift's "Refund": amount (the whole of what is left, or part), date and
// reason. POST /gifts/:id/refund writes a linked negative row and keeps the
// original gift; the receipt is voided and reissued for what remains. A card
// gift through Stripe asks once more, naming the amount, before anything moves.
// FIX-272: the whole of a gift that paid for a membership asks about the membership first.
import { useRef, useState } from "react";
import { apiFetch } from "../../api";
import { T, Modal } from "../shared";
import { errorMessage } from "../../lib/domainError";
import { orgTodayCivil } from "../../lib/orgToday";
import DateInput from "../inputs/LazyDateInput";
import FieldMsg from "../inputs/FieldMsg";
import { useRequired } from "../../lib/required";   // NUMBERS-11 item 5
import AmountInput from "../inputs/AmountInput";   // FIX-70 item 4: the one money box
import { formSaved } from "../../lib/dirtyGuard";
import { amountsOk } from "../../lib/amountInput";

const inp = { background: T.bg, border: "1px solid " + T.bg3, borderRadius: 8, padding: "8px 10px", color: T.ink, fontSize: 13, outline: "none", fontFamily: "inherit", boxSizing: "border-box", width: "100%" };
const lbl = { fontSize: 11.5, fontWeight: 700, color: T.ink3, marginBottom: 4, display: "block" };
const btn = (primary, danger) => ({ background: danger ? T.terracotta : primary ? T.greenDk : T.white, color: primary || danger ? T.onFill : T.ink, border: primary || danger ? "none" : "1px solid " + T.bg3, borderRadius: 8, padding: "8px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" });
const usd = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });

// gift: { id, amount, date, fund_lines }; leftCents: what is still refundable. FIX-227: a split gift says where its refund comes off.
export default function RefundDialog({ gift, leftCents, onClose, onSaved }) {
  const [f, setF] = useState({ amount: String(leftCents / 100), date: orgTodayCivil(), reason: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [confirm, setConfirm] = useState(null);   // { sentence, cents } for a Stripe gift
  const [member, setMember] = useState(null);   // the server's question about the membership it paid for, until she answers
  const [done, setDone] = useState(null);
  const req = useRequired();
  const box = useRef(null);
  const funds = (gift.fund_lines || []).map(l => l.fundName || "a fund that is gone");
  const send = async (stripeOk, membership, asked) => {
    if (!amountsOk(f.amount)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    setErr("");
    const cents = Math.round(Number(f.amount) * 100);
    // NUMBERS-11 item 5: each missing or wrong field says so beside itself and takes the cursor.
    if (!req.check([["amount", cents > 0, "Type the amount to refund."],
      ["amount", !(cents > leftCents), `Only ${usd(leftCents)} is left to refund on this gift.`],
      ["reason", !!f.reason.trim(), "Say why it is being refunded."]])) return;
    setBusy(true);
    try {
      const r = await apiFetch(`/gifts/${gift.id}/refund`, { method: "POST", body: JSON.stringify({
        amount: f.amount, date: f.date, reason: f.reason.trim(), leftCents, ...(membership ? { membership, asked } : {}), ...(stripeOk ? { confirmStripe: true, confirmAmount: cents / 100 } : {}) }) });
      setDone(r.sentence); setConfirm(null); setMember(null);
      onSaved && onSaved(r);
    } catch (e) {
      if (e && e.error === "membership_paid") { setConfirm(null); setMember(e); }
      else if (e && e.error === "stripe_confirm") { setMember(null); setConfirm({ sentence: e.sentence, cents, membership, asked }); }
      else {
        setConfirm(null); setMember(null);   // FIX-205: said where she can read it, not behind the card question
        setErr((e && e.sentence) || errorMessage(e, "The refund was not recorded."));
        if (e && ["refund_changed", "stripe_unknown", "refund_not_saved"].includes(e.error)) {
          formSaved(box.current && box.current.closest(".modal-sheet-inner"));   // she is told to close this, so closing asks nothing
          if (onSaved) onSaved(null);   // and the gift behind it is read again
        }
      }
    }
    setBusy(false);
  };
  return (
    <Modal onClose={onClose} width={460} ariaLabel="Record a refund">
      <div ref={box} data-testid="refund-dialog" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ fontSize: 15, fontWeight: 800, color: T.ink }}>Record a refund</div>
        <div style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5 }}>
          The {usd(Math.round(Number(gift.amount) * 100))} gift stays on file. The refund is a separate row against it, totals net it out, and its receipt is voided and reissued for what remains.
        </div>
        {!done && funds.length > 1 && <div data-testid="refund-split" style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5 }}>
          This gift is split between {funds.slice(0, -1).join(", ")} and {funds[funds.length - 1]}. The refund comes off each of them in the same shares.
        </div>}
        {done ? <>
          <div role="status" data-testid="refund-done" style={{ fontSize: 13.5, color: T.ink, lineHeight: 1.5 }}>{done}</div>
          <div style={{ display: "flex", justifyContent: "flex-end" }}><button type="button" style={btn(true)} onClick={onClose}>Done</button></div>
        </> : member ? <>
          <div role="alert" data-testid="refund-membership" style={{ fontSize: 13.5, color: T.ink, lineHeight: 1.5 }}>{member.sentence}</div>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
            <button type="button" style={btn(false)} onClick={() => setMember(null)}>Back</button>
            <button type="button" style={btn(false)} disabled={busy} onClick={() => send(false, "keep", member.asked)} data-testid="refund-membership-keep">{member.keepLabel}</button>
            <button type="button" style={btn(true)} disabled={busy} onClick={() => send(false, "cancel", member.asked)} data-testid="refund-membership-undo">{member.cancelLabel}</button>
          </div>
        </> : confirm ? <>
          <div role="alert" data-testid="refund-stripe-confirm" style={{ fontSize: 13.5, color: T.ink, lineHeight: 1.5 }}>{confirm.sentence}</div>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button type="button" style={btn(false)} onClick={() => setConfirm(null)}>Back</button>
            <button type="button" style={btn(false, true)} disabled={busy} onClick={() => send(true, confirm.membership, confirm.asked)} data-testid="refund-stripe-yes">{busy ? "Refunding…" : `Refund ${usd(confirm.cents)}`}</button>
          </div>
        </> : <>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <label><span style={lbl}>Amount ($), up to {usd(leftCents)}</span>
              <AmountInput value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} data-testid="refund-amount" style={inp} autoFocus {...req.field("amount")} /><FieldMsg {...req.msg("amount")} /></label>
            <label><span style={lbl}>Date</span>
              <DateInput value={f.date} onChange={e => setF({ ...f, date: e.target.value })} data-testid="refund-date" style={inp} /></label>
          </div>
          <label><span style={lbl}>Reason</span>
            <input value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} placeholder="Donor asked; charged twice; event cancelled…" data-testid="refund-reason" style={inp} {...req.field("reason")} /><FieldMsg {...req.msg("reason")} /></label>
          {err && <div role="alert" style={{ fontSize: 12.5, color: T.ink }}>{err}</div>}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button type="button" style={btn(false)} onClick={onClose}>Cancel</button>
            <button type="button" style={btn(true)} onClick={() => send(false)} disabled={busy} data-testid="refund-save">{busy ? "Saving…" : "Record the refund"}</button>
          </div>
        </>}
      </div>
    </Modal>
  );
}
