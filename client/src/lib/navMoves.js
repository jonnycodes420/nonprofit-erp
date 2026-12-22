// client/src/lib/navMoves.js · NAV-1 (menu, 10 Nov). FUNDRAISING'S STRIP.
//
// Peer-to-peer is a part of Fundraising shown in its strip only when the org
// has a peer-to-peer page. Auctions stays where it was (Fundraising, and its
// own menu entry); Events adds an Auction panel on each event and an Auctions
// list (/app/events?list=auctions) beside it. Nothing moved, nothing deleted.
//
// JSX-free, so Node reads it (tests/nav1-menu.test.js).
export const EVENTS_AUCTIONS = "auctions";   // the Events list that is every auction

// A Fundraising section's parts as its strip shows them: Peer-to-peer only for
// an org with a peer-to-peer page. `hasP2p` unknown (undefined) shows it, so
// nothing flickers away while loading.
// NAV-2: `mgViews` (lib/majorGiftsTab.js mgInFundraising) is the Major Gifts
// views shown inside Fundraising while Major Gifts is off the rail.
// FIX-79: the Major gifts section's parts ARE those views, in the page's order,
// and nothing else: Fundraising draws MajorGiftsPage for them, so the section
// and the page are one screen. `mg: true` marks it (no parts strip of its own).
export function frShown(sec, { hasP2p, mgViews } = {}) {
  if (!sec) return sec;
  if (sec.id === "majorgifts") return { ...sec, mg: true, parts: Array.isArray(mgViews) && mgViews.length ? mgViews.map(v => ({ id: v.id, label: v.label })) : sec.parts };
  const parts = sec.parts.filter(p => !(p.id === "p2p" && hasP2p === false));
  return parts.length === sec.parts.length ? sec : { ...sec, parts };
}
// FIX-79: Fundraising's sections as its strip shows them. Major gifts is there
// only while Major Gifts is off the rail (`mgViews` a list); on the rail, or not
// yet known, Fundraising has no Major gifts tab.
export function frSectionsShown(sections, mgViews) {
  return sections.filter(s => s.id !== "majorgifts" || (Array.isArray(mgViews) && mgViews.length > 0));
}
