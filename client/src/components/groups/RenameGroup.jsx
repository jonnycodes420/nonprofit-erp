// client/src/components/groups/RenameGroup.jsx · FORMS-1 item 3. A GROUP'S NAME AND DESCRIPTION CAN BE CHANGED.
//
// Fleet (10 Dec): "Groups has no rename or edit for name or description anywhere." PATCH /groups/:id
// always took both (routes/groups.js); only the page had no way in. "Edit name" on a group's page opens
// this, saves through that route, and offers Undo with the name and description it had. A new name
// also keeps a group Atlas made (TIDY-1, renamed_at). Typing here asks before Cancel, Escape, Back
// or a refresh throws it away (FORMS-1 item 1, components/inputs/LeaveGuarded.jsx).
import { useState } from "react";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { errorMessage } from "../../lib/domainError";
import { offerUndo } from "../EditHistory";
import LeaveGuarded from "../inputs/LeaveGuarded";

const field = { border: "1px solid " + T.hair, borderRadius: 8, padding: "7px 10px", fontSize: 13, background: T.bgCard, color: T.ink, fontFamily: "inherit" };
const primary = { background: T.greenDk, color: T.onFill, border: "none", borderRadius: 8, padding: "8px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" };
const quiet = { background: "transparent", color: T.ink, border: "1px solid " + T.hair, borderRadius: 8, padding: "7px 12px", fontSize: 13, cursor: "pointer", fontFamily: "inherit" };

export default function RenameGroup({ group, onCancel, onSaved }) {
  const [name, setName] = useState(group.name || "");
  const [description, setDescription] = useState(group.description || "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const save = async () => {
    const next = name.trim();
    if (!next) { setErr("Type a name for the group."); return; }
    setBusy(true); setErr("");
    const before = { name: group.name, description: group.description || "" };
    try {
      const g = await apiFetch(`/groups/${group.id}`, { method: "PATCH", body: JSON.stringify({ name: next, description: description.trim() }) });
      onSaved(g);
      offerUndo({ message: `Saved. The group is called ${g.name}.`,
        undoAction: async () => { const back = await apiFetch(`/groups/${group.id}`, { method: "PATCH", body: JSON.stringify(before) }); onSaved(back); return back; } }, "group");
    } catch (e) { setErr(errorMessage(e, "That did not save.")); setBusy(false); }
  };
  return (
    <LeaveGuarded onClose={onCancel} data-testid="group-rename" style={{ display: "flex", flexDirection: "column", gap: 8, margin: "0 0 12px", maxWidth: 560 }}>
      {leave => <>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, color: T.ink2 }}>Name
          <input data-testid="group-rename-name" value={name} maxLength={120} autoFocus onChange={e => setName(e.target.value)} style={field}
            onKeyDown={e => { if (e.key === "Enter") save(); }} />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, color: T.ink2 }}>Description
          <input data-testid="group-rename-description" value={description} placeholder="What it is for (optional)" onChange={e => setDescription(e.target.value)} style={field} />
        </label>
        {err && <div role="alert" style={{ fontSize: 13, color: T.ink }}>{err}</div>}
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" data-testid="group-rename-save" style={{ ...primary, opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button>
          <button type="button" data-testid="group-rename-cancel" style={quiet} disabled={busy} onClick={leave}>Cancel</button>
        </div>
      </>}
    </LeaveGuarded>
  );
}
