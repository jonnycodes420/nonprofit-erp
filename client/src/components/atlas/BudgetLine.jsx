// client/src/components/atlas/BudgetLine.jsx · FIX-63 item 3. WHAT IS LEFT OF THE DAY'S AI BUDGET, BEFORE SHE ASKS.
// The sentence is the server's (server/org/aiBudget.js), the same one Atlas answers with when it is used up. Read when
// the panel opens and again after each answer (`after`). Nothing shows with AI off, or when it can't be read.
import { T } from "../shared";
import { apiFetch } from "../../api";
import { useLiveRead } from "../../lib/liveRead";

export default function BudgetLine({ after }) {
  // "org": the switch and the day's limit are Settings'. What each answer uses moves it through `after`.
  const { data: b } = useLiveRead("atlas.budget", ["org"], () => apiFetch("/atlas/agent/budget"), [after]);
  if (!b || !b.on) return null;
  return <div data-testid="atlas-budget" style={{ fontSize: 12.5, color: b.spent || b.low ? T.ink : T.ink3, fontWeight: b.spent || b.low ? 600 : 400, lineHeight: 1.45 }}>{b.sentence}</div>;
}
