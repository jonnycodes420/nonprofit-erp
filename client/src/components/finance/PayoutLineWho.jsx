// client/src/components/finance/PayoutLineWho.jsx · HONEST-11 item 4.
// The Donor cell of one payout line. A line whose gift is on file links to the person. A card charge that is on no
// gift ("Not a gift on file") carries its one step: Record it as a gift, from a person she picks, through
// POST /finance/payout-lines/record (the server reads the charge from Stripe and writes it through the one gift path,
// so the line links from then on). A refund or a line with no payment on Stripe has nothing to record, and says so in
// its own words instead of offering a control that cannot finish.
import { useState, useEffect, useRef } from "react";
import { T } from "../shared";
import { apiFetch } from "../../api";
import { errorMessage } from "../../lib/domainError";
import { DonorLink } from "../RecordLink";

const btn = { background: T.white, color: T.ink, border: "1px solid " + T.ink, borderRadius: 7, padding: "3px 9px",
  fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", marginLeft: 8 };

export function recordable(r) { return !!r && r.kind === "charge" && !r.giftId && !!r.paymentIntent && r.grossCents > 0; }

export default function PayoutLineWho({ r, onNavigate, onRecorded }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [said, setSaid] = useState("");
  const t = useRef(null);
  useEffect(() => {
    if (!open) return;
    clearTimeout(t.current);
    if (!q.trim()) { setHits([]); return; }
    t.current = setTimeout(() => apiFetch(`/donors?search=${encodeURIComponent(q.trim())}&limit=6`)
      .then(x => setHits(((x && (x.donors || x.rows)) || (Array.isArray(x) ? x : [])).slice(0, 6))).catch(() => setHits([])), 220);
    return () => clearTimeout(t.current);
  }, [q, open]);

  if (r.donorId) return <DonorLink id={r.donorId} onOpen={onNavigate ? () => onNavigate("donors", { selectDonorId: r.donorId }) : undefined}
    data-testid="payout-donor" style={{ color: T.greenMid, fontWeight: 700 }}>{r.donorName}</DonorLink>;
  if (r.kind === "fee") return <span style={{ color: T.ink3 }}>Stripe</span>;
  if (said) return <span data-testid="payout-record-said" style={{ color: T.ink }}>{said}</span>;
  if (!recordable(r)) return <span style={{ color: T.ink3 }} data-testid="payout-nogift"
    title={r.kind === "refund" ? "A refund of a charge that is on no gift here, so there is no gift to link it to." : undefined}>Not a gift on file</span>;

  const record = d => {
    setBusy(true); setErr("");
    apiFetch("/finance/payout-lines/record", { method: "POST", body: JSON.stringify({ line: r.id, donorId: d.id }) })
      .then(x => { setBusy(false); setSaid(x.sentence || "Recorded as a gift."); onRecorded && onRecorded(); })
      .catch(e => { setBusy(false); setErr(errorMessage(e, "Steward could not record that charge.")); });
  };
  return (
    <span>
      <span style={{ color: T.ink3 }}>Not a gift on file</span>
      {!open && <button type="button" data-testid="payout-record" style={btn} onClick={() => setOpen(true)}>Record as a gift</button>}
      {open && (
        <div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 4, maxWidth: 260 }}>
          <input autoFocus data-testid="payout-record-search" value={q} onChange={e => setQ(e.target.value)} disabled={busy}
            placeholder="Who gave it? Type a name" aria-label="Who gave it"
            style={{ fontSize: 12.5, padding: "5px 8px", border: "1px solid " + T.bg3, borderRadius: 7, fontFamily: "inherit" }} />
          {hits.map(d => (
            <button key={d.id} type="button" data-testid="payout-record-pick" disabled={busy} onClick={() => record(d)}
              style={{ ...btn, marginLeft: 0, textAlign: "left", fontWeight: 600, border: "1px solid " + T.bg3 }}>{d.name}</button>))}
          <button type="button" style={{ ...btn, marginLeft: 0, border: "none", color: T.ink3, textAlign: "left" }} onClick={() => { setOpen(false); setQ(""); setErr(""); }}>Cancel</button>
          {err && <span role="alert" data-testid="payout-record-err" style={{ fontSize: 12, color: T.gold700 }}>{err}</span>}
        </div>)}
    </span>
  );
}
