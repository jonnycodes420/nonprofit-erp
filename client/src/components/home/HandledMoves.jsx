// client/src/components/home/HandledMoves.jsx · NUMBERS-13 item 4. THE MOVES BROWSER'S REOPEN.
//
// Every move she marked done or set aside since Monday (this week's five and the deck's own), each with Reopen,
// read from GET /home/moves/handled (server/insights/reopenMoves.js). Reopen posts the row's own `reopen` path and
// reads the list again; `onReopened` lets the deck read itself again too. Nothing is written by opening it.
import { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { DonorLink } from "../RecordLink";
import { useLive } from "../../lib/liveRead";

const LNK = { background: "none", border: "none", padding: 0, color: T.greenText, fontWeight: 700, fontSize: 13.5, cursor: "pointer", fontFamily: "inherit", textDecoration: "underline", textUnderlineOffset: 3 };

export default function HandledMoves({ isReadOnly, onNavigate, onReopened, initial = null }) {
  const [data, setData] = useState(initial);
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const read = () => apiFetch("/home/moves/handled").then(setData).catch(() => setData({ rows: [], failed: true }));
  useEffect(() => { if (!initial) read(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  useLive("home.handled", ["insights", "task", "gift"], () => read());   // a move marked or reopened anywhere is read again
  if (!data || (!data.rows.length && !msg)) return null;
  const reopen = async r => {
    setBusy(r.id); setMsg(null);
    try { const y = await apiFetch(r.reopen, { method: "POST", body: "{}" }); setMsg({ text: y && y.sentence }); await read(); if (onReopened) onReopened(); }
    catch (e) { setMsg({ text: e.message || "That didn't reopen. Nothing was changed.", err: true }); }
    finally { setBusy(null); }
  };
  return (
    <section aria-label="Marked done or set aside this week" data-testid="moves-handled" style={{ background: T.white, border: "1px solid " + T.hair, borderRadius: 12, padding: "14px 18px" }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: T.ink2, marginBottom: 2 }}>Marked done or set aside this week</div>
      <div style={{ fontSize: 12.5, color: T.ink3, marginBottom: 8 }}>{data.sentence}</div>
      {data.rows.map(r => (
        <div key={r.kind + r.id} data-testid="moves-handled-row" data-kind={r.kind} style={{ display: "flex", gap: 10, alignItems: "baseline", fontSize: 14, color: T.ink, lineHeight: 1.8, flexWrap: "wrap" }}>
          <span style={{ flex: 1, minWidth: 0 }}>
            {r.donorId && r.name ? <DonorLink id={r.donorId} onOpen={() => onNavigate && onNavigate("donors", { selectDonorId: r.donorId })} className="attn-donor-name" style={{ color: T.ink, fontWeight: 600, textDecoration: "none" }}>{r.name}</DonorLink> : (r.name || "A move")}
            <span style={{ color: T.ink3 }}> · {r.words}{r.kind === "five" ? ", this week's five" : ""}</span>
          </span>
          {!isReadOnly && <button type="button" data-testid="moves-reopen" style={LNK} disabled={!!busy} title={busy ? "Waiting for the reopen already under way" : undefined} onClick={() => reopen(r)}>{busy === r.id ? "Reopening…" : "Reopen"}</button>}
        </div>
      ))}
      {msg && <div role="status" style={{ fontSize: 13.5, color: T.ink, marginTop: 6, ...(msg.err ? { borderLeft: "3px solid " + T.gold, paddingLeft: 8 } : {}) }}>{msg.text}</div>}
    </section>
  );
}
