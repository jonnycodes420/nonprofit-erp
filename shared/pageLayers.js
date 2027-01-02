// shared/pageLayers.js · DONOR-2. EVERY PUBLIC PAGE AS A TREE OF LAYERS.
//
// The editor's left pane (Layers), the live page and the dry-run check
// (scripts/ops/donor2-layer-map.js) read one answer to "what is this page made
// of, in what order, and what is hidden":
//
//   · a page is SECTIONS, each with PARTS. A section or a part names the right
//     pane's settings that belong to it (`settings`, keys each editor reads);
//   · the order and what is hidden are the page's own, stored in its design as
//     `layers: { order: [ids], hidden: [ids] }` and drafted and published with
//     the rest of the design (GIVE-EDIT-1), so History, Revert and Publish
//     already cover them;
//   · a page drawn from blocks (Classic giving pages, volunteer and membership
//     pages) keeps its block order where it always was, in the block list, and
//     a block section's id is "w:<block id>";
//   · parts that come from Brand (the logo, the footer, the tax line) are
//     LOCKED: their words change in Brand and change every page at once. A
//     locked part can still be hidden where `hideable` says so (the tax line,
//     which an org with no EIN on file turns off rather than prints).
//
// An old page has no `layers`: it opens in its default order with nothing
// hidden, which is exactly how it drew before. Nothing here invents content.
//
// Pure: no database, no network, no DOM.

export const LAYER_CAP = 80;          // ids kept in `order` or `hidden`
const ID = /^[a-z][a-z0-9_.:-]{0,63}$/i;

// ── THE STORED SHAPE ─────────────────────────────────────────────────────
export function normalizeLayers(raw) {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const ids = v => {
    const out = [];
    for (const x of Array.isArray(v) ? v : []) {
      const s = String(x == null ? "" : x).trim();
      if (ID.test(s) && !out.includes(s)) out.push(s);
      if (out.length >= LAYER_CAP) break;
    }
    return out;
  };
  return { order: ids(r.order), hidden: ids(r.hidden) };
}
export const isHidden = (layers, id) => !!(layers && Array.isArray(layers.hidden) && layers.hidden.includes(id));

// The page's sections in its own order: the stored order for ids it still
// has, then any section it gained since (in its default place), and a section
// marked `pin: "last"` (the footer) always last.
export function orderedIds(defaultIds, layers) {
  const known = defaultIds.slice();
  const stored = (layers && Array.isArray(layers.order) ? layers.order : []).filter(id => known.includes(id));
  const out = stored.slice();
  known.forEach((id, i) => {
    if (out.includes(id)) return;
    // Insert after the nearest earlier default that is already placed.
    let at = 0;
    for (let j = i - 1; j >= 0; j--) { const k = out.indexOf(known[j]); if (k >= 0) { at = k + 1; break; } }
    out.splice(at, 0, id);
  });
  return out;
}

// Move `id` to sit before `beforeId` (or to the end when beforeId is null).
export function moveId(ids, id, beforeId) {
  const out = ids.filter(x => x !== id);
  if (!ids.includes(id)) return ids.slice();
  const at = beforeId == null ? out.length : out.indexOf(beforeId);
  out.splice(at < 0 ? out.length : at, 0, id);
  return out;
}
export function toggleHidden(layers, id, hide) {
  const l = normalizeLayers(layers);
  const on = hide === undefined ? !l.hidden.includes(id) : !!hide;
  return { order: l.order, hidden: on ? (l.hidden.includes(id) ? l.hidden : [...l.hidden, id]) : l.hidden.filter(x => x !== id) };
}

// Why a section that keeps its place keeps it, in one line (FIX-68: said when someone tries to drag it).
export function staysSentence(n) {
  if (n.pin === "last" || n.type === "pagefooter") return "The footer stays last: it closes the page with your name and the tax line.";
  if (n.type === "pageheader") return "The header stays first, so every page opens with your logo.";
  if (n.pin === "first") return `${n.name} stays first: it is what people see when the page opens.`;
  return `${n.name} keeps its place on this page. The sections you can move have a handle.`;
}

// ── THE SECTIONS OF EACH KIND OF PAGE ────────────────────────────────────
// A section: { id, name, parts, settings, fixed?, pin?, locked?, hideable? }
// A part:    { id, name, settings, locked?, hideable?, brand? }
// `fixed` sections keep their place (a Classic page draws its photo, its form,
// its trust panel and its footer where Donate.jsx always has); only sections
// without `fixed` are dragged.
const part = (id, name, settings = [], extra = {}) => ({ id, name, settings, hideable: false, ...extra });
const FOOTER = (extraParts = []) => ({
  id: "footer", name: "Footer and tax line", pin: "last", fixed: true, locked: true, hideable: false, settings: ["brand"],
  parts: [
    part("footer.logo", "Logo", ["brand"], { locked: true, brand: true }),
    part("footer.tax", "Tax line", ["brand"], { locked: true, brand: true, hideable: true }),
    part("footer.contact", "Questions email", ["brand"], { locked: true, brand: true }),
    ...extraParts,
  ],
});

