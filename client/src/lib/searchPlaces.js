// client/src/lib/searchPlaces.js · FIX-101. ANY PAGE OR SETTING, BY ITS NAME, FROM THE TOP BAR.
//
// The search's "Go to" was seven rows typed by hand, so "connections", "audit log" and "groups" said "No matches". Now it
// reads the lists the app already keeps: the menu's pages (ids from App.jsx, before what she hid is left out) with their
// names from tabRegistry.js, and Settings' own list and its own search (settingsTabs.js). Nothing here names a page or a
// setting again. A page or a setting she doesn't have is never offered.
//
// Its own file, asked for when she first types (GlobalSearch.jsx), because the settings list is not small. JSX-free.
import { TABS } from "./tabRegistry";
import { NAV_PURPOSE } from "./navPurpose";
import { groupsFor, landing, searchSettings } from "../components/settings/settingsTabs";

export const MOST = 5;            // rows in "Go to" once something is typed
const SETTINGS_FROM = 3;          // letters typed before settings join
const MONEY = /\$|^[\d,.]+ (gifts?|dollars)$/;   // "$100 gift" is a gift, not the Major gifts setting
const tidy = s => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
const rankOf = (name, typed) => { const n = tidy(name); return n === typed ? 0 : n.startsWith(typed) ? 1 : 2; };

// quick: the hand-typed rows she may have, for the words people use that are not a name ("silent auction", "deleted").
// pages: the ids of the pages she has. who: { isAdmin, viewer, portalTier }, as Settings.jsx builds it, and `only`, the one
// setting a volunteer coordinator can use.
// Answers rows { id, label, hint, exact, go(nav) }, the exact name first, then names that start with it, then the rest.
export function searchPlaces(q, { quick, pages, who }) {
  const typed = tidy(q);
  const at = new Map();           // one row for each place
  const add = (place, row, rank, itself) => {
    const was = at.get(place);
    if (!was) { at.set(place, { ...row, rank, itself }); return; }
    // The page's own row speaks for a switch on it.
    at.set(place, { ...(itself && !was.itself ? { ...row, itself } : was), rank: Math.min(rank, was.rank) });
  };
  for (const a of quick) if (a.keywords.includes(typed) || a.label.toLowerCase().includes(typed)) add(a.place, a, rankOf(a.name || a.label, typed), true);
  for (const t of TABS) if (pages.includes(t.id) && t.label.toLowerCase().includes(typed)) add("page:" + t.id, { id: "nav_page_" + t.id, label: t.label, hint: NAV_PURPOSE[t.id], go: nav => nav(t.id) }, rankOf(t.label, typed), true);
  if (typed.length >= SETTINGS_FROM && !MONEY.test(typed) && pages.includes("settings")) {
    const groups = groupsFor(who).map(g => ({ ...g, items: g.items.filter(i => !who.only || i.id === who.only) }));
    for (const r of searchSettings(groups, typed, who.isAdmin)) {
      const to = landing(r.section, r.tab), item = groups.flatMap(g => g.items).find(i => i.id === r.section);
      const itself = r.name === item.label || (item.tabs || []).some(t => t.id === r.tab && t.label === r.name);
      const opts = { section: to.section, ...(to.tab ? { subtab: to.tab } : {}) };
      add(`set:${to.section}:${to.tab || ""}`, { id: `nav_set_${to.section}_${to.tab || ""}`, label: r.name, hint: ["Settings", ...r.where].join(" › "), go: nav => nav("settings", opts) }, rankOf(r.name, typed), itself);
    }
  }
  return [...at.values()].sort((a, b) => a.rank - b.rank).slice(0, MOST).map(r => ({ ...r, exact: r.rank === 0 }));
}
