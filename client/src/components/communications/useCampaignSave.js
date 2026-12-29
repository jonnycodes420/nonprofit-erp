// communications/useCampaignSave.js · FIX-164. THE ONE SAVE OF A CAMPAIGN'S EMAIL.
//
// Save draft, Schedule, Send, Ask an admin to approve and Send me a test all save here. Each names the version it started
// from. When a newer one is saved, nothing is written, she is told (changedElsewhere.js), and the save answers null, so
// none of the five carries on.
import { useRef, useState } from "react";
import { apiFetch } from "../../api";
import { errorMessage } from "../../lib/domainError";
import { offerUndo } from "../EditHistory";
import { isElsewhere, askElsewhere } from "./changedElsewhere";

export function useCampaignSave({ inEditor, onNewer, onCopied, say }) {
  // `open` is one opening of the editor and the campaign as it was last read or saved there. A late answer belongs to the
  // opening that asked, never to the email she has gone on to.
  const open = useRef({ row: null, last: Promise.resolve() });
  const [editingId, setEditingId] = useState(null);

  // This opening, to ask later whether she is still in it. Whatever a late answer would do to the screen waits on that.
  const here = () => open.current;
  const still = mine => open.current === mine && inEditor();

  // The campaign the editor is opening on. One without an id is a new email.
  const opens = campaign => {
    const row = campaign && campaign.id ? campaign : null;
    open.current = { row, last: Promise.resolve() };
    setEditingId(row ? row.id : null);
  };

  // Saves wait for each other: a second press starts from what the first one saved. Resolves the campaign as saved, or
  // null when she was told a newer one is there. Any other refusal is thrown, as before.
  const save = async (payload, copyTime) => {
    const mine = open.current;
    const put = (row, body) => apiFetch(`/campaigns/${row.id}`, { method: "PUT", body: JSON.stringify({ ...body, version: row.version }) });
    const noAnswer = body => e => { if (!e.status && body.status === "draft") mine.lost = body; throw e; };
    const write = async () => {
      // Her last draft save got no answer. Sent again first: if it landed it is hers, not a newer one to ask her about.
      if (mine.lost) { const lost = mine.lost; mine.lost = null; mine.row = await put(mine.row, lost).catch(noAnswer(lost)); }
      const row = mine.row;
      const r = await (row ? put(row, payload).catch(noAnswer(payload)) : apiFetch("/campaigns", { method: "POST", body: JSON.stringify(payload) }));
      mine.row = r;
      if (open.current === mine) setEditingId(r.id);
      return r;
    };
    const going = mine.last.then(write);
    mine.last = going.catch(() => {});
    try { return await going; }
    catch (e) { if (!isElsewhere(e)) throw e; await elsewhere(e, payload, copyTime, mine); return null; }
  };

  // `mine`: the opening this is about. Once she has gone on, nothing here moves her off what she is doing now.
  const elsewhere = async (e, payload, copyTime, mine) => {
    const from = mine.row && mine.row.id, go = await askElsewhere(e, still(mine) ? null : payload.name);
    if (go === "newer" && still(mine)) onNewer(e.campaign);
    if (go !== "copy") return;
    // Hers, whole and always a draft, whichever button she pressed. A time that has gone since is left out: the email
    // that went may be the very one she had scheduled.
    const copy = { ...payload, status: "draft", name: "Copy of " + payload.name, asking: undefined, copyOf: from };
    const make = scheduledAt => apiFetch("/campaigns", { method: "POST", body: JSON.stringify({ ...copy, scheduledAt }) });
    try {
      const c = await make(copyTime || undefined).catch(x => { if (x.error === "schedule_in_past") return make(undefined); throw x; });
      offerUndo({ message: `Saved yours as ${c.name}. It is a draft.`, undoAction: () => apiFetch(`/campaigns/${c.id}`, { method: "DELETE" }) }, "campaign");
      if (still(mine)) onCopied();
    } catch (x) { say(errorMessage(x)); }
  };

  return { editingId, opens, here, still, save, elsewhere };
}

// An email opens as it is saved now: a list can be a minute behind what somebody else saved. `read(signal)` is the screen's
// own read, and with a signal api.js asks the server and never hands over an answer it already had. Resolves the campaign,
// or null when it couldn't be read, and then nothing opens.
export async function readToOpen(read, say) {
  try { return await read(AbortSignal.timeout(30000)); }
  catch (e) { say(e && e.status === 404 ? "This email was deleted, so there is nothing to open." : "Steward couldn't read this email, so it didn't open it. Try again in a moment."); return null; }
}
