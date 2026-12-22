// client/src/lib/majorGiftsTab.js · ASKS-1 item 2. MAJOR GIFTS HAS ITS OWN PLACE.
//
// Allie (a pilot equine center), 10 Nov, could not find Major Gifts: it was a part
// three levels down, Fundraising → Major gifts → Top 100. It is a rail entry
// now, under Raise between Fundraising and Events, for admins and staff with
// the major gifts permission (prospect.canSee, read live from GET /me), and it
// opens on four tabs, the same views as before: Top 100 · Portfolios ·
// Pipeline · Plans. Top 100 is where it opens.
//
// The Fundraising part ids that are these views (a bookmark on
// /app/fundraising?fr=top100, navigateTo("pipeline"), an older card) land here.
// Somebody without the permission who arrives here goes Home.
//
// JSX-free, so Node reads it (tests/asks1-three-asks.test.js).
//
// FIX-79 · MAJOR GIFTS LIVES IN ONE PLACE. Fundraising had a "Major gifts" tab
// (At a glance, Proposals) while the rail had Major Gifts (Top 100 …): two
// screens under one name, and a director looking for the Top 100 found the
// wrong one. At a glance and Proposals are tabs of this page now, after Plans,
// and Fundraising's Major gifts tab is this page or nothing (navMoves.js).
export const MG_TAB = "majorgifts";
export const MG_VIEWS = [
  { id: "top100", label: "Top 100" },
  { id: "portfolios", label: "Portfolios" },
  { id: "pipeline", label: "Pipeline" },
  { id: "plans", label: "Plans" },
  { id: "glance", label: "At a glance" },   // FIX-79: was Fundraising → Major gifts → At a glance
  { id: "proposals", label: "Proposals" },   // FIX-79: was Fundraising → Major gifts → Proposals
];
export const MG_DEFAULT = "top100";
const IDS = new Set(MG_VIEWS.map(v => v.id));
// FIX-79: Fundraising's Major gifts section id. As an address (?fr=majorgifts) it is the page, on its first tab.
export const MG_SECTION = "majorgifts";
// A Fundraising part id or section id that is this page.
export function isMgPart(id) { return id === MG_SECTION || IDS.has(id); }

// The view a request names, or Top 100.
export function mgView(id) { return IDS.has(id) ? id : MG_DEFAULT; }

// NAV-1 (menu, 10 Nov) · THE TABS THIS ORG SHOWS. An org setting ("Major
// Gifts shows", Settings → Major gifts, or super-admin → Organizations), never
// an org id: a pilot equine center wanted Top 100 alone. `views` is the org's list
// (all four when unset); anything else asked for opens the first one shown.
export function mgShownViews(views) {
  const want = new Set(Array.isArray(views) && views.length ? views : MG_VIEWS.map(v => v.id));
  const shown = MG_VIEWS.filter(v => want.has(v.id));
  return shown.length ? shown : MG_VIEWS;
}
// POLISH-12: with the Top 100 off (orgs.top100_enabled, server/org/menu.js
// leaves it out of the list) the page opens on Pipeline when Pipeline is shown.
export function mgViewIn(id, shown) {
  if (shown.some(v => v.id === id)) return id;
  return shown.some(v => v.id === "pipeline") && !shown.some(v => v.id === "top100") ? "pipeline" : shown[0].id;
}

// A navigation, rewritten: an old Fundraising part that is one of these views
// (or the old `pipeline` tab) opens Major Gifts on it; Major Gifts itself is
// only for somebody who may see it (`can`: true, false, or null while unknown).
// NAV-2: Major Gifts starts off the rail (navGroups.js DEFAULT_OFF) and, while
// it is off, lives inside Fundraising → Major gifts with the views the org
// shows. `place` = { onRail: true | false | null (unknown), views: the org's
// mgViews }. Off the rail, every way in (the old Fundraising parts, the
// `pipeline` tab, /app/majorgifts) opens Fundraising on the view; on the rail
// or unknown, the page of its own as before (ASKS-1).
// Returns { tab, opts }.
export function routeMajorGifts(tab, opts, can, place = {}) {
  let t = tab, o = opts || {};
  if (t === "pipeline") { t = MG_TAB; o = { ...o, subtab: "pipeline" }; }
  else if (t === "fundraising" && o.frSection && IDS.has(o.frSection)) {
    const { frSection, ...rest } = o;
    t = MG_TAB; o = { ...rest, subtab: frSection };
  }
  // FIX-79: Fundraising's Major gifts section itself (the old At a glance address). On the rail it is
  // the page, on its first tab; off the rail (or not yet known) it stays Fundraising's section, which
  // draws the same page (App moves it once the rail is known to have Major Gifts).
  else if (t === "fundraising" && o.frSection === MG_SECTION && place && place.onRail === true) {
    const rest = { ...o }; delete rest.frSection;
    t = MG_TAB; o = rest;
  }
  if (t === MG_TAB && can === false) return { tab: "dashboard", opts: {} };
  // only once the permission is known: until then the rail page waits (it draws nothing), and App moves it
  if (t === MG_TAB && can === true && place && place.onRail === false) {
    const { subtab, ...rest } = o;
    return { tab: "fundraising", opts: { ...rest, frSection: mgViewIn(mgView(subtab), mgShownViews(place.views)) } };
  }
  // FIX-79: the tab is the one the page will open on (Pipeline with the Top 100 off), so the address never passes
  // through ?subtab=top100 on its way. With the org's list not yet read, the view asked for, or Top 100.
  if (t === MG_TAB) o = { ...o, subtab: place && Array.isArray(place.views) ? mgViewIn(mgView(o.subtab), mgShownViews(place.views)) : mgView(o.subtab) };
  return { tab: t, opts: o };
}

// NAV-2: the Major gifts views Fundraising adds to its Major gifts section, or
// null when it adds none (Major Gifts is on the rail, unknown, or this person
// may not see it).
export function mgInFundraising(can, onRail, views) {
  return can === true && onRail === false ? mgShownViews(views) : null;
}
