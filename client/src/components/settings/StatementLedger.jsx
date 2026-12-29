// settings/StatementLedger.jsx · HONEST-16 item 4. EVERY STATEMENT OF THE YEAR, AS ONE SUM.
//
// The screen showed four right counts (who gets one now, what each run made, what stands, a file's rows) and never said
// how one becomes another. These lines do, from server/receipts/statementLedger.js: each is signed as it adds up, and the
// people behind it are one press away.
import { useState } from "react";
import { T } from "../shared";
import { donorHref } from "../../lib/appUrls";
import { RecordLink } from "../RecordLink";

const num = n => Number(n || 0).toLocaleString("en-US");
const signed = n => (n < 0 ? `-${num(-n)}` : `+${num(n)}`);
const row = { display: "flex", justifyContent: "space-between", gap: 12, padding: "6px 0", borderBottom: "1px solid " + T.hair, fontSize: 12.5 };
const n = { fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };
const link = { font: "inherit", fontSize: 12.5, background: "none", border: "none", padding: 0, color: T.greenText, fontWeight: 700, textDecoration: "underline", cursor: "pointer" };
const small = { fontSize: 12.5, color: T.ink2, lineHeight: 1.55 };

export function StatementLedger({ ledger: L }) {
  const [open, setOpen] = useState({});
  if (!L || (!L.today && !L.ever)) return null;
  // `named` is how many of a line its rows are for: all of it, unless the line says otherwise (FIX-202: the withdrawn ones that had gone out).
  const line = l => { const rows = l.rows || [], named = l.named ?? Math.abs(l.n); return (
    <div key={l.key}>
      <div data-testid={`ledger-${l.key}`} style={row}>
        <span style={{ minWidth: 0 }}>{num(Math.abs(l.n))} {l.sentence}{rows.length > 0 && <> <button type="button" data-testid={`ledger-open-${l.key}`} aria-expanded={!!open[l.key]} onClick={() => setOpen(o => ({ ...o, [l.key]: !o[l.key] }))} style={link}>{open[l.key] ? "Hide them" : "Show them"}</button></>}</span>
        <span style={n}>{signed(l.n)}</span>
      </div>
      {open[l.key] && <div data-testid={`ledger-rows-${l.key}`} style={{ background: T.bg, padding: "6px 12px", maxHeight: 220, overflowY: "auto", ...small }}>
        {rows.map((r, i) => <div key={i}>{r.donorId ? <RecordLink to={donorHref(r.donorId)} style={{ color: T.greenText, fontWeight: 700, textDecoration: "underline" }}>{r.name}</RecordLink> : r.name}</div>)}{named > rows.length && <div>and {num(named - rows.length)} more.</div>}</div>}
    </div>); };
  return (
    <div data-testid="statement-ledger">
      <h4 style={{ margin: "0 0 6px", fontSize: 13.5, fontWeight: 700, color: T.ink }}>{`Every ${L.year} statement, accounted for`}</h4>
      <div style={{ borderTop: "1px solid " + T.bg3 }}>
        <div data-testid="ledger-today" style={row}><span>{L.sentence}</span><span style={n}>{num(L.today)}</span></div>
        {L.lines.map(line)}
        <div data-testid="ledger-standing" style={{ ...row, fontWeight: 700 }}><span>Issued and standing today</span><span style={n}>{num(L.standing)}</span></div>
        {L.made.filter(l => l.key !== "standing").map(line)}
        <div data-testid="ledger-ever" style={{ ...row, fontWeight: 700 }}><span>{`Every ${L.year} statement ever made`}</span><span style={n}>{num(L.ever)}</span></div>
      </div>
      {L.runSentence && <div data-testid="ledger-runs" style={{ ...small, marginTop: 8 }}>{L.runSentence}</div>}
      {L.files.map(f => <div key={f.key} data-testid={`ledger-file-${f.key}`} style={{ ...small, marginTop: 4 }}><strong style={{ color: T.ink }}>{num(f.n)}</strong> {f.sentence}</div>)}
    </div>
  );
}
