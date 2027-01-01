// page-layers/PageLayersTab.jsx · DONOR-2 item 1. A PUBLIC PAGE, AS LAYERS.
//
// The page editor's left pane, first tab: the page as a tree of sections and
// their parts (shared/pageLayers.js reads it from the page). Drag a section to
// reorder it; open or close a section; hide a section or a part (the eye); find
// a layer by name. Parts that come from Brand (the logo, the tax line) wear a
// "From Brand" tag (FIX-68: never a padlock): they change in Brand, everywhere at
// once. A section that keeps its place says why when someone tries to drag it. Clicking
// a row selects that layer, outlined on the page, with only its settings on the
// right. The row drawing is the email's Layers tab's (DONOR-3), so the two
// editors read alike.
//
// tree:       layerTree(kind, page), with each node's `hidden` already applied
// selected:   the selected layer's id (a section's id or a part's id), or null
// onSelect(id)            select a layer
// onMove(id, beforeId)    move a section to sit before another (null: the end)
// onHide(id, hide)        hide or show a section or a part
import { useState, useMemo, Fragment } from "react";
import { T } from "../shared";
import { paneInput, paneNote } from "../email-builder/controls";
import { LayerIcon } from "../LayerIcon";
import { BrandTag } from "../BrandSheet";
import { findLayers, staysSentence } from "../../../../shared/pageLayers.js";

const DRAG = "application/x-steward-page-layer";
const ICON = {
  hero: "photo", ask: "gift", story: "photo", tiles: "gift", quote: "quote", footer: "frame", trust: "frame", ways: "link",
  when: "calendar", about: "text", tickets: "gift", log: "number", total: "number", who: "heart", progress: "gift", supporters: "heart",
  levels: "gift", join: "button", card: "frame", shifts: "calendar", signup: "button",
};
const BLOCK_ICON = { hero: "photo", image: "photo", gallery: "photo", richtext: "text", quote: "quote", video: "play", stats: "number", faq: "text",
  pageheader: "frame", pagefooter: "frame", goalbar: "gift", memberlevels: "gift", shiftpicker: "calendar", opportunities: "calendar", volsignup: "button" };