// A giving page in one of the four looks (Evening, Morning, Editorial, Bold).
export const LOOK_SECTIONS = Object.freeze([
  { id: "hero", name: "Top photo and headline", settings: ["cover", "details"], hideable: false, fixed: true, pin: "first",
    parts: [part("hero.photo", "Photo", ["cover"]), part("hero.headline", "Headline", ["headline"]),
      part("hero.lede", "Two sentences under it", ["details"], { hideable: true }), part("hero.cta", "Button words", ["cta"], { hideable: false })] },
  { id: "ask", name: "The ask: amounts and fund", settings: ["gift", "where", "goal"], hideable: false,
    parts: [part("ask.amounts", "Amounts", ["gift"]), part("ask.fund", "Fund", ["where"]), part("ask.goal", "Goal bar", ["goal"]), part("ask.fee", "Card fee line", ["gift"])] },
  { id: "story", name: "Story photo", settings: ["story"], hideable: true,
    parts: [part("story.photo", "Photo", ["lookphotos"]), part("story.words", "Words on the photo", ["story"])] },
  { id: "tiles", name: "What a gift buys", settings: ["impact"], hideable: true,
    parts: [part("tiles.lines", "What each amount buys", ["impact"]), part("tiles.intro", "A sentence beside them", ["impact"], { hideable: true })] },
  { id: "quote", name: "Quote", settings: ["quote"], hideable: true,
    parts: [part("quote.words", "The words", ["quote"]), part("quote.who", "Who said it", ["quote"], { hideable: true })] },
  FOOTER(),
]);

// What a widget is called as a layer: its registry label, then the first words
// it holds, so two Rich text blocks can be told apart.
export function blockLayerName(w, label) {
  const lead = w && (w.heading || w.text || (Array.isArray(w.blocks) && w.blocks[0] && w.blocks[0].text) || w.caption || "");
  const s = String(lead || "").replace(/\s+/g, " ").trim();
  return { name: label || "Block", note: s ? (s.length > 32 ? s.slice(0, 31) + "…" : s) : "" };
}
const BRAND_BLOCKS = { pageheader: "Header with logo", pagefooter: "Footer" };

// A page drawn from blocks: a Classic giving page adds its fixed regions round
// the blocks; a volunteer or membership page is only blocks, its header and
// footer locked (they come from Brand).
// widgets: the page's block list; labels: { type: label } from the registry.
export function blockSections(kind, widgets, labels = {}) {
  const ws = Array.isArray(widgets) ? widgets.filter(w => w && w.id && w.type) : [];
  const blocks = ws.map(w => {
    const brand = !!BRAND_BLOCKS[w.type];
    const { name, note } = blockLayerName(w, labels[w.type] || BRAND_BLOCKS[w.type]);
    // A block's place is its place in the block list, so the tree is the page
    // top to bottom; the header and footer come from Brand, so they are locked
    // (their words change in Brand) and stay where they are, but can be hidden.
    // A hidden block is hidden on the block itself (widget.hidden), which the
    // renderers leave out.
    return { id: "w:" + w.id, block: w.id, type: w.type, name, note, settings: ["block"], parts: [],
      locked: brand, fixed: brand, hideable: true, ...(w.hidden === true ? { blockHidden: true } : {}) };
  });
  if (kind !== "give") return blocks;
  return [
    { id: "hero", name: "Top photo and headline", fixed: true, pin: "first", settings: ["cover", "details"], hideable: false,
      parts: [part("hero.photo", "Photo", ["cover"]), part("hero.headline", "Headline", ["headline"])] },
    { id: "ask", name: "The ask: amounts and fund", fixed: true, settings: ["gift", "where", "goal", "layout"], hideable: false,
      parts: [part("ask.amounts", "Amounts", ["gift"]), part("ask.fund", "Fund", ["where"]), part("ask.goal", "Goal bar", ["goal"])] },
    ...blocks,
    { id: "trust", name: "Trust panel", fixed: true, settings: ["trust"], hideable: false, parts: [] },
    { id: "ways", name: "Other ways to give", fixed: true, settings: ["ways"], hideable: false, parts: [] },
    FOOTER(),
  ];
}

