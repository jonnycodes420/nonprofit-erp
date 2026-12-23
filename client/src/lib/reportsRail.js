// FIX-2 B — REPORTS, ONE WAY IN. REPORTS-7: the one way in is now Reports' tabs (REPORT_TABS below), and the
// left rail this file was named for is gone; every id it resolved still resolves.
//
// Reports used to have two navigations: a tab row of eleven handler reports
// (which ran off the screen at 1440) and, under "Your reports", a left list of
// the standard reports that repeated half of them. This file is the ONE list.
// A left rail grouped by the question each report answers, with Build a
// report at the top; at phone width the same list becomes a <select>.
//
// Every id a report has ever arrived by still lands: the old tab ids, the
// standard ids ("std:<key>", from the weekly email and "Your reports"), a
// saved report's own id, and "saved" (the old "Your reports" tab). They all go
// through resolveReportId, which is what Reports.jsx calls for initialReport
// and initialSavedReport alike — so a Home chip, an Agent link and an email
// link are one mechanism.
//
// Pure: no JSX, no network. Names of the standard reports come from the
// server's /saved-reports list (shared/reportBuilder.js's STANDARD_REPORTS),
// so they are written once.

// The reports Reports.jsx renders itself, with their own controls (period
// chips, year, fiscal/calendar, group-by). Their labels live beside their
// controls in Reports.jsx (REPORT_DEFS); tests/fix2-b-reports.test.js holds
// the two lists equal.
export const TAB_IDS = ["giving-summary", "by-group", "lybunt", "sybunt", "retention", "top-donors",
  "week-in-review", "three-year", "annual", "solicitations", "bookkeeper", "year-over-year"];

// A standard report that IS one of the reports above (the same handler, the
// same computation) is not listed twice: its id lands on the richer one.
// `params` are the controls the standard version fixes.
export const ALIASES = {
  "std:lybunt": { id: "lybunt" },
  "std:sybunt": { id: "sybunt" },
  "std:retention": { id: "retention" },
  "std:top-50": { id: "top-donors", params: { scope: "lifetime" } },
  "std:by-fund": { id: "by-group", params: { groupBy: "funds" } },
  // The old "Your reports" tab opened on LYBUNT.
  saved: { id: "lybunt" },
};

// Where each report sits. FIX-3 E (finding 12): the org's own saved reports on
// top; the money that came in and the grants each get a group of their own
// instead of hanging under the year. The names are the brief's, word for word.
// The saved group is filled from the server, so it holds no fixed item.
// NAV-1 §2 — DASHBOARDS IS THE FIRST THING IN REPORTS. It was its own nav
// item sharing the ▤ glyph with this one, and "Dashboards" and "Reports" are
// the same question asked twice. Its four screens are the first group of this
// rail, filled from the server's own /dashboards list exactly as the saved
// group is filled from /saved-reports — so the rail cannot drift from what
// exists. A dashboard id is prefixed `dash:`; Reports.jsx draws the Dashboards
// component for one instead of running a report.
export const DASH_PREFIX = "dash:";
export const isDashboard = id => String(id || "").startsWith(DASH_PREFIX);
export const dashKeyOf = id => isDashboard(id) ? String(id).slice(DASH_PREFIX.length) : null;

// REPORTS-3 — A DASHBOARD SHE SAVED sits in the same group as the four
// Steward ships, because it is the same kind of thing and the rail is the one
// way in: a second list of "my dashboards" beside the list of dashboards is
// exactly what FIX-2 B took out of Reports. Its ids are prefixed `sdash:`, the
// board pack and the new-dashboard screen are two more items in that group,
// and all four kinds resolve through resolveReportId like everything else.
export const SDASH_PREFIX = "sdash:";
export const isSavedDashboard = id => String(id || "").startsWith(SDASH_PREFIX);
export const savedDashIdOf = id => isSavedDashboard(id) ? String(id).slice(SDASH_PREFIX.length) : null;
export const BOARD_PACK_ID = "board-pack";
export const NEW_DASH_ID = "new-dashboard";
// SHEETS-1: board reports brought in from old spreadsheets, with their files.
export const STORED_REPORTS_ID = "board-files";
// INSIGHTS-1: what happened after each kind of suggestion.
export const WHAT_WORKED_ID = "what-worked";
// FIX-64 item 1: meetings per staff member is a report of its own, not a table under every other one.
export const STAFF_MEETINGS_ID = "meetings-by-staff";
// REPORTS-6 item 4: the dashboard a new org opens Reports on (server/reports/yourDashboard.js).
export const YOUR_DASH_ID = "your-dashboard";
export const isDashboardGroupId = id =>
  isDashboard(id) || isSavedDashboard(id) || id === YOUR_DASH_ID || id === BOARD_PACK_ID || id === NEW_DASH_ID || id === STORED_REPORTS_ID || id === WHAT_WORKED_ID || id === STAFF_MEETINGS_ID;

