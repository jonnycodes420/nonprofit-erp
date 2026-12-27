// ONBOARD-1 · /imports/:importId/verify — the customer checks a staged import
// before it goes live. File against Steward, to the cent: people, gifts,
// dollars, dollars per year, each fund, and ten donors picked at random from
// the file. Every gap is the rows that make it up. Then one of two buttons:
// "These match, make it live" (recorded with who and when) or "Something's
// off" (a note to Jonathan). Until then the rows are in no count and no list.
import { T } from "../theme/tokens";
import { useState, useEffect, lazy, Suspense } from "react";
import { useParams } from "react-router-dom";
import { apiFetch } from "../api";
import { Figure } from "../components/Figure";
import { RowChecksCounted } from "../components/import/RowChecks";   // IMPORT-11

const C = { ink: T.ink, inkFill: T.inkFill, white: T.white, onFill: T.onFill, onBrass: T.onBrass, cream: T.bg, emerald: T.greenDk, greenText: T.greenText, greenLine: T.greenLine, brass: T.gold, brassText: T.brassText, muted: T.ink3, line: T.bg3 };
const SERIF = "var(--font-serif)";
const money = c => (c == null ? "—" : (c < 0 ? "-" : "") + "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const num = n => (n == null ? "—" : Number(n).toLocaleString("en-US"));
const mark = ok => <span aria-label={ok ? "matches" : "differs"} style={{ color: ok ? C.greenText : C.brassText, fontWeight: 700 }}>{ok ? "✓" : "≠"}</span>;

function Table({ head, rows, testid }) {
  return (
    <div style={{ overflowX: "auto" }}>
      <table data-testid={testid} style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
        <thead><tr>{head.map((h, i) => <th key={i} style={{ textAlign: i ? "right" : "left", padding: "6px 8px", borderBottom: `1px solid ${C.line}`, fontWeight: 600, color: C.muted, fontSize: 12.5 }}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} style={{ textAlign: j ? "right" : "left", padding: "7px 8px", borderBottom: `1px solid ${C.line}` }}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

// FIX-65: the money as ONE table, Your file · In Steward · ✓ (server/onboard/checkTable.js). Each figure opens exactly the
// rows it is the sum of; a refund sits on the row of the gift it took back; each column's total is the sum of the column.
function MoneyTable({ t, importId }) {
  const src = (row, side) => ({ key: "import-check", params: { import: importId, row, side } });
  const fig = (cents, label, source) => <Figure variant="inline" kind="money" cents value={cents / 100} label={label} source={source} why={false} />;
  const td = (j, x = {}) => ({ textAlign: j ? "right" : "left", padding: "7px 8px", borderBottom: `1px solid ${C.line}`, verticalAlign: "top", fontVariantNumeric: "tabular-nums", ...x });
  return (
    <div style={{ overflowX: "auto", marginTop: 12 }}>
      <table data-testid="verify-money-table" style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
        <thead><tr>{["", "Your file", "In Steward", "✓"].map((h, i) => <th key={i} style={{ textAlign: i ? "right" : "left", padding: "6px 8px", borderBottom: `1px solid ${C.line}`, fontWeight: 600, color: C.muted, fontSize: 12.5 }}>{h}</th>)}</tr></thead>
        <tbody>
          {t.rows.map(r => (
            <tr key={r.key} data-testid="verify-money-row" data-row={r.key} data-file={r.file} data-held={r.held}>
              <td style={td(0)}><div style={{ fontWeight: 600 }}>{r.label}</div><div style={{ fontSize: 12.5, color: C.muted, lineHeight: 1.45 }}>{r.sentence}</div></td>
              <td style={td(1)}>{r.key === "unexplained" ? money(r.file) : fig(r.file, `${r.label}, your file`, src(r.key, "file"))}</td>
              <td style={td(1)}>{r.key === "unexplained" ? money(r.held) : fig(r.held, `${r.label}, in Steward`, src(r.key, "held"))}</td>
              <td style={td(1)}>{mark(r.matches)}</td>
            </tr>
          ))}
          <tr data-testid="verify-money-total" data-file={t.total.file} data-held={t.total.held}>
            <td style={td(0, { fontWeight: 700, borderBottom: 0 })}>Total</td>
            <td style={td(1, { fontWeight: 700, borderBottom: 0 })}>{money(t.total.file)}</td>
            <td style={td(1, { fontWeight: 700, borderBottom: 0 })}>{money(t.total.held)}</td>
            <td style={td(1, { borderBottom: 0 })}>{mark(t.total.matches)}</td>
          </tr>
        </tbody>
      </table>
      <p style={{ fontSize: 12.5, color: C.muted, margin: "6px 0 0" }}>{t.total.foots
        ? "Each total is its column added up, to the cent. A row marked ≠ is money the file and Steward hold differently, for the reason on the row."
        : "The totals hold money no row of the file accounts for: the Not explained row. Say so below."}</p>
      {!t.rows.length && <p style={{ fontSize: 14, margin: "8px 0 0" }}>There is no money received in this file.</p>}
    </div>
  );
}

// MIGRATE-1: /migrations/:migrationId is the sheet for a whole move, its own chunk; /imports/:importId/verify is one file.
const MigrationSheet = lazy(() => import("./MigrationSheet"));
export default function VerifyPages() {
  const { migrationId } = useParams();
  return migrationId ? <Suspense fallback={null}><MigrationSheet /></Suspense> : <ImportVerify />;
}

function ImportVerify() {
  const { importId } = useParams();
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [showFlag, setShowFlag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);

  const load = () => apiFetch(`/imports/${encodeURIComponent(importId)}/verify`).then(setD).catch(e => setErr(e.message || "Could not open this import."));
  useEffect(() => { load(); }, [importId]);   // eslint-disable-line react-hooks/exhaustive-deps

  async function accept() {
    setBusy(true); setErr(null);
    try { const r = await apiFetch(`/imports/${encodeURIComponent(importId)}/accept`, { method: "POST", body: JSON.stringify({ reason }) }); setDone(r.sentence); if (r.totalsDue) { window.location.href = "/onboard/totals"; return; } await load(); }
    catch (e) { setErr(e.message); }
    setBusy(false);
  }
  async function flag() {
    setBusy(true); setErr(null);
    try { const r = await apiFetch(`/imports/${encodeURIComponent(importId)}/flag`, { method: "POST", body: JSON.stringify({ note }) }); setDone(r.sentence); setShowFlag(false); await load(); }
    catch (e) { setErr(e.message); }
    setBusy(false);
  }

  const card = { background: C.white, borderRadius: 12, padding: 20, marginTop: 14 };
  const shell = children => (
    <div style={{ minHeight: "100vh", background: C.cream, color: C.ink, fontFamily: "var(--font-sans)" }}>
      <div style={{ maxWidth: 920, margin: "0 auto", padding: "24px 16px 64px" }}>
        <a href="/app/settings" style={{ color: C.greenText, fontSize: 13 }}>← Back to Steward</a>
        {children}
      </div>
    </div>
  );
  if (err && !d) return shell(<div style={card}>{err}</div>);
  if (!d) return shell(<div style={card}>Opening…</div>);
  const imp = d.import;
  const m = d.money;
  const rowsOf = { key: "import-gifts", params: { import: m.opens || imp.id } };

  return shell(<>
    <h1 style={{ fontFamily: SERIF, fontWeight: 400, fontSize: 30, margin: "14px 0 4px" }}>Check your file</h1>
    <p style={{ margin: 0, color: C.muted }}>{imp.name}{imp.by ? `, imported by ${imp.by}` : ""}.{" "}
      {imp.state === "staged" ? "These rows are in Steward but hidden from every count and list until you make them live." :
       imp.state === "accepted" ? `Live since ${new Date(imp.acceptedAt).toLocaleString()}, made live by ${imp.acceptedByName}${imp.acceptReason ? ` for the customer, because: ${imp.acceptReason}` : ""}.` :
       imp.state === "undone" ? "This import was undone." : "This import went in live."}</p>

    <div style={card} data-testid="verify-money">
      <div style={{ fontSize: 22, fontFamily: SERIF }} data-testid="verify-money-sentence">{m.sentence}</div>
      <p style={{ fontSize: 12.5, color: C.muted, margin: "6px 0 0" }}>{d.sentences.money}</p>
      {d.rowChecks && <div style={{ marginTop: 8 }}><RowChecksCounted rc={d.rowChecks} testid="verify-row-checks" /></div>}
      {d.table ? <MoneyTable t={d.table} importId={imp.id} /> : m.gaps.length ? <ul style={{ margin: "12px 0 0", paddingLeft: 18 }} data-testid="verify-gaps">{m.gaps.map((g, i) => <li key={i} style={{ marginBottom: 4 }}>{g.sentence}</li>)}</ul> : null}
      {(d.alsoInFile || []).length ? <div data-testid="verify-also" style={{ marginTop: 12, fontSize: 14 }}>
        Rows that are not gifts, so not in either total:
        <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>{d.alsoInFile.map((g, i) => <li key={i} data-kind={g.kind} style={{ marginBottom: 4 }}>{g.sentence}</li>)}</ul>
      </div> : null}
      {(m.notMoney || []).length ? <div data-testid="verify-not-money" style={{ marginTop: 12, fontSize: 14 }}>
        Also in your file, and not money received, so in neither total:
        <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>{m.notMoney.map((g, i) => <li key={i} style={{ marginBottom: 4 }}>{g.sentence}</li>)}</ul>
      </div> : null}
      {m.alreadySentence && !d.table && <p data-testid="verify-already" style={{ margin: "12px 0 0", fontSize: 14 }}>{m.alreadySentence}</p>}
      {/* FIX-61: each total opens the gifts behind it. FIX-65: an import whose file rows Steward kept has the one table above instead. */}
      {m.opens !== null && !d.table && <div data-testid="verify-open-rows" style={{ marginTop: 12, fontSize: 14, display: "flex", gap: 20, flexWrap: "wrap" }}>
        {m.matches && <span>Your file: <Figure variant="inline" kind="money" value={m.fileCents / 100} label="Your file" source={rowsOf} why={false} /></span>}
        <span>In Steward: <Figure variant="inline" kind="money" value={m.heldCents / 100} label="In Steward" source={rowsOf} why={false} /></span>
      </div>}
    </div>

    <div style={card}>
      <h2 style={{ fontSize: 16, margin: "0 0 8px" }}>File against Steward</h2>
      <Table testid="verify-lines" head={["", "Your file", "In Steward", ""]}
        rows={[...d.lines.filter(l => !(d.table && l.label === "Dollars")), ...d.byYear].map(l => [<span title={l.sentence}>{l.label}</span>, l.money ? money(l.file) : num(l.file), l.money ? money(l.held) : num(l.held), mark(l.matches)])} />
    </div>

    <div style={card}>
      <h2 style={{ fontSize: 16, margin: "0 0 8px" }}>Funds</h2>
      {d.funds ? <Table testid="verify-funds" head={["Fund", "Your file", "In Steward", ""]}
        rows={d.funds.map(f => [f.label, money(f.file), money(f.held), mark(f.matches)])} /> : <p style={{ margin: 0 }}>{d.fundsUnavailable}</p>}
    </div>

    <div style={card}>
      <h2 style={{ fontSize: 16, margin: "0 0 4px" }}>Ten donors, checked by hand</h2>
      <p style={{ fontSize: 12.5, color: C.muted, margin: "0 0 10px" }}>{d.sentences.spot}</p>
      {d.spot.length ? <Table testid="verify-spot" head={["Donor", "File: lifetime · gifts · last", "Steward: lifetime · gifts · last", ""]}
        rows={d.spot.map(s => [s.name || s.key,
          `${money(s.file.cents)} · ${s.file.gifts} · ${s.file.last || "—"}`,
          s.held ? `${money(s.held.cents)} · ${s.held.gifts} · ${s.held.last || "—"}` : "Not found in Steward",
          mark(s.matches)])} /> : <p style={{ margin: 0 }}>{d.spotUnavailable}</p>}
    </div>

    {done ? <div style={{ ...card, borderLeft: `4px solid ${C.brass}` }} data-testid="verify-done">{done}</div> : null}
    {err ? <div role="alert" style={{ ...card, fontWeight: 600 }}>{err}</div> : null}

    {d.canAccept ? (
      <div style={card} data-testid="verify-actions">
        {d.reasonRequired ? (
          <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13, fontWeight: 600, marginBottom: 12 }}>
            You are making this live for the customer. Why? (shown on the record)
            <input data-testid="verify-reason" value={reason} onChange={e => setReason(e.target.value)} style={{ padding: "9px 11px", border: `1px solid ${C.line}`, borderRadius: 8, fontSize: 14, fontFamily: "inherit" }} />
          </label>
        ) : null}
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button data-testid="verify-accept" disabled={busy || (d.reasonRequired && reason.trim().length < 10)} onClick={accept}
            style={{ background: C.emerald, color: C.onFill, border: 0, borderRadius: 8, padding: "11px 16px", fontSize: 15, fontWeight: 600, cursor: "pointer", opacity: busy || (d.reasonRequired && reason.trim().length < 10) ? 0.55 : 1 }}>
            These match, make it live</button>
          <button data-testid="verify-flag-open" onClick={() => setShowFlag(v => !v)}
            style={{ background: "transparent", color: C.ink, border: `1px solid ${C.line}`, borderRadius: 8, padding: "11px 16px", fontSize: 15, cursor: "pointer" }}>
            Something's off</button>
        </div>
        {showFlag ? (
          <div style={{ marginTop: 12 }}>
            <textarea data-testid="verify-flag-note" value={note} onChange={e => setNote(e.target.value)} rows={3} placeholder="What looks wrong? Steward reads this."
              style={{ width: "100%", boxSizing: "border-box", padding: 10, border: `1px solid ${C.line}`, borderRadius: 8, fontFamily: "inherit", fontSize: 14 }} />
            <button data-testid="verify-flag-send" disabled={busy || note.trim().length < 3} onClick={flag}
              style={{ marginTop: 8, background: C.inkFill, color: C.onFill, border: 0, borderRadius: 8, padding: "9px 14px", cursor: "pointer" }}>Send to Steward</button>
          </div>
        ) : null}
        {imp.flagNote ? <p style={{ fontSize: 13, color: C.muted, margin: "12px 0 0" }}>Noted by {imp.flaggedByName}: “{imp.flagNote}”</p> : null}
      </div>
    ) : null}
  </>);
}
