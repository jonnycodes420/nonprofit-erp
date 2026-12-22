// client/src/components/finance/BooksMorning.jsx · BOOKS-1 item 2. QUICKBOOKS THIS MORNING.
//
// What Steward and QuickBooks agree on and what they don't, from the latest check (GET /qbo/morning,
// server/finance/booksMorning.js). Three figures, each opening its rows; under them, the rows that don't line up, each
// with its step. A gift only in QuickBooks is recorded for a person somebody picks. Gifts only in Steward go through the
// ordinary Sync, after its preview. When there is no check to show, the card says why and never reads as "all good".
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../../api";
import { T, Card } from "../shared";
import { Figure } from "../Figure";
import { DonorLink } from "../RecordLink";
import { useLiveRead } from "../../lib/liveRead";
import { errorMessage } from "../../lib/domainError";
import { displayDateShort } from "../../../../shared/displayDate";
import { countLabel } from "../../../../shared/countWords.js";
import SyncPreview from "../qbo/SyncPreview";

const btn = primary => ({ background: primary ? T.green : T.white, color: primary ? T.onFill : T.ink, border: "1px solid " + (primary ? T.greenLine : T.ink),
  borderRadius: 8, padding: "6px 12px", fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" });
const small = { fontSize: 12.5, color: T.ink3, lineHeight: 1.5 };
const said = e => errorMessage(e, "That didn't go through. Try again in a minute.");
const FIRST = 5;

// Who gave it: search, pick, recorded. The amount and day are QuickBooks' own, shown on the row.
function RecordGift({ row, onDone }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const t = useRef(null);
  useEffect(() => {
    if (!open) return;
    clearTimeout(t.current);
    if (!q.trim()) { setHits([]); return; }
    t.current = setTimeout(() => apiFetch(`/donors?search=${encodeURIComponent(q.trim())}&limit=6`)
      .then(x => setHits(((x && (x.donors || x.rows)) || (Array.isArray(x) ? x : [])).slice(0, 6))).catch(() => setHits([])), 220);
    return () => clearTimeout(t.current);
  }, [q, open]);
  const record = d => {
    setBusy(true); setErr("");
    apiFetch("/qbo/morning/record", { method: "POST", body: JSON.stringify({ rowId: row.id, donorId: d.id }) })
      .then(x => onDone(x.sentence)).catch(e => { setBusy(false); setErr(said(e)); });
  };
  if (!open) return <button type="button" data-testid="books-record" style={btn(false)} onClick={() => { setOpen(true); setQ(row.customer || ""); }}>Record this gift</button>;
  return (
    <div style={{ flex: "1 1 100%", display: "flex", flexDirection: "column", gap: 4, maxWidth: 320 }}>
      <input autoFocus data-testid="books-record-search" value={q} onChange={e => setQ(e.target.value)} disabled={busy} placeholder="Who gave it? Type a name" aria-label="Who gave it"
        style={{ fontSize: 13, padding: "7px 9px", border: "1px solid " + T.bg3, borderRadius: 7, fontFamily: "inherit", color: T.ink }} />
      {hits.map(d => <button key={d.id} type="button" data-testid="books-record-pick" disabled={busy} onClick={() => record(d)}
        style={{ ...btn(false), textAlign: "left", border: "1px solid " + T.bg3 }}>{d.name}</button>)}
      {q.trim() && !hits.length && <span style={small}>Nobody by that name yet. Add them on Donors, then record this.</span>}
      <button type="button" style={{ ...btn(false), border: "none", color: T.ink3, textAlign: "left", padding: "4px 0" }} onClick={() => { setOpen(false); setErr(""); }}>Cancel</button>
      {err && <span role="alert" data-testid="books-record-err" style={{ fontSize: 12.5, color: T.brassText, lineHeight: 1.5 }}>{err}</span>}
    </div>);
}

function Row({ r, onNavigate, children }) {
  return (
    <div data-testid="books-row" data-cents={r.cents} style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-start", padding: "9px 0", borderTop: "1px solid " + T.bg3 }}>
      <div style={{ flex: "1 1 260px", minWidth: 0 }}>
        <div style={{ fontSize: 13.5, color: T.ink, overflowWrap: "anywhere" }}>
          {r.donorId ? <DonorLink id={r.donorId} onOpen={onNavigate ? () => onNavigate("donors", { selectDonorId: r.donorId }) : undefined} style={{ color: T.ink, fontWeight: 700 }}>{r.name}</DonorLink> : <strong>{r.name}</strong>}
          {" "}<strong>{r.words}</strong> <span style={{ color: T.ink3 }}>{r.day ? displayDateShort(r.day) : ""}{r.entry ? ` · ${r.entry}` : ""}</span>
          {r.link && <> <a href={r.link} target="_blank" rel="noopener noreferrer" style={{ color: T.ink, fontSize: 12.5, fontWeight: 700 }}>Open in QuickBooks</a></>}
        </div>
        <div style={small}>{r.reason}</div>
      </div>
      {children}
    </div>);
}

function Differences({ title, rows, testid, action, children }) {
  const [all, setAll] = useState(false);
  if (!rows.length) return null;
  return (
    <div data-testid={testid} style={{ marginTop: 16 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap", marginBottom: 4 }}>
        <div style={{ fontSize: 13.5, fontWeight: 700, color: T.ink, flex: "1 1 auto" }}>{title}</div>{action}</div>
      {(all ? rows : rows.slice(0, FIRST)).map(children)}
      {rows.length > FIRST && <button type="button" style={{ ...btn(false), border: "none", padding: "6px 0" }} onClick={() => setAll(a => !a)}>{all ? "Show fewer" : `Show all ${rows.length}`}</button>}
    </div>);
}

export default function BooksMorning({ onNavigate }) {
  const { data: d, error, reload } = useLiveRead("finance.books-morning", ["gift", "person"], () => apiFetch("/qbo/morning"));
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [sending, setSending] = useState(false);
  if (error && !d && error.status === 403) return null;   // a viewer sees no connection
  if (error && !d) return <Card data-testid="books-morning" style={{ padding: "14px 16px" }}><div style={{ ...small, color: T.brassText }}>The QuickBooks check couldn't be read just now. Reload the page to try again.</div></Card>;
  if (!d || d.state === "none") return null;
  const admin = !!(d.can && d.can.send), write = !!(d.can && d.can.record);
  const act = async (key, fn) => { setBusy(key); setMsg(""); try { const r = await fn(); if (r && r.sentence) setMsg(r.sentence); } catch (e) { setMsg(said(e)); } setBusy(""); reload(); };
  const run = () => act("run", () => apiFetch("/qbo/morning/run", { method: "POST", body: "{}" }));
  const auto = () => act("auto", () => apiFetch("/qbo/morning/auto", { method: "PUT", body: JSON.stringify({ on: !d.auto }) }));
  const reconnect = () => act("fix", async () => { const r = await apiFetch("/oauth/intuit/start", { method: "POST", body: "{}" }); window.location.href = r.url; });
  const fix = !admin ? null : d.fix === "reconnect" ? <button type="button" data-testid="books-reconnect" style={btn(true)} disabled={busy} onClick={reconnect}>{busy === "fix" ? "Opening…" : "Reconnect"}</button>
    : d.fix === "map" ? <button type="button" data-testid="books-map" style={btn(true)} onClick={() => onNavigate && onNavigate("settings", { section: "connections", focus: "quickbooks" })}>Map your funds</button> : null;
  const canRun = admin && ["ok", "waiting", "failed"].includes(d.state) && d.fix !== "reconnect";
  return (
    <Card data-testid="books-morning" data-state={d.state} style={{ padding: "16px 18px" }}>
      <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
        <strong style={{ fontSize: 15, color: T.ink, flex: "1 1 auto" }}>{d.title}</strong>
        {canRun && <button type="button" data-testid="books-run" style={btn(false)} disabled={busy} onClick={run}>{busy === "run" ? "Checking…" : "Check now"}</button>}
      </div>
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginTop: 4 }}>
        <span data-testid="books-sentence" style={{ fontSize: 13.5, color: ["failed", "disconnected", "needs_accounts"].includes(d.state) ? T.brassText : T.ink, lineHeight: 1.5, flex: "1 1 260px" }}>{d.sentence}</span>{fix}
      </div>
      {msg && <div role="status" data-testid="books-msg" style={{ fontSize: 13, color: T.ink, lineHeight: 1.5, marginTop: 6 }}>{msg}</div>}
      {d.state === "ok" && <>
        <div style={{ display: "flex", gap: 18, flexWrap: "wrap", marginTop: 14 }}>
          {["agree", "qbo_only", "steward_only"].map(k => { const f = d.figures[k]; return (
            <div key={k} data-testid={`books-${k}`} style={{ flex: "1 1 200px", minWidth: 180 }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: T.ink3 }}>{f.label}</div>
              <div style={{ fontSize: 20, fontWeight: 800, color: T.ink }}>
                <Figure variant="inline" kind="money" value={f.value} figureKey={`books-${k}`} label={f.label} definition={f.definition} source={f.source} /></div>
              <div style={small}>{countLabel(f.count, "row")}. {f.definition}</div>
            </div>); })}
        </div>
        <Differences title="In QuickBooks, not in Steward" testid="books-list-qbo" rows={d.qboOnly}>
          {r => <Row key={r.id} r={r} onNavigate={onNavigate}>{write && r.recordable && <RecordGift row={r} onDone={s => { setMsg(s); reload(); }} />}</Row>}
        </Differences>
        <Differences title="In Steward, not in QuickBooks" testid="books-list-steward" rows={d.stewardOnly}
          action={admin && d.sendIds.length > 0 && <button type="button" data-testid="books-send" style={btn(true)} onClick={() => setSending(true)}>Send {countLabel(d.sendIds.length, ...(d.sendIds.some(id => /^refund:/.test(id)) ? ["entry", "entries"] : ["gift"]))} to QuickBooks</button>}>
          {r => <Row key={r.id} r={r} onNavigate={onNavigate} />}
        </Differences>
        <div data-testid="books-checked" style={{ ...small, marginTop: 14, color: d.late ? T.brassText : T.ink3 }}>{d.late ? "This morning's check hasn't run yet. " : ""}{d.checked} {d.cantSee} {d.leftOut}</div>
      </>}
      {d.state !== "disconnected" && d.state !== "demo" && <div style={{ ...small, marginTop: 6 }}>
        {d.auto ? "Runs each morning at 5. It only reads QuickBooks." : "The morning check is off."}
        {admin && <> <button type="button" data-testid="books-auto" disabled={busy} onClick={auto}
          style={{ background: "none", border: 0, padding: 0, font: "inherit", color: T.ink, fontWeight: 700, textDecoration: "underline", textUnderlineOffset: 3, cursor: "pointer" }}>{d.auto ? "Turn it off" : "Turn it on"}</button></>}
      </div>}
      {sending && <SyncPreview ask={{ giftIds: d.sendIds }} onClose={() => setSending(false)} onDone={s => { setSending(false); setMsg(s); reload(); }} />}
    </Card>);
}
