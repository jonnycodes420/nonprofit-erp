// shared/publicTemplates.js · DONOR-1. TEMPLATES, ORGANIZED: WHAT ARE YOU MAKING?
//
// One catalog of every starting point Communications → Templates offers, in the
// sections the brief names, so the counts beside each section, the search and
// the folders all read one list:
//   · Giving pages: the four looks (Recommended, drawn in the org's own words),
//     then each look with each of the giving-page starters' words (More looks).
//   · Every email: the starters Communications already has (EMAIL-1's library
//     and the person kinds), each opening in Communications, never a copy here.
//     Outreach owns them and names their sections (server/outreach/pageThankYou.js
//     emailStarterEntries); the server hands that list over, so this file imports
//     nothing of Outreach's.
//   · A few screens: the page kinds that are made elsewhere (an event page, the
//     membership page), each opening its own screen.
// Nothing here is a kind-of-nonprofit label: a look is made for a purpose
// (monthly giving, year-end…), never for "a food pantry".
//
// Pure: no database, no network, no DOM.
import { NEW_LOOKS, LOOKS } from "./looks.js";

// COMMS-4: one library, pages and emails side by side. `line` is the one-line reason under the title.
export const SECTIONS = [
  { key: "giving", label: "Giving pages", line: "Where a gift starts. Pick a look; your words, fund and amounts stay yours." },
  { key: "thanks", label: "Thank-yous", line: "Every one is shown with your logo, colors and photos. Pages and emails side by side, because a donor sees both." },
  { key: "appeals", label: "Appeals and updates", line: "Emails that ask, and emails that say what the last gift did." },
  { key: "membership", label: "Membership", line: "The page people join on, and the email that keeps them." },
  { key: "volunteers", label: "Volunteers", line: "Sign-up, the reminder the day before, and the thank-you after." },
  { key: "events", label: "Events", line: "The page that sells the ticket, the invitation, and the thank-you after." },
  { key: "p2p", label: "Peer to peer", line: "A page supporters fundraise under, and the email that helps them share it." },
  { key: "receipts", label: "Receipts and statements", line: "What a donor keeps for their taxes." },
  { key: "letters", label: "Letters", line: "Words that print on paper, or go as an email." },
];
export const SECTION_KEYS = SECTIONS.map(s => s.key);

// Pages that aren't a giving page, one entry each. `make` is what picking one creates (POST
// /giving-pages, or an event by name and date) and `picture` is how that page starts: the same
// look and words, so the picture on the card is the page she gets.
export const SCREENS = [
  { id: "screen:membership", section: "membership", name: "Membership page", blurb: "Your levels for sale on one page, with the member card.",
    make: { page_kind: "membership", title: "Become a member", look: "morning" }, picture: { look: "morning", headline: "Become a member", lede: "Members keep the doors open all year. Choose the level that fits you.", cta: "Become a member" } },
  { id: "screen:volunteer", section: "volunteers", name: "Volunteer sign-up page", blurb: "Your shifts and roles, with a sign-up form.",
    make: { page_kind: "volunteer", title: "Volunteer with us", look: "evening" }, picture: { look: "evening", headline: "Volunteer with us", lede: "Pick a shift that suits you. Bring a friend.", cta: "Pick a shift" } },
  // What a donor sees right after they give: a part of every giving page, edited with it.
  { id: "screen:thanks", section: "thanks", name: "Thank-you page", blurb: "What a donor sees right after they give, in your own words.",
    make: { thanks: true }, picture: { look: "classic", headline: "Thank you!", lede: "Your gift is on its way to work.", cta: "" } },
  { id: "screen:event", section: "events", name: "Event page", blurb: "A public page for an event, with tickets and a calendar link.",
    make: { event: true }, picture: { look: "classic", headline: "Your event", lede: "When it is, where it is, and what it's for.", cta: "Get tickets" } },
  { id: "screen:p2p", section: "p2p", name: "Peer-to-peer page", blurb: "A giving page supporters make their own pages under.",
    make: { p2pEnabled: true, title: "Fundraise with us", look: "bold" }, picture: { look: "bold", headline: "Fundraise with us", lede: "Start your own page and ask the people who would want to help.", cta: "Start your page" } },
];

const words = (...xs) => xs.filter(Boolean).join(" ").toLowerCase();

// purposes: the giving-page starters ({ key, label, blurb, title, story }),
// from GET /public-pages/templates (server/give/givingPageEdit.js TEMPLATES).
// emails: Outreach's starters ({ starterKey, section, name, blurb }), from the same read.
export function catalog(purposes = [], emails = []) {
  const out = [];
  for (const k of NEW_LOOKS) {
    const L = LOOKS[k];
    out.push({ id: `look:${k}`, section: "giving", kind: "look", look: k, recommended: true, name: L.label, blurb: L.blurb,
      style: L.dark ? "dark" : "light", words: words(L.label, L.blurb, L.dark ? "dark" : "light") });
  }
  for (const p of purposes) {
    for (const k of NEW_LOOKS) {
      const L = LOOKS[k];
      out.push({ id: `look:${k}:${p.key}`, section: "giving", kind: "look", look: k, purpose: p.key, recommended: false,
        name: `${p.label}, ${L.label}`, blurb: p.blurb, style: L.dark ? "dark" : "light", madeFor: p.key,
        title: p.title, story: p.story, words: words(L.label, p.label, p.blurb, p.title, L.dark ? "dark" : "light") });
    }
  }
  for (const e of emails) {
    if (!SECTION_KEYS.includes(e.section) || !e.starterKey) continue;
    out.push({ id: `email:${e.starterKey}`, section: e.section, also: e.also || null, kind: "email", starterKey: e.starterKey, name: e.name, blurb: e.blurb || "", words: words(e.name, e.blurb) });
  }
  for (const s of SCREENS) out.push({ ...s, kind: "screen", words: words(s.name, s.blurb) });
  return out;
}

// Every word of the query must appear in the entry's words.
export function searchCatalog(entries, q) {
  const terms = String(q || "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return entries;
  return entries.filter(e => terms.every(t => e.words.includes(t)));
}

// A letter that thanks somebody sits under Thank-yous and under Letters.
export const inSection = (e, key) => e.section === key || e.also === key;

export function sectionCounts(entries) {
  const counts = Object.fromEntries(SECTION_KEYS.map(k => [k, 0]));
  for (const e of entries) for (const k of SECTION_KEYS) if (inSection(e, k)) counts[k]++;
  return counts;
}

// FIX-88 item 4: why the kinds add up to more than All. A template that sits under two kinds is counted in each.
export function inTwoSentence(entries) {
  const n = entries.filter(e => SECTION_KEYS.filter(k => inSection(e, k)).length > 1).length;
  return n ? `${n} ${n === 1 ? "is" : "are"} listed under two kinds, so the kinds add up to ${n} more than All.` : "";
}

// A folder holds catalog ids, nothing else.
export const FOLDER_NAME_CAP = 60;
export const FOLDER_ITEMS_CAP = 100;
export function isCatalogId(id) {
  return /^(look:[a-z]+(:[a-z]+)?|email:[a-z0-9_]+|screen:[a-z0-9]+)$/.test(String(id || ""));
}
