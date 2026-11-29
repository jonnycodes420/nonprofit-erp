// settings/ImportReceiptExtras.jsx · DATA-1 items 2 and 3, on an import's receipt.
//
// Item 2, an import ends on its own clean-up: "12 suggestions for the people this file
// brought in", the count Data health's own queue gives for this import's people
// (GET /data-health/suggestions?importId=), opening Data health filtered to them.
// Item 3, the receipt is something to forward: Download the receipt as a one-page PDF
// (GET /imports/:id/receipt/pdf), printed from the same answers this screen reads.
import { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { downloadFile } from "../../lib/downloadFile";
import { useLiveRev } from "../../lib/liveRead";

export function ImportReceiptExtras({ importId, undone = false, style }) {
  const [n, setN] = useState(null);
  const [err, setErr] = useState(null);
  const rev = useLiveRev("imports.receipt-suggestions", ["person", "import"]);
  useEffect(() => {
    if (!importId || undone) return;
    let live = true;
    apiFetch(`/data-health/suggestions?importId=${encodeURIComponent(importId)}&limit=1`).then(r => { if (live) setN(r.total); }).catch(() => {});
    return () => { live = false; };
  }, [importId, undone, rev]);
  const link = { background: "none", border: "none", padding: 0, font: "inherit", fontSize: 12.5, fontWeight: 700, color: T.greenDk, textDecoration: "underline", cursor: "pointer" };
  return (
    <div data-testid="import-receipt-extras" style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center", fontSize: 12.5, color: T.ink3, ...style }}>
      {n != null && (n > 0
        ? <a data-testid="import-receipt-suggestions" href={`/donors?view=health&dhImport=${encodeURIComponent(importId)}`} style={{ ...link, textDecoration: "underline" }}>
            {`${n.toLocaleString("en-US")} ${n === 1 ? "suggestion" : "suggestions"} for the people this file brought in`}
          </a>
        : <span data-testid="import-receipt-suggestions">No suggestions for the people this file brought in.</span>)}
      <button type="button" data-testid="import-receipt-pdf" onClick={() => downloadFile(`/imports/${encodeURIComponent(importId)}/receipt/pdf`, `import-receipt-${importId}.pdf`).catch(e => setErr(e.message))} style={link}>
        Download the receipt (PDF)
      </button>
      {err && <span role="alert" style={{ color: T.ink }}>{err}</span>}
    </div>
  );
}
