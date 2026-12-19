// shared/emailLayers.js · DONOR-3 item 1. THE EMAIL, AS LAYERS.
//
// Pure: the browser draws the Layers tab from it and the tests read it. The email
// is still ONE list of blocks (BUILDER-1); a layer is a way of reading that list:
//
//   a section   blocks side by side that carry the same `section` name ("Letter")
//   a block     one block: the Header, the Opening (a hero), a Give button, a Quote
//   a part      a paragraph of a text block (Greeting, Paragraph 2), or a part of
//               the Opening (Top photo, Headline, Small line), or the Logo
//
// What a layer can do: move (drag), open or close, hide, be found by name. A hidden
// block or paragraph carries `hidden: true` and is drawn nowhere: not in the
// preview, not in a test, not in a send (shared/emailBlocks.js skips it). The
// Header (the logo) and the Footer (address and unsubscribe) are LOCKED: they
// never hide and never go (the header comes from Brand), and the footer is drawn in every
// email whatever the blocks say. The tax lines of a receipt are locked too.

const GREETING = /^\s*(dear|hi|hello|hey|greetings|good (?:morning|afternoon|evening))\b/i;
const short = (s, n = 28) => { const t = String(s || "").replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (w, k) => `{${k.replace(/_/g, " ")}}`).replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t; };
export const isLockedBlock = b => !!b && (b.type === "header" || b.type === "footer" || b.locked === true);
const firstText = b => (Array.isArray(b && b.blocks) ? b.blocks : []).find(p => p && !p.hidden);

import { countLabel } from "./countWords.js";   // the one plural (palette guard)

// The icon each layer row carries (the Layers tab draws these names as SVG).
const ICON = {
  header: "frame", footer: "frame", hero: "frame", richtext: "text", image: "photo", photos2: "photo", button: "button", quote: "quote",
  signature: "sign", divider: "line", stats: "number", giftsummary: "gift", event: "calendar", givingpage: "heart", video: "play",
  columns: "columns", box: "frame", social: "link", code: "code",
};
// One name per kind of block: the Add tab's tiles and the Layers tab read this same table
// (client/src/components/email-builder/Panes.jsx), so a block is never called two things.
export const BLOCK_NAME = {
  richtext: "Text", image: "Image", photos2: "Two photos", quote: "Quote", divider: "Divider", stats: "Stats", giftsummary: "Gift summary", event: "Event",
  givingpage: "Giving page", video: "Video", columns: "Columns", box: "Box", social: "Social", code: "Code", signature: "Signature", button: "Button",
  hero: "Opening", list: "List",
};
const NAME = BLOCK_NAME;

// A block's name and its grey detail, as a person would say them.
export function blockLayerName(b, { firstLetter = false } = {}) {
  if (!b) return { name: "", detail: "" };
  switch (b.type) {
    case "header": return { name: "Header", detail: "" };
    case "footer": return { name: "Footer", detail: "" };
    case "hero": return { name: "Opening", detail: short(b.heading) };
    case "richtext": {
      if (b.locked) return { name: "Tax lines", detail: "" };
      const f = firstText(b);
      return { name: firstLetter ? "Letter" : "Text", detail: f ? short(f.type === "ul" ? (f.items || [])[0] : f.text) : "" };
    }
    case "button": return { name: b.action === "give" ? "Give button" : `${short(b.label, 18) || "Read more"} button`, detail: b.action === "give" ? short(b.label, 22) : "" };
    case "signature": return { name: "Signature", detail: short(b.name) };
    case "quote": return { name: "Quote", detail: short(b.attribution || b.text) };
    case "image": return { name: NAME.image, detail: short(b.alt) };
    case "box": return { name: "Box", detail: countLabel((b.children || []).length, "part", "parts") };
    case "photos2": return { name: "Two photos", detail: countLabel((b.images || []).filter(x => x && x.src).length, "photo", "photos") };
    default: return { name: NAME[b.type] || b.type, detail: "" };
  }
}

