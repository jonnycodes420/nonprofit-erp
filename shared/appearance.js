// shared/appearance.js · APPEAR-1. ONE PERSON'S LOOK: the choices, their defaults and what is allowed.
// Read by the server (server/org/appearance.js) and the app (client/src/theme/theme.js), so they never disagree.
export const CHOICES = {
  theme: ["light", "dark", "match"],
  textSize: ["smaller", "standard", "larger"],
  reduceMotion: [false, true],
  darkEmailPreview: [false, true],
  askButton: [true, false],
};
// The first of each is what a person who never chose has, except the text size.
export const DEFAULTS = Object.freeze({ theme: "light", textSize: "standard", reduceMotion: false, darkEmailPreview: false, askButton: true });

// A stored or sent look, whole: anything missing or unknown reads as the default.
export function lookOf(raw) {
  let r = raw;
  if (typeof r === "string") { try { r = JSON.parse(r); } catch { r = null; } }
  const out = { ...DEFAULTS };
  for (const k of Object.keys(CHOICES)) if (r && CHOICES[k].includes(r[k])) out[k] = r[k];
  return out;
}

// What a save may change: null when it names nothing we know, or a value that is not a choice.
export function lookPatch(body) {
  const out = {};
  for (const k of Object.keys(body || {})) {
    if (!CHOICES[k] || !CHOICES[k].includes(body[k])) return null;
    out[k] = body[k];
  }
  return Object.keys(out).length ? out : null;
}
