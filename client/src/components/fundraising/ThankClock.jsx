// client/src/components/fundraising/ThankClock.jsx · the line at the top of Acknowledgments: how many gifts came in, how
// many are thanked, how many are waiting, and how long the thanked ones took.
//
// FIX-94: it said the average alone, over the gifts that had been thanked, so a forgotten gift was nowhere in it. The server
// words the line now (shared/numbers/thankLine.js) and hands it over in pieces: words, and numbers that open their gifts.
import { useEffect } from "react";
import { Figure, FigureWhy } from "../Figure";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { useLiveRead } from "../../lib/liveRead";   // FIX-71 item 2
import { THANK_YOUS_CHANGED } from "../ThankYouDrafts";

export function ThankClock() {
  // The newest read alone is kept (FIX-92 item 4), so Mark sent then Undo never ends on the count between them.
  const { data: c, error, reload } = useLiveRead("fundraising.thank-clock", ["gift", "draft"], () => apiFetch("/thank-yous/clock"));
  useEffect(() => {
    window.addEventListener(THANK_YOUS_CHANGED, reload);   // as the header under it does (ThankYouDrafts.jsx)
    return () => window.removeEventListener(THANK_YOUS_CHANGED, reload);
  }, [reload]);
  if (!c || error || !c.parts) return null;
  return (
    <div data-testid="thank-clock" style={{ fontSize: 14, color: T.ink, lineHeight: 1.5 }}>
      {c.parts.map((p, i) => (p.source
        ? <strong key={p.name}>
            <Figure variant="inline" kind="count" value={p.value} suffix={p.unit ? " " + p.unit : ""} label={p.label} source={p.source} figureKey={"thank-" + p.name} why={false} />
          </strong>
        : <span key={i}>{p.text}</span>))}
      {c.parts.some(p => p.source) && <FigureWhy definition={c.definition} label="the time to a thank-you" />}
    </div>
  );
}
