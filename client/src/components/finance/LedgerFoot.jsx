// NUMBERS-11 item 3 (W-1128-Finance-01) · THE LINE UNDER POSTED, WAITING AND HISTORY.
// "Posted plus Waiting plus History gift counts sum to 5,157 against an expected 5,190 after imports." The three
// hold the gifts that count; the gifts on file in none of them (refunded in full, scheduled for later, of a person
// in Trash) are counted here, each opening its rows, so the line foots to every gift on file
// (shared/numbers/ledgerStatus.js footOf). The server writes the sentence; this only shows it.
import { T } from "../shared";
import { Figure } from "../Figure";
import ErasedGiving from "../ErasedGiving";

export default function LedgerFoot({ foot }) {
  if (!foot) return null;
  const shown = (foot.parts || []).filter(p => p.n > 0);
  const total = foot.total ? " The ones that count come to " : "";   // FIX-66: not every gift on file counts (countsInTotals.js)   // in the sentence before it, so its space is never lost
  return (
    <div data-testid="ledger-status-foot" title={foot.sentence} style={{ flex: "1 1 100%", fontSize: 12, color: T.ink3, lineHeight: 1.5 }}>
      {shown.length ? <>
        {`Posted, Waiting to post and History only hold ${foot.inBuckets.toLocaleString("en-US")} ${foot.inBuckets === 1 ? "gift" : "gifts"}. Not in a bucket: `}
        {shown.map((p, i) => <span key={p.kind} data-testid={`ledger-outside-${p.kind}`}>
          <Figure variant="inline" kind="count" value={p.n} label={p.words} definition={p.sentence} source={{ key: "ledger-outside", params: { kind: p.kind, measure: "count" } }} unit={p.n === 1 ? "gift" : "gifts"} />
          {p.words.replace(/^[\d,]+ gifts? /, " ")}{i < shown.length - 1 ? ", " : ". "}
        </span>)}
        {`${foot.onFile.toLocaleString("en-US")} ${foot.onFile === 1 ? "gift" : "gifts"} on file.${total}`}
      </> : `${foot.sentence}${total}`}
      {/* FIX-63 item 6: the total in dollars, and what of it the Donors tab's total leaves out. */}
      {foot.total ? <><Figure variant="inline" kind="money" value={foot.total} label="All gifts on file" source={{ key: "gifts-all", params: {} }} />{"."}</> : null}
      <ErasedGiving line={foot.erased} />
    </div>
  );
}