const iconOf = n => n.type ? (BLOCK_ICON[n.type] || "frame") : n.id.includes(".") ? (/photo/.test(n.id) ? "photo" : /logo/.test(n.id) ? "photo" : "text") : (ICON[n.id] || "frame");
export const layerTestId = name => String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export default function PageLayersTab({ tree, selected, onSelect, onMove, onHide, readOnly = false }) {
  const [q, setQ] = useState("");
  const [closed, setClosed] = useState(() => new Set());
  const [drag, setDrag] = useState(null);     // the section being dragged
  const [over, setOver] = useState(null);     // { id, after }
  const [why, setWhy] = useState("");         // why a section didn't move
  const shown = useMemo(() => findLayers(tree, q), [tree, q]);
  const searching = !!q.trim();
  const movable = n => !readOnly && !n.fixed && !n.pin;

  const drop = (target, after) => {
    if (drag && drag.id !== target.id && !movable(target)) setWhy(staysSentence(target));
    if (!drag || !movable(target) || drag.id === target.id) { setDrag(null); setOver(null); return; }
    // "After" the target is "before" the section that follows it in the page.
    const ids = tree.map(s => s.id);
    const i = ids.indexOf(target.id);
    const beforeId = after ? (ids.slice(i + 1).find(id => id !== drag.id) || null) : target.id;
    onMove(drag.id, beforeId);
    setDrag(null); setOver(null);
  };

  const row = (n, depth, inHidden, isPart) => {
    const kids = isPart ? [] : (n.parts || []);
    const open = searching || n.open || !closed.has(n.id);
    const dim = n.hidden || inHidden;
    const on = selected === n.id;
    const line = over && over.id === n.id;
    const canDrag = !isPart && movable(n);
    const stays = !readOnly && !isPart && !canDrag;   // a try at dragging it says why it stays
    const canHide = !readOnly && n.hideable;
    const tid = layerTestId(n.name);
    return (
      <Fragment key={n.id}>
        <div role="treeitem" aria-selected={on} aria-expanded={kids.length ? open : undefined} aria-level={depth + 1}
          data-testid={"page-layer-" + tid} data-layer-id={n.id} data-hidden={dim ? "1" : undefined} data-locked={n.locked ? "1" : undefined}
          draggable={canDrag || stays}
          onDragStart={e => { setWhy(""); if (stays) { e.preventDefault(); setWhy(staysSentence(n)); return; } if (!canDrag) return; try { e.dataTransfer.setData(DRAG, n.id); e.dataTransfer.effectAllowed = "move"; } catch { /* older browser */ } setDrag(n); }}
          onDragEnd={() => { setDrag(null); setOver(null); }}
          onDragOver={e => { if (!drag || isPart) return; e.preventDefault(); if (!movable(n)) { setOver(null); return; } const r = e.currentTarget.getBoundingClientRect(); const after = e.clientY > r.top + r.height / 2; if (!over || over.id !== n.id || over.after !== after) setOver({ id: n.id, after }); }}
          onDragLeave={() => { if (over && over.id === n.id) setOver(null); }}
          onDrop={e => { e.preventDefault(); if (!isPart) drop(n, over ? over.after : false); }}
          onClick={() => onSelect(n.id)}
          style={{ display: "flex", alignItems: "center", gap: 6, padding: `6px 10px 6px ${10 + depth * 16}px`, cursor: canDrag ? "grab" : "pointer", whiteSpace: "nowrap",
            background: on ? T.wash : "transparent", color: dim ? T.ink3 : T.ink, fontSize: 13, position: "relative", opacity: dim ? 0.7 : 1,
            boxShadow: line ? `inset 0 ${over.after ? -2 : 2}px 0 ${T.greenLine}` : on ? `inset 3px 0 0 ${T.mark}` : "none" }}>
          {kids.length ? (
            <button type="button" aria-label={open ? `Close ${n.name}` : `Open ${n.name}`} data-testid={"page-layer-toggle-" + tid}
              onClick={e => { e.stopPropagation(); setClosed(s => { const x = new Set(s); if (x.has(n.id)) x.delete(n.id); else x.add(n.id); return x; }); }}
              style={{ border: 0, background: "none", padding: 0, cursor: "pointer", color: T.ink3, lineHeight: 0, transform: open ? "rotate(90deg)" : "none", transition: "transform .1s" }}>
              <LayerIcon name="caret" size={12} />
            </button>
          ) : <span style={{ width: 12, flexShrink: 0 }} />}
          <span style={{ color: on ? T.greenText : T.ink3, lineHeight: 0 }}><LayerIcon name={iconOf(n)} /></span>
          <span title={n.name} style={{ fontWeight: isPart ? 500 : 600, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{n.name}</span>
          {dim && n.hidden && <span style={{ color: T.ink3 }}>hidden</span>}
          {!dim && n.note && <span style={{ color: T.ink3, overflow: "hidden", textOverflow: "ellipsis", minWidth: 0, flex: "0 99 auto" }}>{n.note}</span>}
          <span style={{ flex: 1 }} />
          {(n.brand || (n.locked && !(n.parts || []).length)) && <BrandTag />}
          {canDrag && <span aria-hidden="true" style={{ color: T.ink3, lineHeight: 0, opacity: 0.6 }}><LayerIcon name="grip" size={12} /></span>}
          {canHide && (
            <button type="button" aria-label={n.hidden ? `Show ${n.name}` : `Hide ${n.name}`} aria-pressed={!!n.hidden} data-testid={"page-layer-eye-" + tid}
              onClick={e => { e.stopPropagation(); onHide(n.id, !n.hidden); }}
              style={{ border: 0, background: "none", padding: 2, cursor: "pointer", color: n.hidden ? T.ink : T.ink3, lineHeight: 0, opacity: n.hidden || on ? 1 : 0.55 }}>
              <LayerIcon name={n.hidden ? "eyeOff" : "eye"} size={14} />
            </button>
          )}
        </div>
        {kids.length > 0 && open && kids.map(c => row(c, depth + 1, dim, true))}
      </Fragment>
    );
  };

  return (
    <div data-testid="page-layers" style={{ display: "flex", flexDirection: "column", minHeight: "100%" }}>
      <div style={{ padding: "12px 14px 8px" }}>
        <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Find a layer" aria-label="Find a layer by name" data-testid="page-layers-find" style={paneInput} />
      </div>
      <div role="tree" aria-label="The page's layers" style={{ flex: 1 }}>
        {shown.map(n => row(n, 0, false, false))}
        {!shown.length && <div style={{ ...paneNote, padding: "8px 14px" }}>No layer is called “{q.trim()}”.</div>}
      </div>
      <div data-testid="page-layers-note" style={{ ...paneNote, padding: "12px 14px 4px", borderTop: "1px solid " + T.hair, marginTop: 10 }}>
        {why && <div role="status" data-testid="page-layers-why" style={{ color: T.ink, marginBottom: 6 }}>{why}</div>}
        Drag to reorder. A layer <b>from Brand</b> changes on every page at once. A hidden layer stays here, dimmed, and is left off the page.
      </div>
    </div>
  );
}

// The Add tab: the editor's own list of blocks (`blocks`), and on a look, a section she hid comes back
// from here too (FIX-299: a look draws her blocks below its form).
// (Moved out of PortalEditor.jsx by FIX-69, for its size.)
const BLOCKS_GO = { volunteer: "the shifts and the sign-up", membership: "the levels and Join" };   // FIX-299
export function PageAddPane({ look, tree, blocks, onShow, surface }) {
  if (!look) return <div data-testid="page-add" style={{ padding: "4px 2px" }}>{blocks}</div>;
  const hidden = (tree || []).filter(x => x.hidden);
  return (
    <div data-testid="page-add" style={{ padding: "12px 14px" }}>
      <div style={paneNote}>A section you hid comes back from here. Blocks you add show below {BLOCKS_GO[surface] || "the giving form"}.</div>
      {hidden.map(x => (
        <button key={x.id} type="button" data-testid={"page-add-" + x.id} onClick={() => onShow(x.id)}
          style={{ display: "block", width: "100%", textAlign: "left", background: T.white, border: "1px solid " + T.bg3, borderRadius: 10, padding: "8px 12px", marginTop: 8, cursor: "pointer", fontFamily: "inherit", fontSize: 13, fontWeight: 700, color: T.ink }}>
          + {x.name}
        </button>
      ))}
      {!hidden.length && <div style={{ ...paneNote, marginTop: 8 }}>Every section is on the page.</div>}
      <div style={{ marginTop: 12 }}>{blocks}</div>
    </div>
  );
}
