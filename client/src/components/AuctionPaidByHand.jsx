// client/src/components/AuctionPaidByHand.jsx · FIX-231. A WINNER WHO PAID BY CHECK OR CASH.
//
// Beside an unpaid winner: Record a check or cash, and, when a gift on file could already be the payment, the question
// "Is that this payment?". Nobody but the person here answers it. The amount is the winning bid and isn't typed.
// server/events/auctionPaid.js decides everything this shows; a "No" is kept by the auction page while it is open.
import { useState } from "react";
import { apiFetch } from "../api";
import { T } from "./shared";
import DateInput from "./inputs/DateInput";
import { orgTodayCivil } from "../lib/orgToday";
import { errorMessage } from "../lib/domainError";
import { offerUndo } from "./EditHistory";
import { RecordLink } from "./RecordLink";
import { giftHref } from "../lib/appUrls";
import { methodChoices } from "../../../shared/giftMethods.js";
import { displayDate } from "../../../shared/displayDate.js";

const box = { flex: "1 1 100%", minWidth: 0, background: T.bg, border: "1px solid " + T.bg3, borderRadius: 10, padding: "12px 14px" };
const small = { fontSize: 12.5, color: T.ink2, lineHeight: 1.45 };
const field = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "0 9px", height: 36, width: "100%", boxSizing: "border-box", fontSize: 13, color: T.ink, fontFamily: "inherit" };
const label = { flex: "1 1 150px", minWidth: 0, display: "flex", flexDirection: "column", gap: 4, fontSize: 12, color: T.ink3, fontWeight: 600 };
const row = { display: "flex", gap: 8, flexWrap: "wrap" };
// "a $450 check", "$450 in cash", "a $450 gift"
const said = (g, amount) => g.method === "Check" ? `a ${amount} check` : g.method === "Cash" ? `${amount} in cash` : `a ${amount} gift`;

