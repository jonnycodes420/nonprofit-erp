// connections/WaitingPayments.jsx · FIX-113. THE PAYMENTS A CARD SAYS IT IS WAITING FOR, AND WHAT CAN'T BE READ ABOUT EACH.
// The first thing in the card's panel. Its count is the card's count (GET /connections/:id/waiting), and the ones that
// never came in stay listed under it with why. Nothing to say: nothing is drawn.
import { useState } from "react";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { useLiveRead } from "../../lib/liveRead";
import { fmtCents } from "../../lib/money";
import { displayDate } from "../../../../shared/displayDate";

const SHOW = 25;
const row = { display: "flex", flexWrap: "wrap", gap: "2px 10px", alignItems: "baseline", padding: "6px 0", borderTop: "1px solid " + T.bg3 };
const link = { background: "none", border: "none", padding: 0, font: "inherit", color: T.ink, fontWeight: 700, textDecoration: "underline", textUnderlineOffset: 3, cursor: "pointer", marginTop: 6 };

function Row({ r, why }) {
  return (
    <div data-testid="waiting-row" data-id={r.externalId || ""} style={row}>
      <span style={{ flex: "1 1 140px", minWidth: 0, fontWeight: 700, overflowWrap: "anywhere" }}>{r.who || "No name"}</span>
      <span>{r.on ? displayDate(r.on) : "No date"}</span>
      <span style={{ fontWeight: 700 }}>{r.cents == null ? "Amount not known" : fmtCents(r.cents / 100)}</span>
      <span style={{ flex: "1 1 100%", fontSize: 12, color: T.ink3, overflowWrap: "anywhere" }}>{why}{r.externalId ? ` Payment ${r.externalId}.` : ""}</span>
    </div>);
}

export function WaitingPayments({ id, version }) {
  const [all, setAll] = useState(false);
  const { data } = useLiveRead("connections.waiting", ["gift", "person"], () => apiFetch(`/connections/${encodeURIComponent(id)}/waiting`), [id, version]);
  if (!data || (!data.count && !data.closed.length)) return null;
  const unknown = data.open.filter(r => r.cents == null).length;
  const shown = all ? data.open : data.open.slice(0, SHOW);
  return (
    <div id="waiting-payments" tabIndex={-1} data-testid="waiting-payments" data-count={data.count} style={{ margin: "12px 0", background: T.bg2, border: "1px solid " + T.bg3, borderRadius: 10, padding: "10px 12px", fontSize: 12.5, color: T.ink, lineHeight: 1.5 }}>
      {data.count > 0 && <>
        <div style={{ fontWeight: 700 }}>Payments that aren't gifts yet</div>
        <div style={{ fontSize: 12, color: T.ink3, margin: "2px 0 6px" }}>{data.definition}</div>
        {shown.map((r, i) => <Row key={r.externalId || i} r={r} why={r.why} />)}
        {data.count > SHOW && <button type="button" onClick={() => setAll(!all)} style={link}>{all ? "Show fewer" : `Show all ${data.count.toLocaleString("en-US")}`}</button>}
        <div data-testid="waiting-foot" style={{ borderTop: "1px solid " + T.bg3, paddingTop: 6, fontWeight: 800 }}>{data.count.toLocaleString("en-US")} {data.count === 1 ? "payment" : "payments"}{unknown < data.count ? `, ${fmtCents(data.totalCents / 100)}` : ""}{unknown ? `${unknown < data.count ? " and" : ","} ${unknown === data.count ? (unknown === 1 ? "amount not known" : "amounts not known") : `${unknown.toLocaleString("en-US")} with no amount`}` : ""}</div>
      </>}
      {data.closed.length > 0 && <details data-testid="waiting-closed" style={{ marginTop: data.count ? 8 : 0 }}>
        <summary style={{ cursor: "pointer", fontWeight: 700 }}>{data.closed.length} that never came in</summary>
        {data.closed.map((r, i) => <Row key={r.externalId || i} r={r} why={`${r.outcome}.`} />)}
      </details>}
    </div>);
}
