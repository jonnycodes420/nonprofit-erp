// client/src/components/atlas/BudgetLine.jsx · FIX-63 item 3. WHAT IS LEFT OF THE DAY'S AI BUDGET, BEFORE SHE ASKS.
// The sentence is the server's (server/org/aiBudget.js), the same one Atlas answers with when it is used up. Read when
// the panel opens and again after each answer (`after`). Nothing shows with AI off, or when it can't be read.
import { useState, useEffect } from "react";
import { T } from "../shared";
import { apiFetch } from "../../api";

export default function BudgetLine({ after }) {
  const [b, setB] = useState(null);
  useEffect(() => {
    let live = true;
    apiFetch("/atlas/agent/budget").then(r => { if (live) setB(r); }).catch(() => { if (live) setB(null); });
    return () => { live = false; };
  }, [after]);
  if (!b || !b.on) return null;
  return <div data-testid="atlas-budget" style={{ fontSize: 12.5, color: b.spent || b.low ? T.ink : T.ink3, fontWeight: b.spent || b.low ? 600 : 400, lineHeight: 1.45 }}>{b.sentence}</div>;
}
