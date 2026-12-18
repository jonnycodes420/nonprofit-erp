// shared/emailLooks.js · DONOR-3 item 3. THE LOOKS AN EMAIL CAN WEAR.
//
// Pure. An email wears one of five looks: Classic (today's, the default, byte for
// byte), Evening, Morning, Editorial and Bold, the names DONOR-1 gives the giving
// pages. A look is the email's ground and type: page, card, ink, body and muted
// colours, where the headline sits and how big it is. It never paints over a colour
// the org set: the band, the accent and the button are always the org's brand.
//
// Where it is kept: on the email's footer block (`look`), beside its background
// (BUILDER-1's `page`), so a template, a campaign, a saved draft and every send read
// the same one. A thank-you with no look of its own wears the look of the giving
// page that took the gift (`defaultLook`, read from giving_pages.design.look).
//
// Output stays an email: every look is the same 600 px table, every colour a hex on
// a cell, and every serif stack ends in Georgia, so a look reads in Gmail, Outlook
// and Apple Mail, in light and dark, with images off.

export const LOOKS = ["classic", "evening", "morning", "editorial", "bold"];
export const LOOK_LABEL = { classic: "Classic", evening: "Evening", morning: "Morning", editorial: "Editorial", bold: "Bold" };
export const LOOK_SENTENCE = {
  classic: "White page on cream, your brand band at the top. How every email has looked.",
  evening: "Dark espresso page, light words, the photo across the top.",
  morning: "Light and warm, the headline at the left.",
  editorial: "A serif letter on white, set like a page of a magazine.",
  bold: "A big centred headline, your brand colour behind it.",
};
export const isLook = v => LOOKS.includes(v);

// The email's colours for a look. Classic is exactly the renderer's own (C in
// emailBlocks.js), so a Classic email renders byte-identical to before DONOR-3.
const CLASSIC = {
  page: "#f0ede6", card: "#ffffff", ink: "#0f1a12", body: "#3a3a35", muted: "#6b6b64",
  hair: "#e7e4dc", placeholder: "#e7e4dc", darkPage: "#121412", darkCard: "#1d201d", darkInk: "#f0ede6", darkMuted: "#b9b5ac",
};
const PALETTES = {
  classic: CLASSIC,
  evening: { ...CLASSIC, page: "#e9e4db", card: "#1f1714", ink: "#f6efe4", body: "#e8dfd2", muted: "#b8ab99", hair: "#3b2f29", placeholder: "#3b2f29",
    darkPage: "#141110", darkCard: "#1f1714", darkInk: "#f6efe4", darkMuted: "#b8ab99" },
  morning: { ...CLASSIC, page: "#f6f2eb", card: "#fffdf9", ink: "#1d2a21", body: "#3b3a35", muted: "#736f66", hair: "#ece6dc" },
  editorial: { ...CLASSIC, page: "#f3f0ea", card: "#ffffff", ink: "#111111", body: "#2e2c28", muted: "#6b675f", hair: "#dcd6cb" },
  bold: { ...CLASSIC, page: "#efece6", card: "#ffffff", ink: "#0f1a12", body: "#33332e", muted: "#6b6b64", hair: "#e4e0d7" },
};
export function lookPalette(look) { return PALETTES[isLook(look) ? look : "classic"]; }

// The headline's place and size, per look. `size` S / M / L on the block wins.
const HEAD = {
  classic: { align: null, size: { S: 22, M: 28, L: 34 }, upper: false },
  evening: { align: "left", size: { S: 26, M: 32, L: 38 }, upper: false },
  morning: { align: "left", size: { S: 24, M: 30, L: 36 }, upper: false },
  editorial: { align: "left", size: { S: 26, M: 32, L: 40 }, upper: false },
  bold: { align: "center", size: { S: 30, M: 38, L: 46 }, upper: false },
};
export function lookHeadline(look) { return HEAD[isLook(look) ? look : "classic"]; }

// Editorial sets the body in the serif. Every look's serif ends in Georgia.
export const bodyInSerif = look => look === "editorial";
export function withGeorgia(stack) {
  const s = String(stack || "");
  return /georgia/i.test(s) ? s : `${s ? s.replace(/,?\s*serif\s*$/i, "") + "," : ""}Georgia,'Times New Roman',serif`;
}

// The look an email wears: its own (on the footer block), else the default handed
// in (a thank-you: the page that took the gift), else Classic.
export function lookOf(blocks, defaultLook = null) {
  const foot = (Array.isArray(blocks) ? blocks : []).find(b => b && b.type === "footer");
  if (foot && isLook(foot.look)) return foot.look;
  return isLook(defaultLook) ? defaultLook : "classic";
}
// Which one chose it, said in the right panel: "Evening, like its page".
export function lookSource(blocks, defaultLook = null) {
  const foot = (Array.isArray(blocks) ? blocks : []).find(b => b && b.type === "footer");
  if (foot && isLook(foot.look)) return "own";
  return isLook(defaultLook) ? "page" : "default";
}

// A colour readable on a ground: the WCAG relative-luminance contrast ratio.
function lum(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}
export function contrast(a, b) { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
// The headline's gold italic part: the org's accent where it reads (3:1, large
// text), else its band, else the headline's own ink. Never a colour it didn't set.
export function accentOn(card, accent, band, ink) {
  if (accent && contrast(accent, card) >= 3) return accent;
  if (band && contrast(band, card) >= 3) return band;
  return ink;
}
