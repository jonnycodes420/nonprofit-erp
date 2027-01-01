// client/src/components/qbo/GiftStanding.jsx · FIX-296 item 6. WHERE EVERY GIFT STANDS WITH QUICKBOOKS.
//
// Four totals and the fifth they add up to, each opening its gifts, as the server counts them (server/qbo/standing.js).
// Nothing here adds anything up.
import { T } from "../shared";
import { Figure } from "../Figure";
import { countLabel } from "../../../../shared/countWords.js";

export default function GiftStanding({ s }) {
  const line = "1px solid " + T.hair;
  return (
    <div data-testid="qbo-standing" style={{ marginTop: 14 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(132px, 1fr))", gap: "14px 16px", borderTop: line, borderBottom: line, padding: "12px 0" }}>
        {s.figures.map(f => (
          <div key={f.key} data-testid="qbo-total" data-key={f.key} data-cents={f.cents} data-count={f.count} style={{ minWidth: 0 }}>
            <div style={{ fontSize: 12.5, color: T.ink3 }}>{f.label}</div>
            <div style={{ fontFamily: "var(--font-serif)", fontSize: 21, lineHeight: 1.35, color: T.ink }}>
              <Figure variant="inline" cents why={false} figureKey={"qbo-total-" + f.key} value={f.value} kind="money" label={f.label} definition={f.definition} source={f.source} /></div>
            <div style={{ fontSize: 12.5, color: T.ink3 }}>{countLabel(f.count, "gift")}</div>
          </div>))}
      </div>
      <div data-testid="qbo-total-all" data-cents={s.all.cents} style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5, marginTop: 8 }}>{s.sentence}
        <Figure variant="inline" cents why={false} figureKey="qbo-total-all" value={s.all.value} kind="money" label={s.all.label} definition={s.all.definition} source={s.all.source} />.</div>
    </div>);
}
