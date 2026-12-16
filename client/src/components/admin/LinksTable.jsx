// components/admin/LinksTable.jsx · BILL-1 item 2. EVERY LINK HANDED OUT, SAYING WHAT THE LINK'S OWN PAGE SAYS.
// Orders to sign and close links in one table, each with the state its page shows (server/billing/linkStates.js). An
// expired one has "Make a fresh link": the same price and first charge day, for the organization that exists. It sends
// nothing; Jonathan copies the link.
import { useState } from "react";
import { errorMessage } from "../../lib/domainError";
import { HubspotSource } from "./HubspotCloses";
export { HubspotSyncLine } from "./HubspotCloses";

const fmtDate = s => s ? new Date(s).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";

export default function LinksTable({ data, closeFetch, onDone, A }) {
  const [busy, setBusy] = useState(null);
  const [made, setMade] = useState({});   // row id -> { url, sentence } or { error }
  const orders = (data.orderLinks || []).map(l => ({ ...l, kind: "order" }));
  const links = (data.links || []).map(l => ({ ...l, kind: "close" }));
  const rows = [...orders, ...links].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const fresh = async l => {
    setBusy(l.id);
    try {
      const r = await closeFetch(`/admin/${l.kind === "order" ? "orders" : "close-links"}/${l.id}/fresh`, { method: "POST", body: "{}" });
      setMade(m => ({ ...m, [l.id]: r })); onDone && onDone();
    } catch (e) { setMade(m => ({ ...m, [l.id]: { error: errorMessage(e, "No link was made.") } })); }
    setBusy(null);
  };
  if (!rows.length) return <div style={{ color: A.muted, fontSize: 13 }}>No link has been created yet.</div>;
  const td = { padding: "10px 14px", fontSize: 12.5, color: A.secondary, verticalAlign: "top" };
  return (
    <div style={{ background: A.card, border: `1px solid ${A.border}`, borderRadius: 10, overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead><tr style={{ background: A.surface }}>
          {["Organization", "Contact", "Source", "Agreed", "Status", "Created", "Link"].map(h => (
            <th key={h} style={{ textAlign: "left", fontSize: 10, fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase", color: A.muted, padding: "10px 14px", borderBottom: `1px solid ${A.border}` }}>{h}</th>
          ))}
        </tr></thead>
        <tbody>
          {rows.map(l => {
            const m = made[l.id];
            return (
              <tr key={l.id} data-testid={l.kind === "order" ? "order-link-row" : "cl-row"} data-link={l.id} data-state={l.status} style={{ borderBottom: `1px solid ${A.borderSub}` }}>
                <td style={{ ...td, fontSize: 13, fontWeight: 600, color: A.ink }}>{l.orgName}</td>
                <td style={td}>{l.contactName ? <div style={{ color: A.ink }}>{l.contactName}</div> : null}{l.contactEmail}</td>
                <td data-testid="cl-source" style={td}>
                  {l.kind === "order" ? <span style={{ color: A.ink }}>Order {l.number}</span> : l.hubspot ? <HubspotSource link={l} A={A} /> : l.signupSource === "public"
                    ? <span style={{ background: A.greenPale, border: `1px solid ${A.greenChip}`, color: A.green, borderRadius: 6, padding: "2px 7px", fontSize: 11, fontWeight: 700 }}>Signed up</span>
                    : <span>{l.createdByName || "Console"}</span>}
                  {l.estimatedDonors != null && <div style={{ color: A.muted, fontSize: 11, marginTop: 3 }}>said {l.estimatedDonors.toLocaleString("en-US")} active donors</div>}
                </td>
                <td data-testid="link-terms" style={td}>
                  <div style={{ color: A.ink }}>{l.terms || `${l.plan}, price not kept`}</div>
                  {l.firstCharge && <div style={{ marginTop: 3 }}>First charge {l.firstCharge}</div>}
                </td>
                <td data-testid="link-status" style={{ ...td, color: l.status === "completed" ? A.green : A.secondary }}>
                  {l.statusWords}
                  {l.follow && <div data-testid="link-hubspot" style={{ fontSize: 11.5, marginTop: 3, maxWidth: 220, lineHeight: 1.45, color: l.follow.result === "failed" ? A.red : A.muted }}>{l.follow.sentence}</div>}
                </td>
                <td style={{ ...td, whiteSpace: "nowrap" }}>{fmtDate(l.createdAt)}</td>
                <td style={td}>
                  {l.kind === "close" && l.url && !["expired", "replaced"].includes(l.status) && <a href={l.url} target="_blank" rel="noreferrer" style={{ color: A.green }}>open</a>}
                  {l.canFresh && !(m && !m.error) && (
                    <button type="button" data-testid="fresh-link" disabled={busy === l.id} title={busy === l.id ? "Making the link" : undefined} onClick={() => fresh(l)}
                      style={{ font: "inherit", fontSize: 12, fontWeight: 600, padding: "6px 12px", borderRadius: 8, border: "none", background: A.green, color: A.sidebar, cursor: busy === l.id ? "default" : "pointer", whiteSpace: "nowrap" }}>
                      {busy === l.id ? "Making…" : "Make a fresh link"}
                    </button>
                  )}
                  {m && <div data-testid="fresh-result" role={m.error ? "alert" : "status"} style={{ marginTop: 6, maxWidth: 300, lineHeight: 1.5, color: m.error ? A.red : A.ink }}>
                    {m.error || m.sentence}
                    {m.url && <input data-testid="fresh-url" aria-label="The fresh link" readOnly value={m.url} onFocus={e => e.target.select()}
                      style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 6, padding: "7px 9px", fontSize: 12, border: `1px solid ${A.border}`, borderRadius: 6, color: A.ink, background: A.sidebar }} />}
                  </div>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
