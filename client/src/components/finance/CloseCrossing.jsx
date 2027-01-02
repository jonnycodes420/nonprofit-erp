// FIX-314 · why the month's deposits file isn't the gift file's total. Each amount opens its gifts.
import { useState } from "react";
import { T, fmtFull } from "../shared";

// The gifts behind a count or an amount on the month close.
export function CloseGiftRows({ rows }) {
  return (
    <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12 }}>
      <tbody>
        {rows.map(r => (
          <tr key={r.giftId} style={{ borderTop:"1px solid "+T.bg3 }}>
            <td style={{ padding:"6px 10px" }}>{r.date}</td>
            <td style={{ padding:"6px 10px" }}>{r.donorName}</td>
            <td style={{ padding:"6px 10px", fontWeight:700, textAlign:"right" }}>{fmtFull(r.cents / 100)}</td>
            <td style={{ padding:"6px 10px", color:T.ink3 }}>{r.paymentMethod || "no method"}</td>
            <td style={{ padding:"6px 10px", color:T.ink3 }}>{r.fund || "no fund"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function CloseCrossing({ parts = [] }) {
  const [open, setOpen] = useState(null);
  if (!parts.length) return null;
  const shown = parts.find(c => c.key === open);
  return (
    <div data-testid="close-crossing">
      {parts.map((c, k) => (
        <span key={c.key}>
          {k > 0 && (k === parts.length - 1 ? ", and " : ", ")}
          <button onClick={() => setOpen(open === c.key ? null : c.key)} data-testid={"close-crossing-" + c.key} aria-expanded={open === c.key}
            style={{ background:"none", border:"none", padding:0, font:"inherit", color:T.greenText, fontWeight:700, textDecoration:"underline dotted", cursor:"pointer" }}>
            {fmtFull(c.cents / 100)}
          </button>
          {` ${c.text}`}
        </span>
      ))}.
      {shown && (
        <div data-testid="close-crossing-rows" style={{ marginTop:8, maxHeight:220, overflowY:"auto", background:T.white, border:"1px solid "+T.bg3, borderRadius:8 }}>
          <CloseGiftRows rows={shown.gifts}/>
        </div>
      )}
    </div>
  );
}
