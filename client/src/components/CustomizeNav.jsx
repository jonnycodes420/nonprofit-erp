// NAV-1 §4 — CUSTOMIZE THE SIDEBAR, PER PERSON.
//
// Groups make the rail scannable for everybody; this makes it hers. Each item
// can be hidden, and moved within its group — never OUT of its group, because
// the groups are the thing that made the rail readable and a per-person
// shuffle across them would undo it for the one person it was meant to help.
//
// Three ways to move a row, because one of them is always the wrong one:
// the up/down buttons (a phone, a trackpad, a keyboard), and dragging (a mouse,
// at desktop width, constrained to the row's own group). "Reset to default"
// puts back the groups in NAV_GROUPS.
//
// Stored PER USER (users.nav_layout, through /me/nav-layout) and not per org:
// two people share an organisation and not a job, and the volunteer
// coordinator's rail is not the finance manager's.
import { useState } from "react";
import { T, Modal } from "./shared";
import { NavIcon } from "./NavIcon";
import { NEVER_HIDDEN } from "../lib/navGroups";
import { NavAddList } from "./NavAddList";   // NAV-2: everything else, each with Add

const rowStyle = (visible, dragOver) => ({
  display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap",   // a long name in Larger text moves the buttons down, never under them
  background: dragOver ? T.bg2 : T.white,
  border: `1px solid ${dragOver ? T.greenLine : T.bg3}`,
  borderRadius: 10, padding: "8px 10px", marginBottom: 6,
  opacity: visible ? 1 : 0.55,
});

const miniBtn = disabled => ({
  background: T.white, border: `1px solid ${T.bg3}`, borderRadius: 7,
  width: 26, height: 26, display: "flex", alignItems: "center", justifyContent: "center",
  color: disabled ? T.bg3 : T.ink2, fontSize: 12, lineHeight: 1,
  cursor: disabled ? "default" : "pointer", flexShrink: 0, padding: 0,
});

// NAV-1 (menu): the list itself, shared by this dialog (a person's sidebar)
// and Settings → Menu / super-admin (the org's, settings/OrgMenuEditor.jsx).
// NAV-2: it lists what is ON the sidebar, each with Take off; what is not is
// the second part, NavAddList (./NavAddList.jsx), each with Add. A move is
// between the entries shown: the step is counted in the whole group, so an
// entry that is off never sits in the way.
export function NavLayoutList({ groups: all, labelOf, onMove, onToggle, testId = "customize-nav" }) {
  const groups = (all || []).map(g => ({ ...g, items: g.items.filter(i => i.visible) }));
  const step = (gid, id, d) => {
    const g = groups.find(x => x.id === gid), full = (all.find(x => x.id === gid) || { items: [] }).items;
    const at = g.items.findIndex(i => i.id === id), to = g.items[at + d];
    if (to) onMove(gid, id, full.findIndex(i => i.id === to.id) - full.findIndex(i => i.id === id));
  };
  const [drag, setDrag] = useState(null);       // { groupId, id }
  const [over, setOver] = useState(null);       // id currently dragged onto

  const drop = (groupId, id) => {
    if (!drag || drag.groupId !== groupId || drag.id === id) { setDrag(null); setOver(null); return; }
    const g = all.find(x => x.id === groupId);
    const from = g.items.findIndex(i => i.id === drag.id);
    const to = g.items.findIndex(i => i.id === id);
    onMove(groupId, drag.id, to - from);
    setDrag(null); setOver(null);
  };
  return (
    <div data-testid={testId}>
      {groups.map(g => g.items.length === 0 ? null : <div key={g.id} style={{ marginBottom: 14 }}>
        <div style={{ fontSize: 9.5, fontWeight: 800, 
          color: T.ink3, marginBottom: 6 }}>{g.label || (g.bottom ? "Bottom of the sidebar" : "Top of the sidebar")}</div>
        {g.items.map((it, idx) => {
          const pinned = NEVER_HIDDEN.has(it.id);
          const name = labelOf(it.id);
          return <div key={it.id} data-nav-row={it.id} draggable
            onDragStart={() => setDrag({ groupId: g.id, id: it.id })}
            onDragEnd={() => { setDrag(null); setOver(null); }}
            onDragOver={e => { if (drag && drag.groupId === g.id) { e.preventDefault(); setOver(it.id); } }}
            onDragLeave={() => setOver(o => o === it.id ? null : o)}
            onDrop={e => { e.preventDefault(); drop(g.id, it.id); }}
            style={rowStyle(it.visible, over === it.id && drag && drag.groupId === g.id)}>
            <span aria-hidden="true" style={{ color: T.ink3, fontSize: 13, cursor: "grab", letterSpacing: "0.1em" }}>⋮⋮</span>
            <span style={{ color: it.visible ? T.ink : T.ink3, display: "flex" }}><NavIcon id={it.id} size={17} /></span>
            <span style={{ flex: "1 0 auto", fontSize: 13.5, fontWeight: 600, color: it.visible ? T.ink : T.ink3 }}>{name}</span>
            <button type="button" aria-label={`Move ${name} up`} disabled={idx === 0}
              onClick={() => step(g.id, it.id, -1)} style={miniBtn(idx === 0)}>↑</button>
            <button type="button" aria-label={`Move ${name} down`} disabled={idx === g.items.length - 1}
              onClick={() => step(g.id, it.id, 1)} style={miniBtn(idx === g.items.length - 1)}>↓</button>
            {pinned
              ? <span style={{ fontSize: 11, color: T.ink3, fontWeight: 600, minWidth: 52, textAlign: "right" }}>Always on</span>
              : <button type="button" data-nav-toggle={it.id} aria-pressed={!it.visible}
                  onClick={() => onToggle(it.id, !it.visible)}
                  style={{ background: "none", border: "none", color: T.greenText, fontSize: 12, fontWeight: 700,
                           cursor: "pointer", minWidth: 52, marginLeft: "auto", textAlign: "right", padding: 0 }}>
                  Take off
                </button>}
          </div>;
        })}
      </div>)}
    </div>
  );
}

