// client/src/components/qbo/BankChoice.jsx · FIX-296 item 7. HOW DOES CARD MONEY REACH YOUR BANK?
//
// Asked before the first send, with one deposit for each payout picked. Nothing is sent until it's saved. Afterwards the same
// question is in the mapping (`onPick`), where it saves with everything else. Their own last Stripe payout is shown both ways
// when there is one (POST /qbo/bank-choice).
import { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { Figure } from "../Figure";

const WAYS = [
  ["deposit", "One deposit for each payout", "The deposit in QuickBooks is the amount your bank shows. Each gift is a line on its fund's account, and the fees and refunds are lines too."],
  ["salesreceipt", "One sales receipt for each gift", "Each gift goes in full, without its fee. Your bookkeeper matches the payouts and enters the fees in QuickBooks."],
];
const cell = { padding: "8px 10px 8px 0", borderTop: "1px solid " + T.hair, textAlign: "left", verticalAlign: "top", fontWeight: 400, overflowWrap: "anywhere" };

export default function BankChoice({ value, can, busy, btn, onSave = null, onPick = null }) {
  const [mine, setMine] = useState("deposit");
  const [p, setP] = useState(null);
  const now = onPick ? value : mine, pick = k => (onPick ? onPick(k) : setMine(k));
  useEffect(() => { if (can) apiFetch("/qbo/bank-choice", { method: "POST" }).then(r => setP(r.payout)).catch(() => {}); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const at = x => (x.figure ? <><Figure variant="inline" cents why={false} figureKey={"qbo-payout-" + x.figure.source.params.part} value={x.figure.value} kind="money" label={x.figure.label} definition={x.figure.definition} source={x.figure.source} />{x.after}</> : x.text);
  return (
    <div id="qbo-bank-choice" data-testid="qbo-bank-choice" style={{ marginTop: 14, ...(onPick ? {} : { borderTop: "1px solid " + T.hair, paddingTop: 14 }) }}>
      <div style={{ fontSize: 15, fontWeight: 700, color: T.ink }}>How does card money reach your bank?</div>
      <div style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5, marginTop: 2 }}>Stripe takes its fee, then pays out several gifts at once. Choose how that should look in QuickBooks.</div>
      <div role="radiogroup" aria-label="How does card money reach your bank?" style={{ display: "grid", gap: 8, marginTop: 8 }}>
        {WAYS.map(([k, name, says]) => (
          <label key={k} data-testid={"qbo-way-" + k} data-on={now === k ? 1 : 0} style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "12px 14px", borderRadius: 10, cursor: can ? "pointer" : "default",
            background: now === k ? T.bg : T.white, border: "1px solid " + T.bg3, borderLeft: now === k ? "3px solid " + T.gold : "1px solid " + T.bg3 }}>
            <input type="radio" name={onPick ? "qbo-way-map" : "qbo-way"} checked={now === k} disabled={!can || busy} onChange={() => pick(k)} style={{ accentColor: T.ink, width: 16, height: 16, margin: "2px 0 0", flex: "none" }} />
            <span style={{ minWidth: 0 }}>
              <span style={{ fontSize: 13.5, fontWeight: 700, color: T.ink }}>{name}</span>{k === "deposit" && <span style={{ fontSize: 12.5, color: T.brassText }}> Recommended</span>}
              <span style={{ display: "block", fontSize: 12.5, color: T.ink3, lineHeight: 1.5, marginTop: 2 }}>{says}</span></span>
          </label>))}
      </div>
      {p && <div data-testid="qbo-last-payout" style={{ marginTop: 16 }}>
        <div style={{ fontSize: 13.5, fontWeight: 700, color: T.ink }}>Your last payout, both ways</div>
        <table style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed", fontSize: 13.5, color: T.ink, marginTop: 8 }}>
          <thead><tr style={{ fontSize: 12.5, color: T.ink3 }}><th aria-label="What" style={{ width: "24%" }} /><th style={{ ...cell, borderTop: "none" }}>One deposit</th><th style={{ ...cell, borderTop: "none" }}>Sales receipts</th></tr></thead>
          <tbody>
            {p.rows.map(r => <tr key={r.label}><th scope="row" style={cell}>{r.label}</th><td style={cell}>{at(r.deposit)}</td><td style={cell}>{at(r.receipts)}</td></tr>)}
            {[["QuickBooks says", p.says.deposit, p.says.receipts], ["Your bank says", p.bank, p.bank]].map(([n, a, b]) => <tr key={n}>{[n, a, b].map((x, i) => (i ? <td key={i} style={{ ...cell, fontWeight: 700 }}>{x}</td> : <th key={i} scope="row" style={{ ...cell, fontWeight: 700 }}>{x}</th>))}</tr>)}
          </tbody></table>
      </div>}
      {now === "deposit" && <div style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5, marginTop: 10 }}>Checks and cash go when you record their deposit in Finance.</div>}
      {onSave && can && <button type="button" data-testid="qbo-way-save" disabled={busy} style={{ ...btn(true), marginTop: 12 }} onClick={() => onSave(mine)}>{busy ? "Saving…" : "Save"}</button>}
    </div>);
}
