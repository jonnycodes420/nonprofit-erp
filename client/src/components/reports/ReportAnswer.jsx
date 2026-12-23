// client/src/components/reports/ReportAnswer.jsx · REPORTS-8 item 1. EVERY REPORT OPENS ON ITS ANSWER.
//
// An open report reads, top to bottom: ‹ Reports, its name and dates, one sentence with the answer, the
// chart if it has one, the table, and one next step. The sentence, the chart and the step are the server's
// (GET /reports/open, server/reports/reportFile.js): template sentences filled with the report's own figures,
// each a <Figure> that opens its rows. No model writes them. A next step is a real list or a real person with
// a button; when there isn't one, nothing shows.
//
// The head's buttons: Change in builder (only where the report is a builder sentence), Print (the PDF, always
// light) and Download (the .xlsx; the CSV is one click away beside it, unchanged).
import { lazy, Suspense, useContext, useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { useLiveRev } from "../../lib/liveRead";
import { downloadFile } from "../../lib/downloadFile";
import { retryImport } from "../../lib/lazyRetry";
import { T } from "../shared";
import { Figure, FigureContext } from "../Figure";

const MetricBreakdownPanel = lazy(() => retryImport(() => import("../MetricBreakdownPanel")));
const fmtMoney = v => "$" + Math.round(Number(v) || 0).toLocaleString("en-US");
// A money figure with cents shows them, so the sentence reads as the table under it does.
const hasCents = f => f.kind === "money" && Math.round(Number(f.value) * 100) % 100 !== 0;

// The answer for this report at these settings, or null while it comes. Kept with the ask that made it,
// so another report's sentence never shows under this one's name.
export function useReportOpen(id, qs, skip = false) {
  const [got, setGot] = useState({ key: null, out: null });
  const key = `${id}|${qs}`;
  const rev = useLiveRev("reports.open", ["person", "gift", "pledge", "report"]);
  useEffect(() => {
    if (skip || !id) return undefined;
    let dead = false;
    apiFetch(`/reports/open?id=${encodeURIComponent(id)}${qs ? "&" + qs : ""}`)
      .then(out => { if (!dead) setGot({ key, out }); })
      .catch(() => { if (!dead) setGot({ key, out: null }); });
    return () => { dead = true; };
  }, [key, rev, skip]);
  return got.key === key ? got.out : null;
}

const pillBtn = primary => ({ background: primary ? T.greenLine : T.white, color: primary ? T.white : T.ink, border: `1.5px solid ${primary ? T.greenLine : T.bg3}`,
  borderRadius: 10, padding: "7px 16px", fontSize: 13, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap", fontFamily: "var(--font-sans)" });

// ‹ Reports, the name, the dates, and the buttons.
export function ReportHead({ title, open, id, qs, onBack, onBuilder, onCsv, csvBusy, extra, noFiles = false, nameTestid = "report-name" }) {
  const [busy, setBusy] = useState(null);
  const [said, setSaid] = useState(null);
  const filesOff = noFiles || (!!open && open.files === null);   // no table to put in a file: the CSV stays
  const get = async kind => {
    setBusy(kind); setSaid(null);
    await downloadFile(`/reports/file.${kind}?id=${encodeURIComponent(id)}${qs ? "&" + qs : ""}`,
      (open && open.files && open.files[kind]) || `${title || "Report"}.${kind}`, { say: setSaid });
    setBusy(null);
  };
  return <div data-testid="report-head" style={{ marginBottom: 14 }}>
    {onBack && <button type="button" data-testid="reports-back" onClick={onBack} style={{ all: "unset", cursor: "pointer", fontSize: 14, color: T.ink, marginBottom: 6 }}>‹ Reports</button>}
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
      <div style={{ minWidth: 0 }}>
        <h1 data-testid={nameTestid} style={{ fontFamily: "var(--font-serif)", fontWeight: 400, fontSize: 30, margin: 0, color: T.ink }}>{title}</h1>
        <div data-testid="report-dates" style={{ fontSize: 13, color: T.ink3, marginTop: 4, minHeight: 18 }}>{open ? open.periodWords : ""}</div>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        {extra}
        {onBuilder && <button type="button" data-testid="report-to-builder" onClick={onBuilder} style={pillBtn(false)}>Change in builder</button>}
        {!filesOff && <button type="button" data-testid="report-print" onClick={() => get("pdf")} disabled={!!busy} title={busy ? "Waiting for the file being made" : "A PDF of this report, ready to print"} style={pillBtn(false)}>{busy === "pdf" ? "Making the PDF…" : "Print"}</button>}
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          {!filesOff && <button type="button" data-testid="report-download" onClick={() => get("xlsx")} disabled={!!busy} title={busy ? "Waiting for the file being made" : "A spreadsheet of this report, with the rows behind it"} style={pillBtn(true)}>{busy === "xlsx" ? "Making the file…" : "Download"}</button>}
          {onCsv && <button type="button" data-testid="report-csv" onClick={onCsv} disabled={csvBusy} title="The same rows as a CSV file"
            style={{ all: "unset", cursor: "pointer", fontSize: 12.5, color: T.greenText, fontWeight: 600, padding: "0 4px" }}>{csvBusy ? "CSV…" : "CSV"}</button>}
        </span>
      </div>
    </div>
    {said && <div role={said.ok ? "status" : "alert"} data-testid="report-file-said" style={{ fontSize: 12.5, color: T.ink, marginTop: 8, lineHeight: 1.5 }}>
      {said.sentence}{said.ok && said.url && <> <a href={said.url} target="_blank" rel="noopener noreferrer" style={{ color: T.greenText, fontWeight: 700 }}>Open it</a></>}</div>}
  </div>;
}

// The sentence: words, and figures that open their rows.
function Words({ parts, testid }) {
  return <span data-testid={testid}>{(parts || []).map((p, i) => typeof p === "string" ? <span key={i}>{p}</span>
    : <strong key={i}><Figure variant="inline" kind={p.fig.kind} value={p.fig.value} label={p.fig.label} definition={p.fig.definition || undefined}
        source={p.fig.source} figureKey={`answer-${i}`} cents={hasCents(p.fig)} abs={!!p.fig.abs} /></strong>)}</span>;
}

export function AnswerSentence({ open }) {
  if (!open || !open.answer) return null;
  return <p data-testid="report-answer" style={{ fontFamily: "var(--font-serif)", fontSize: 22, lineHeight: 1.4, color: T.ink, margin: "4px 0 18px", maxWidth: 860 }}>
    <Words parts={open.answer} testid="report-answer-words" />
  </p>;
}

// Given each month: this year emerald, last year brass. Each bar opens its gifts.
export function AnswerChart({ open }) {
  const [shown, setShown] = useState(null);
  const { panelZ } = useContext(FigureContext);
  const c = open && open.chart;
  if (!c || !(c.points || []).length) return null;
  const pts = c.points, H = 150, slot = 64, bw = 18, W = Math.max(pts.length * slot, 320);
  const max = Math.max(1, ...pts.flatMap(p => [p.thisYear ? p.thisYear.value : 0, p.lastYear ? p.lastYear.value : 0]));
  const bar = (p, which, x, color) => {
    const f = p[which];
    if (!f) return null;
    const h = Math.max(1, H * f.value / max);
    const label = `${which === "thisYear" ? "This year" : "Last year"}, ${p.label}: ${fmtMoney(f.value)}`;
    return <rect key={which} x={x} y={H - h} width={bw} height={h} rx={2} fill={color} role="button" tabIndex={0} aria-label={`${label}. Opens the gifts.`}
      data-figure-key={`chart-${p.month}-${which}`} data-source-key={f.source && f.source.key} data-value={String(f.value)}
      onClick={() => setShown({ label, f })} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setShown({ label, f }); } }}
      style={{ cursor: "pointer" }}><title>{label}</title></rect>;
  };
  return <div data-testid="report-chart" style={{ margin: "0 0 18px" }}>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 8, flexWrap: "wrap", gap: 8 }}>
      <span style={{ fontSize: 13, fontWeight: 600, color: T.ink }}>{c.label}</span>
      <span style={{ display: "flex", gap: 14, fontSize: 12, color: T.ink3 }}>
        {(c.series || []).map((s, i) => <span key={s} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 10, height: 10, borderRadius: 2, background: i === 0 ? T.greenLine : T.gold500 }} />{s}</span>)}
      </span>
    </div>
    <div style={{ overflowX: "auto" }}>
      <svg viewBox={`0 0 ${W} ${H + 22}`} width="100%" style={{ maxWidth: W, minWidth: Math.min(W, 300), display: "block" }} role="img" aria-label={c.label}>
        <line x1={0} x2={W} y1={H} y2={H} stroke={T.bg3} />
        {pts.map((p, i) => {
          const x = i * slot + slot / 2;
          return <g key={p.month}>
            {bar(p, "thisYear", p.lastYear ? x - bw - 1 : x - bw / 2, T.greenLine)}
            {bar(p, "lastYear", x + 1, T.gold500)}
            <text x={x} y={H + 16} textAnchor="middle" fontSize={11} fill={T.ink3} style={{ fontFamily: "var(--font-sans)" }}>{p.label}</text>
          </g>;
        })}
      </svg>
    </div>
    {shown && <Suspense fallback={null}><MetricBreakdownPanel open onClose={() => setShown(null)} title={shown.label} source={shown.f.source}
      figure={{ value: shown.f.value, kind: "money" }} zIndex={panelZ || undefined} /></Suspense>}
  </div>;
}

