// shared/looks.js · DONOR-1. THE FOUR LOOKS, AND EVERY LINE THEY PRINT, SAID ONCE.
//
// A giving page wears one look: Classic (the page as it has always been drawn,
// the default for every page that never chose) or one of the four looks the
// Public pages library offers: Evening, Morning, Editorial and Bold. A look is a
// LAYOUT plus TOKENS. The tokens are the look's own palette only where the org
// set nothing: a colour the org set in Brand and photos always wins, and a pair
// that would be unreadable is adjusted here, on the donor's page, and said so on
// the Brand screen. Switching looks changes `design.look` and nothing else, so
// the page's words, fund, amounts and photos stay exactly as they were.
//
// The truth rules live here too (`pageTruth`), so the page, its editor preview,
// the template thumbnails and the test read one answer:
//   · the tax line and the EIN show only when the legal name, a real EIN and the
//     receipt address are all set (YEAREND-2's gate, shared/receiptsReady.js);
//   · "Add $x so the card fee…" shows only with fee coverage on, at the org's
//     real card rate, and the button total is amount + fee to the cent
//     (`lookTotalCents`, the same gross-up the server charges);
//   · "100% goes to…" shows only in the org's own words from Settings;
//   · the bar and "N neighbors have given" come from the page's real figures.
//
// Pure: no database, no network, no DOM. The server loads it with import().
import { cleanHex, contrastRatio, textOn, INK, PAPER } from "./pageTheme.js";
import { statementFieldsMissing } from "./receiptsReady.js";
import { grossUpCents, DEFAULT_RATES } from "./processingRates.js";
import AMOUNT from "./numbers/amount.js";   // MONEY-1: the one amount reader

// ── THE LOOKS ─────────────────────────────────────────────────────────────
// `tokens` are the look's own palette (gen.py). bg: the page; surf: a card;
// text: headings; body: running words; muted: small print; acc: the accent
// (eyebrows, the italic half of a headline); line: hairlines; act: the give
// button. `font` is the display serif.
export const LOOKS = Object.freeze({
  classic: { key: "classic", label: "Classic", blurb: "Your page as it has always looked: the photo, the story and the form side by side.", dark: false, tokens: null },
  evening: { key: "evening", label: "Evening", blurb: "Dark and warm, one big photo across the top.", dark: true, font: "Lora",
    tokens: { bg: "#1C120C", surf: "#2A1B12", text: "#FFFFFF", body: "#F0EDE6", muted: "#C9BBA6", acc: "#DCC07A", line: "#4A3526", cream: "#F4EFE6", act: "#0D5C3A" } },
  morning: { key: "morning", label: "Morning", blurb: "Light and calm, the photo beside the words.", dark: false, font: "Lora",
    tokens: { bg: "#FBF8F2", surf: "#FFFFFF", text: "#1C140E", body: "#3B3128", muted: "#7A6C5E", acc: "#0D5C3A", line: "#E6DDCF", cream: "#F1EADF", act: "#0D5C3A" } },
  editorial: { key: "editorial", label: "Editorial", blurb: "Half photo, half page, like a magazine.", dark: false, font: "Crimson Text",
    tokens: { bg: "#F4EFE6", surf: "#FFFFFF", text: "#15110D", body: "#3B3128", muted: "#7A6C5E", acc: "#8A6A1F", line: "#DED4C3", cream: "#EBE3D5", act: "#15110D" } },
  bold: { key: "bold", label: "Bold", blurb: "A huge headline, and the form rises over the photo.", dark: true, font: "Lora",
    tokens: { bg: "#0F1A12", surf: "#16251A", text: "#FFFFFF", body: "#E7EDE8", muted: "#A9B8AD", acc: "#C9A84C", line: "#2C3F31", cream: "#F0EDE6", act: "#C9A84C" } },
});
export const LOOK_KEYS = Object.keys(LOOKS);
// The four the library offers (Classic is what a page already is).
export const NEW_LOOKS = ["evening", "morning", "editorial", "bold"];
export const DEFAULT_LOOK = "classic";

export function normalizeLook(v) {
  return LOOK_KEYS.includes(v) ? v : DEFAULT_LOOK;
}
export const isNewLook = v => NEW_LOOKS.includes(v);

