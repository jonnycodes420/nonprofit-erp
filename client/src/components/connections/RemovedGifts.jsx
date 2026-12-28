// connections/RemovedGifts.jsx · FIX-93 item 4. "10 gifts came through for people deleted since": THE LINE OPENS ITS LIST.
// Who, how much, when, one time or monthly, and Bring them back. The rows are the ones the line counts
// (GET /connections/:id/removed-gifts); only a gift that arrived after its person was in the Trash is called out.
import { useState } from "react";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { useLiveRead } from "../../lib/liveRead";
import { errorMessage } from "../../lib/domainError";
import { displayDate } from "../../../../shared/displayDate";

const money = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const link = { background: "none", border: "none", padding: 0, font: "inherit", color: T.ink, fontWeight: 700, textDecoration: "underline", textUnderlineOffset: 3, cursor: "pointer", textAlign: "left" };
const SHOW = 25;

export function RemovedGifts({ id, words, canRestore, onChanged }) {
  const [open, setOpen] = useState(false), [msg, setMsg] = useState("");
  return (
    <div data-testid="proof-removed">
      <button type="button" data-testid="removed-open" aria-expanded={open} onClick={() => { setMsg(""); setOpen(!open); }} style={link}>{words}</button>
      {msg && <div role="status" data-testid="removed-said" style={{ color: T.ink, marginTop: 4 }}>{msg}</div>}
      {open && <RemovedList id={id} canRestore={canRestore} say={setMsg} onChanged={onChanged} />}
    </div>);
}

function RemovedList({ id, canRestore, say: setMsg, onChanged }) {
  const [busy, setBusy] = useState(""), [all, setAll] = useState(false);
  const { data, error, reload: load } = useLiveRead("connections.removed-gifts", ["person", "gift"], () => apiFetch(`/connections/${encodeURIComponent(id)}/removed-gifts`), [id]);
  const got = data || (error ? { rows: [], error: errorMessage(error, "Those gifts did not load.") } : null);
  const bring = async r => {
    setBusy(r.donorId); setMsg("");
    try { const x = await apiFetch("/trash/people/restore", { method: "POST", body: JSON.stringify({ ids: [r.donorId] }) }); setMsg(x.sentence); await load(); onChanged && onChanged(); }
    catch (e) { setMsg(errorMessage(e, "They were not brought back. Nothing changed.")); }
    setBusy("");
  };
  const rows = (got && got.rows) || [], shown = all ? rows : rows.slice(0, SHOW), stepped = new Set();
  return (
      <div data-testid="removed-gifts" style={{ marginTop: 8, background: T.bg2, border: "1px solid " + T.bg3, borderRadius: 10, padding: "10px 12px", color: T.ink }}>
        {!got ? "Reading them…" : got.error ? <span role="alert">{got.error}</span> : <>
          <div data-testid="removed-sentence" style={{ fontWeight: 700 }}>{got.sentence}</div>
          <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5, margin: "2px 0 6px" }}>{got.definition}</div>
          {shown.map(r => { const step = canRestore && r.inTrash && r.donorId && !stepped.has(r.donorId); if (step) stepped.add(r.donorId); return (
            <div key={r.id} data-testid="removed-row" data-late={r.late ? "1" : "0"} style={{ display: "flex", flexWrap: "wrap", gap: "2px 10px", alignItems: "baseline", padding: "6px 0", borderTop: "1px solid " + T.bg3 }}>
              <span style={{ flex: "1 1 130px", minWidth: 0, fontWeight: 700, overflowWrap: "anywhere" }}>{r.donorName}</span>
              <span>{r.date ? displayDate(r.date) : "No date"}</span><span>{r.monthly ? "Monthly" : "One time"}</span>
              <span style={{ fontWeight: 700 }}>{money(r.amountCents)}</span>
              {r.late && <span data-testid="removed-late" style={{ color: T.brassText, fontWeight: 700 }}>Arrived after they were in the Trash</span>}
              {step && <button type="button" data-testid="removed-back" disabled={!!busy} title={busy ? "Bringing somebody back. This is ready again in a moment." : undefined} onClick={() => bring(r)} style={link}>{busy === r.donorId ? "Bringing them back…" : "Bring them back"}</button>}
            </div>); })}
          {rows.length > SHOW && <button type="button" onClick={() => setAll(!all)} style={{ ...link, marginTop: 6 }}>{all ? "Show fewer" : `Show all ${rows.length.toLocaleString("en-US")}`}</button>}
          <div data-testid="removed-foot" style={{ borderTop: "1px solid " + T.bg3, paddingTop: 6, fontWeight: 800 }}>{got.count.toLocaleString("en-US")} {got.count === 1 ? "gift" : "gifts"}, {money(got.totalCents)}</div>
        </>}
      </div>);
}
