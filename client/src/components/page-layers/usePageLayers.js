// page-layers/usePageLayers.js · DONOR-2 item 1. THE PAGE EDITOR'S LAYERS, AS ONE HOOK.
//
// The tree (shared/pageLayers.js), what is selected, and the three changes a
// person makes in Layers, each written where that page keeps it:
//   · a block's place and whether it is hidden: the block list (a Classic,
//     volunteer or membership page draws its blocks in that order);
//   · a look's section order and anything else hidden: the drafted design's
//     `layers`, published with the rest of the design.
// Both are drafts until Publish, like every other change in the editor.
//
// surface: "give" | "volunteer" | "membership"; design: the drafted design;
// widgets: the block list; labels: { type: label };
// setWidgets(next): save the block list; setDesign(next): save the design.
import { useMemo, useState, useCallback } from "react";
import { layerTree, ownBlocks, moveId, toggleHidden, normalizeLayers } from "../../../../shared/pageLayers.js";

// FIX-299: the end of the blocks, before the page's own footer when it has one.
export const endOf = list => list.length - (list.length && list[list.length - 1].type === "pagefooter" ? 1 : 0);
// The block list with one block moved a place up or down among the blocks the page draws in its band: a volunteer page's
// shifts and sign-up sit above it, so trading places with one of those would move nothing. Null when there is no place to go.
export function stepBlock(kind, list, id, dir) {
  const own = ownBlocks(kind, list), seen = own.some(w => w.id === id) ? own : list;
  const i = seen.findIndex(w => w.id === id), other = seen[i + dir];
  if (i < 0 || !other) return null;
  return list.map(w => (w === seen[i] ? other : w === other ? seen[i] : w));
}

export function usePageLayers({ surface, design, widgets, labels, setWidgets, setDesign }) {
  const look = design && design.look && design.look !== "classic" ? design.look : null;
  const layers = design && design.layers;
  const tree = useMemo(() => layerTree(surface, { look, layers, widgets, labels }), [surface, look, layers, widgets, labels]);
  const [sel, setSel] = useState(null);

  // The selected layer, with the section it sits in (for the crumb).
  const node = useMemo(() => {
    if (!sel) return null;
    for (const s of tree) {
      if (s.id === sel) return { ...s, section: null };
      const p = s.parts.find(x => x.id === sel);
      if (p) return { ...p, section: s.name };
    }
    return null;
  }, [sel, tree]);

  const move = useCallback((id, beforeId) => {
    if (id.startsWith("w:")) {
      const list = Array.isArray(widgets) ? widgets.slice() : [];
      const from = list.findIndex(w => "w:" + w.id === id);
      if (from < 0) return;
      const [moved] = list.splice(from, 1);
      // Before another block; before a fixed region that follows the blocks (the
      // trust panel), or nothing, means the end of the blocks.
      // FIX-299: before a section that sits above the blocks (a look's ask or story photo) means the first of them.
      const ids = tree.map(s => s.id), above = beforeId && !beforeId.startsWith("w:") && ids.indexOf(beforeId) < ids.findIndex(x => x.startsWith("w:"));
      const to = above ? (list[0] && list[0].type === "pageheader" ? 1 : 0) : beforeId && beforeId.startsWith("w:") ? list.findIndex(w => "w:" + w.id === beforeId) : -1;
      list.splice(to < 0 ? endOf(list) : to, 0, moved);
      setWidgets(list);
      return;
    }
    const order = moveId(tree.map(s => s.id), id, beforeId).filter(x => !x.startsWith("w:"));   // FIX-299: a block's place is the block list's
    setDesign({ ...(design || {}), layers: { ...normalizeLayers(layers), order } });
  }, [widgets, tree, design, layers, setWidgets, setDesign]);

  const hide = useCallback((id, on) => {
    if (id.startsWith("w:")) {
      setWidgets((Array.isArray(widgets) ? widgets : []).map(w => {
        if ("w:" + w.id !== id) return w;
        const next = { ...w };
        if (on) next.hidden = true; else delete next.hidden;
        return next;
      }));
      return;
    }
    setDesign({ ...(design || {}), layers: toggleHidden(layers, id, on) });
  }, [widgets, design, layers, setWidgets, setDesign]);

  // Select a layer by id; a part this page doesn't have selects its section.
  const select = useCallback(id => {
    if (!id) { setSel(null); return; }
    const has = x => tree.some(s => s.id === x || s.parts.some(p => p.id === x));
    const sec = String(id).split(".")[0];
    setSel(has(id) || sec.startsWith("w:new_") ? id : has(sec) ? sec : null);   // FIX-299: a block just added is in the tree a moment later
  }, [tree]);

  return { tree, look, layers: normalizeLayers(layers), sel, select, setSel, node, move, hide };
}

// FIX-299: the first save gives a new block its lasting id; what was selected by the old one stays selected, so its settings
// don't close under her. `mine` is the list as sent, `saved` the server's copy of it.
export const sameBlock = (mine, saved) => id => {
  const i = mine.findIndex(w => id === w.id || id === "w:" + w.id), now = i >= 0 && mine.length === saved.length && saved[i].id;
  return !now ? id : id === mine[i].id ? now : "w:" + now;
};

// What a click on the page selects: the innermost marked layer, or the inline
// field being typed in (the headline and the story are typed in the page).
const INLINE = { headline: "hero.headline", story: "hero.lede" };
// DONOR-2 F11: a page saved before blocks carried ids opens with each block named, so every block is a layer.
// The name is the editor's own new_ id; the next draft save gives it a wid_ id (server/give/helpers.js).
export function withBlockIds(list) {
  return (Array.isArray(list) ? list : []).map(w => (w && typeof w === "object" && !w.id ? { ...w, id: "new_" + Math.random().toString(36).slice(2, 10) } : w));
}
export function layerAt(target) {
  if (!target || !target.closest) return null;
  const inline = target.closest("[data-inline]");
  if (inline && INLINE[inline.getAttribute("data-inline")]) return INLINE[inline.getAttribute("data-inline")];
  const el = target.closest("[data-layer]");
  return el ? el.getAttribute("data-layer") : null;
}
// Donate.jsx names what was clicked on a Classic page (its onPick fields).
export const PICK_LAYER = { header: "hero", photo: "hero.photo", amounts: "ask.amounts", goal: "ask.goal", trust: "trust", ways: "ways" };
