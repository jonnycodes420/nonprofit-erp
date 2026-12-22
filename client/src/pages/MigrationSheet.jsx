// client/src/pages/MigrationSheet.jsx · MIGRATE-1. /migrations/:id, THE VERIFICATION SHEET.
// Her old system beside Steward, the difference, and every difference in named parts. Each number opens its rows. Then
// the person an admin allows types a name and a title and signs; the PDF never changes after that. Nothing is added up
// here: every figure is the server's (server/imports/migrations/model.js).
import { T } from "../theme/tokens";
import { useState, useEffect, lazy, Suspense } from "react";
import { useParams } from "react-router-dom";
import { apiFetch } from "../api";
import { fmtCents } from "../lib/money";
import { errorMessage } from "../lib/domainError";
import { displayOrgDate } from "../lib/orgDay";
import { Figure } from "../components/Figure";
import { signedPdf } from "../components/import/VerificationSheets";
const OldReportsImport = lazy(() => import("../components/OldReportsImport"));

const C = { ink: T.ink, inkFill: T.inkFill, white: T.white, onFill: T.onFill, onBrass: T.onBrass, cream: T.bg, emerald: T.greenDk, greenText: T.greenText, greenLine: T.greenLine, brass: T.gold, brassText: T.brassText, muted: T.ink3, line: T.bg3 };
const SERIF = "var(--font-serif)";
const card = { background: C.white, borderRadius: 12, padding: 20, marginTop: 14 };
const main = { background: C.emerald, color: C.onFill, border: 0, borderRadius: 8, padding: "11px 16px", fontSize: 15, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" };
const quiet = { background: "transparent", color: C.ink, border: `1px solid ${C.line}`, borderRadius: 8, padding: "8px 13px", fontSize: 13.5, cursor: "pointer", fontFamily: "inherit" };
const link = { background: "none", border: 0, padding: 0, color: C.greenText, fontSize: 13.5, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" };
const field = { display: "block", width: "100%", boxSizing: "border-box", marginTop: 5, padding: "10px 11px", border: `1px solid ${C.line}`, borderRadius: 8, fontSize: 15, fontFamily: "inherit" };

// FIX-65: a difference is In Steward minus your file, and says its sign: +$1.00 means Steward holds a dollar more.
const SIGN = v => (v > 0 ? "+" : v < 0 ? "-" : "");   // the hyphen every other amount here uses, and the PDF's
const signedText = (v, kind) => SIGN(v) + (kind === "money" ? fmtCents(Math.abs(v) / 100) : Math.abs(v).toLocaleString("en-US"));
const Num = ({ l, value, source, label, signed = false }) => (value == null ? <span style={{ color: C.muted }}>Not printed</span>
  : <span data-signed={signed ? String(value) : undefined}>{signed ? SIGN(value) : ""}<Figure variant="inline" why={false} cents abs={signed} kind={l.kind === "money" ? "money" : "count"} value={l.kind === "money" ? value / 100 : value} label={label} source={source} /></span>);

function Section({ s, diffSentence }) {
  const td = i => ({ textAlign: i ? "right" : "left", padding: "8px", borderTop: `1px solid ${C.line}`, verticalAlign: "top", fontVariantNumeric: "tabular-nums" }), sub = i => ({ ...td(i), borderTop: 0, padding: i ? "0 8px 6px" : "0 8px 6px 22px", fontSize: 13 });
  return (
    <div style={card} data-testid={`sheet-${s.key}`}>
      <h2 style={{ fontSize: 17, margin: 0 }}>{s.title}</h2>
      <div style={{ fontSize: 13, color: C.muted, margin: "3px 0 10px" }} data-testid={`sheet-${s.key}-from`}>{s.from}{s.span ? `, ${s.span}` : ""}</div>
      {s.key === "totals" && diffSentence && <p data-testid="sheet-diff-sentence" style={{ fontSize: 13, color: C.muted, margin: "0 0 8px" }}>{diffSentence}</p>}
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
          <thead><tr>{["", "Your old system", "Steward", "Difference"].map((h, i) => <th key={i} style={{ textAlign: i ? "right" : "left", padding: "4px 8px", fontSize: 12.5, fontWeight: 600, color: C.muted }}>{h}</th>)}</tr></thead>
          {s.lines.map(l => (
            <tbody key={l.key} data-testid="sheet-line" data-line={l.key}>
              <tr>
                <td style={{ ...td(0), fontWeight: s.key === "totals" ? 700 : 500 }}>{l.label}{l.note && <div style={{ fontSize: 12.5, fontWeight: 400, color: C.muted }}>{l.note}</div>}{l.sign && !l.sign.ok ? <div data-testid="sheet-line-wrong" data-sign="no" style={{ fontSize: 12.5, fontWeight: 400, borderLeft: `3px solid ${C.brass}`, paddingLeft: 8, marginTop: 4, maxWidth: 420 }}><strong>Can't be signed yet.</strong> {l.sign.why} <strong>To fix:</strong> {l.sign.fix}</div>
                  : l.sign ? <div data-testid="sheet-line-sign" data-sign="yes" style={{ fontSize: 12, fontWeight: 400, color: C.muted, marginTop: 2 }}>{l.sign.why}</div> : null}</td>
                <td style={td(1)} data-part="old"><Num l={l} value={l.old} source={l.sources.old} label={`${l.label}, your old system`} /></td>
                <td style={td(1)} data-part="steward"><Num l={l} value={l.steward} source={l.sources.steward} label={`${l.label}, Steward`} /></td>
                <td style={{ ...td(1), fontWeight: 700 }} data-part="diff">{l.diff == null ? "" : l.diff === 0 ? <span style={{ color: C.greenText }}>✓ Same</span> : signedText(l.diff, l.kind)}</td>
              </tr>
              {[...l.reasons.filter(r => r.key !== "changed"), ...(l.unexplained ? [{ key: "unexplained", label: "Not explained", value: l.unexplained }] : []), ...l.reasons.filter(r => r.key === "changed")].map(r => (
                <tr key={r.key} data-testid="sheet-reason" data-reason={r.key}>
                  <td style={{ ...sub(0), fontWeight: r.key === "unexplained" ? 700 : 400, ...(r.key === "changed" ? { fontStyle: "italic" } : {}) }} colSpan={3}>{r.key === "unexplained" && <span aria-hidden="true" style={{ display: "inline-block", width: 8, height: 8, background: C.brass, marginRight: 7 }} />}{r.key === "changed" ? "After the import: " : ""}{r.label}</td>
                  <td style={sub(1)}><Num l={l} value={r.value} source={l.sources.reason[r.key]} label={r.label} signed /></td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      {!s.lines.length && <p style={{ margin: 0, fontSize: 14 }}>Nothing in these files to compare here.</p>}
    </div>
  );
}

export default function MigrationSheet() {
  const { migrationId } = useParams();
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [who, setWho] = useState({ name: "", title: "" });
  const [adding, setAdding] = useState(false);
  const [reopened, setReopened] = useState(false);
  const at = `/migrations/${encodeURIComponent(migrationId)}`;
  const load = () => apiFetch(at).then(setD).catch(e => setErr(errorMessage(e, "Could not open this sheet.")));
  useEffect(() => { load(); }, [migrationId]);   // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (path, method, body) => {
    setBusy(true); setErr("");
    try { await apiFetch(at + path, { method, body: JSON.stringify(body) }); await load(); setBusy(false); return true; }
    catch (e) { const said = errorMessage(e, "That did not save. Try again."); await load(); setErr(said); setBusy(false); return false; }
  };
  const shell = children => (
    <div style={{ minHeight: "100vh", background: C.cream, color: C.ink, fontFamily: "var(--font-sans)" }}>
      {/* the windows this page opens sit outside this block, so the page's type is set on the body */}
      <style>{"body{font-family:var(--font-sans)}"}</style>
      <div style={{ maxWidth: 960, margin: "0 auto", padding: "24px 16px 64px" }}>
        <a href="/app/settings?section=imports" style={{ color: C.greenText, fontSize: 13 }}>← Back to imports</a>
        {children}
      </div>
    </div>
  );
  if (!d) return shell(<div style={card} role={err ? "alert" : undefined}>{err || "Opening…"}</div>);

  const reports = d.reports.map(r => ({ id: r.id, counts: r.counts })), saveReports = list => act("/reports", "PUT", { reports: list });
  const runIds = d.runs.map(r => r.id), signers = d.signers.map(s => s.userId), dirtyReport = d.reports.some(r => !r.unreadable);
  // FIX-77: a signed sheet is frozen: its reports and files don't change from here unless she opens it to change them
  const canEdit = d.canEdit && (!d.frozen || reopened), off = d.signedOff, notSigned = d.notSigned || [];
  return shell(<>
    <h1 style={{ fontFamily: SERIF, fontWeight: 400, fontSize: 30, margin: "14px 0 4px" }}>Verification sheet</h1>
    <p style={{ margin: 0, color: C.muted }}>{d.orgName.replace(/\.$/, "")}. {d.name}.</p>
    <div style={{ ...card, borderLeft: `4px solid ${d.changed || d.state === "differences" || d.state === "importing" ? C.brass : C.emerald}` }}>
      <div data-testid="sheet-state" style={{ fontSize: 13.5, fontWeight: 700 }}>{d.stateWords}</div>
      <div data-testid="sheet-headline" style={{ fontSize: 21, fontFamily: SERIF, marginTop: 4, lineHeight: 1.35 }}>{d.headline}</div>
      {d.frozen && off && <p data-testid="sheet-frozen" style={{ margin: "8px 0 0", fontSize: 14, lineHeight: 1.5 }}>Signed off by {off.name}, {off.title}, on {off.stamp}{off.by && off.by !== off.name ? ` (signed in as ${off.by})` : ""}. The sheet is frozen as signed: if a file or a report on it changes, it says so here.</p>}
      {d.changed && <p data-testid="sheet-changed" style={{ margin: "8px 0 0", fontSize: 14 }}>
        {d.changedSentence} The signed PDF still says what it said. Read the sheet as it is now, and sign off a fresh one below.</p>}
      {d.changedGifts > 0 && <p data-testid="sheet-changed-gifts" style={{ margin: "8px 0 0", fontSize: 14 }}>Gifts edited, added or removed in Steward since it was signed: <Figure variant="inline" why={false} kind="count" value={d.changedGifts} label="Gifts changed since signed" source={d.changedSource} />.</p>}
      {d.sinceImport && <p data-testid="sheet-since-import" style={{ margin: "8px 0 0", fontSize: 14, lineHeight: 1.5 }}>{d.sinceImport.sentence} In all: <Num l={{ kind: "money" }} value={d.sinceImport.cents} source={d.sinceImport.source} label="Changed in Steward since the import" signed />.</p>}
      {d.hint && <div data-testid="sheet-hint" style={{ marginTop: 10, fontSize: 14, lineHeight: 1.5 }}>{d.hint.sentence}</div>}
    </div>

    {d.sections.map(s => <Section key={s.key} s={s} diffSentence={d.diffSentence} />)}

    {d.cantSee.length > 0 && <div style={card} data-testid="sheet-cant-see">
      <h2 style={{ fontSize: 17, margin: "0 0 8px" }}>What this sheet can't see</h2>
      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 14, lineHeight: 1.6 }}>{d.cantSee.map((t, i) => <li key={i}>{t}</li>)}</ul>
    </div>}

    <div style={card} data-testid="sheet-reports">
      <h2 style={{ fontSize: 17, margin: "0 0 4px" }}>Your old system's own reports</h2>
      <p style={{ margin: "0 0 8px", fontSize: 13.5, color: C.muted, lineHeight: 1.5 }}>{dirtyReport ? "A report and an export don't always count the same things. Each tick says what this report counts, so a wrong one shows up as a difference." : `Add a giving summary from ${d.systemLabel}, a giving by fund report and a top donors report. Steward sets their totals beside its own.`}</p>
      {d.reports.map(r => (
        <div key={r.id} data-testid="sheet-report" style={{ borderTop: `1px solid ${C.line}`, padding: "10px 0" }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
            <strong style={{ fontSize: 14 }}>{r.title}</strong>
            {canEdit && <button type="button" style={link} disabled={busy} onClick={() => saveReports(reports.filter(x => x.id !== r.id))}>Take it off the sheet</button>}
          </div>
          <div style={{ fontSize: 13, color: C.muted }}>{r.fileName}, added {displayOrgDate(r.savedOn)}{r.span ? `, for ${r.span}` : ""}</div>
          {r.unreadable ? <div style={{ fontSize: 13.5, marginTop: 4 }}>{r.unreadable}</div>
            : <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(290px,1fr))", gap: "5px 18px", marginTop: 8 }}>{Object.entries(d.countLabels).map(([k, label]) => (
              <label key={k} style={{ display: "flex", gap: 8, alignItems: "baseline", fontSize: 13 }}>
                <input type="checkbox" data-count={k} disabled={busy || !canEdit} checked={r.counts[k]} onChange={e => saveReports(reports.map(x => (x.id === r.id ? { ...x, counts: { ...x.counts, [k]: e.target.checked } } : x)))} />{label}
              </label>))}</div>}
        </div>
      ))}
      {canEdit && <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 10 }}>
        <button type="button" data-testid="sheet-add-report" style={quiet} onClick={() => setAdding(true)}>Add a report from {d.systemLabel}</button>
        {d.otherReports.length > 0 && <select aria-label="Use a report already in Steward" data-testid="sheet-use-report" value="" disabled={busy} style={{ ...quiet, maxWidth: "min(320px, 100%)" }} onChange={e => e.target.value && saveReports([...reports, { id: e.target.value }])}>
          <option value="">Use a report already in Steward</option>{d.otherReports.map(r => <option key={r.id} value={r.id}>{r.title}</option>)}</select>}
      </div>}
    </div>

    <div style={card} data-testid="sheet-files">
      <h2 style={{ fontSize: 17, margin: "0 0 8px" }}>The files in this move</h2>
      {d.runs.map(r => (
        <div key={r.id} style={{ borderTop: `1px solid ${C.line}`, padding: "10px 0", fontSize: 13.5 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
            <span><strong>{r.fileName}</strong>, imported {displayOrgDate(r.on)} by {r.by}. <a href={`/imports/${r.id}/verify`} style={{ color: C.greenText }}>Open its check page</a></span>
            {canEdit && d.runs.length > 1 && <button type="button" style={link} disabled={busy} onClick={() => act("", "PATCH", { importIds: runIds.filter(x => x !== r.id) })}>Take it out</button>}
          </div>
          {r.files.length ? r.files.map(f => <div key={f.sha256 + f.name} style={{ fontSize: 12, color: C.muted, overflowWrap: "anywhere", marginTop: 2 }}>{f.name}: SHA-256 {f.sha256}</div>) : <div style={{ fontSize: 12.5, color: C.muted, marginTop: 2 }}>This file's SHA-256 was not kept.</div>}
        </div>
      ))}
      {d.undone.length > 0 && <p style={{ fontSize: 13, color: C.muted, margin: "8px 0 0" }}>Undone, so not on this sheet: {d.undone.map(u => u.fileName).join(", ")}.</p>}
      {canEdit && d.otherImports.length > 0 && <select aria-label="Add another import to this move" data-testid="sheet-add-import" value="" disabled={busy} style={{ ...quiet, maxWidth: "min(360px, 100%)", marginTop: 8 }} onChange={e => e.target.value && act("", "PATCH", { importIds: [...runIds, e.target.value] })}>
        <option value="">Add another import to this move</option>{d.otherImports.map(r => <option key={r.id} value={r.id}>{r.fileName}, {displayOrgDate(r.on)}</option>)}</select>}
    </div>

    <div style={card} data-testid="sheet-sign">
      <h2 style={{ fontSize: 17, margin: "0 0 8px" }}>{d.signatures.length ? "Signed copies" : "Sign off"}</h2>
      {d.signatures.map(s => <p key={s.id} data-testid="sheet-signature" style={{ margin: "0 0 8px", fontSize: 14 }}>Signed off by {s.name}, {s.title}, on {s.on}. <button type="button" data-testid="sheet-pdf" style={link} onClick={() => signedPdf(d.id, s)}>Download the PDF</button></p>)}
      {d.frozen && off && off.notSigned.length > 0 && <p data-testid="sheet-not-signed-kept" style={{ margin: "0 0 8px", fontSize: 14, lineHeight: 1.5 }}>Not signed: {off.notSigned.map(l => l.label).join(", ")}. The signed copy names {off.notSigned.length === 1 ? "it" : "them"}, with what would fix {off.notSigned.length === 1 ? "it" : "each"}.</p>}
      {d.frozen && d.canEdit && !reopened && <button type="button" data-testid="sheet-reopen" style={quiet} onClick={() => setReopened(true)}>Change its reports or files</button>}
      {d.state === "signed" ? null : d.signBlocked ? <p data-testid="sheet-sign-blocked" style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>{d.signBlocked}</p>
        : !d.canSign ? <p data-testid="sheet-cannot-sign" style={{ margin: 0, fontSize: 14 }}>You can read this sheet. An admin signs it, or names you as someone who can.</p>
        : <form onSubmit={e => { e.preventDefault(); act("/sign", "POST", { ...who, stateKey: d.stateKey }).then(ok => { if (ok) { setWho({ name: "", title: "" }); setReopened(false); } }); }}>
          {notSigned.length > 0 && <p data-testid="sheet-not-signed" style={{ margin: "0 0 10px", fontSize: 14, lineHeight: 1.5, borderLeft: `3px solid ${C.brass}`, paddingLeft: 10 }}>{notSigned.length === 1 ? "1 line can't be signed yet" : `${notSigned.length.toLocaleString("en-US")} lines can't be signed yet`}: {notSigned.slice(0, 3).map(l => l.label).join(", ")}{notSigned.length > 3 ? `, and ${notSigned.length - 3} more` : ""}. Each says why above, and what fixes it. Sign off now and the signed copy names them as not signed, or fix them first.</p>}
          <p style={{ margin: "0 0 10px", fontSize: 14, lineHeight: 1.5 }}>{d.unexplained ? "Some of this is not explained, and the signed copy will say so. " : ""}Typing your name and title and pressing Sign off says you have read this sheet. Steward keeps a PDF of it exactly as it reads now, with who signed and when.</p>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <label style={{ flex: "1 1 220px", fontSize: 13, fontWeight: 600 }}>Your name<input data-testid="sign-name" value={who.name} maxLength={120} autoComplete="name" onChange={e => setWho(w => ({ ...w, name: e.target.value }))} style={field} /></label>
            <label style={{ flex: "1 1 220px", fontSize: 13, fontWeight: 600 }}>Your title<input data-testid="sign-title" value={who.title} maxLength={120} autoComplete="organization-title" onChange={e => setWho(w => ({ ...w, title: e.target.value }))} style={field} /></label>
          </div>
          <button type="submit" data-testid="sign-submit" title={who.name.trim() && who.title.trim() ? undefined : "Type your name and your title first"} disabled={busy || !who.name.trim() || !who.title.trim()} style={{ ...main, marginTop: 12, opacity: busy || !who.name.trim() || !who.title.trim() ? 0.55 : 1 }}>{d.changed ? "Sign off a fresh sheet" : "Sign off"}</button>
        </form>}
      {d.canName && d.people.length > 0 && <div data-testid="sheet-signers" style={{ borderTop: `1px solid ${C.line}`, marginTop: 14, paddingTop: 12 }}>
        <div style={{ fontSize: 13.5, fontWeight: 600, marginBottom: 6 }}>Who else can sign</div>
        {d.people.map(p => <label key={p.userId} style={{ display: "flex", gap: 8, alignItems: "baseline", fontSize: 13.5, marginBottom: 4 }}>
          <input type="checkbox" disabled={busy} data-signer={p.userId} checked={signers.includes(p.userId)} onChange={e => act("/signers", "PUT", { userIds: e.target.checked ? [...signers, p.userId] : signers.filter(x => x !== p.userId) })} />{p.name}</label>)}
      </div>}
    </div>
    {err && <div role="alert" style={{ ...card, fontWeight: 600 }}>{err}</div>}
    {adding && <Suspense fallback={null}><OldReportsImport onClose={() => { setAdding(false); load(); }} onDone={done => Array.isArray(done) && done.length && saveReports([...reports, ...done.filter(x => !x.scanned).map(x => ({ id: x.sheetId }))])} /></Suspense>}
  </>);
}
