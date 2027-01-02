// communications/useCampaignSave.js · FIX-164. THE ONE SAVE OF A CAMPAIGN'S EMAIL.
//
// Save draft, Schedule, Send, Ask an admin to approve and Send me a test all save here. Each names the version it started
// from. When a newer one is saved, nothing is written, she is told (changedElsewhere.js), and the save answers null, so
// none of the five carries on.
import { useRef, useState } from "react";
import { apiFetch } from "../../api";
import { errorMessage } from "../../lib/domainError";
import { reloadMailTypes } from "../../lib/mailTypes";
import { readZone } from "../../lib/orgClock";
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

  // `copyTime` is the time box as a save sends it (timeBox.js, FIX-222), for "Save a copy".
  // Saves wait for each other: a second press starts from what the first one saved. Resolves the campaign as saved, or
  // null when she was told a newer one is there. Any other refusal is thrown, as before.
  const save = async (payload, copyTime) => {
    const mine = open.current;
    const write = async () => {
      const row = mine.row;
      const r = await apiFetch(row ? `/campaigns/${row.id}` : "/campaigns", { method: row ? "PUT" : "POST", body: JSON.stringify({ ...payload, version: row ? row.version : undefined }) });
      mine.row = r;
      if (payload.status === "scheduled" && r.status !== "scheduled") reloadMailTypes();   // FIX-322: an admin approves first now, so the buttons say so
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
    const make = time => apiFetch("/campaigns", { method: "POST", body: JSON.stringify({ ...copy, scheduledAt: undefined, scheduledZone: undefined, ...time }) });
    try {
      const c = await make(copyTime).catch(x => { if (["schedule_in_past", "no_such_time", "time_unreadable"].includes(x.error)) return make({}); throw x; });
      offerUndo({ message: `Saved yours as ${c.name}. It is a draft.`, undoAction: () => apiFetch(`/campaigns/${c.id}`, { method: "DELETE" }) }, "campaign");
      if (still(mine)) onCopied();
    } catch (x) { say(errorMessage(x)); }
  };

  return { editingId, opens, here, still, save, elsewhere };
}

// An email opens as it is saved now: a list can be a minute behind what somebody else saved. `read(signal)` is the screen's
// own read, and with a signal api.js asks the server and never hands over an answer it already had. Resolves the campaign,
// or null when it couldn't be read, and then nothing opens. FIX-222: and on the organization's time zone as it is now.
export async function readToOpen(read, say, gone = "This email was deleted, so there is nothing to open.") {
  try { return (await Promise.all([read(AbortSignal.timeout(30000)), readZone()]))[0]; }
  catch (e) { say(e && e.status === 404 ? gone : "Steward couldn't read this email, so it didn't open it. Try again in a moment."); return null; }
}
