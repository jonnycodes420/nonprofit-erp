// donors/TrashPlans.jsx · FIX-93 item 3. A RUNNING PLAN IS SAID BEFORE SHE PRESSES MOVE TO TRASH.
// The server's sentence (POST /donors/trash-check), and Stop the plan: the same cancel Recurring giving makes. Steward never
// stops one by itself, and nobody goes to the Trash while one runs (THREAD-3), so the choice is hers: stop it, or archive.
import { useState } from "react";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { askConfirm } from "../ConfirmDialog";
import { errorMessage } from "../../lib/domainError";

export function TrashPlans({ check, onStopped, onArchive }) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState("");
  if (!check || !check.planSentence) return null;
  const plans = check.plans || [], one = check.count === 1;
  const stop = async () => {
    if (!(await askConfirm({ title: plans.length === 1 ? `Stop ${plans[0].name}'s plan?` : `Stop these ${plans.length} plans?`, body: "The card won't be charged again, and Steward emails them to say so.", yes: plans.length === 1 ? "Stop the plan" : "Stop the plans", no: "Keep it running", danger: true }))) return;
    setBusy(true); setErr("");
    let failed = false;
    try { for (const p of plans) await apiFetch(`/recurring/subs/${encodeURIComponent(p.id)}/cancel`, { method: "POST", body: "{}" }); }
    catch (e) { failed = true; setErr(`${plans.length === 1 ? "The plan" : "At least one plan"} did not stop, so the card will keep being charged. ${errorMessage(e, "Try again.")}`); }
    setBusy(false); onStopped({ failed });   // failed: the caller counts again without clearing this, so the error stays
  };
  // `onArchive` answers the error's sentence, or nothing when it is done; the box stays open until it is.
  const archive = async () => {
    setBusy(true); setErr("");
    const said = await onArchive();
    setBusy(false); if (said) setErr(`They were not archived. ${said}`);
  };
  const btn = { background: T.white, color: T.ink, border: "1px solid " + T.ink, borderRadius: 8, padding: "7px 12px", fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" };
  return (
    <div data-testid="trash-plans" style={{ fontSize: 14, color: T.ink, lineHeight: 1.5, background: T.white, border: "1px solid " + T.gold600, borderRadius: 8, padding: "10px 12px" }}>
      <div data-testid="trash-plans-sentence" style={{ fontWeight: 700 }}>{check.planSentence}</div>
      {one && <>
        <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 4 }}>Stop the plan to move them to the Trash. Or archive them: they leave your lists and the gifts keep arriving.</div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
          <button type="button" data-testid="trash-plan-stop" disabled={busy} onClick={stop} style={btn}>{busy ? "Stopping…" : plans.length === 1 ? "Stop the plan" : "Stop the plans"}</button>
          {onArchive && <button type="button" data-testid="trash-plan-archive" disabled={busy} onClick={archive} style={btn}>Archive instead</button>}
        </div></>}
      {err && <div role="alert" data-testid="trash-plans-error" style={{ marginTop: 6 }}>{err}</div>}
    </div>);
}