// The one next step, or nothing.
export function NextStep({ open, onOpenPerson }) {
  const [shown, setShown] = useState(false);
  const { panelZ } = useContext(FigureContext);
  const n = open && open.next;
  if (!n) return null;
  const a = n.action || {};
  const act = () => { if (a.person) onOpenPerson && onOpenPerson(a.person); else if (a.figure) setShown(true); };
  return <div data-testid="report-next" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, flexWrap: "wrap",
    marginTop: 18, padding: "14px 18px", background: T.bg2 || T.white, border: `1px solid ${T.bg3}`, borderLeft: `3px solid ${T.gold500}`, borderRadius: 12 }}>
    <span style={{ fontSize: 14.5, color: T.ink, lineHeight: 1.5, flex: "1 1 320px" }}><Words parts={n.parts} testid="report-next-words" /></span>
    {(a.person || a.figure) && <button type="button" data-testid="report-next-go" data-person={a.person || undefined}
      data-source-key={a.figure ? a.figure.source.key : undefined} data-source-params={a.figure ? JSON.stringify(a.figure.source.params) : undefined}
      onClick={act} style={pillBtn(true)}>{a.label}</button>}
    {shown && a.figure && <Suspense fallback={null}><MetricBreakdownPanel open onClose={() => setShown(false)} title={a.figure.label} source={a.figure.source}
      figure={{ value: a.figure.value, kind: a.figure.kind }} zIndex={panelZ || undefined}
      onSelectDonor={onOpenPerson ? row => { setShown(false); onOpenPerson(row.donorId); } : undefined} /></Suspense>}
  </div>;
}