// The parts of one block, as child layers. A text block's paragraphs; the Opening's
// photo, headline and small line; the header's logo.
function partsOf(b, i) {
  const out = [];
  if (b.type === "header") out.push({ key: `t:${i}:logo`, kind: "part", index: i, part: "logo", name: "Logo", detail: "", icon: "photo", locked: true, from: "brand" });
  // FIX-68: the footer's words are hers; the law asks only for the address and the unsubscribe link.
  if (b.type === "footer") {
    out.push({ key: `t:${i}:text`, kind: "part", index: i, part: "text", name: "Footer words", detail: short(b.text, 22) || "none yet", icon: "text" });
    out.push({ key: `t:${i}:address`, kind: "part", index: i, part: "address", name: "Mailing address", detail: "", icon: "text", locked: true, from: "law" });
    out.push({ key: `t:${i}:unsubscribe`, kind: "part", index: i, part: "unsubscribe", name: "Unsubscribe link", detail: "", icon: "link", locked: true, from: "law" });
  }
  if (b.type === "hero") {
    if (b.image !== undefined) out.push({ key: `t:${i}:image`, kind: "part", index: i, part: "image", name: "Top photo", detail: short(b.alt, 22), icon: "photo" });
    out.push({ key: `t:${i}:heading`, kind: "part", index: i, part: "heading", name: "Headline", detail: short(b.heading, 22), icon: "text" });
    if (b.sub !== undefined && b.sub !== null) out.push({ key: `t:${i}:sub`, kind: "part", index: i, part: "sub", name: "Small line", detail: short(b.sub, 22), icon: "text" });
  }
  if (b.type === "richtext" && !b.locked) {
    const paras = Array.isArray(b.blocks) ? b.blocks : [];
    let n = 0;
    paras.forEach((p, k) => {
      if (!p) return;
      const words = p.type === "ul" ? (p.items || []).join(", ") : p.text;
      const greeting = k === 0 && p.type === "p" && GREETING.test(String(p.text || ""));
      const name = greeting ? "Greeting" : p.type === "h2" ? "Heading" : p.type === "ul" ? "List" : `Paragraph ${++n}`;
      out.push({ key: `p:${i}:${k}`, kind: "para", index: i, para: k, name, detail: greeting ? short(words, 22) : "", words: short(words, 60), icon: "text", hidden: !!p.hidden });
    });
  }
  return out;
}

// THE TREE. Top-level layers in the email's order; a run of blocks with one
// `section` name is a section holding them. A text block inside a section shows
// its paragraphs directly under the section (Letter: Greeting, Paragraph 1 …,
// Signature), as the mockup reads.
export function layerTree(blocks) {
  const list = Array.isArray(blocks) ? blocks : [];
  const firstLetterAt = list.findIndex(b => b && b.type === "richtext" && !b.locked);
  const nodeOf = (b, i) => {
    const { name, detail } = blockLayerName(b, { firstLetter: i === firstLetterAt });
    return { key: b.id ? `b:${b.id}` : `b:${i}`, kind: "block", index: i, type: b.type, name, detail, icon: ICON[b.type] || "frame",
      locked: isLockedBlock(b), ...(b.type === "header" || b.locked ? { from: "brand" } : {}), hidden: !!b.hidden, children: partsOf(b, i), section: typeof b.section === "string" && b.section ? b.section : null };
  };
  const top = [];
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (!b || typeof b !== "object") continue;
    const node = nodeOf(b, i);
    const last = top[top.length - 1];
    if (node.section && !node.locked) {
      if (last && last.kind === "section" && last.name === node.section) { last.children.push(node); last.indexes.push(i); continue; }
      top.push({ key: `s:${node.section}:${b.id || i}`, kind: "section", name: node.section, detail: "", icon: "folder", indexes: [i], children: [node] });
      continue;
    }
    top.push(node);
  }
  // A section's children: its blocks, with a text block opened into its paragraphs.
  for (const s of top) {
    if (s.kind !== "section") continue;
    s.hidden = s.children.every(c => c.hidden);
    s.children = s.children.flatMap(c => (c.type === "richtext" && !c.locked && !c.hidden ? c.children.map(p => ({ ...p, inBlock: c.key })) : [c]));
  }
  return top;
}

