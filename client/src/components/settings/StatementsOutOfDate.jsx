// settings/StatementsOutOfDate.jsx · FIX-202. EVERY STATEMENT THAT IS OUT OF DATE, BY NAME, AND WHY.
//
// The screen said how many, not who or why, and a smaller run hid the rest. This is the whole year's list, whichever run is
// open below: the ones a donor already has first, then the ones still held back. The rows and reasons are the server's
// (server/receipts/statementOutOfDate.js); /ready carries the first of them and the rest come a page at a time.
// Nothing is made again or sent until she presses.
import { useState } from "react";
import { apiFetch } from "../../api";
import { useLiveRead } from "../../lib/liveRead";
import { donorHref } from "../../lib/appUrls";
import { RecordLink } from "../RecordLink";
import { T } from "../shared";

const SIZE = 25;
const num = n => Number(n || 0).toLocaleString("en-US");
const usd = c => (c < 0 ? "-$" : "$") + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const small = { fontSize: 12.5, color: T.ink2, lineHeight: 1.55 };
const head = { fontSize: 13, fontWeight: 700, color: T.ink, margin: "12px 0 0" };
const step = off => ({ font: "inherit", fontSize: 12.5, fontWeight: 700, background: T.white, color: T.ink, border: "1px solid " + T.bg3, borderRadius: 8, padding: "5px 12px", cursor: off ? "not-allowed" : "pointer", opacity: off ? 0.5 : 1 });
export const nameLink = { color: T.greenText, fontWeight: 700, textDecoration: "underline" };

function Row({ r }) {
  return (
    <div data-testid="out-of-date-row" style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "2px 20px", padding: "9px 0", borderBottom: "1px solid " + T.bg3, fontSize: 13, lineHeight: 1.5 }}>
      <div style={{ flex: "1 1 260px", minWidth: 0, color: T.ink }}>
        <RecordLink to={donorHref(r.donorId)} data-testid="out-of-date-name" style={nameLink}>{r.name}</RecordLink>
        <div data-testid="out-of-date-why">{r.why.join(" ")}</div>
        {r.had && <div style={{ color: T.ink2 }}>{r.had === "emailed" ? "Emailed" : "Marked as mailed"} {r.hadOn}</div>}
      </div>
      <div className="ood-money" style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", color: T.ink }}>
        <div>says {usd(r.saysCents)}</div>{r.nowCents !== null && <div>now {usd(r.nowCents)}</div>}
      </div>
    </div>
  );
}

// `ready` is /receipts/year-end/ready's answer; `cant` and `why` are the Make button's own.
export function StatementsOutOfDate({ ready, onMake, cant, why, busy }) {
  const [page, setPage] = useState(1);
  const total = ready.outOfDateTotal || 0, last = Math.max(1, Math.ceil(total / SIZE)), at = Math.min(page, last);
  const { data, error, reload } = useLiveRead("settings.year-end-out-of-date", ["gift", "person", "org"],
    () => (at === 1 ? Promise.resolve(null) : apiFetch(`/receipts/year-end/out-of-date?year=${ready.year}&page=${at}&size=${SIZE}`)), [ready.year, at]);
  if (!total) return null;
  const rows = at === 1 ? ready.outOfDate.slice(0, SIZE) : (data && data.rows) || null;
  const had = (rows || []).filter(r => r.had), held = (rows || []).filter(r => !r.had);
  const again = ready.again + ready.other, run = again + ready.left;
  const makes = [again && `Makes the ${num(again)} again`, ready.left && `${again ? "withdraws" : "Withdraws"} the ${num(ready.left)} with nothing left to state`].filter(Boolean).join(" and ");
  return (
    <div data-testid="out-of-date" style={{ background: T.bg, borderLeft: "3px solid " + T.gold, borderRadius: 10, padding: "14px 18px" }}>
      <style>{"@media (min-width:641px){.ood-money{text-align:right}}@media (max-width:640px){.ood-money{flex:1 1 100%}}"}</style>
      <h4 data-testid="out-of-date-head" style={{ margin: 0, fontSize: 14, fontWeight: 700, color: T.ink }}>{num(total)} {total === 1 ? "statement is" : "statements are"} out of date</h4>
      <div style={{ ...small, marginTop: 4 }}>Gifts changed after {total === 1 ? "this was" : "these were"} made. Nothing is made again or sent until you press.</div>
      {error && <div role="alert" style={{ ...small, marginTop: 10 }}>This page of the list did not load. <button type="button" onClick={reload} style={step(false)}>Try again</button></div>}
      {!rows && !error && <div style={{ ...small, marginTop: 10 }}>Loading…</div>}
      {had.length > 0 && <div data-testid="out-of-date-had"><h5 style={head}>Already with the donor</h5>{had.map(r => <Row key={r.receiptId} r={r} />)}</div>}
      {held.length > 0 && <div data-testid="out-of-date-held"><h5 style={head}>Not sent yet, and held back</h5>{held.map(r => <Row key={r.receiptId} r={r} />)}</div>}
      {total > SIZE && <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", paddingTop: 10, ...small }}>
        <span data-testid="out-of-date-count">{num((at - 1) * SIZE + 1)} to {num(Math.min(total, at * SIZE))} of {num(total)}</span>
        <button type="button" disabled={at <= 1} title={at <= 1 ? "This is the first page." : undefined} onClick={() => setPage(at - 1)} style={step(at <= 1)}>Back</button>
        <button type="button" data-testid="out-of-date-next" disabled={at >= last} title={at >= last ? "This is the last page." : undefined} onClick={() => setPage(at + 1)} style={step(at >= last)}>Next</button>
      </div>}
      {run > 0 && <>
        <button type="button" data-testid="out-of-date-make" disabled={cant} title={why} onClick={onMake} style={{ font: "inherit", fontSize: 12.5, fontWeight: 700, borderRadius: 8, padding: "9px 16px", marginTop: 14, cursor: cant ? "not-allowed" : "pointer", opacity: cant ? 0.6 : 1, background: T.green, color: T.onFill, border: "1px solid " + T.greenLine }}>{busy ? "Starting…" : "Make the statements again"}</button>
        <div data-testid="out-of-date-says" style={{ ...small, marginTop: 8 }}>{makes}, for everyone, whatever is picked in the boxes below.{ready.built > 0 ? ` The ${num(ready.built)} that ${ready.built === 1 ? "is right stays as it is" : "are right stay as they are"}. One that hasn't gone out picks up a new name or address.` : ""} A new one says which statement it replaces, if that one went out. It sends nothing: email or print them after.</div>
      </>}
    </div>
  );
}
