// FIX-66 item 1 · THE GIFTS OUTSIDE EVERY TOTAL UNTIL SOMEONE CONFIRMS THEM.
// A gift saved through "Save anyway?" (or marked not confirmed) is on file and in no total, fund, month or ledger
// figure (shared/numbers/countsInTotals.js). Its money shows here, on its own named line, and opens its gifts.
import { T } from "../shared";
import { Figure } from "../Figure";

export default function WaitingToConfirm({ line }) {
  if (!line || !line.n) return null;
  return (
    <div data-testid="fin-waiting-confirm" title={line.sentence}
      style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 12, padding: "12px 16px", fontSize: 13, color: T.ink2, lineHeight: 1.5 }}>
      <span style={{ fontWeight: 700, color: T.ink }}>{line.label}: </span>
      <Figure variant="inline" kind="money" value={line.amount} label={line.label} definition={line.sentence} source={{ key: "gifts-unconfirmed", params: {} }} />
      {` in ${line.n.toLocaleString("en-US")} ${line.n === 1 ? "gift" : "gifts"}. ${line.sentence}`}
    </div>
  );
}
