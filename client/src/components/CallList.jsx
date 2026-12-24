// CallList.jsx · FIX-89 item 1. THE CALL LIST, IN THE LOOK OF HOME'S FIVE.
//
// Steward picks the people, their order and every fact on the row (server/insights/callList.js): name, one reason, the last
// gift with its date, the last contact with its date, the phone number. A model may word one sentence a row, checked on the
// server; until it lands, with AI off, or when its sentence is refused, the template's shows. Nothing here sends.
import { useEffect, useState } from "react";
import { apiFetch, apiWriteQuiet } from "../api";
import { useLive } from "../lib/liveRead";
import { T } from "./shared";
import { DonorLink } from "./RecordLink";

const NAME = { background: "none", border: "none", padding: 0, fontFamily: "inherit", color: T.ink, fontWeight: 700, fontSize: 15, cursor: "pointer", textAlign: "left", textDecoration: "none" };
const PILL = { display: "inline-block", fontSize: 12, fontWeight: 600, color: T.ink2, background: T.bg, borderRadius: 999, padding: "2px 9px", whiteSpace: "nowrap" };
const RANK = { flex: "0 0 28px", height: 28, borderRadius: 999, border: "1px solid " + T.bg3, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, fontWeight: 600, color: T.ink2 };
const ROW = { display: "flex", gap: 16, alignItems: "flex-start", padding: "16px 20px", borderTop: "1px solid " + T.hair };
const fact = { fontSize: 13, color: T.ink2, fontVariantNumeric: "tabular-nums" };

export default function CallList({ onOpen, onClose }) {
  const [data, setData] = useState(null);
  const [words, setWords] = useState({});
  const [err, setErr] = useState(false);
  const read = () => apiFetch("/insights/call-list").then(d => { setData(d); setErr(false); return d; });
  useEffect(() => {
    read().catch(() => setErr(true));
  }, []);
  // The deck is still being made: ask again until it is in, as Home's five does.
  useEffect(() => {
    if (!data || !data.preparing) return undefined;
    const t = setTimeout(() => { read().catch(() => setErr(true)); }, 2500);
    return () => clearTimeout(t);
  }, [data]);
  const ready = !!(data && data.rows.length);
  useEffect(() => {
    if (!ready) return undefined;
    let alive = true;
    apiWriteQuiet("/insights/call-list/words").then(r => { if (alive && r) setWords(r.words || {}); }).catch(() => {});   // the template's sentences stand
    return () => { alive = false; };
  }, [ready]);
  useLive("donors.call-list", ["insights", "gift", "note", "person"], () => { read().catch(() => {}); });
  return (
    <section aria-label="Call list" data-testid="call-list" className="home-card" style={{ padding: 0, overflow: "hidden", background: T.white, border: "1px solid " + T.bg3, borderRadius: 16, margin: "16px 0" }}>
      <div style={{ padding: "18px 20px 14px", display: "flex", justifyContent: "space-between", gap: 16, alignItems: "flex-start" }}>
        <div style={{ minWidth: 0 }}>
          <h2 style={{ margin: 0, fontFamily: "var(--font-serif)", fontSize: 26, fontWeight: 400, color: T.ink }}>Call list</h2>
          <div data-testid="call-list-count" style={{ fontSize: 13, color: T.ink3, marginTop: 4, lineHeight: 1.45 }}>
            {data ? data.sentence : err ? "The call list could not be read just now. Close it and press Call List again." : "Reading your donors…"}</div>
        </div>
        <button type="button" onClick={onClose} style={{ background: T.white, color: T.ink, border: "1px solid " + T.bg3, borderRadius: 8, padding: "8px 14px", fontWeight: 600, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>Close</button>
      </div>
      {data && data.rows.map(r => (
        <div key={r.donorId} data-testid="call-row" data-donor={r.donorId} style={ROW}>
          <span style={RANK}>{r.rank}</span>
          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 5 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
              <DonorLink id={r.donorId} onOpen={() => onOpen({ id: r.donorId, name: r.name })} data-testid="call-name" style={NAME}>{r.name}</DonorLink>
              {r.pill && <span style={PILL}>{r.pill}</span>}
            </div>
            <div data-testid="call-reason" style={{ fontSize: 14, color: T.ink, lineHeight: 1.5 }}>{r.reason}</div>
            <div data-testid="call-words" style={{ fontSize: 13.5, color: T.ink2, lineHeight: 1.5 }}>{words[r.donorId] || r.words}</div>
            <div style={{ display: "flex", gap: "2px 14px", flexWrap: "wrap" }}>
              <span data-testid="call-gift" style={fact}>{r.lastGift.words}</span>
              <span data-testid="call-contact" style={fact}>{r.lastContact.words}</span>
              <span data-testid="call-phone" style={fact}>{r.phone ? <a href={`tel:${r.phone.replace(/[^\d+]/g, "")}`} style={{ color: T.greenText, fontWeight: 700 }}>{r.phone}</a> : null}{r.phone && r.phoneWords ? " · " : ""}{r.phoneWords}</span>
            </div>
          </div>
        </div>
      ))}
    </section>
  );
}
