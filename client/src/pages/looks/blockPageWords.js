// client/src/pages/looks/blockPageWords.js · DONOR-2. Kept apart from the look's
// parts so the Classic page loads none of the look's stylesheet.
// A membership or volunteer page's own words and photo for its look: the
// look's words where she wrote them, else the page's hero block (its heading,
// its line under it, its photo), else the page title. Never a sample sentence.
export function blockPageWords(look, widgets, title) {
  const hero = (Array.isArray(widgets) ? widgets : []).find(w => w && w.type === "hero" && !w.hidden) || {};
  const words = (look && look.words) || {};
  return {
    headline: String(words.headline || hero.heading || title || "").trim(),
    lede: String(words.lede || hero.sub || "").trim(),
    look: look && !look.hero && hero.image ? { ...look, hero: hero.image } : look,
  };
}