// REPORTS-7 item 4 · THE TABS. The rail is gone: Reports opens on the Build a report box, Your reports, and
// these eight tabs of rows, each row a report's name, its question and its answer (lib, server/reports/rowAnswers.js).
// Every report the rail placed is in exactly one tab (Start here aside, which repeats eight of them), and an
// old id still lands through resolveReportId below. "Most used" in the mockup became Start here: Steward does
// not count opens, so it is a fixed list.
export const START_TAB = "start";
export const DASHBOARDS_TAB = "dashboards";
export const REPORT_TABS = [
  { id: START_TAB, label: "Start here",
    items: ["giving-summary", "lybunt", "std:first-time", "std:monthly-givers", "std:by-fund", "std:pledges-outstanding", "std:top-50", "std:grant-deadlines-90"] },
  { id: "big-picture", label: "The big picture",
    items: ["giving-summary", "year-over-year", "three-year", "annual", "std:by-month", "retention", "week-in-review"] },
  { id: "donors", label: "Donors",
    items: ["lybunt", "sybunt", "std:lapsed-24", "top-donors", "std:first-time", "std:monthly-givers", "std:donors-by-wealth"] },
  { id: "money", label: "Money in",
    items: ["by-group", "std:pledges-outstanding", "std:ack-backlog", "std:gifts-by-link-source", "bookkeeper"] },
  { id: "grants", label: "Grants",
    items: ["std:grants-pipeline", "std:grants-by-funder", "std:grants-awarded-vs-requested", "std:grant-deadlines-90", "std:grant-restricted-balances"] },
  { id: "people", label: "Volunteers and members",
    items: ["std:volunteers-who-give", "std:members-by-level", "std:members-expiring", "std:members-lapsed", "std:members-new-renewed", "std:membership-revenue"] },
  { id: "campaigns", label: "Campaigns and board",
    items: ["std:board-giving", "solicitations", "std:p2p-fundraisers", "std:p2p-teams"] },
  { id: DASHBOARDS_TAB, label: "Dashboards", items: [] },
];
// The question each of Reports' own reports answers (a ready-made one's comes from the server's list).
export const TAB_QUESTIONS = {
  "giving-summary": "How are we doing against last year?",
  "by-group": "How much came in to each fund, campaign or giving page?",
  lybunt: "Who gave last year and not yet this year?",
  sybunt: "Who gave in some year before last, and not last year or this year?",
  retention: "Of last year's donors, how many gave again?",
  "top-donors": "Who gave the most?",
  "week-in-review": "What happened last week: gifts, asks, moves and tasks?",
  "three-year": "How did each donor give over the last three years?",
  annual: "The year on one page.",
  solicitations: "Who was asked, by whom, and what came of it?",
  bookkeeper: "Every gift, ready for the books.",
  "year-over-year": "How does each year compare with the one before?",
};

export const DEFAULT_REPORT = "giving-summary";
export const BUILD_ID = "build";
// The Reports page with no report open: the box, Your reports and the tabs.
export const HOME_ID = "";

const PLACED = new Set(REPORT_TABS.flatMap(t => t.items));

// id → { id, params?, saved? }. `saved` marks an org's own report (any id no
// tab holds and that is not an alias); an empty id is the Reports page itself.
export function resolveReportId(raw) {
  const id = String(raw == null ? "" : raw).trim();
  if (!id) return { id: HOME_ID };
  if (id === BUILD_ID) return { id: BUILD_ID };
  if (ALIASES[id]) return { ...ALIASES[id] };
  if (isDashboardGroupId(id)) return { id };
  if (PLACED.has(id)) return { id };
  if (id.startsWith("std:")) return { id: DEFAULT_REPORT };   // a standard report that no longer exists
  return { id, saved: true };
}

