// components/admin/NextCharges.jsx · BILL-1 item 1. WHAT STEWARD CHARGES NEXT, AND WHETHER STRIPE AGREES.
// One row per organization with a live or pending subscription (server/billing/nextCharges.js): the amount, the day in
// its own time zone, the card, and the order or link it comes from. Where Stripe and Steward differ the row is red and
// names the difference. Nothing here charges anything.
import { useEffect, useState } from "react";
import { errorMessage } from "../../lib/domainError";

const usd = c => c == null ? "Not known" : "$" + (Number(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dayWords = d => d ? new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "No date";
const STATE = {
  scheduled: "First charge ahead", due: "Being charged now", renews: "Active", past_due: "Payment failed", canceling: "Canceled, ends on this date",
  signed_no_card: "Signed, no card yet", sent: "Sent, not signed", expired: "Link expired, not signed", none: "Nothing will be charged", unknown: "Stripe couldn't say",
};
const sourceWords = s => s.kind === "order" ? `Order ${s.number || ""}`.trim() : s.kind === "close_link" ? "Close link" : "No order or link";

export default function NextCharges({ fetcher, A, SH }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () => fetcher("/admin/next-charges").then(r => { setD(r); setErr(""); }).catch(e => setErr(errorMessage(e, "Next charges couldn't be read just now.")));
  useEffect(() => { load(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const receipts = async on => {
    setBusy(true);
    try { const r = await fetcher("/admin/next-charges/receipts", { method: "POST", body: JSON.stringify({ on }) }); setD(x => ({ ...x, receiptsOn: r.receiptsOn })); }
    catch (e) { setErr(errorMessage(e, "That did not save.")); }
    setBusy(false);
  };
  const td = { padding: "10px 14px", fontSize: 12.5, color: A.secondary, verticalAlign: "top" };
  const rows = d ? d.rows : [];
  return (
    <section data-testid="next-charges" style={{ background: A.card, border: `1px solid ${A.border}`, borderRadius: 10, overflow: "hidden" }}>
      <div style={{ padding: "20px 24px 14px" }}>
        <div style={SH}>Next charges</div>
        {err && <div role="alert" data-testid="next-charges-error" style={{ fontSize: 13, color: A.red }}>{err}</div>}
        {!d && !err && <div style={{ fontSize: 13, color: A.muted }}>Reading Stripe…</div>}
        {d && <>
          <div data-testid="next-charges-total" style={{ fontSize: 14, fontWeight: 600, color: A.ink, lineHeight: 1.5 }}>{d.total.sentence}</div>
          <div data-testid="next-charges-agree" style={{ fontSize: 12.5, marginTop: 4, color: d.stripeError || d.disagreements ? A.red : A.secondary }}>
            {d.stripeError || (d.disagreements ? `${d.disagreements} ${d.disagreements === 1 ? "row disagrees" : "rows disagree"} with Stripe. Each says how.` : "Every subscription here matches Stripe.")}
          </div>
        </>}
      </div>
      {d && rows.length > 0 && (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr style={{ background: A.surface }}>
              {["Organization", "Plan", "Next charge", "Date", "Card", "From", "State"].map(h => (
                <th key={h} style={{ textAlign: "left", fontSize: 10, fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase", color: A.muted, padding: "10px 14px", borderBottom: `1px solid ${A.border}` }}>{h}</th>
              ))}
            </tr></thead>
            <tbody>
              {rows.map(r => {
                const bad = r.problems.length > 0, key = r.subscriptionId || r.orgId || r.source.id;
                return (
                  <tr key={key} data-testid="next-charge-row" data-org={r.orgId || ""} data-state={r.state} data-agrees={bad ? "no" : "yes"}
                    style={{ borderBottom: `1px solid ${A.borderSub}`, boxShadow: bad ? `inset 3px 0 0 ${A.red}` : "none" }}>
                    <td style={{ ...td, fontSize: 13, fontWeight: 600, color: A.ink }}>
                      {r.orgName || "No organization"}
                      {bad && <div data-testid="next-charge-problem" style={{ color: A.red, fontWeight: 500, fontSize: 12.5, marginTop: 4, maxWidth: 380, lineHeight: 1.5 }}>{r.problems.join(" ")}{r.stripeUrl && <>{" "}<a data-testid="next-charge-stripe" href={r.stripeUrl} target="_blank" rel="noopener noreferrer" style={{ color: A.ink, fontWeight: 600, textDecoration: "underline", whiteSpace: "nowrap" }}>Open in Stripe</a></>}</div>}
                    </td>
                    <td style={td}>{r.plan || "Not set"}</td>
                    <td data-testid="next-charge-amount" style={{ ...td, color: A.ink, fontWeight: 600, whiteSpace: "nowrap" }}>{["canceling", "none"].includes(r.state) ? "Nothing" : usd(r.amountCents)}</td>
                    <td data-testid="next-charge-date" style={{ ...td, whiteSpace: "nowrap" }}>{dayWords(r.on)}</td>
                    <td data-testid="next-charge-card" style={{ ...td, whiteSpace: "nowrap" }}>{r.payBy === "check" ? "Paying by check" : r.card.onFile ? (r.card.last4 ? `Ending ${r.card.last4}` : "On file") : "None"}</td>
                    <td style={{ ...td, whiteSpace: "nowrap" }}>{sourceWords(r.source)}</td>
                    <td data-testid="next-charge-state" style={td}>
                      {STATE[r.state] || r.state}
                      {r.lastPaid && <div style={{ color: A.green, marginTop: 3 }}>Paid {usd(r.lastPaid.cents)} on {dayWords(r.lastPaid.on)}</div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {d && <div style={{ padding: "12px 24px 16px", display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", fontSize: 12.5, color: A.secondary }}>
        <span data-testid="receipts-state" style={{ flex: "1 1 320px" }}>{d.receiptsOn
          ? "Receipts are on: the billing contact gets one email from Steward for each charge that goes through."
          : "Receipts are off: Steward sends no email when a charge goes through. Check that Stripe isn't sending its own before you turn this on."}</span>
        <button type="button" data-testid="receipts-toggle" disabled={busy} onClick={() => receipts(!d.receiptsOn)}
          style={{ font: "inherit", fontSize: 12.5, fontWeight: 600, padding: "6px 14px", borderRadius: 8, border: `1px solid ${A.border}`, background: A.sidebar, color: A.ink, cursor: busy ? "default" : "pointer" }}>
          {d.receiptsOn ? "Turn receipts off" : "Turn receipts on"}
        </button>
      </div>}
    </section>
  );
}
