// client/src/lib/tabRegistry.js — every fact about the app's tabs, in one place:
// what they are called, where each sits (rail, More, mobile bar), and who sees
// it (the Team flag, the Core tier, the Portal tier, the CRM's hidden set).
//
// FIX-1 split: these lists were moved VERBATIM out of App.jsx. Nothing in them
// changed; App.jsx imports them and renders the tabs as it did. A new tab is
// added here. JSX-free on purpose, so Node can read it (tests/fix1-walk §12).
// Tests read it through readSource("client/src/App.jsx").

// ── Tabs ───────────────────────────────────────────────────────────────────
const TABS=[
  {id:"dashboard",label:"Home",icon:"◈"},
  // BUILD-86 — Home is hers at 7:40 in the morning; Dashboard is the board
  // meeting. The `dashboard` id KEEPS its route and its "Home" label so every
  // deep link, navigateTo("dashboard") call and the morning email's links
  // work unchanged.
  //
  // NAV-1 §2 — THE `board` TAB IS GONE AND THE DASHBOARDS ARE NOT. They fold
  // into Reports, as the first group of its one rail, because "Reports" and
  // "Dashboards" are the same question asked twice and the two shared the ▤
  // glyph to prove it. Nothing is deleted: Dashboards.jsx draws all four as
  // before, and navigateTo("board") lands on them (App.jsx), so every older
  // link, card and email still opens the dashboard it named.
  {id:"donors",label:"Donors",icon:"♦"},
  {id:"fundraising",label:"Fundraising",icon:"↗"},
  // ASKS-1: Major Gifts, its own page (Top 100 · Portfolios · Pipeline · Plans),
  // for admins and staff with the major gifts permission (lib/majorGiftsTab.js).
  {id:"majorgifts",label:"Major Gifts",icon:"◆"},
  // FIX-4 2 — JOURNEYS IS ITS OWN ROOM, under Fundraising. It lived in
  // Settings, reachable by one button on Campaigns & pages, which put the
  // thing an org does weekly behind the screen it opens twice a year. The
  // builder component did not move; this is a second door to it, and the
  // Settings section keeps working so every deep link survives.
  {id:"journeys",label:"Journeys",icon:"⇢"},
  // PARITY-1 Part D — Groups: saved lists of people, by hand or by rule.
  {id:"groups",label:"Groups",icon:"◌"},
  // EVENTS-1 — EVENTS IS ITS OWN ROOM, under Fundraising, for the same reason
  // Journeys is: an organisation runs a gala or a 5K once or twice a year and
  // spends six weeks inside it each time. The screen existed and was
  // unreachable, commented out of this list; the model, the money path and the
  // receipts were all already built. This is the door.
  {id:"events",label:"Events",icon:"◎"},
  {id:"grants",label:"Grants",icon:"◉"},
  // FIX-25: FINDABILITY. Auctions, Peer-to-peer and Memberships shipped in
  // PARITY-2 as parts of Fundraising, under Campaigns & pages: two clicks deep
  // and named nowhere on the rail, so a careful tester reported all three as
  // missing. Each now has its own rail entry. None is a screen of its own:
  // FR_PART_TABS below sends each to the Fundraising part it already was.
  {id:"auctions",label:"Auctions",icon:"◇"},
  {id:"p2p",label:"Peer-to-peer",icon:"⇆"},
  {id:"memberships",label:"Memberships",icon:"◑"},
  // COMMS-4: Public pages (DONOR-1) is part of Communications: every page and
  // email an org makes, its templates, what is sending and the brand they wear.
  {id:"communications",label:"Communications",icon:"◑"},
  {id:"portal",label:"Donor Portal",icon:"◫"},
  {id:"tasks",label:"Tasks",icon:"◻"},
  {id:"calendar",label:"Calendar",icon:"▦"},
  {id:"volunteers",label:"Volunteers",icon:"◎"},
  {id:"reports",label:"Reports",icon:"▤"},
  {id:"finance",label:"Finance",icon:"◇"},
  {id:"settings",label:"Settings",icon:"⚙"},
  // DEPRIORITIZED — pivoting to donor dashboard focus, code kept intact, re-enable by uncommenting
  // {id:"board",label:"Board",icon:"◆",earlyAccess:true},
];
// ── FIX-9 Part E — THE BOTTOM BAR IS THE RAIL, IN THE RAIL'S ORDER ────────
// At 390 the bar gave GRANTS a primary slot while Fundraising and Agent sat
// behind More, so the phone taught a different product from the desktop: the
// rail is Home, Donors, Fundraising, Volunteers, Agent, Reports and Finance,
// and Grants is not on it at all. The four primary slots are now the first
// four of the rail's own order, with everything else behind More. Grants
// keeps its place in More, where it has always been reachable.
const BOTTOM_TABS=[
  {id:"dashboard",label:"Home",icon:"◉"},
  {id:"donors",label:"Donors",icon:"♦"},
  {id:"communications",label:"Communications",icon:"◑"},   // COMMS-4: the approved phone bar
  {id:"tasks",label:"Tasks",icon:"◻"},
];
const MORE_TABS=[
  {id:"fundraising",label:"Fundraising",icon:"↗"},
  {id:"grants",label:"Grants",icon:"◉"},
  {id:"journeys",label:"Journeys",icon:"⇢"},
  {id:"groups",label:"Groups",icon:"◌"},
  {id:"portal",label:"Donor Portal",icon:"◫"},
  {id:"volunteers",label:"Volunteers",icon:"◎"},
  {id:"reports",label:"Reports",icon:"▤"},
  {id:"finance",label:"Finance",icon:"◇"},
  {id:"settings",label:"Settings",icon:"⚙"},
  // DEPRIORITIZED — pivoting to donor dashboard focus, code kept intact, re-enable by uncommenting
  // {id:"events",label:"Events",icon:"◎"},
  // {id:"volunteers",label:"Volunteers",icon:"◎",earlyAccess:true},
  // {id:"board",label:"Board",icon:"◆",earlyAccess:true},
];

