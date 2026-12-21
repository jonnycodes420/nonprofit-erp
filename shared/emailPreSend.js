// shared/emailPreSend.js · DONOR-3 item 4. BEFORE IT SENDS.
//
// Pure. The short check list at the foot of the editor's right panel, three lines:
//
//   receipt  the receipt line is true: a gift box's receipt line, or a receipt's
//            locked tax lines, prints only with the legal name, a real EIN and the
//            receipt address on file (the YEAREND-2 gate, shared/receiptsReady.js).
//            FALSE BLOCKS SEND. The renderer refuses the same line (emailBlocks.js,
//            giftsummary), so every send path refuses it, not only this button.
//   fields   every personal field the email uses has a value for each person, or the
//            words that stand in for it are named ("friend"). A fallback only warns.
//   gift     the gift amount is each person's own, read from their record, and no
//            amount is typed into the words where everyone would read the same one.
//
// state: "ok" (true), "warn" (true, with something to know), "block" (false: Send
// waits), "none" (the email has no such line). Reading only: nothing here changes.
import { layerTree, flatLayers } from "./emailLayers.js";

const TOKEN = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
const ORG_WIDE = new Set(["org_name", "give_link", "volunteer_link", "campaign"]);
const ALIASES = { first: "first_name", org: "org_name", gift_amount: "last_gift_amount", donor_name: "first_name" };
const visible = blocks => (Array.isArray(blocks) ? blocks : []).filter(b => b && !(b.hidden === true && b.type !== "header" && b.type !== "footer" && !b.locked));
const wordsOf = b => {
  if (!b) return [];
  if (b.type === "richtext") return (b.blocks || []).filter(p => p && !p.hidden).map(p => (p.type === "ul" ? (p.items || []).join(" ") : String(p.text || "")));
  return ["heading", "sub", "accent", "text", "label", "caption", "attribution", "title", "name"].map(k => (typeof b[k] === "string" ? b[k] : "")).filter(Boolean)
    .concat(Array.isArray(b.children) ? b.children.flatMap(wordsOf) : []);
};

export function hasReceiptLine(blocks) {
  return visible(blocks).some(b => (b.type === "giftsummary" && b.receiptLine === true)
    || (b.type === "richtext" && b.locked === true && (b.blocks || []).some(p => /\{\{\s*tax_language\s*\}\}/.test(String(p && p.text)))));
}

