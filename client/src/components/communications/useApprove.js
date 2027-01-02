// communications/useApprove.js · FIX-134. AN ADMIN'S YES TO AN EMAIL THAT WAITS FOR ONE, from the list and from the editor.
import { useEffect, useRef } from "react";
import { apiFetch } from "../../api";
import { errorMessage } from "../../lib/domainError";
import { offerUndo } from "../EditHistory";
import { isElsewhere, notApproved } from "./changedElsewhere";
import { approveTime, boxZone, timeOf } from "./timeBox";
import { askApprove, sayNo } from "./whoGetsIt";

// `here`, `still`, `save` and `elsewhere` are the editor's own (useCampaignSave.js). `onDone` closes it. `onStale` reads the
// list again when somebody changed the email, or who gets it, first. `openRow` is the row open in the list.
export function useApprove({ readWho, openRow, editingId, here, still, save, elsewhere, form, payloadOf, donorOnlyCopy, asksForGift, missing, onDone, onStale }) {
  // FIX-134: the box says who gets it and when (FIX-181's mark of them comes back with the yes), and the yes names the version she read.
  const approveYes = async (id, version, mark) => {
    const r = await apiFetch(`/campaigns/${id}/approve`, { method: "POST", body: JSON.stringify({ mark, version }) });
    offerUndo({ message: r.sentence, undoAction: async () => { const x = await apiFetch(`/campaigns/${id}/unapprove`, { method: "POST", body: "{}" }); return x; } }, "approval");
  };
  // The list reads itself again while a row is open. Her yes is to the email as it was when she opened the row, so that version is kept.
  const read = useRef({}), openId = openRow ? openRow.id : null, openVersion = openRow ? openRow.version : null;
  useEffect(() => { if (read.current.id !== openId || !read.current.version) read.current = { id: openId, version: openVersion }; }, [openId, openVersion]);
  const approveCampaign = async c => {
    const version = read.current.id === c.id ? read.current.version : c.version;
    try {
      const yes = await askApprove({ readWho: () => readWho(c.id), at: c.scheduled_at, passed: () => !!c.scheduled_at && new Date(c.scheduled_at) <= new Date() });
      if (yes) { await approveYes(c.id, version, yes.mark); await yes.finish(c.id); }
    } catch (e) {
      sayNo("Not approved", isElsewhere(e) ? notApproved(e) : errorMessage(e));
      if (isElsewhere(e) || e.error === "audience_changed") onStale();
    }
  };
  // In the editor, what she changed is saved first and goes on waiting. Cancel saves nothing. True once her changes are saved.
  const approving = useRef(false);
  const approveHere = async (email, edited) => {
    if (approving.current) return;
    if (!form.name.trim()) return missing("name");
    const mine = here(), id = editingId, time = timeOf(form);
    let payload = null, saved = false; approving.current = true;
    try {
      const yes = await askApprove({ readWho: () => readWho(id), at: form.scheduledAt, passed: () => approveTime(form).passed, zone: boxZone(form), changed: edited ? { segment: form.seg, donorOnlyCopy, asksForGift, campaignId: id } : null });
      if (!yes || !still(mine)) return;
      if (approveTime(form).bad) return missing("time", approveTime(form).bad);   // a time she typed can pass while the box is open too
      payload = payloadOf(email, "awaiting_approval", time);
      if (edited) { if (!(await save(payload, time))) return; saved = true; }
      await approveYes(id, mine.row.version, yes.mark);
      await yes.finish(id).catch(e => sayNo("Not turned on", e.message));   // FIX-322: it is approved either way
      if (still(mine)) onDone();
    } catch (e) { if (payload && isElsewhere(e)) await elsewhere(e, payload, time, mine); else sayNo("Not approved", errorMessage(e)); }
    finally { approving.current = false; }
    return saved;
  };

  return { approveCampaign, approveHere };
}