export const isTabReport = id => TAB_IDS.includes(id);

// The standard version of a tab report, when the screen's controls match what
// the standard fixes — its PDF is then the same rows as the screen.
export const PDF_TWIN = { lybunt: "std:lybunt", sybunt: "std:sybunt", retention: "std:retention", "top-donors": "std:top-50" };

// Each tab's rows, with names and questions: Reports' own reports from `tabDefs` ({key,label}), ready-made ones
// by the server's name and question (a report this person may not open is not in the server's list, so it has
// no row), the Dashboards tab from the server's own lists, as the rail's first group was.
export function reportTabs(tabDefs = [], standard = [], dashboards = [], savedDashboards = []) {
  const row = id => {
    const t = tabDefs.find(r => r.key === id), s = standard.find(x => x.id === id);
    const label = (t && t.label) || (s && s.name) || null;
    return label ? { id, label, question: TAB_QUESTIONS[id] || (s && s.question) || "" } : null;
  };
  return REPORT_TABS.map(t => ({ id: t.id, label: t.label, items: t.id === DASHBOARDS_TAB
    ? [{ id: YOUR_DASH_ID, label: "Your dashboard", question: "Your reports' numbers on one screen." },
       ...dashboards.map(d => ({ id: DASH_PREFIX + d.key, label: d.label, question: d.question || d.description || "" })),
       ...savedDashboards.map(d => ({ id: SDASH_PREFIX + d.id, label: d.name, question: d.mine && !d.shared ? "Just you" : (d.shared && !d.mine ? `From ${d.ownerName || "a colleague"}` : "") })),
       { id: BOARD_PACK_ID, label: "Board pack", question: "The month's numbers for the board, emailed for you." },
       { id: STORED_REPORTS_ID, label: "Past reports", question: "Board reports from before Steward, with their files." },
       { id: WHAT_WORKED_ID, label: "What worked", question: "What happened after each kind of suggestion?" },
       { id: STAFF_MEETINGS_ID, label: "Meetings by staff member", question: "Who met whom, and how often?" },
       { id: NEW_DASH_ID, label: "New dashboard", question: "Pick the numbers you want on one screen." }]
    : t.items.map(row).filter(Boolean) }));
}

// The tab a report id lives in (its first tab after Start here), for the way back to the list.
export function tabOfReport(raw) {
  const r = resolveReportId(raw);
  if (isDashboardGroupId(r.id)) return DASHBOARDS_TAB;
  const t = REPORT_TABS.find(x => x.id !== START_TAB && x.items.includes(String(raw)))
    || REPORT_TABS.find(x => x.id !== START_TAB && x.items.includes(r.id));
  return t ? t.id : START_TAB;
}
export const isReportTab = id => REPORT_TABS.some(t => t.id === id);

// Find a report: names and questions, any case, across every tab, each report once.
export function findReports(tabs, text) {
  const t = String(text || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!t) return [];
  const seen = new Set(), out = [];
  for (const tab of tabs) for (const i of tab.items) {
    if (seen.has(i.id)) continue;
    // POLISH-2: a report's id still finds it ("lybunt" finds "Gave last year, not this year").
    if (`${i.label} ${i.question}`.toLowerCase().includes(t) || String(i.id).toLowerCase() === t) { seen.add(i.id); out.push({ ...i, tab: tab.label }); }
  }
  return out;
}

// The label of any report id, for a heading.
export function reportLabel(id, tabDefs = [], standard = [], saved = [], dashboards = [], savedDashboards = []) {
  if (id === YOUR_DASH_ID) return "Your dashboard";
  if (id === BOARD_PACK_ID) return "Board pack";
  if (id === NEW_DASH_ID) return "New dashboard";
  if (id === STORED_REPORTS_ID) return "Past reports";
  if (id === WHAT_WORKED_ID) return "What worked";
  if (id === STAFF_MEETINGS_ID) return "Meetings by staff member";
  if (isSavedDashboard(id)) return (savedDashboards.find(d => SDASH_PREFIX + d.id === id) || {}).name || null;
  if (isDashboard(id)) return (dashboards.find(d => DASH_PREFIX + d.key === id) || {}).label || null;
  return (tabDefs.find(r => r.key === id) || {}).label
    || (standard.find(s => s.id === id) || {}).name
    || (saved.find(s => s.id === id) || {}).name || null;
}
