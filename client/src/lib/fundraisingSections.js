// client/src/lib/fundraisingSections.js — FIX-1 §B: FUNDRAISING IS FOUR QUESTIONS.
//
// Fundraising had thirteen sub-tabs and the sidebar had a fourteenth
// (Pipeline); the strip scrolled sideways at 1440 (the walk's finding 6). It is
// now four tabs, each a question somebody opens Fundraising to ask, and every
// old view is a PART of exactly one of them. Nothing was deleted: the parts are
// the same components, reading the same endpoints, showing the same figures.
//
// FR_LEGACY is the promise that every old id still lands: a Home link written
// as navigateTo("fundraising", {frSection: "recurring"}), MajorGifts' own
// {frSection: "proposals"}, a stale navigateTo("pipeline"), and the URL form
// /dashboard?fr=<id> all resolve through resolveFr() to a section and the part
// inside it that IS the old view.
//
// JSX-free on purpose: Node imports it (tests/fix1-walk.test.js §6,
// tests/fix1-fundraising.test.js §1).

// Members and Funds — where they sit still wants Jonathan's confirmation
// (docs/fix-1/B-NOTES.md says why each is where it is).
export const FR_SECTIONS = [
  {
    id: "overview", label: "Overview",
    question: "How is this year's fundraising going?",
    // FLOWS-2: Lost & Found, the same list as Donors → Re-engage's "over 24
    // months" window (lapse.js lostSql), so the people who stopped giving are
    // in Fundraising's nav as well as on the report.
    parts: [{ id: "overview", label: "Overview" }, { id: "lostfound", label: "Lost & Found" }],
  },
  {
    id: "campaigns", label: "Campaigns & pages",
    question: "What are we asking for, and where can people give?",
    parts: [
      { id: "campaigns", label: "Campaigns" },
      // BUILD-102 — a form is a giving page with a form config, so forms live
      // with the pages they are.
      { id: "pages", label: "Giving pages & forms" },
      { id: "events", label: "Tickets & sponsors" },   // POLISH-2: the rail has the one "Events"
      // PARITY-2 Part 4: an auction usually belongs to an event, so it sits
      // beside them.
      { id: "auctions", label: "Auctions" },
      // BUILD-103 — peer-to-peer. It sits beside the pages because a
      // peer-to-peer campaign IS a giving page with the switch on, and the
      // person running a walk is in this room for six weeks.
      { id: "p2p", label: "Peer-to-peer" },
      // FIX-25: named as the rail names it. The id stays `members`.
      { id: "members", label: "Memberships" },
    ],
  },
  {
    id: "majorgifts", label: "Major gifts",
    question: "Who are we cultivating for a large gift?",
    // ASKS-1: Top 100, Portfolios, Pipeline and Plans moved to their own rail
    // entry, Major Gifts (lib/majorGiftsTab.js); their ids still resolve here
    // (FR_LEGACY) and App's navigateTo sends each to that page.
    // FIX-79: At a glance and Proposals followed them. This section is shown
    // only while Major Gifts is off the rail, and then it draws MajorGiftsPage
    // itself: its parts are the org's Major Gifts tabs (navMoves.js frShown),
    // never a list of its own. This one names where it opens.
    parts: [{ id: "top100", label: "Top 100" }],
  },
  {
    id: "moneyin", label: "Money in",
    question: "What has come in, and who still needs thanking?",
    parts: [
      // CAPTURE-1: checks and gift documents waiting for a person's tap.
      { id: "toconfirm", label: "To confirm" },
      // FUNDRAISING-2: every open pledge, what is due this year and overdue.
      { id: "pledges", label: "Pledges" },
      // GIFTS-2: monthly and yearly plans are money coming in. Under Campaigns
      // & pages nobody found them (Muse, 6 Nov); Finance shows the same view.
      { id: "recurring", label: "Recurring giving" },
      { id: "deposits", label: "Deposits" },
      { id: "acknowledgments", label: "Acknowledgments" },
      { id: "funds", label: "Funds" },
      // PARITY-4 Part 2: gifts started on our own forms that did not come in.
      { id: "unfinished", label: "Started, not finished" },
    ],
  },
];

// Every id that ever named a Fundraising view (the thirteen sub-tabs and the
// sidebar's `pipeline`) → the section and the part that is that view now.
// `label` is the name it had, so the Overview's index can still be read by
// someone who learned the old tabs.
export const FR_LEGACY = {
  overview:        { section: "overview",   part: "overview",        label: "Overview" },
  deposits:        { section: "moneyin",    part: "deposits",        label: "Deposits" },
  acknowledgments: { section: "moneyin",    part: "acknowledgments", label: "Acknowledgments" },
  events:          { section: "campaigns",  part: "events",          label: "Events" },
  majorgifts:      { section: "majorgifts", part: "top100",          label: "Major gifts" },   // FIX-79: the page, on its first tab (Pipeline with the Top 100 off)
  glance:          { section: "majorgifts", part: "glance",          label: "At a glance" },   // FIX-79
  proposals:       { section: "majorgifts", part: "proposals",       label: "Proposals" },
  portfolios:      { section: "majorgifts", part: "portfolios",      label: "Portfolios" },
  plans:           { section: "majorgifts", part: "plans",           label: "Plans" },
  top100:          { section: "majorgifts", part: "top100",          label: "Top 100" },   // TOP100-1
  campaigns:       { section: "campaigns",  part: "campaigns",       label: "Campaigns" },
  pages:           { section: "campaigns",  part: "pages",           label: "Giving Pages" },
  recurring:       { section: "moneyin",    part: "recurring",       label: "Recurring Giving" },
  members:         { section: "campaigns",  part: "members",         label: "Members" },
  funds:           { section: "moneyin",    part: "funds",           label: "Funds" },
  pipeline:        { section: "majorgifts", part: "pipeline",        label: "Pipeline" },
  // BUILD-103 — not a legacy id: a NEW one, registered here so /dashboard?fr=p2p
  // and navigateTo("fundraising", {frSection: "p2p"}) both land on it. Every
  // part id belongs in this map, or a link to it silently opens the Overview.
  p2p:             { section: "campaigns",  part: "p2p",             label: "Peer-to-peer" },
  // PARITY-2 Part 4: a new part id, registered for the same reason as p2p.
  auctions:        { section: "campaigns",  part: "auctions",        label: "Auctions" },
  // PARITY-4 Part 2: a new part id, registered for the same reason.
  unfinished:      { section: "moneyin",    part: "unfinished",      label: "Started, not finished" },
  // CAPTURE-1: a new part id, registered for the same reason.
  toconfirm:       { section: "moneyin",    part: "toconfirm",       label: "To confirm" },
  // FUNDRAISING-2: a new part id, registered for the same reason.
  pledges:         { section: "moneyin",    part: "pledges",         label: "Pledges" },
  // FLOWS-2: a new part id, registered for the same reason.
  lostfound:       { section: "overview",   part: "lostfound",       label: "Lost & Found" },
};

// Any id — an old tab id, a section id, or nothing — to {section, part}.
// A section id opens on its first part; anything unknown opens the Overview,
// never a blank screen.
export function resolveFr(id) {
  if (id && FR_LEGACY[id]) return { section: FR_LEGACY[id].section, part: FR_LEGACY[id].part };
  const sec = FR_SECTIONS.find(s => s.id === id);
  if (sec) return { section: sec.id, part: sec.parts[0].id };
  return { section: "overview", part: "overview" };
}
