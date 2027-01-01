// client/src/components/qbo/QboAlsoPending.jsx · QBO-2 item 3. WHAT ELSE IS WAITING BESIDE THE GIFTS.
//
// Under Pending's gifts: refunds of gifts that went (each goes once, as minus money), sales at the register, and what was
// voided in Steward after it was sent. A void is never sent: Steward deletes nothing in anybody's books, so it says what to
// do there, with the link, until somebody says it is done.
import { useState } from "react";
import { T } from "../shared";
import { Figure } from "../Figure";
import CustomerAsk from "./CustomerAsk";   // FIX-296
import { UpdateGift } from "./ChangedGifts";
import { displayDate } from "../../../../shared/displayDate.js";

const h = { fontSize: 11, fontWeight: 800, color: T.ink3, marginTop: 14 };
const row = { display: "flex", gap: 10, alignItems: "flex-start", flexWrap: "wrap", padding: "7px 0", borderTop: "1px solid " + T.hair, fontSize: 13, color: T.ink };
const btn = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 9, padding: "7px 13px", fontSize: 12.5, fontWeight: 700, color: T.ink, cursor: "pointer", fontFamily: "inherit" };
const note = { fontSize: 12.5, color: T.brassText, lineHeight: 1.5, marginTop: 2 };

export default function QboAlsoPending({ p, can, canSync, busy, onSync, onSkip, onDone, onAnswer, onNotThere, onUpdated, updateBtn }) {
  const [update, setUpdate] = useState(null);
  const refunds = p.refunds || [], sales = p.sales || { rows: [] }, voided = p.voided || [], open = p.open || [];
  const line = (x, what, definition) => (
    <div key={x.id} data-testid="qbo-also-row" data-id={x.id} data-cents={Math.round(x.amount * 100)} style={row}>
      <div style={{ flex: "1 1 220px", minWidth: 0 }}>
        <strong style={{ overflowWrap: "anywhere" }}>{x.name}</strong>{" "}
        <Figure variant="cell" figureKey={"qbo-" + x.id} value={x.amount} kind="money" label={`${x.name} · ${what}`} definition={definition} source={x.source} />
        {x.date && <span style={{ color: T.ink3, fontSize: 12 }}>{" "}{displayDate(x.date)}</span>}
        {(x.problem || x.sentence) && <div data-testid="qbo-also-why" style={note}>{x.problem || x.sentence}</div>}
      </div>
      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        {x.link && <a href={x.link} target="_blank" rel="noopener noreferrer" style={{ color: T.ink, fontWeight: 700, fontSize: 12.5 }}>Open in QuickBooks</a>}
        {what === "voided" ? can && <button type="button" data-testid="qbo-void-done" disabled={busy} style={btn} onClick={() => onDone(x.id)}>Done in QuickBooks</button>
          : x.update ? can && <button type="button" data-testid="qbo-refund-update" disabled={busy} title={busy ? "Waiting for what you just pressed" : undefined} style={updateBtn(true)} onClick={() => setUpdate(x)}>Update QuickBooks</button>
          : can && !x.waits && <>
            {x.ask ? <CustomerAsk x={x} busy={busy} btn={btn} onAnswer={same => onAnswer(x, same)} /> : x.cantTell ? <button type="button" data-testid="qbo-not-there" disabled={busy} style={btn} onClick={() => onNotThere(x)}>It isn't there</button> : canSync && <button type="button" data-testid="qbo-sync-one" disabled={busy} style={btn} onClick={() => onSync(x.id)}>{x.tried ? "Retry" : "Sync"}</button>}
            <button type="button" data-testid="qbo-skip" disabled={busy} style={btn} onClick={() => onSkip(x.id)}>Skip</button></>}
      </div>
    </div>);
  return (<>
    {open.length > 0 && <div data-testid="qbo-open"><div style={h}>Tried, with no answer yet</div>
      {open.map(x => line(x, "tried", "What Steward tried to send for this. It isn't waiting in Pending any more, and QuickBooks may have it."))}</div>}
    {refunds.length > 0 && <div data-testid="qbo-refunds"><div style={h}>Refunds to send</div>
      {refunds.map(x => line(x, "refund", "What was given back on a gift QuickBooks already has. It goes there once, as a refund."))}</div>}
    {(sales.rows.length > 0 || sales.sentence) && <div data-testid="qbo-sales"><div style={h}>Sales at the register</div>
      {sales.sentence && <div style={{ ...note, marginTop: 4 }}>{sales.sentence}</div>}
      {sales.rows.map(x => line(x, "sale", "What was sold at the register in this sale, without any donation in it."))}
      {sales.rows.length > 0 && sales.count > sales.rows.length && <div style={{ fontSize: 12, color: T.ink3, marginTop: 6 }}>Showing {sales.rows.length} of {sales.count}. Sync all sends every one.</div>}</div>}
    {voided.length > 0 && <div data-testid="qbo-voided"><div style={h}>To void in QuickBooks</div>
      {voided.map(x => line(x, "voided", "What Steward sent for this before it was voided here."))}</div>}
    {update && <UpdateGift gift={update} btn={updateBtn} onClose={() => setUpdate(null)} onDone={s => { setUpdate(null); onUpdated(s); }} />}
  </>);
}