// The other public pages (drawn by their own renderers in the org's look).
export const OTHER_SECTIONS = Object.freeze({
  event: [
    { id: "hero", name: "Photo and title", fixed: true, pin: "first", settings: ["cover", "details"], parts: [part("hero.photo", "Photo", ["cover"]), part("hero.title", "Title", ["details"])] },
    { id: "when", name: "When and where", settings: ["details"], parts: [], hideable: false },
    { id: "about", name: "About the evening", settings: ["details"], parts: [], hideable: true },
    { id: "tickets", name: "Tickets and total", settings: ["tickets"], parts: [part("tickets.deductible", "What is tax-deductible", ["tickets"], { hideable: false })] },
    FOOTER(),
  ],
  hours: [
    { id: "hero", name: "Photo and thanks", fixed: true, pin: "first", settings: ["cover"], parts: [], hideable: false },
    { id: "log", name: "Log a shift", settings: ["log"], parts: [], fixed: true, hideable: false },
    { id: "total", name: "Your hours this year", settings: ["total"], parts: [part("total.next", "Next shift", []), part("total.letter", "Hours letter", [], { hideable: true })], hideable: true },
    FOOTER(),
  ],
  // DONOR-2 Track B: a membership or volunteer page wearing one of the four looks
  // (client/src/pages/looks/MembershipLook.jsx, VolunteerLook.jsx). Its blocks
  // stay in its block list for Classic; the look draws these sections.
  membershipLook: [
    { id: "hero", name: "Top photo and headline", settings: ["cover", "details"], hideable: false,
      parts: [part("hero.photo", "Photo", ["cover"]), part("hero.headline", "Headline", ["headline"]), part("hero.lede", "Words under it", ["details"], { hideable: true }),
        part("hero.count", "How many members today", ["details"], { hideable: true })] },
    { id: "levels", name: "Levels and benefits", settings: ["levels"], hideable: false, parts: [part("levels.chosen", "Most chosen", ["levels"], { hideable: true })] },
    { id: "join", name: "Join", settings: ["levels"], hideable: false, fixed: true, parts: [] },
    { id: "card", name: "Your member card", settings: ["lookphotos"], hideable: true, parts: [part("card.photo", "Photo", ["lookphotos"], { hideable: true })] },
    FOOTER(),
  ],
  volunteerLook: [
    { id: "hero", name: "Top photo and headline", settings: ["cover", "details"], hideable: false,
      parts: [part("hero.photo", "Photo", ["cover"]), part("hero.headline", "Headline", ["headline"]), part("hero.lede", "Words under it", ["details"], { hideable: true })] },
    { id: "shifts", name: "Shifts and open spots", settings: ["shifts"], hideable: false, parts: [] },
    { id: "signup", name: "Sign-up", settings: ["shifts"], hideable: false, fixed: true, parts: [] },
    FOOTER(),
  ],
  p2p: [
    { id: "hero", name: "Top photo and headline", fixed: true, pin: "first", settings: ["cover", "details"], parts: [], hideable: false },
    { id: "who", name: "The fundraiser and their words", settings: [], parts: [], hideable: false },
    { id: "progress", name: "Progress and the ask", settings: ["gift", "goal"], parts: [], fixed: true, hideable: false },
    { id: "supporters", name: "Recent supporters", settings: [], parts: [], hideable: true },
    FOOTER(),
  ],
});

// FIX-299 · A PAGE'S OWN BLOCKS, IN A LOOK. A look draws its own sections and then the blocks she added, in one band.
// What a look already draws from the block list is not drawn a second time: a volunteer page's header, first photo block,
// shifts, sign-up and group sign-up, a membership page's levels. (The same list is in scripts/ops/fix299-blocks-count-readonly.js.)
const LOOK_DRAWS = { volunteer: ["pageheader", "pagefooter", "shiftpicker", "volsignup", "groupsignup"], membership: ["pageheader", "pagefooter", "memberlevels"] };
export function ownBlocks(kind, widgets) {
  const ws = Array.isArray(widgets) ? widgets.filter(Boolean) : [], drawn = LOOK_DRAWS[kind];
  if (!drawn) return ws;
  const heroes = ws.filter(w => w.type === "hero"), lead = heroes.find(w => w.hidden !== true) || heroes[0];
  return ws.filter(w => w !== lead && !drawn.includes(w.type));
}
// The section the band follows: the ask (and the story photo beside it), the later of the shifts and the sign-up, or Join.
export function bandAfter(kind, order, look) {
  if (kind === "volunteer") return order.indexOf("signup") > order.indexOf("shifts") ? "signup" : "shifts";
  if (kind === "membership") return "join";
  return look !== "editorial" && order[order.indexOf("ask") + 1] === "story" ? "story" : "ask";
}

