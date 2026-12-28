// donors/ViewActions.jsx · FIX-102. SAVE, UPDATE, SAVE AS NEW AND DELETE A VIEW, FROM THE LINE OF FILTERS OR FROM LIST OPTIONS.
//
// A view is a name for a set of columns, filters and a sort ("Major donors, Lexington"). It is opened from the tabs or
// More lists. LIST-6 item 4: an edited view of her own offers Update (the same view, changed) beside Save as new.
import { useState } from "react";
import { T } from "../shared";
import { askConfirm } from "../ConfirmDialog";   // SAFE-EDIT-1 item 5
import { BTN, LINK, MenuItem } from "./MenuPanel";

export function ViewActions({ views, activeId, edited, onSave, onUpdate, onDelete: deleteView, at = "line", onDone }) {
  // SAFE-EDIT-1 item 5: deleting a saved view asks first (it went on one click). "Keep it" changes nothing.
  const onDelete = async v => {
    if (!(await askConfirm({ title: `Delete the view "${v.name}"?`, body: "Only the saved filters and columns go. Nobody in it is changed.", yes: "Delete view", no: "Keep it", danger: true }))) return;
    return deleteView(v);
  };
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const active = (views || []).find(v => v.id === activeId) || null;
  const hers = active && active.mine ? active : null;
  const menu = at === "menu";
  const id = k => (menu ? "dir-view-" : "line-view-") + k;
  const run = async (fn, fallback) => {
    setMsg(""); setBusy(true);
    try { await fn(); return true; }
    catch (e) { setMsg((e && e.sentence) || (e && e.message) || fallback); return false; }   // POLISH-11 item 4: a refusal says why, here
    finally { setBusy(false); }
  };
  const save = async () => {
    const n = name.trim();
    if (!n || busy) return;
    if (await run(() => onSave(n), "That view did not save.")) { setNaming(false); setName(""); if (onDone) onDone(); }
  };
  const Act = ({ k, label, onClick }) => (menu ? <MenuItem label={label} data-testid={id(k)} disabled={busy} onClick={onClick} /> : <button type="button" data-testid={id(k)} disabled={busy} onClick={onClick} style={LINK}>{label}</button>);
  if (naming) return (
    <span style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", ...(menu ? { padding: "9px 0", borderBottom: "1px solid " + T.hair } : {}) }}>
      <input autoFocus data-testid={id("name")} value={name} maxLength={80} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === "Enter") save(); if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setNaming(false); } }}
        placeholder="Major donors, Lexington" aria-label="Name this view" style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 9, height: 36, padding: "0 12px", color: T.ink, fontSize: 14, fontFamily: "inherit", boxSizing: "border-box", flex: "1 1 160px", minWidth: 0 }} />
      <button type="button" data-testid={id("save")} onClick={save} disabled={!name.trim() || busy} title={name.trim() ? undefined : "Give the view a name first"} style={{ ...BTN, height: 36, background: T.greenDk, border: "none", color: T.onFill, opacity: name.trim() ? 1 : 0.55 }}>Save view</button>
      <button type="button" onClick={() => { setNaming(false); setName(""); setMsg(""); }} style={{ ...LINK, color: T.ink2 }}>Cancel</button>
      {msg && <span role="alert" style={{ fontSize: 13, color: T.ink, flexBasis: "100%" }}>{msg}</span>}
    </span>
  );
  return (
    <>
      {hers && edited && onUpdate && Act({ k: "update", label: `Update “${hers.name}”`, onClick: () => run(() => onUpdate(hers), "That view did not update.").then(done => { if (done && onDone) onDone(); }) })}
      {Act({ k: hers && edited ? "save-new" : "start", label: hers && edited ? "Save as new" : "Save this view", onClick: () => { setMsg(""); setNaming(true); } })}
      {hers && Act({ k: "delete", label: menu ? `Delete “${hers.name}”` : "Delete this view", onClick: () => run(() => onDelete(hers), "That view was not deleted.") })}
      {msg && <span role="alert" style={{ fontSize: 13, color: T.ink }}>{msg}</span>}
    </>
  );
}
