// shared/partnerName.js. Core's: the profile and paper read it, and the import reads it from here too.
//
// FIX-316 · WHAT A SPOUSE OR PARTNER'S NAME SAYS, once. { name } is somebody to greet; { note } is somebody who has died,
// who is never greeted; null is nobody: "None", "N/A", "Widowed", a dash, a number, or the person's own name.
const NO_PARTNER_RE = /^[^\p{L}]*(?:n[^\p{L}]?a|none|no|no spouse|no partner|not applicable|nil|null|unknown|tbd|tba|same|self|single|unmarried|not married|divorced|separated|widow(?:ed|er)?|yes|y|x)?[^\p{L}]*$/iu;
const PARTNER_DIED_RE = /\b(?:deceased|passed away|died|dec'?d|late (?:husband|wife|spouse|partner))\b|^\s*(?:the )?late\s|\u2020/i;
export function partnerIn(said, ownName) {
  const flat = v => String(v || "").replace(/\s+/g, " ").trim();
  const t = flat(said).slice(0, 200);
  if (NO_PARTNER_RE.test(t) || t.toLowerCase() === flat(ownName).toLowerCase()) return null;
  return PARTNER_DIED_RE.test(t) ? { note: t } : { name: t };
}