// receipt: { legalName, ein, address, missing: [why, …] } (buildEmailContext), or null when unknown.
// fields: the previewed person's values; defs: [{ key, label, fallback }]; who: their first name;
// sample: true when the preview shows sample values (previewing as yourself).
export function preSendChecks({ blocks, subject = "", receipt = null, fields = {}, defs = [], who = "", sample = false } = {}) {
  const list = visible(blocks);
  const out = [];

  // 1 · The receipt line.
  if (!hasReceiptLine(blocks)) out.push({ key: "receipt", state: "none", sentence: "This email has no receipt line." });
  else if (!receipt) out.push({ key: "receipt", state: "warn", sentence: "The receipt line is checked against Settings, Tax receipts when it is sent." });
  else if (receipt.missing && receipt.missing.length) out.push({ key: "receipt", state: "block", sentence: `The receipt line isn't true: ${receipt.missing.join(" ")} Send waits until it is filled in under Settings, Tax receipts, or the receipt line is off.` });
  else out.push({ key: "receipt", state: "ok", sentence: `The receipt line is true: ${receipt.legalName}, EIN ${receipt.ein}.` });

  // 2 · Every field has a value, or the words that stand in for it are named.
  const used = new Set();
  for (const s of [subject, ...list.flatMap(wordsOf)]) for (const m of String(s || "").matchAll(TOKEN)) used.add(ALIASES[m[1]] || m[1]);
  if (list.some(b => b.type === "giftsummary")) used.add("last_gift_amount");
  const byKey = new Map((defs || []).map(f => [f.key, f]));
  const lines = [];
  let warn = false;
  for (const k of used) {
    const f = byKey.get(k);
    if (!f) continue;   // a field Steward does not fill is the renderer's problem (it never sends as brackets)
    const v = String((fields && fields[k]) || "").trim();
    const label = String(f.label || k).replace(/^Their /, "").replace(/^./, c => c.toUpperCase());
    if (ORG_WIDE.has(k) && v) continue;   // the org's own name and page: the same for everyone, and on file
    if (f.fallback) { warn = true; lines.push(`${label}: where a record has none, it reads “${f.fallback}”${v ? "" : `${who ? ` (as it does for ${who})` : ""}`}.`); }
    else if (!v) { warn = true; lines.push(`${label}: empty${who ? ` for ${who}` : ""}, and nothing stands in for it.`); }
  }
  const personal = [...used].filter(k => byKey.has(k) && !ORG_WIDE.has(k));
  if (!used.size || (!personal.length && !lines.length)) out.push({ key: "fields", state: used.size ? "ok" : "none", sentence: used.size ? "Every field it uses is your organization's own, the same for everyone." : "This email uses no personal fields." });
  else if (!lines.length) out.push({ key: "fields", state: "ok", sentence: "Every field has a value for everyone it goes to." });
  else out.push({ key: "fields", state: warn ? "warn" : "ok", sentence: lines.join(" ") });

  // 3 · The gift amount comes from the real gift.
  const usesGift = used.has("last_gift_amount");
  const flat = flatLayers(layerTree(blocks));
  const typed = [];
  (Array.isArray(blocks) ? blocks : []).forEach((b, i) => {
    if (!b || (b.hidden === true && !b.locked)) return;
    if (b.type === "richtext") (b.blocks || []).forEach((p, k) => {
      if (!p || p.hidden) return;
      const m = String(p.type === "ul" ? (p.items || []).join(" ") : p.text || "").match(/\$\s?\d[\d,]*(?:\.\d\d)?/);
      if (m) { const n = flat.find(x => x.key === `p:${i}:${k}`); typed.push(`“${m[0]}” is typed in ${n ? n.name : "the letter"}`); }
    });
    else for (const w of wordsOf(b)) { const m = String(w).match(/\$\s?\d[\d,]*(?:\.\d\d)?/); if (m) { typed.push(`“${m[0]}” is typed in the ${(flat.find(x => x.kind === "block" && x.index === i) || { name: "email" }).name}`); break; } }
  });
  const amount = String((fields && (fields.gift_amount || fields.last_gift_amount)) || "").trim();
  if (!usesGift && !typed.length) out.push({ key: "gift", state: "none", sentence: "This email names no gift amount." });
  else {
    const parts = [];
    if (usesGift) parts.push(sample || !amount ? `Each person's own last gift, read from their record${sample ? `; this preview shows a sample (${amount || "$250"})` : who ? `; ${who} has none, so the sentence that names it is left out` : ""}.`
      : `Each person's own last gift, read from their record: ${amount} for ${who || "this person"}.`);
    if (typed.length) parts.push(`${typed.join("; ")}, so everyone reads the same amount. Use the Last gift field for each person's own.`);
    out.push({ key: "gift", state: typed.length ? "warn" : "ok", sentence: parts.join(" ") });
  }
  return out;
}

export const blocksSend = checks => (checks || []).filter(c => c.state === "block");

// STEWARD'S STARTER WORDS, STILL HERE. The layers whose words are exactly the
// starter's (a template Steward wrote), so the banner can say "still in Paragraph 2"
// until she edits them. `starter` is the starter's blocks.
export function starterWordsLeft(blocks, starter) {
  const theirs = new Set();
  for (const b of Array.isArray(starter) ? starter : []) for (const w of wordsOf(b)) { const t = String(w).trim(); if (t.length > 12) theirs.add(t); }
  if (!theirs.size) return [];
  const flat = flatLayers(layerTree(blocks));
  const left = [];
  (Array.isArray(blocks) ? blocks : []).forEach((b, i) => {
    if (!b || b.hidden === true || b.locked) return;
    if (b.type === "richtext") (b.blocks || []).forEach((p, k) => {
      if (!p || p.hidden) return;
      const t = String(p.type === "ul" ? (p.items || []).join(" ") : p.text || "").trim();
      if (theirs.has(t)) { const n = flat.find(x => x.key === `p:${i}:${k}`); if (n) left.push(n.name); }
    });
    else if (wordsOf(b).some(w => theirs.has(String(w).trim()))) { const n = flat.find(x => x.kind === "block" && x.index === i); if (n) left.push(n.name); }
  });
  return [...new Set(left)];
}
export function starterBannerSentence(left) {
  if (!left || !left.length) return "";
  // FIX-69 item 3: one line that names what's left; past three parts, the rest are counted.
  const names = left.length <= 3 ? left : [...left.slice(0, 2), `${left.length - 2} more parts`];
  const l = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `Steward's starter words are still in ${l}.`;
}
