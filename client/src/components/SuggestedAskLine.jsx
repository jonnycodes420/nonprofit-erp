// SuggestedAskLine.jsx · out of ScoreWhy.jsx (FIX-61 item 2): Home's Thread draws
// this one sentence, and the scores' working belongs to the profile that opens it.
import { T } from "./shared";

// "Largest gift $2,000, last three averaged $1,500 and rising: ask $2,500".
export function SuggestedAskLine({ ask, style }) {
  if (!ask) return null;
  // ONE-MOVE-1: the ask is the person's one move (the one Home shows); a Planned move asks no money
  if (ask.noAsk) return (
    <div data-testid="suggested-ask" style={{ fontSize: 13, color: T.ink2, lineHeight: 1.55, ...style }}>
      <strong style={{ color: T.ink }}>Suggested ask:</strong> {ask.sentence}{ask.hold ? null : <span style={{ color: T.ink3 }}> The same next move Home shows.</span>}
    </div>
  );
  // FIX-159: a pledge already made by somebody marked do not ask for money is collected, and never called an ask
  if (ask.collect) return (
    <div data-testid="suggested-ask" style={{ fontSize: 13, color: T.ink2, lineHeight: 1.55, ...style }}>
      <strong style={{ color: T.ink }}>To collect:</strong> {String(ask.sentence || "").replace(/^Collect /, "").replace(/[.!?]+$/, "")}. <span style={{ color: T.ink3 }}>The same next move Home shows.</span>
    </div>
  );
  return (
    <div data-testid="suggested-ask" style={{ fontSize: 13, color: T.ink2, lineHeight: 1.55, ...style }}>
      <strong style={{ color: T.ink }}>{ask.monthly ? "Suggested monthly ask:" : "Suggested one-time ask:"}</strong> {ask.from === "move" ? String(ask.sentence || "").replace(/^Ask /, "") : ask.sentence} <span style={{ color: T.ink3 }}>{ask.from === "move" ? "The same ask Home shows." : ask.screening ? "From their own gifts and the screening file." : "From their own gifts only."}</span>
    </div>
  );
}
