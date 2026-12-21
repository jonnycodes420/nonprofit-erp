// client/src/components/import/VerificationSheets.jsx · MIGRATE-1. THE MOVES FROM AN OLD SYSTEM, AND THEIR SIGNED SHEETS.
// On Settings → Imports (with the imports that look like one move, to start one) and on Settings → Organization.
import { useState } from "react";
import { apiFetch } from "../../api";
import { errorMessage } from "../../lib/domainError";
import { useLiveRead } from "../../lib/liveRead";
import { downloadFile } from "../../lib/downloadLater";
import { displayOrgDate } from "../../lib/orgDay";
import { T, SectionLabel } from "../shared";

export const signedPdf = (id, s) => downloadFile(`/migrations/${id}/signatures/${s.id}/pdf`, "verification-sheet.pdf", { named: true });
const btn = { background: T.green600, color: T.onFill, border: 0, borderRadius: 10, padding: "9px 15px", fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" };
const link = { background: "none", border: 0, padding: 0, color: T.greenText, fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" };

export function VerificationSheets({ isReadOnly, start = false }) {
  const [err, setErr] = useState("");
  const [off, setOff] = useState({});   // the imports she took out of a suggestion
  const [busy, setBusy] = useState(false);
  const { data: d, error } = useLiveRead("imports.verification-sheets", ["import", "gift", "person"], () => apiFetch("/migrations"));
  const failed = error && error.status !== 404 ? errorMessage(error, "Could not load your moves.") : "";   // 404: someone who sees only their own people
  const begin = async s => {
    const importIds = s.imports.map(i => i.id).filter(i => !off[i]);
    setBusy(true); setErr("");
    try {
      let id = s.into && s.into.id;
      if (id) { const m = await apiFetch(`/migrations/${id}`); await apiFetch(`/migrations/${id}`, { method: "PATCH", body: JSON.stringify({ importIds: [...m.runs.map(r => r.id), ...importIds] }) }); }
      else id = (await apiFetch("/migrations", { method: "POST", body: JSON.stringify({ system: s.system, importIds }) })).id;
      window.location.href = `/migrations/${id}`;
    } catch (e) { setErr(errorMessage(e, "Could not start the sheet.")); setBusy(false); }
  };
  if (!d && !failed) return null;
  const suggestions = start && !isReadOnly && d ? d.suggestions : [];
  if (d && !d.migrations.length && !suggestions.length) return null;
  return (
    <div data-testid="verification-sheets" style={{ background: T.bgCard, border: "1px solid " + T.bg3, borderRadius: 16, padding: "24px 28px", marginTop: start ? 0 : 16 }}>
      <SectionLabel>Verification sheets</SectionLabel>
      <div style={{ fontSize: 13, color: T.ink3, lineHeight: 1.6, maxWidth: 600 }}>Your old system's totals beside Steward's, with every difference named. Sign one when you are satisfied, and keep the PDF.</div>
      {(d ? d.migrations : []).map(m => (
        <div key={m.id} data-testid="migration-row" style={{ borderTop: "1px solid " + T.bg3, padding: "14px 0 0", marginTop: 14 }}>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "baseline" }}>
            <a href={`/migrations/${m.id}`} data-testid="migration-open" style={{ fontSize: 15, fontWeight: 700, color: T.ink }}>{m.name}</a>
            <span data-testid="migration-state" style={{ fontSize: 12.5, fontWeight: 700, color: T.ink, borderLeft: `3px solid ${m.state === "signed" || m.state === "ties" ? T.greenLine : T.gold500}`, paddingLeft: 7 }}>{m.stateWords}</span>
          </div>
          <div style={{ fontSize: 13, color: T.ink3, marginTop: 4, lineHeight: 1.5 }}>{m.headline}</div>
          {m.signatures.map(s => <div key={s.id} style={{ fontSize: 13, color: T.ink, marginTop: 6 }}>Signed by {s.name}, {s.title}, on {s.on}. <button type="button" data-testid="migration-pdf" style={link} onClick={() => signedPdf(m.id, s)}>Download the PDF</button></div>)}
        </div>
      ))}
      {suggestions.map((s, i) => (
        <div key={i} data-testid="migration-suggestion" style={{ borderTop: "1px solid " + T.bg3, padding: "14px 0 0", marginTop: 14 }}>
          <div style={{ fontSize: 14, color: T.ink, fontWeight: 600 }}>{s.into ? `These imports look like part of "${s.into.name}".` : s.system === "spreadsheet" ? "These imports look like one move to Steward." : `These imports look like one move from ${s.systemLabel}.`}</div>
          {s.imports.map(x => (
            <label key={x.id} style={{ display: "flex", gap: 8, alignItems: "baseline", fontSize: 13, color: T.ink, marginTop: 6 }}>
              <input type="checkbox" checked={!off[x.id]} onChange={e => setOff(o => ({ ...o, [x.id]: !e.target.checked }))} />
              <span>{x.fileName}, {displayOrgDate(x.on)}</span>
            </label>
          ))}
          <button type="button" data-testid="migration-start" title={s.imports.every(x => off[x.id]) ? "Tick at least one import first" : undefined} disabled={busy || s.imports.every(x => off[x.id])} onClick={() => begin(s)} style={{ ...btn, marginTop: 10, opacity: busy || s.imports.every(x => off[x.id]) ? 0.55 : 1 }}>{s.into ? "Add to that sheet" : "Start the verification sheet"}</button>
        </div>
      ))}
      {(err || failed) && <div role="alert" style={{ fontSize: 13, color: T.ink, fontWeight: 600, marginTop: 12 }}>{err || failed}</div>}
    </div>
  );
}
