// settings/StatementList.jsx · FIX-70 item 1. A RUN'S STATEMENTS, A PAGE AT A TIME.
//
// The review used to carry every statement in one answer (24 MB for 30,000 donors). It carries the count and the total;
// this reads one page of the list, finds a person by name, and opens their paper. `list`: "all", "paper" (no email can
// reach them), "waiting" (a gift's day hasn't come) or "corrects" (the donor still has the one before it, FIX-202).
import { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { useLiveRead } from "../../lib/liveRead";
import { downloadFile } from "../../lib/downloadFile";
import { T } from "../shared";

const SIZE = { all: 10, paper: 25, waiting: 25, corrects: 25 };
const num = n => Number(n || 0).toLocaleString("en-US");
const usd = c => (c < 0 ? "-$" : "$") + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const line = { display: "flex", justifyContent: "space-between", gap: 12, padding: "6px 0", borderBottom: "1px solid " + T.hair, fontSize: 12.5 };
const link = { font: "inherit", background: "none", border: "none", padding: 0, color: T.greenText, fontWeight: 700, textDecoration: "underline", cursor: "pointer", textAlign: "left" };
const step = off => ({ font: "inherit", fontSize: 12.5, fontWeight: 700, background: T.white, color: T.ink, border: "1px solid " + T.bg3, borderRadius: 8, padding: "5px 12px", cursor: off ? "not-allowed" : "pointer", opacity: off ? 0.5 : 1 });

export function StatementList({ run, list = "all", testid, find = false }) {
  const size = SIZE[list];
  const [typed, setTyped] = useState(""), [at, setAt] = useState({ q: "", page: 1 });
  useEffect(() => { const t = setTimeout(() => setAt(a => (a.q === typed.trim() ? a : { q: typed.trim(), page: 1 })), 250); return () => clearTimeout(t); }, [typed]);
  const { data: v, error, reload } = useLiveRead("settings.year-end-list", ["gift", "person", "org"],
    () => apiFetch(`/receipts/year-end/runs/${run.id}/statements?list=${list}&page=${at.page}&size=${size}${at.q ? `&q=${encodeURIComponent(at.q)}` : ""}`), [run.id, list, at.page, at.q]);
  const last = v ? Math.max(1, Math.ceil(v.total / size)) : 1;
  return (
    <div>
      {find && <input data-testid={`${testid}-find`} aria-label="Find someone's statement" value={typed} onChange={e => setTyped(e.target.value)} placeholder="Find someone by name"
        style={{ font: "inherit", fontSize: 13, color: T.ink, background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "7px 10px", boxSizing: "border-box", width: "100%", maxWidth: 340, marginBottom: 8 }} />}
      <div data-testid={testid} style={{ borderTop: "1px solid " + T.bg3 }}>
        {!v && !error && <div style={{ ...line, color: T.ink2 }}>Loading…</div>}
        {error && <div role="alert" style={line}><span>This page of the list did not load.</span><button type="button" onClick={reload} style={link}>Try again</button></div>}
        {v && !v.rows.length && <div style={{ ...line, color: T.ink2 }}>{at.q ? `No statement in this run for "${at.q}".` : "Nobody is on this list."}</div>}
        {v && v.rows.map(r => (
          <div key={r.receiptId} data-testid={`${testid}-row`} style={line}>
            <span style={{ minWidth: 0 }}><button type="button" onClick={() => downloadFile(`/receipts/${r.receiptId}/pdf`, `${run.year} statement for ${r.name}.pdf`, { open: true })} style={link}>{r.name}</button>{list !== "all" && list !== "corrects" && r.why && <span style={{ color: T.ink2 }}> · {r.why}</span>}</span>
            <span style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{usd(r.cents)}{list === "all" && r.deductibleCents !== r.cents && <span style={{ color: T.ink2 }}> · {usd(r.deductibleCents)} deductible</span>}</span>
          </div>))}
      </div>
      {v && v.total > size && <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", paddingTop: 8, fontSize: 12.5, color: T.ink2 }}>
        <span data-testid={`${testid}-count`}>{num((at.page - 1) * size + 1)} to {num(Math.min(v.total, at.page * size))} of {num(v.total)}</span>
        <button type="button" data-testid={`${testid}-back`} disabled={at.page <= 1} title={at.page <= 1 ? "This is the first page." : undefined} onClick={() => setAt(a => ({ ...a, page: a.page - 1 }))} style={step(at.page <= 1)}>Back</button>
        <button type="button" data-testid={`${testid}-next`} disabled={at.page >= last} title={at.page >= last ? "This is the last page." : undefined} onClick={() => setAt(a => ({ ...a, page: a.page + 1 }))} style={step(at.page >= last)}>Next</button>
      </div>}
    </div>
  );
}