// The tree a page shows in Layers, with its order and what is hidden applied.
// kind: "give" | "volunteer" | "membership" | "event" | "hours" | "p2p"
// page: { look, widgets, layers, labels }
export function layerTree(kind, page = {}) {
  const layers = normalizeLayers(page.layers);
  const look = page.look && page.look !== "classic" ? page.look : null;
  let sections;
  const lookKind = look && kind === "membership" ? "membershipLook" : look && kind === "volunteer" ? "volunteerLook" : null;   // DONOR-2 Track B
  if (kind === "give" && look) sections = LOOK_SECTIONS.map(s => ({ ...s, parts: s.parts.slice() }));
  else if (lookKind) sections = OTHER_SECTIONS[lookKind].map(s => ({ ...s, parts: s.parts.slice() }));
  else if (kind === "give" || kind === "volunteer" || kind === "membership") sections = blockSections(kind, page.widgets, page.labels);
  else sections = (OTHER_SECTIONS[kind] || []).map(s => ({ ...s, parts: s.parts.slice() }));
  // Blocks keep their list order; only a look's (or another page's) own
  // sections take the stored order.
  const blockPage = !look && ["give", "volunteer", "membership"].includes(kind);
  const ids = sections.map(s => s.id);
  let order = blockPage ? ids : orderedIds(ids, layers);
  // The top of a page (its photo, headline and the org's name) stays the top,
  // and the footer stays the foot, whatever order is stored.
  const first = sections.filter(s => s.pin === "first").map(s => s.id);
  const last = sections.filter(s => s.pin === "last").map(s => s.id);
  order = [...first, ...order.filter(id => !last.includes(id) && !first.includes(id)), ...last];
  // FIX-299: a page in a look draws its own blocks in one band (bandAfter), in the block list's order.
  if (look && ["give", "volunteer", "membership"].includes(kind)) {
    const blocks = blockSections("blocks", ownBlocks(kind, page.widgets), page.labels);
    const at = order.indexOf(bandAfter(kind, order, look)) + 1;
    sections = [...sections, ...blocks]; order.splice(at, 0, ...blocks.map(b => b.id));
  }
  const byId = new Map(sections.map(s => [s.id, s]));
  return order.map(id => {
    const s = byId.get(id);
    return { ...s, hidden: s.blockHidden === true || isHidden(layers, id), parts: s.parts.map(p => ({ ...p, hidden: isHidden(layers, p.id) })) };
  });
}

// The ids a renderer draws, in order: hidden sections left out.
export function visibleSectionIds(kind, page) {
  return layerTree(kind, page).filter(s => !s.hidden).map(s => s.id);
}

// Find a layer by name: sections whose name, note or a part's name holds the words.
export function findLayers(tree, q) {
  const s = String(q || "").trim().toLowerCase();
  if (!s) return tree;
  return tree.map(sec => {
    const hit = (sec.name + " " + (sec.note || "")).toLowerCase().includes(s);
    const parts = sec.parts.filter(p => p.name.toLowerCase().includes(s));
    return hit ? sec : parts.length ? { ...sec, parts, open: true } : null;
  }).filter(Boolean);
}

// ── DOES AN OLD PAGE MAP TO LAYERS? ──────────────────────────────────────
// The dry run (scripts/ops/donor2-layer-map.js) asks this of every page. A page
// maps when every block has a registered layer, every stored id still names a
// layer of the page, and its look is one Steward draws. Problems are sentences.
export function mapProblems(kind, page = {}, known = {}) {
  const out = [];
  const raw = page.layers;
  if (raw != null && (typeof raw !== "object" || Array.isArray(raw))) out.push("Its layers are not a set of choices.");
  const types = known.widgetTypes || null;
  for (const w of Array.isArray(page.widgets) ? page.widgets : []) {
    if (!w || typeof w !== "object") { out.push("A block is not a block, so it can't be a layer."); continue; }
    // A block saved before blocks carried ids is named when the editor opens it (usePageLayers.js withBlockIds) and
    // keeps a wid_ id from its next save (server/give/helpers.js), so it maps.
    if (!w.id) continue;
    if (types && !types.includes(w.type)) out.push(`Block ${w.id} is a "${w.type}", which no layer draws.`);
  }
  if (page.look && known.looks && !known.looks.includes(page.look)) out.push(`Its look "${page.look}" is not one Steward draws.`);
  const tree = layerTree(kind, page);
  const ids = new Set(tree.flatMap(s => [s.id, ...s.parts.map(p => p.id)]));
  const l = normalizeLayers(raw);
  for (const id of [...l.order, ...l.hidden]) if (!ids.has(id)) out.push(`It names a layer "${id}" the page no longer has.`);
  return out;
}
