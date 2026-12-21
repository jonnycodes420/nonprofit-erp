// email-builder/LayersTab.jsx · DONOR-3 item 1. THE EMAIL, AS LAYERS.
//
// The left pane's first tab: the email as a tree (shared/emailLayers.js reads it
// from the one list of blocks). Drag a row to reorder; open or close a section;
// hide a part (the eye); find a layer by name. No padlocks
// (FIX-68): what comes from Brand wears a "From Brand" tag, and the footer's address and
// unsubscribe link say "Required by law". The header stays first and the footer last, and
// a try at dragging either says why. Clicking a row selects it on the email.
import { useState, useMemo, Fragment } from "react";
import { T } from "../shared";
import { paneInput, paneNote } from "./controls";
import { LayerIcon } from "../LayerIcon";
import { BrandTag, LawTag } from "../BrandSheet";
export { LayerIcon };
import { layerTree, findLayers, moveLayer, setLayerHidden, staysSentence } from "../../../../shared/emailLayers.js";

const DRAG = "application/x-steward-layer";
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
    const stays = !readOnly && n.locked && n.kind === "block";   // a try at dragging it says why it stays
    return (
      <Fragment key={n.key}>
        <div role="treeitem" aria-selected={on} aria-expanded={kids.length ? open : undefined} aria-level={depth + 1}
          data-testid={"layer-" + n.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")} data-layer-kind={n.kind} data-hidden={dim ? "1" : undefined} data-locked={n.locked ? "1" : undefined}
          draggable={draggable || stays}
          onDragStart={e => { if (stays) { e.preventDefault(); say(staysSentence(n)); return; } if (!draggable) return; try { e.dataTransfer.setData(DRAG, n.key); e.dataTransfer.effectAllowed = "move"; } catch { /* older browser */ } setDrag(n); }}
          onDragEnd={() => { setDrag(null); setOver(null); }}
          onDragOver={e => { if (!drag) return; e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); const after = e.clientY > r.top + r.height / 2; if (!over || over.key !== n.key || over.after !== after) setOver({ key: n.key, after }); }}
          onDragLeave={() => { if (over && over.key === n.key) setOver(null); }}
          onDrop={e => { e.preventDefault(); drop(n, over ? over.after : false); }}
          onClick={() => {
            if (n.kind === "section") { const first = n.children[0]; if (first) onSelect(first.index, null); return; }
            onSelect(n.index, n.kind === "para" ? n.para : n.kind === "part" ? n.part : null);
          }}
          style={{ display: "flex", alignItems: "center", gap: n.from === "law" ? "4px 6px" : 6, flexWrap: n.from === "law" ? "wrap" : "nowrap", padding: `6px 10px 6px ${10 + depth * 16}px`, cursor: draggable ? "grab" : "pointer", whiteSpace: "nowrap",
            background: on ? "rgba(13,92,58,0.09)" : "transparent", color: dim ? T.ink3 : T.ink, fontSize: 13, position: "relative",
            boxShadow: line ? `inset 0 ${over.after ? -2 : 2}px 0 ${T.greenLine}` : on ? `inset 2px 0 0 ${T.greenLine}` : "none" }}>
          {kids.length ? (
            <button type="button" aria-label={open ? `Close ${n.name}` : `Open ${n.name}`} data-testid={"layer-toggle-" + n.key}
              onClick={e => { e.stopPropagation(); setClosed(s => { const x = new Set(s); if (x.has(n.key)) x.delete(n.key); else x.add(n.key); return x; }); }}
              style={{ border: 0, background: "none", padding: 0, cursor: "pointer", color: T.ink3, lineHeight: 0, transform: open ? "rotate(90deg)" : "none", transition: "transform .1s" }}>
              <LayerIcon name="caret" size={12} />
            </button>
          ) : <span style={{ width: 12, flexShrink: 0 }} />}
          <span style={{ color: on ? T.greenText : T.ink3, lineHeight: 0 }}><LayerIcon name={n.icon} /></span>
          <span style={{ fontWeight: n.kind === "section" || (n.kind === "block" && depth === 0) ? 600 : 500, textDecoration: dim ? "line-through" : "none", flexShrink: 0 }}>{n.name}</span>
          {n.detail && <span style={{ color: T.ink3, overflow: "hidden", textOverflow: "ellipsis", minWidth: 0, flex: "0 1 auto" }}>{n.detail}</span>}   {/* the name never truncates; the detail gives way */}
          <span style={{ flex: 1 }} />
          {n.from === "brand" && <BrandTag />}{n.from === "law" && <LawTag />}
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
      <div data-testid="layers-note" style={{ ...paneNote, padding: "12px 14px 4px", borderTop: "1px solid " + T.hair, marginTop: 10 }}>
        Drag to reorder. The header stays first and the footer last. A layer <b>from Brand</b> changes in every email at once.
      </div>
    </div>
  );
}