// ── NAV-1 — THE SIDEBAR'S SHAPE MOVED OUT OF THIS FILE ────────────────────
// PRIMARY_NAV, MORE_NAV and NAV_MORE_KEY described a flat rail with a "More"
// fold (BUILD-87 F.3.5, FIX-1 §12, EVENTS-1). The rail is GROUPS now and
// nothing is behind a disclosure, so the shape lives in one place that the
// desktop rail, the collapsed rail and the phone's More drawer all read:
// client/src/lib/navGroups.js. This file keeps what a tab IS — its label, its
// icon name, who may see it. navGroups.js says where it sits.
// FIX-32: one plan, everything included. The Core gates that hid Finance
// and padlocked the Pipeline are gone.

// BUILD-58 W-2 — the Portal tier is NOT the CRM, and its shell says so
// honestly: only the surfaces the tier's own capabilities live on (gift
// recording + import in Donors, the portal hub/editor + impact updates in
// Donor Portal, receipts + giving in Settings). First login lands on the
// portal hub, never an error screen. The server's portal_tier gate is
// unchanged — this is the UI finally matching it.
const PORTAL_TIER_TABS=new Set(["donors","portal","settings"]);

// ── HIDDEN FROM THE CRM's NAVIGATION (2026-09-10) ──────────────────────────
// The same "hidden, not deleted" move as Events / Volunteers / Board: the tab
// comes out of the navigation and every route, table, component and test
// behind it stays intact, re-enabled by deleting an id from this set.
//
// GIVING PAGES ARE NOT AFFECTED and are a different surface entirely: they
// live in Settings → Giving Pages, along with Stripe Connect, donor-covers-
// fees, the org's timezone and the public /give page. None of that moves.
//
// NOT hidden for a `plan === "portal"` org, whose ENTIRE product is this tab
// (PORTAL_TIER_TABS above) — hiding it globally would leave those orgs
// navigating to something that is not there, which is the one case that has to
// keep working. `tabAllowed` below is where the two rules meet.
const CRM_HIDDEN_TABS=new Set(["portal"]);

// FIX-25: a rail id that is a PART of Fundraising, not a tab. navigateTo turns
// each into ("fundraising", {frSection}), tabHref gives it that URL, and the
// rail marks it current while that part is open. The values are part ids from
// lib/fundraisingSections.js.
const FR_PART_TABS={auctions:"auctions",p2p:"p2p",memberships:"members"};

// NUMBERS-13 item 6: THE WORDS PEOPLE TYPE FOR A PLACE THAT IS NOT A TAB. /app/connections drew the
// rail and a blank main area, because any /app/<word> became a tab named <word> and only the ids above
// render. Each word here opens the screen it names; a word that is neither a tab nor here goes Home.
const ADDRESS_ALIASES={
  publicpages:{tab:"communications",opts:{subtab:"made"}},   // COMMS-4: its ?view= and ?page= are read in appUrls.js
  connections:{tab:"settings",opts:{section:"connections"}},
  "data-health":{tab:"donors",opts:{view:"health"}},
  datahealth:{tab:"donors",opts:{view:"health"}},
  billing:{tab:"settings",opts:{section:"billing"}},   // TRUST-3 item 1
  plan:{tab:"settings",opts:{section:"billing"}},
};
// Ids navigateTo turns into a tab of its own (App.jsx): the Pipeline, Dashboards, the Agent page.
const ROUTED_IDS=["pipeline","board","agent","workflows"];
// Every id an /app/<id> address may carry and still open a screen.
const knownTabId=t=>TABS.some(x=>x.id===t)||!!FR_PART_TABS[t]||ROUTED_IDS.includes(t);
// Every /app/* address, for the smoke walk's direct loads and the route map (each one must render).
const APP_ADDRESSES=[...new Set([...TABS.map(x=>x.id),...ROUTED_IDS,...Object.keys(ADDRESS_ALIASES)])].map(id=>"/app/"+id);

export { FR_PART_TABS, TABS, BOTTOM_TABS, MORE_TABS, PORTAL_TIER_TABS, CRM_HIDDEN_TABS, ADDRESS_ALIASES, APP_ADDRESSES, knownTabId };

// AGENT-5 — THE AGENT PAGE IS GONE. Atlas lives over every page, so the old
// Agent and Workflows addresses (a bookmark, an email, an older card) land on
// Home with Atlas open. App.jsx navigateTo reads this.
export function legacyTab(t) {
  return t === "agent" || t === "workflows" ? { tab: "dashboard", atlas: true } : null;
}
