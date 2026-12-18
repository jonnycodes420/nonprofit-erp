// email-builder/LayersTab.jsx · DONOR-3 item 1. THE EMAIL, AS LAYERS.
//
// The left pane's first tab: the email as a tree (shared/emailLayers.js reads it
// from the one list of blocks). Drag a row to reorder; open or close a section;
// hide a part (the eye); find a layer by name. The logo and the footer carry a
// lock: they come from Brand, so they never hide, move or go. Clicking a row
// selects it on the email, outlined and labelled.
import { useState, useMemo, Fragment } from "react";
import { T } from "../shared";
import { paneInput, paneNote } from "./controls";
import { layerTree, findLayers, moveLayer, setLayerHidden } from "../../../../shared/emailLayers.js";

const DRAG = "application/x-steward-layer";
// The icons, drawn (a glyph draws differently on every machine). 14 px, ink.
const PATHS = {
  frame: "M2.5 3.5h11v9h-11z M2.5 6.5h11",
  text: "M3 4h10 M3 7h10 M3 10h7",
  photo: "M2.5 3.5h11v9h-11z M4.5 10.5l3-3 2 2 1.5-1.5 2 2.5",
  button: "M2.5 5.5h11v5h-11z M6 8h4",
  quote: "M4 5h3v3H5l-1 3 M9 5h3v3h-2l-1 3",
  sign: "M2.5 11.5c2-4 3-4 4-1s2 3 3 0 2-3 4-1 M2.5 13.5h11",
  line: "M2.5 8h11",
  number: "M5 3l-1 10 M10 3 9 13 M3 6h10 M3 10h10",
  gift: "M2.5 6.5h11v7h-11z M8 6.5v7 M2.5 9h11 M8 6.5C6 3 4 4.5 5.5 6.5 M8 6.5c2-3.5 4-2 2.5 0",
  calendar: "M2.5 4h11v9.5h-11z M2.5 7h11 M5.5 2.5v3 M10.5 2.5v3",
  heart: "M8 13S2.5 9.5 2.5 6a2.75 2.75 0 0 1 5.5-.5A2.75 2.75 0 0 1 13.5 6C13.5 9.5 8 13 8 13z",
  play: "M2.5 3.5h11v9h-11z M7 6v4l3-2z",
  columns: "M2.5 3.5h11v9h-11z M8 3.5v9",
  link: "M6.5 9.5l3-3 M5 8 3.8 9.2a2 2 0 0 0 3 3L8 11 M11 8l1.2-1.2a2 2 0 0 0-3-3L8 5",
  code: "M5.5 4.5 2.5 8l3 3.5 M10.5 4.5l3 3.5-3 3.5",
  folder: "M2.5 4.5h4l1.5 1.5h5.5v7h-11z",
  lock: "M4.5 7.5h7v6h-7z M6 7.5V5.5a2 2 0 0 1 4 0v2",
  eye: "M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z M8 6.25a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5z",
  eyeOff: "M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z M2.5 2.5l11 11",
  caret: "M6 4l4 4-4 4",
  grip: "M6 4h.01 M10 4h.01 M6 8h.01 M10 8h.01 M6 12h.01 M10 12h.01",
};
export function LayerIcon({ name, size = 14, color = "currentColor", stroke = 1.4 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" style={{ flexShrink: 0, display: "block" }}>
      <path d={PATHS[name] || PATHS.frame} fill="none" stroke={color} strokeWidth={name === "grip" ? 2.2 : stroke} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// blocks: the editor's list (with _k). selected: { index, part } or null.
// onSelect(index, part): select a block (and a part of it) on the email.
// onChange(list, tag): a move or a hide, as one undo step; returns an error sentence or null.
export function LayersTab({ blocks, selected, onSelect, onChange, readOnly, say }) {
  const [q, setQ] = useState("");
  const [closed, setClosed] = useState(() => new Set());
  const [drag, setDrag] = useState(null);       // the node being dragged
  const [over, setOver] = useState(null);       // { key, after }
  const tree = useMemo(() => layerTree(blocks), [blocks]);
  const shown = useMemo(() => findLayers(tree, q), [tree, q]);
  const searching = !!q.trim();

  const apply = (r, sentence) => {
    if (r && r.error) { say(r.error); return; }
    const err = onChange(r, "layers");
    if (err) say(err); else if (sentence) say(sentence);
  };
  const hide = (node, on) => apply(setLayerHidden(blocks, node, on), on ? `${node.name} is hidden: it is in no preview, test or send. Show it again with the eye.` : `${node.name} is back in the email.`);
  const drop = (target, after) => {
    if (!drag || readOnly) return;
    apply(moveLayer(blocks, drag, target, after), `${drag.name} moved. Undo puts it back.`);
    setDrag(null); setOver(null);
  };
  const isSel = n => !!selected && ((n.kind === "block" && n.index === selected.index && selected.part == null)
    || (n.kind === "para" && n.index === selected.index && String(selected.part) === String(n.para))
    || (n.kind === "part" && n.index === selected.index && selected.part === n.part));

  const row = (n, depth, inHidden) => {
    const kids = n.children || [];
    const open = searching || !closed.has(n.key);
    const canHide = !n.locked && n.kind !== "part";
    const dim = n.hidden || inHidden;
    const on = isSel(n);
    const line = over && over.key === n.key;
    const draggable = !readOnly && !n.locked && n.kind !== "part";
    return (
      <Fragment key={n.key}>
        <div role="treeitem" aria-selected={on} aria-expanded={kids.length ? open : undefined} aria-level={depth + 1}
          data-testid={"layer-" + n.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")} data-layer-kind={n.kind} data-hidden={dim ? "1" : undefined} data-locked={n.locked ? "1" : undefined}
          draggable={draggable}
          onDragStart={e => { if (!draggable) return; try { e.dataTransfer.setData(DRAG, n.key); e.dataTransfer.effectAllowed = "move"; } catch { /* older browser */ } setDrag(n); }}
          onDragEnd={() => { setDrag(null); setOver(null); }}
          onDragOver={e => { if (!drag) return; e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); const after = e.clientY > r.top + r.height / 2; if (!over || over.key !== n.key || over.after !== after) setOver({ key: n.key, after }); }}
          onDragLeave={() => { if (over && over.key === n.key) setOver(null); }}
          onDrop={e => { e.preventDefault(); drop(n, over ? over.after : false); }}
          onClick={() => {
            if (n.kind === "section") { const first = n.children[0]; if (first) onSelect(first.index, null); return; }
            onSelect(n.index, n.kind === "para" ? n.para : n.kind === "part" ? n.part : null);
          }}
          style={{ display: "flex", alignItems: "center", gap: 6, padding: `6px 10px 6px ${10 + depth * 16}px`, cursor: draggable ? "grab" : "pointer", whiteSpace: "nowrap",
            background: on ? "rgba(13,92,58,0.09)" : "transparent", color: dim ? T.ink3 : T.ink, fontSize: 13, position: "relative",
            boxShadow: line ? `inset 0 ${over.after ? -2 : 2}px 0 ${T.green}` : on ? `inset 2px 0 0 ${T.green}` : "none" }}>
          {kids.length ? (
            <button type="button" aria-label={open ? `Close ${n.name}` : `Open ${n.name}`} data-testid={"layer-toggle-" + n.key}
              onClick={e => { e.stopPropagation(); setClosed(s => { const x = new Set(s); if (x.has(n.key)) x.delete(n.key); else x.add(n.key); return x; }); }}
              style={{ border: 0, background: "none", padding: 0, cursor: "pointer", color: T.ink3, lineHeight: 0, transform: open ? "rotate(90deg)" : "none", transition: "transform .1s" }}>
              <LayerIcon name="caret" size={12} />
            </button>
          ) : <span style={{ width: 12, flexShrink: 0 }} />}
          <span style={{ color: on ? T.green : T.ink3, lineHeight: 0 }}><LayerIcon name={n.icon} /></span>
          <span style={{ fontWeight: n.kind === "section" || (n.kind === "block" && depth === 0) ? 600 : 500, textDecoration: dim ? "line-through" : "none", flexShrink: 0 }}>{n.name}</span>
          {n.detail && <span style={{ color: T.ink3, overflow: "hidden", textOverflow: "ellipsis", minWidth: 0, flex: "0 1 auto" }}>{n.detail}</span>}   {/* the name never truncates; the detail gives way */}
          <span style={{ flex: 1 }} />
          {n.locked && <span title="From Brand: changes everywhere at once" aria-label="Locked, from Brand" data-testid="layer-lock" style={{ color: T.gold, lineHeight: 0 }}><LayerIcon name="lock" size={13} /></span>}
          {canHide && !readOnly && (
            <button type="button" aria-label={n.hidden ? `Show ${n.name}` : `Hide ${n.name}`} aria-pressed={!!n.hidden} data-testid={"layer-eye-" + n.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}
              onClick={e => { e.stopPropagation(); hide(n, !n.hidden); }}
              style={{ border: 0, background: "none", padding: 2, cursor: "pointer", color: n.hidden ? T.ink : T.ink3, lineHeight: 0, opacity: n.hidden || on ? 1 : 0.55 }}>
              <LayerIcon name={n.hidden ? "eyeOff" : "eye"} size={14} />
            </button>
          )}
        </div>
        {kids.length > 0 && open && kids.map(c => row(c, depth + 1, dim))}
      </Fragment>
    );
  };

  return (
    <div data-testid="builder-layers" style={{ display: "flex", flexDirection: "column", minHeight: "100%" }}>
      {/* A sent email can't change, so it has no field at all: the tree is there to read (fix39). */}
      {!readOnly && <div style={{ padding: "12px 14px 8px" }}>
        <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Find a layer" aria-label="Find a layer by name" data-testid="layers-find" style={paneInput} />
      </div>}
      <div role="tree" aria-label="The email's layers" style={{ flex: 1 }}>
        {shown.map(n => row(n, 0, false))}
        {!shown.length && <div style={{ ...paneNote, padding: "8px 14px" }}>No layer is called “{q.trim()}”.</div>}
      </div>
      <div data-testid="layers-note" style={{ ...paneNote, padding: "12px 14px 4px", borderTop: "1px solid " + T.bg2, marginTop: 10 }}>
        Drag to reorder. Locked layers come from Brand and change everywhere at once.
      </div>
    </div>
  );
}