// Every node, flat, in order (search, keyboard, the canvas's label).
export function flatLayers(tree) {
  const out = [];
  function walk(nodes, depth, parent) { for (const n of nodes) { out.push({ ...n, depth, parent }); if (n.children && n.children.length) walk(n.children, depth + 1, n.key); } }
  walk(tree, 0, null);
  return out;
}

// FIND A LAYER BY NAME. The nodes whose name or words match, and the layers
// holding them (so a match is never shown without where it sits).
export function findLayers(tree, q) {
  const s = String(q || "").trim().toLowerCase();
  if (!s) return tree;
  const hit = n => `${n.name} ${n.detail || ""} ${n.words || ""}`.toLowerCase().includes(s);
  const keep = nodes => nodes.map(n => {
    const kids = n.children && n.children.length ? keep(n.children) : [];
    if (hit(n)) return { ...n, children: n.children || [] };
    return kids.length ? { ...n, children: kids } : null;
  }).filter(Boolean);
  return keep(tree);
}

// The layer a selection is: the block index and, for a part, which one. The
// canvas's label and the right panel's heading read this ("Opening › Headline").
export function layerPath(blocks, index, part = null) {
  const list = Array.isArray(blocks) ? blocks : [];
  const b = list[index];
  if (!b) return [];
  const tree = layerTree(list);
  const flat = flatLayers(tree);
  const want = part == null ? null : /^\d+$/.test(String(part)) ? `p:${index}:${part}` : `t:${index}:${part}`;
  const node = (want && flat.find(n => n.key === want)) || flat.find(n => n.kind === "block" && n.index === index);
  if (!node) return [];
  const path = [];
  let at = node;
  while (at) { path.unshift(at.name); at = at.parent ? flat.find(n => n.key === at.parent) : null; }
  // A paragraph sits in its block's section directly; the block itself is not said twice.
  return path;
}

// ── CHANGES. Each returns a new list of blocks, or { error } in a person's words. ──

// Hide or show a layer. A locked layer never hides; a section hides all of its blocks.
export function setLayerHidden(blocks, node, hidden) {
  const list = (Array.isArray(blocks) ? blocks : []).map(b => b);
  if (!node) return { error: "That part is gone." };
  const b0 = list[node.index];
  const lockedSay = { error: b0 && b0.type === "footer" ? "The footer is in every email: the law asks for the address and the unsubscribe link." : "That part comes from Brand, so it is always in the email. Change it in Brand." };
  const flag = (o, on) => { const c = { ...o }; if (on) c.hidden = true; else delete c.hidden; return c; };
  if (node.kind === "section") {
    for (const i of node.indexes) if (!isLockedBlock(list[i])) list[i] = flag(list[i], hidden);
    return list;
  }
  if (node.kind === "block") {
    if (isLockedBlock(list[node.index])) return lockedSay;
    list[node.index] = flag(list[node.index], hidden);
    return list;
  }
  if (node.kind === "para") {
    const b = list[node.index];
    if (!b || !Array.isArray(b.blocks) || !b.blocks[node.para]) return { error: "That paragraph is gone." };
    if (isLockedBlock(b)) return lockedSay;
    const paras = b.blocks.map((p, k) => (k === node.para ? flag(p, hidden) : p));
    if (hidden && paras.every(p => p.hidden)) return { error: "That is the last paragraph showing here. Hide the whole part instead." };
    list[node.index] = { ...b, blocks: paras };
    return list;
  }
  return { error: "Only a part of the email that stands on its own can be hidden. Hide the part it sits in." };
}

// Where a run of blocks may go: below the header, above the footer.
function bounds(list) {
  const head = list.findIndex(b => b && b.type === "header");
  const foot = list.findIndex(b => b && b.type === "footer");
  return { lo: head >= 0 ? head + 1 : 0, hi: foot >= 0 ? foot : list.length };
}
function moveRun(list, idx, to) {
  const set = new Set(idx);
  const run = idx.map(i => list[i]);
  const rest = list.filter((b, i) => !set.has(i));
  const before = idx.filter(i => i < to).length;
  const at = Math.max(0, Math.min(rest.length, to - before));
  return [...rest.slice(0, at), ...run, ...rest.slice(at)];
}