// SETTINGS-1: the editor itself, the same one in the dialog (from the Settings menu) and in Settings, Your
// preferences, Your menu. In a page it brings its own words and Reset; the dialog has those in its frame.
const WORDS = "Take off what you don't use, add what you do, and put it where you want it. This is yours alone: nobody else in your organization sees these changes.";
const Reset = ({ onReset }) => <button type="button" data-testid="nav-reset" onClick={onReset}
  style={{ background: T.white, border: `1.5px solid ${T.bg3}`, borderRadius: 10, padding: "8px 14px", color: T.ink2, fontSize: 12.5, fontWeight: 700, cursor: "pointer" }}>
  Reset to default
</button>;

export function CustomizeNavBody({ groups, labelOf, onMove, onToggle, onReset, error, inDialog }) {
  return <div data-testid="customize-nav-body" style={{ maxWidth: 520 }}>
    {!inDialog && <p style={{ fontSize: 13.5, color: T.ink2, lineHeight: 1.55, margin: "0 0 14px" }}>{WORDS}</p>}
    {error && <div role="status" style={{ background: T.brassDeep, color: T.inkInverse, borderRadius: 10, padding: "8px 12px",
      fontSize: 12.5, marginBottom: 12 }}>{error}</div>}
    <NavLayoutList groups={groups} labelOf={labelOf} onMove={onMove} onToggle={onToggle} />
    <NavAddList groups={groups} labelOf={labelOf} onAdd={id => onToggle(id, true)}
      empty="Everything your organization shows is on your sidebar." />
    <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.6 }}>
      Home and Settings stay on the rail: one is where every link lands, and the other is where
      you undo a mistake. An item you take off is still reachable from search and from every link to it.
    </div>
    {!inDialog && <div style={{ marginTop: 14 }}><Reset onReset={onReset} /></div>}
  </div>;
}

export function CustomizeNav({ groups, labelOf, onMove, onToggle, onReset, onClose, error }) {
  return <Modal onClose={onClose} title="Customize the sidebar" width={460}
    subtitle={WORDS}
    footer={<div style={{ display: "flex", alignItems: "center", gap: 10 }}>
      <Reset onReset={onReset} />
      <div style={{ flex: 1 }} />
      <button type="button" onClick={onClose}
        style={{ background: T.greenDk, border: "none", borderRadius: 10, padding: "9px 20px",
                 color: T.onFill, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
        Done
      </button>
    </div>}>
    <CustomizeNavBody inDialog groups={groups} labelOf={labelOf} onMove={onMove} onToggle={onToggle} error={error} />
  </Modal>;
}