export default function AuctionPaidByHand({ it, isReadOnly, btn, money, notThese, onNot, onSaved }) {
  const [open, setOpen] = useState(false);     // the form
  const [later, setLater] = useState(false);   // the question, put away with Cancel until Record is pressed
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // Somebody else is the winner now: what was typed was about the one before. The reason under it stays.
  const [bid, setBid] = useState(it.winner.bidId);
  if (bid !== it.winner.bidId) { setBid(it.winner.bidId); setOpen(false); setF(null); setLater(false); }
  const amount = money(it.winner.amount), name = it.winner.name;
  const maybe = (it.maybePaid || []).filter(g => !notThese.includes(g.id));
  const why = isReadOnly ? "Reactivate your subscription to make changes." : undefined;
  const asking = maybe.length > 0 && !later;
  const start = () => { setErr(""); setLater(false); setF(x => x || { method: "Check", checkNumber: "", date: orgTodayCivil() }); setOpen(true); };
  const close = () => { setOpen(false); setF(null); setErr(""); };
  const save = async body => {
    if (busy) return;
    setBusy(true); setErr("");
    try {
      const r = await apiFetch(`/auction-items/${encodeURIComponent(it.id)}/paid`, { method: "POST", body: JSON.stringify({ ...body, bidId: it.winner.bidId }) });
      close();
      if (r.undo) offerUndo({ message: r.sentence, undoSeconds: 60, undoAction: async () => {
        const x = await apiFetch(r.undo.path, { method: r.undo.method, ...(r.undo.body ? { body: JSON.stringify(r.undo.body) } : {}) }); await onSaved(); return x; } }, "auction_paid");
      await onSaved(r.undo ? "" : r.sentence);
    } catch (e) {
      const why = errorMessage(e, "That did not save.");
      setErr(why);
      // With no winner left the row is gone, so the page says it.
      await onSaved(e && e.error === "no_winner" ? why : "");   // a gift that came in meanwhile is asked about, and a card that just paid shows
    }
    setBusy(false);
  };
  const yes = (g, words) => <button key={g.id} type="button" style={btn(true)} title={why} disabled={isReadOnly || busy} data-testid={"auction-paid-yes-" + g.id} onClick={() => save({ giftId: g.id })}>{words}</button>;
  return (
    <>
      {!open && !asking && <button type="button" style={{ ...btn(false), padding: "4px 10px", fontSize: 12 }} title={why} disabled={isReadOnly} data-testid={"auction-record-paid-" + it.id} onClick={start}>Record a check or cash</button>}
      {asking && (
        <div style={box} role="group" aria-label={`Is this the payment for ${it.title}?`} data-testid={"auction-maybe-paid-" + it.id}>
          <div style={{ fontSize: 13.5, fontWeight: 700, color: T.ink }}>{maybe.length === 1
            ? `${name} already has ${said(maybe[0], amount)} on file, dated ${displayDate(maybe[0].date)}. Is that this payment?`
            : `${name} already has ${maybe.length} gifts of ${amount} on file. Is one of them this payment?`}</div>
          <div style={{ ...small, margin: "4px 0 10px" }}>If it is, Steward marks {it.title} paid with that gift and adds no other.</div>
          <div style={row}>
            {maybe.length === 1 ? yes(maybe[0], "Yes, that's this payment") : maybe.map(g => yes(g, `Yes, ${g.method === "Check" ? "the check" : g.method === "Cash" ? "the cash" : "the gift"} dated ${displayDate(g.date)}`))}
            <button type="button" style={btn(false)} title={why} disabled={isReadOnly || busy} data-testid={"auction-paid-no-" + it.id} onClick={() => { onNot(maybe.map(g => g.id)); start(); }}>No, record another {amount}</button>
            <button type="button" style={btn(false)} disabled={busy} onClick={() => { close(); setLater(true); }}>Cancel</button>
          </div>
        </div>)}
      {open && !asking && f && (
        <form style={box} data-testid={"auction-paid-form-" + it.id} onSubmit={e => { e.preventDefault(); save({ ...f, notThese }); }}>
          <div style={{ ...row, alignItems: "flex-start" }}>
            <label style={label}>Paid by
              <select value={f.method} onChange={e => setF(x => ({ ...x, method: e.target.value }))} style={field} data-testid="auction-paid-method" autoFocus>
                {methodChoices(f.method).map(m => <option key={m} value={m}>{m}</option>)}
              </select></label>
            {f.method === "Check" && <label style={label}>Check number
              <input value={f.checkNumber} onChange={e => setF(x => ({ ...x, checkNumber: e.target.value }))} placeholder="Optional" maxLength={24} style={field} data-testid="auction-paid-check-number" /></label>}
            <label style={label}>Date received{" "}
              <DateInput value={f.date} max={orgTodayCivil()} onChange={e => setF(x => ({ ...x, date: e.target.value }))} style={field} data-testid="auction-paid-date" /></label>
            <div className="paid-by-hand-go" style={{ ...row, flexWrap: "nowrap", marginTop: 20 }}><style>{"@media (max-width: 600px) { .paid-by-hand-go { margin-top: 2px !important; } }"}</style>
              <button type="submit" style={btn(true)} title={why || (f.date ? undefined : "Enter the date you received it.")} disabled={isReadOnly || busy || !f.date} data-testid="auction-paid-save">{busy ? "Saving…" : `Record ${amount}`}</button>
              <button type="button" style={btn(false)} disabled={busy} onClick={close}>Cancel</button>
            </div>
          </div>
          <div style={{ ...small, marginTop: 8 }}>Saved as a {amount} gift from {name}, {money(it.deductibleOfWin)} of it tax deductible. Their pay link stops taking cards.</div>
        </form>)}
      {err && <div role="alert" style={{ ...small, flex: "1 1 100%", color: T.ink }} data-testid="auction-paid-error">{err}</div>}
    </>
  );
}

// The receipt that went out before Steward knew what the gift bought.
export function WrongReceipt({ it, money }) {
  const r = it.wrongReceipt;
  if (!r) return null;
  return (
    <span style={{ ...small, flex: "1 1 100%", color: T.ink }} data-testid={"auction-wrong-receipt-" + it.id}>
      Receipt <RecordLink to={giftHref(it.winner.donorId, it.paidGiftId)} style={{ textDecoration: "underline" }}>{r.receiptNumber}</RecordLink> says {r.all ? "all " : ""}{money(r.saysCents / 100)} is deductible. Only {money(r.deductibleCents / 100)} is. Void it and send a new one.
    </span>
  );
}

// An item that is paid, and another gift from the same person: one saved for it too, or one that may have been.
export function AlsoOnFile({ it, money }) {
  return (it.paidGiftId ? it.alsoOnFile || [] : []).map(g => (
    <span key={g.id} style={{ ...small, flex: "1 1 100%", color: T.ink }} data-testid={"auction-also-on-file-" + it.id}>
      {it.winner.name} also has <RecordLink to={giftHref(it.winner.donorId, g.id)} style={{ textDecoration: "underline" }}>{said(g, money(g.cents / 100))}</RecordLink> on file, dated {displayDate(g.date)}. {g.sure
        ? "It was saved for this item too, so check that both really came in." : "It may have been for this item too, so check they didn't pay twice."}
    </span>));
}