// ── THE LOOK'S OWN WORDS ─────────────────────────────────────────────────
// Optional lines a look has a place for beyond the headline and story. None
// is invented: a line the org did not write is simply absent from the page.
export const LOOK_WORD_KEYS = ["cta", "formTitle", "portraitEyebrow", "portraitTitle", "portraitText", "tilesIntro", "quote", "quoteWho"];
const WORD_CAP = { cta: 40, formTitle: 90, portraitEyebrow: 40, portraitTitle: 120, portraitText: 240, tilesIntro: 200, quote: 320, quoteWho: 80 };
const str = (v, cap) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, cap);

export function normalizeLookWords(raw) {
  const w = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const out = {};
  for (const k of LOOK_WORD_KEYS) { const s = str(w[k], WORD_CAP[k]); if (s) out[k] = s; }
  return out;
}

// ── THE PAGE'S OWN PHOTOS ────────────────────────────────────────────────
// Picked from the org's photo library, in the order the look uses them: the
// hero, the portrait beside the form, then the tiles. Only the org's own
// stored photos (an asset path) or a full https address; never a stock photo
// (a look shows a calm gradient instead of a stranger's face).
const PHOTO_PATH = /^\/portal-assets\/pa_[a-f0-9]{24}$/;
export const MAX_LOOK_PHOTOS = 6;
export function normalizeLookPhotos(raw) {
  if (!Array.isArray(raw)) return [];
  const n = x => { const f = Number(x); return Number.isFinite(f) ? Math.min(1, Math.max(0, Math.round(f * 1000) / 1000)) : 0.5; };
  const out = [];
  for (const p of raw) {
    const url = String((p && p.url) || "").trim();
    if (!PHOTO_PATH.test(url) && !/^https:\/\/\S{3,1990}$/.test(url)) continue;
    if (p && p.stock === true) continue;
    out.push({ url, alt: str(p.alt, 200), fx: n(p.fx ?? 0.5), fy: n(p.fy ?? 0.5) });
    if (out.length >= MAX_LOOK_PHOTOS) break;
  }
  return out;
}

// ── COLOUR ───────────────────────────────────────────────────────────────
// WCAG 2.x: words need 4.5:1 against their ground; a control's own shape (the
// give button against the page) needs 3:1 (1.4.11, non-text contrast).
export const AA_TEXT = 4.5;
export const AA_SHAPE = 3;

function hexToRgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function rgbToHex(r, g, b) { return "#" + [r, g, b].map(x => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0")).join("").toUpperCase(); }
export function mix(a, b, t) {
  const A = hexToRgb(cleanHex(a) || "#000000"), B = hexToRgb(cleanHex(b) || "#000000");
  return rgbToHex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t);
}
const isDarkHex = h => (contrastRatio(h, PAPER) || 0) > (contrastRatio(h, INK) || 0);

// The nearest colour to `fg` that reads at `min` against `bg`: walked toward
// ink or white (whichever side has room), in small steps, keeping its hue.
export function adjustToContrast(fg, bg, min) {
  const f = cleanHex(fg), b = cleanHex(bg);
  if (!f || !b) return f || fg;
  if ((contrastRatio(f, b) || 0) >= min) return f;
  const toward = isDarkHex(b) ? PAPER : INK;
  for (let i = 1; i <= 40; i++) {
    const c = mix(f, toward, i / 40);
    if ((contrastRatio(c, b) || 0) >= min) return c;
  }
  return toward;
}

// The four brand colours, as Brand and photos names them, from the org's
// stored columns (portal_settings). Accent, Button and Paper are the columns
// Classic and the portal already read, so one change reaches every page; Ground
// is the one a dark look needs and nothing else had (DONOR-1). The button
// falls back to the primary colour, as portalCardTheme's does. Empty means the
// org set nothing there, and the look's own palette shows.
const andList = xs => xs.length < 2 ? (xs[0] || "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
export const BRAND_SLOTS = [
  { key: "ground", label: "Ground", column: "brand_ground", says: "The dark ground of the Evening and Bold looks." },
  { key: "accent", label: "Accent", column: "accent_color", says: "Eyebrows, the italic half of a headline, the goal bar." },
  { key: "button", label: "Button", column: "button_color", says: "The give button and every other button." },
  { key: "paper", label: "Paper", column: "background_tint", says: "The light ground of the Morning and Editorial looks." },
];
export function brandColours(raw) {
  const r = raw || {};
  const out = {};
  for (const s of BRAND_SLOTS) out[s.key] = cleanHex(r[s.key] !== undefined ? r[s.key] : r[s.column]) || "";
  if (!out.button && r.button === undefined) out.button = cleanHex(r.primary_color) || "";
  return out;
}

// What a look draws, from its own palette and the org's colours. Returns the
// tokens and every colour it had to adjust, each with its sentence.
export function resolveLookTokens(lookKey, brandRaw) {
  const look = LOOKS[normalizeLook(lookKey)];
  if (!look.tokens) return { tokens: null, adjusted: [] };
  const brand = brandColours(brandRaw);
  const L = look.tokens;
  // The org's ground on a dark look, its paper on a light one; the look's own
  // palette where the org set nothing.
  const bg = (look.dark ? brand.ground : brand.paper) || L.bg;
  const orgBg = bg !== L.bg;
  const dark = isDarkHex(bg);
  const text = orgBg ? textOn(bg) : L.text;
  const t = {
    bg,
    surf: orgBg ? (dark ? mix(bg, PAPER, 0.06) : mix(bg, PAPER, 0.7)) : L.surf,
    text,
    body: orgBg ? mix(text, bg, 0.12) : L.body,
    muted: orgBg ? mix(text, bg, 0.38) : L.muted,
    line: orgBg ? mix(text, bg, 0.82) : L.line,
    cream: L.cream,
    acc: brand.accent || L.acc,
    act: brand.button || L.act,
    dark,
  };
  const adjusted = [];
  const fix = (slot, against, min, why) => {
    const before = t[slot];
    const after = adjustToContrast(before, against, min);
    if (after !== before) {
      adjusted.push({ slot, look: look.key, from: before, to: after, ratio: contrastRatio(before, against), against, min,
        sentence: `${why} ${before} on ${against} reads at ${contrastRatio(before, against)}:1, under ${min}:1, so the ${look.label} look uses ${after} instead.` });
      t[slot] = after;
    }
  };
  fix("acc", t.bg, AA_TEXT, "Accent words");
  fix("act", t.bg, AA_SHAPE, "The give button");
  fix("muted", t.bg, AA_TEXT, "Small print");
  fix("muted", t.surf, AA_TEXT, "Small print on the form card");
  // The button's own words: ink or white, whichever reads.
  t.actText = textOn(t.act);
  if ((contrastRatio(t.actText, t.act) || 0) < AA_TEXT) {
    const after = adjustToContrast(t.act, t.actText, AA_TEXT);
    adjusted.push({ slot: "act", look: look.key, from: t.act, to: after, ratio: contrastRatio(t.actText, t.act), against: t.actText, min: AA_TEXT,
      sentence: `The give button's words on ${t.act} read at ${contrastRatio(t.actText, t.act)}:1, under ${AA_TEXT}:1, so the ${look.label} look uses ${after} instead.` });
    t.act = after;
  }
  t.accText = textOn(t.acc);
  return { tokens: t, adjusted };
}

// Brand and photos: every pair checked, on every look, with what the donor
// pages do about a pair that fails. `allPass` is the screen's green line.
export function brandCheck(brandRaw) {
  const brand = brandColours(brandRaw);
  const adjusted = [];
  for (const k of NEW_LOOKS) adjusted.push(...resolveLookTokens(k, brand).adjusted);
  // One sentence per colour the org set that some look had to change.
  const bySlot = new Map();
  for (const a of adjusted) {
    const slot = a.slot === "acc" ? "accent" : a.slot === "act" ? "button" : null;
    if (!slot || !brand[slot] || a.from !== brand[slot]) continue;
    if (!bySlot.has(slot)) bySlot.set(slot, { slot, colour: brand[slot], looks: [], to: a.to, sentence: a.sentence });
    bySlot.get(slot).looks.push(a.look);
  }
  const changes = [...bySlot.values()].map(c => ({ ...c,
    sentence: `${BRAND_SLOTS.find(s => s.key === c.slot).label} ${c.colour} is hard to read on ${andList(c.looks.map(l => LOOKS[l].label))}, so donor pages adjust it there (to ${c.to} on ${LOOKS[c.looks[0]].label}). Your colour is kept as you set it.` }));
  return { brand, changes, allPass: changes.length === 0 };
}

// ── THE HEADLINE'S TWO HALVES ────────────────────────────────────────────
// The looks set the second half of a headline in the accent's italic. It is
// the org's own sentence, split at the word nearest 45% of its length.
export function splitHeadline(text) {
  const s = String(text || "").trim();
  const words = s.split(/\s+/).filter(Boolean);
  if (words.length < 4) return [s, ""];
  let best = 1, bestGap = Infinity, run = 0;
  for (let i = 1; i < words.length; i++) {
    run += words[i - 1].length + 1;
    const gap = Math.abs(run - s.length * 0.45);
    if (gap < bestGap) { bestGap = gap; best = i; }
  }
  return [words.slice(0, best).join(" "), words.slice(best).join(" ")];
}

// "12 Wharf Street, Salem, MA 01970" -> "Salem, MA". Empty when the address has
// no town in it.
export function townOf(address) {
  const parts = String(address || "").split(/\n|,/).map(x => x.trim()).filter(Boolean);
  if (parts.length < 2) return "";
  return parts.slice(1).join(", ").replace(/\s+\d{5}(-\d{4})?$/, "").trim();
}

// ── EVERY LINE IS TRUE ───────────────────────────────────────────────────
// facts: { legalName, ein (publicEin already applied), receiptAddress,
//          receiptsEmailed, coverFeesEnabled, showCoverFee, feeRate,
//          fullGiftLine, raised, goal, showGoal, donorCount }
export function taxReady(facts) {
  const f = facts || {};
  return statementFieldsMissing({ legal_name: f.legalName, ein: f.ein, receipt_address: f.receiptAddress }).length === 0;
}

export function pageTruth(facts) {
  const f = facts || {};
  const tax = taxReady(f);
  // Raised and goal arrive in dollars; read through the one amount reader, kept in dollars for the bar.
  const raised = Math.max(0, AMOUNT.readAmount(f.raised).cents || 0) / 100;
  const goal = Math.max(0, AMOUNT.readAmount(f.goal).cents || 0) / 100;
  const donors = Number.isInteger(f.donorCount) && f.donorCount > 0 ? f.donorCount : 0;
  const feeOn = f.coverFeesEnabled === true && f.showCoverFee !== false;
  return {
    taxReady: tax,
    // The footer's tax status. Never "501(c)(3)": Steward does not hold the
    // org's IRS subsection, so the line says only what the record holds.
    taxLine: tax ? `${str(f.legalName, 200)} · EIN ${str(f.ein, 20)}` : null,
    deductibleLine: tax ? "Tax-deductible as allowed by law." : null,
    // A receipt is promised only when one would really be emailed (receipts
    // on and the receipt mail gate open) AND the paper has its fields.
    receiptLine: tax && f.receiptsEmailed === true ? "Secure checkout. Your tax receipt comes by email right away." : "Secure checkout.",
    fee: feeOn ? { rate: f.feeRate && typeof f.feeRate.pct === "number" && Number.isFinite(f.feeRate.pct) ? f.feeRate : DEFAULT_RATES.card } : null,
    fullGiftLine: str(f.fullGiftLine, 160) || null,
    bar: f.showGoal !== false && goal > 0 ? { raised, goal, pct: Math.min(100, Math.round((raised / goal) * 1000) / 10) } : null,
    donorsLine: donors > 0 ? `${donors.toLocaleString("en-US")} ${donors === 1 ? "neighbor has" : "neighbors have"} given so far` : null,
  };
}

// The card fee on a gift of `cents`, and the total the give button shows: the
// same gross-up the server charges (shared/processingRates.js), so the button
// and the card statement agree to the cent.
// `cents` is already integer cents (the amount tile's own value); anything else is no gift.
const wholeCents = c => (Number.isInteger(c) && c > 0 ? c : 0);
export function lookFeeCents(cents, truth) {
  const base = wholeCents(cents);
  if (!truth || !truth.fee || base < 100) return 0;
  return grossUpCents(base, truth.fee.rate) - base;
}
export function lookTotalCents(cents, truth, coverFee) {
  const base = wholeCents(cents);
  return coverFee ? base + lookFeeCents(base, truth) : base;
}
