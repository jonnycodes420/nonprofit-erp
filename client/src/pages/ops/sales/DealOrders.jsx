// ORDER-1 item 4 · the deal's orders: the number, where it stands, who signed and when,
// and the signed order as a PDF (the same snapshot she signed, with its stamp).
import { useEffect, useState } from "react";
import { apiFetch } from "../../../api";
import { downloadFile } from "../../../lib/downloadFile";   // HOUSE-2: it always says what happened
import { says, link } from "./salesBits";

const pdf = (id, number) => downloadFile(`/admin/start-links/${encodeURIComponent(id)}/pdf`, `steward-order-${number}.pdf`);
const WORDS = { open: "open, not signed", signed: "signed, card not saved yet", completed: "signed, card on file", expired: "expired", revoked: "replaced by a newer order" };

export default function DealOrders({ dealId }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => { apiFetch(`/ops/sales/deals/${encodeURIComponent(dealId)}/orders`).then(d => setRows(d.orders)).catch(() => setErr("The orders could not be read.")); }, [dealId]);
  if (err) return <p style={says}>{err}</p>;
  if (!rows) return null;
  if (!rows.length) return <p style={says}>No order yet. Make one from /ops → Organizations → Make order, on the org this deal is linked to.</p>;
  return <div data-deal-orders="1">{rows.map(o => (
    <div key={o.id} style={{ fontSize: 12.5, marginBottom: 10 }}>
      <b>{o.order_number}</b>{Number(o.order_version) > 1 ? ` v${o.order_version}` : ""}: {o.pay_by === "check" && (o.state === "signed" || o.state === "completed") ? (o.state === "completed" ? "signed, paying by check" : "signed, paying by check (invoice not set up yet)") : WORDS[o.state] || o.state}.
      {o.stamp ? <div>{o.stamp}{o.signer_title ? `, ${o.signer_title}` : ""}. {o.first_charge}: {o.first_amount}.</div> : null}
      {o.signed_at ? <button type="button" style={{ ...link, fontSize: 12.5 }} onClick={() => pdf(o.id, `${o.order_number}-signed`)} data-order-pdf="1">Signed order (PDF)</button> : null}
    </div>))}</div>;
}
