// client/src/components/qbo/SyncPreview.jsx · BOOKS-1 item 3. WHAT SYNC WILL WRITE, BEFORE IT WRITES IT.
//
// Every way to send gifts to QuickBooks (Sync, Sync all, Try again, and Send to QuickBooks on Finance) opens this first:
// each line QuickBooks will hold, its account, class and amount, footed to the cent by the server (POST /qbo/sync/preview).
// Send passes back exactly the list shown; if any of it changed meanwhile the server sends nothing and says so
// (server/qbo/syncPlan.js). Opening and closing this writes nothing anywhere.
import { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { T, Modal } from "../shared";
import { errorMessage } from "../../lib/domainError";
import { displayDate } from "../../../../shared/displayDate.js";
import { countLabel } from "../../../../shared/countWords.js";

const btn = primary => ({ background: primary ? T.green : T.white, color: primary ? T.onFill : T.ink, border: "1px solid " + (primary ? T.greenLine : T.ink),
  borderRadius: 8, padding: "9px 16px", fontSize: 13.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" });
const td = { padding: "7px 8px 7px 0", borderTop: "1px solid " + T.bg3, verticalAlign: "top", overflowWrap: "anywhere" };
const num = { ...td, textAlign: "right", whiteSpace: "nowrap", paddingRight: 0, fontVariantNumeric: "tabular-nums" };
const KIND_WORDS = { refund: "Refund", sale: "Sale, not a gift" };
const said = e => errorMessage(e, "That didn't go through. Try again in a minute.");

export default function SyncPreview({ ask, company = null, onClose, onDone }) {
  const [p, setP] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const load = () => apiFetch("/qbo/sync/preview", { method: "POST", body: JSON.stringify(ask) }).then(setP).catch(e => { setP(null); setErr(said(e)); });
  useEffect(() => { load(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  // The same list in batches until the server says none are left. The first batch is refused whole if the list changed.
  const send = async () => {
    setErr(""); setBusy("Sending…");
    const word = p.refunds || p.sales ? ["entry", "entries"] : ["gift"];   // QBO-2: refunds and register sales go too
    let runStartedAt = null, sent = 0, held = 0, cents = 0, asks = 0, stopped = null;
    try {
      for (let i = 0; i < 500; i++) {
        const r = await apiFetch("/qbo/sync", { method: "POST", body: JSON.stringify({ shown: p.shown, ...(runStartedAt ? { runStartedAt } : {}) }) });
        runStartedAt = r.runStartedAt; sent += r.synced || 0; held += r.failed || 0; cents += r.sentCents || 0; asks += r.asks || 0;
        if (r.stopped) { stopped = r.stopped; break; }   // FIX-296: QuickBooks is busy or isn't answering
        if (!r.remaining || !((r.synced || 0) + (r.failed || 0) + (r.asks || 0))) break;
        setBusy(`${sent} sent, ${r.remaining} to go…`);
      }
      const money = (cents < 0 ? "-$" : "$") + Math.abs(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      if (stopped) return onDone(`${sent ? `Sent ${countLabel(sent, ...word)}, ${money}, then stopped. ` : ""}${stopped.sentence}`);
      onDone(cents === p.totalCents ? `Sent ${countLabel(sent, ...word)}, ${money}: everything on the list.`
        : `Sent ${money} of the ${p.total} on the list.${held ? ` QuickBooks didn't take ${countLabel(held, ...word)}; each is under Didn't go with the reason.` : ""}${asks ? ` ${countLabel(asks, ...word)} ${asks === 1 ? "waits" : "wait"} under Didn't go for you to say who it is.` : ""}`);
    } catch (e) {
      setBusy("");
      if (sent) return onDone(`Sent ${countLabel(sent, ...word)}, then it stopped: ${said(e)} The rest stay in Pending.`);
      setErr(said(e)); load();
    }
  };

  return (
    <Modal onClose={onClose} title="What will go to QuickBooks" width={760} padding="22px 24px">
      <div data-testid="qbo-send-preview">
        {company && <div data-testid="qbo-send-company" style={{ fontSize: 13, color: T.ink, lineHeight: 1.5, marginBottom: 6 }}>QuickBooks company: <strong>{company}</strong></div>}
        {err && <div role="alert" data-testid="qbo-send-err" style={{ fontSize: 13, color: T.brassText, lineHeight: 1.5, marginBottom: 10 }}>{err}</div>}
        {!p && !err && <div style={{ fontSize: 13, color: T.ink3 }}>Listing every row…</div>}
        {p && <>
          <div style={{ fontSize: 13.5, color: T.ink, lineHeight: 1.5 }}>{p.sentence}{p.rows.length > 0 && p.landsIn ? ` The money ${p.totalCents < 0 ? "comes out of" : "lands in"} ${p.landsIn}.` : ""}{p.payoutsNote ? ` ${p.payoutsNote}` : ""}</div>
          {[p.feesNote, p.classNote].filter(Boolean).map(x => <div key={x} data-testid="qbo-send-note" style={{ fontSize: 13, color: T.brassText, lineHeight: 1.5, marginTop: 6 }}>{x}</div>)}
          {p.rows.length > 0 && <div style={{ maxHeight: "46vh", overflow: "auto", marginTop: 12 }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, color: T.ink }}>
              <thead><tr style={{ textAlign: "left", fontSize: 12, color: T.ink3 }}>
                <th style={{ padding: "0 8px 6px 0" }}>What</th><th style={{ padding: "0 8px 6px 0" }}>Account</th><th style={{ padding: "0 8px 6px 0" }}>Class</th><th style={{ textAlign: "right", paddingBottom: 6 }}>Amount</th></tr></thead>
              <tbody>{p.rows.map((r, i) => (
                <tr key={i} data-testid="qbo-send-row" data-cents={r.cents}>
                  <td style={td}>{r.name}<div style={{ fontSize: 12, color: T.ink3 }}>{displayDate(r.date)}{KIND_WORDS[r.kind] ? ` · ${KIND_WORDS[r.kind]}` : ""}{r.deposit ? ` · ${r.deposit}` : ""}</div></td>
                  <td style={td}>{r.account}</td><td style={td}>{r.class || "None"}</td><td style={num}>{r.words}</td></tr>))}</tbody>
              <tfoot><tr><td colSpan={3} style={{ ...td, fontWeight: 700 }}>Total</td>
                <td data-testid="qbo-send-total" data-cents={p.totalCents} style={{ ...num, fontWeight: 800 }}>{p.total}</td></tr></tfoot>
            </table></div>}
          {p.held.length > 0 && <div data-testid="qbo-send-held" style={{ marginTop: 14 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: T.ink }}>{countLabel(p.held.length, ...(p.held.some(x => /^(refund|sale):/.test(x.giftId)) ? ["entry", "entries"] : ["gift"]))} {p.held.length === 1 ? "stays" : "stay"} in Pending</div>
            <div style={{ maxHeight: 160, overflow: "auto" }}>{p.held.map(h => (
              <div key={h.giftId} style={{ fontSize: 12.5, color: T.ink, lineHeight: 1.5, padding: "5px 0", borderTop: "1px solid " + T.bg3 }}>
                {h.name}, {h.words}: <span style={{ color: T.brassText }}>{h.sentence}</span></div>))}</div>
          </div>}
        </>}
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 18, flexWrap: "wrap" }}>
          <button type="button" data-testid="qbo-send-cancel" style={btn(false)} onClick={onClose} disabled={busy}>{p && !p.rows.length ? "Close" : "Don't send"}</button>
          {p && p.rows.length > 0 && <button type="button" data-testid="qbo-send-confirm" style={btn(true)} onClick={send} disabled={busy}>{busy || (p.totalCents > 0 ? `Send ${p.total} to QuickBooks` : `Send ${countLabel(p.shown.length, ...(p.gifts || p.sales ? ["entry", "entries"] : ["refund"]))} to QuickBooks`)}</button>}
        </div>
      </div>
    </Modal>
  );
}
