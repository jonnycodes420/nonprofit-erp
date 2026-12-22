// client/src/components/settings/ErasedRecords.jsx · ERASE-3. ERASED AT A PERSON'S REQUEST: THE LINE, ONE ROW PER RECORD,
// AND A CERTIFICATE STAFF SEND THEMSELVES.
// Every word and figure comes from GET /privacy/erasures (server/erasure/records.js). The money is Finance's erased line,
// from its one function, and opens its gifts. Steward never sends the certificate; the screen says so.
import { useState } from "react";
import { T } from "../shared";
import { apiFetch } from "../../api";
import { Figure } from "../Figure";
import { downloadFile } from "../../lib/downloadFile";
import { errorMessage } from "../../lib/domainError";
import { useLiveRead } from "../../lib/liveRead";
import { RecordLink } from "../RecordLink";
import { tabHref } from "../../lib/appUrls";

const card = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 16, padding: "20px 24px", marginBottom: 14 };
const quiet = { background: T.white, color: T.ink, border: "1px solid " + T.ink, borderRadius: 9, padding: "6px 11px", fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" };

// An erasure writes donors (topic "person"), and Finance's erased money moves with gifts: either re-reads the line and rows.
export function useErasures() {
  const { data } = useLiveRead("settings.erasures", ["person", "gift"], () => apiFetch("/privacy/erasures").catch(() => ({ failed: true })));
  return data ?? null;
}

// "14 people erased. $233.00 they gave stays on file with no name, on Finance's erased line and in no total."
export function ErasedLine({ line, style }) {
  if (!line) return null;
  return (
    <div data-testid="erased-people-line" style={{ fontSize: 13, color: T.ink, lineHeight: 1.55, ...style }}>
      {line.lead}{line.money ? <>{" "}<Figure variant="inline" kind="money" value={line.amount} label="Gifts of erased people" source={{ key: "gifts-erased", params: {} }} /> {line.rest}</> : line.rest ? ` ${line.rest}` : null}
    </div>
  );
}

export function ErasedRecords({ isAdmin }) {
  const d = useErasures();
  const [msg, setMsg] = useState("");
  if (!d) return <div style={card}>Loading…</div>;
  if (d.failed) return <div style={card}>The erasure records did not load.</div>;
  const copy = async number => {
    setMsg("");
    try {
      const c = await apiFetch(`/privacy/erasures/${encodeURIComponent(number)}/certificate`);
      await navigator.clipboard.writeText(c.text);
      setMsg(`The text of ${number} is copied. Paste it into your own email.`);
    } catch (e) { setMsg(errorMessage(e, "The text was not copied.")); }
  };
  const { line, rows } = d;
  return (
    <div style={card} data-testid="privacy-erasures">
      <div style={{ fontSize: 15, fontWeight: 700, color: T.ink }}>Erased at a person's request</div>
      <ErasedLine line={line} style={{ marginTop: 4 }} />
      {line.unrecorded > 0 && <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 4 }}>
        {line.unrecorded === 1 ? "One was" : `${line.unrecorded} were`} erased before Steward kept erasure records, so {line.unrecorded === 1 ? "it has" : "they have"} no row here yet.</div>}
      <div style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.55, marginTop: 6 }}>
        Each erasure keeps one permanent record: who erased, who asked, what went and what stayed. It never holds the person's name or contact details, and it can't be changed. {d.neverSent}
      </div>
      {rows.length > 0 && <div style={{ marginTop: 10 }}>
        {rows.map(r => (
          <div key={r.id} data-testid="erasure-row" style={{ display: "flex", gap: 12, alignItems: "flex-start", flexWrap: "wrap", padding: "10px 0", borderTop: "1px solid " + T.hair, fontSize: 13, color: T.ink }}>
            <div style={{ flex: "1 1 320px", minWidth: 0, lineHeight: 1.55 }}>
              <div><strong>{r.number}</strong> · {r.dayWords} · erased by {r.erasedBy}{r.erasedByRole ? ` (${r.erasedByRole})` : ""} · asked by: {r.askedWords}
                {r.afterTheFact && <span style={{ color: T.brassText }}> · {r.afterTheFactWords}</span>}</div>
              <div style={{ color: T.ink3 }}>{r.kept} {r.removed}{r.takenOut ? ` ${r.takenOut}` : ""}</div>
            </div>
            {isAdmin && <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button type="button" data-testid="erasure-download" style={quiet} onClick={() => downloadFile(`/privacy/erasures/${encodeURIComponent(r.number)}/certificate.pdf`, `erasure-${r.number}.pdf`)}>Download certificate</button>
              <button type="button" style={quiet} onClick={() => copy(r.number)}>Copy as text</button>
            </div>}
          </div>))}
      </div>}
      {!isAdmin && rows.length > 0 && <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 6 }}>An admin can download a certificate.</div>}
      {msg && <div role="status" style={{ fontSize: 12.5, color: T.ink, marginTop: 8 }}>{msg}</div>}
    </div>
  );
}

// FIX-77 item 6: Your Data said nothing about erasure. The same line and count as Privacy, and the way to the records.
export function DataErased({ onNavigate }) {
  const d = useErasures();
  if (!d || d.failed || !d.line) return null;
  const n = Number(d.line.people) || 0, rec = Number(d.line.records != null ? d.line.records : (d.rows || []).length) || 0;
  const to = tabHref("settings", { section: "privacy" });
  return (
    <div data-testid="data-erased" style={{ ...card, padding: "18px 28px" }}>
      <div style={{ fontSize: 15, fontWeight: 700, color: T.ink, marginBottom: 4 }}>Erased at a person's request</div>
      <ErasedLine line={d.line} />
      <div style={{ fontSize: 13, color: T.ink3, marginTop: 6, lineHeight: 1.55 }}>
        {n ? "Erased people are not in the trash and can't be restored. " : ""}
        <RecordLink to={to} data-testid="data-erasure-records" onOpen={onNavigate ? () => onNavigate("settings", { section: "privacy" }) : undefined}
          style={{ color: T.greenText, fontWeight: 700, textDecoration: "underline" }}>{rec ? `Erasure records (${rec.toLocaleString("en-US")})` : "Erasure records"}</RecordLink>
        {" "}are in Settings, Privacy.
      </div>
    </div>
  );
}

// Trash's line: an erased person is not in the trash; the one line says where they are. (Loaded when Trash opens.)
export function TrashErased() {
  const erasures = useErasures();
  if (!(erasures && erasures.line && erasures.line.people > 0)) return null;
  return (
    <div data-testid="trash-erased" style={{ marginBottom: 10 }}>
      <ErasedLine line={erasures.line} />
      <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 2 }}>Erased people are not in the trash and can't be restored. Each has a record in Settings, Privacy.</div>
    </div>
  );
}