// MOVE A LAYER: `drag` dropped before (or `after`) `drop`, both nodes of
// layerTree(blocks). A paragraph moves among its block's paragraphs; a block
// among blocks (taking the section of where it lands); a section as one run.
// Why a layer that keeps its place keeps it, in one line (FIX-68: said when someone tries to drag it).
export function staysSentence(node) {
  if (node.type === "header") return "The header stays first, so every email opens with your logo.";
  if (node.type === "footer") return "The footer stays last: the address and the unsubscribe link close every email.";
  return `${node.name} keeps its place: ${node.from === "law" ? "the law asks for it at the foot of every email." : "it comes from Brand."}`;
}
// The locked header and footer never move, and nothing goes above the header or
// below the footer.
export function moveLayer(blocks, drag, drop, after = false) {
  const list = Array.isArray(blocks) ? blocks : [];
  if (!drag || !drop || drag.key === drop.key) return { error: "It is already there." };
  if (drag.locked) return { error: staysSentence(drag) };
  if (drag.kind === "part") return { error: "The parts of the Opening stay in their order. Move the whole Opening instead." };
  if (drag.kind === "para") {
    if (drop.kind !== "para" || drop.index !== drag.index) return { error: "A paragraph moves among the paragraphs of its own letter. Drop it on another paragraph there." };
    const b = list[drag.index];
    const paras = [...b.blocks];
    const [p] = paras.splice(drag.para, 1);
    let to = drop.para + (after ? 1 : 0);
    if (drag.para < to) to -= 1;
    if (to === drag.para) return { error: "It is already there." };
    paras.splice(to, 0, p);
    const out = [...list];
    out[drag.index] = { ...b, blocks: paras };
    return out;
  }
  const { lo, hi } = bounds(list);
  const runOf = n => (n.kind === "section" ? n.indexes : n.kind === "para" ? [n.index] : [n.index]);
  // Dropping on a paragraph: the block it sits in is the target.
  const target = drop.kind === "para" || drop.kind === "part" ? { kind: "block", index: drop.index, key: `b:${drop.index}` } : drop;
  const tIdx = runOf(target);
  if (target.kind === "block" && isLockedBlock(list[target.index])) {
    const b = list[target.index];
    if (b.type === "header" && !after) return { error: "Nothing goes above the header." };
    if (b.type === "footer" && after) return { error: "Nothing goes below the footer: it carries the address and the unsubscribe link." };
  }
  const idx = runOf(drag);
  if (idx.some(i => tIdx.includes(i))) return { error: "It is already there." };
  let to = after ? Math.max(...tIdx) + 1 : Math.min(...tIdx);
  to = Math.max(lo, Math.min(hi, to));
  let out = moveRun(list, idx, to);
  // A block dropped in a section joins it; dropped among plain blocks it leaves its section.
  if (drag.kind === "block" && drop.kind !== "section") {
    const dropBlock = list[target.index];
    const sec = dropBlock && typeof dropBlock.section === "string" && dropBlock.section && !isLockedBlock(dropBlock) ? dropBlock.section : null;
    out = out.map(b => {
      if (b !== list[drag.index]) return b;
      const c = { ...b };
      if (sec) c.section = sec; else delete c.section;
      return c;
    });
  }
  if (out.every((b, i) => b === list[i])) return { error: "It is already there." };
  return out;
}

// The words typed in a text block come back from the page without the paragraphs
// it hides (they are not drawn). Put each hidden one back where it stood.
export function keepHiddenParas(before, visible) {
  const old = Array.isArray(before) ? before : [];
  const vis = Array.isArray(visible) ? [...visible] : [];
  if (!old.some(p => p && p.hidden)) return vis;
  const out = [];
  for (const p of old) {
    if (p && p.hidden) out.push(p);
    else if (vis.length) out.push(vis.shift());
  }
  return [...out, ...vis];
}
