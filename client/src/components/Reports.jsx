import { MeetingsByStaffCard } from "./MovesPanels";
import { useState, useEffect } from "react";
import { apiFetch } from "../api";
import { useLive } from "../lib/liveRead";   // FIX-66 item 6: the rail hears a saved report saved or deleted in any tab
import { downloadFile } from "../lib/downloadFile";   // HOUSE-2: it always says what happened
import { track } from "../lib/analyticsDoor";   // ANALYTICS-1
import { T, fmtFull, Card, EmptyState, PageTitle, activeMark } from "./shared";
import { SkeletonPage } from "./Skeleton";
import { ReportTable, ReportRunView } from "./ReportBuilder";
import { BuildBox } from "./reports/ReportSentence";   // REPORTS-7 item 1: Build a report, as a sentence
import { SentenceBuilder } from "./reports/SentenceBuilder";   // REPORTS-7 item 2
import { leaveIfClean } from "../lib/dirtyGuard";
import { resolveReportId, railGroups, reportLabel, isTabReport, BUILD_ID, PDF_TWIN, filterRail, groupOfReport, collapseKey, isDashboard, dashKeyOf, isSavedDashboard, savedDashIdOf, SDASH_PREFIX, BOARD_PACK_ID, NEW_DASH_ID, STORED_REPORTS_ID, WHAT_WORKED_ID, STAFF_MEETINGS_ID, YOUR_DASH_ID, DEFAULT_REPORT } from "../lib/reportsRail";
import { YourDashboard } from "./reports/YourDashboard";   // REPORTS-6 item 4
import { ReportActions } from "./reports/ReportActions";   // REPORTS-6 item 2
import StoredReports from "./StoredReports";
import OldReportsImport from "./OldReportsImport";
import { displayDate } from "../../../shared/displayDate";
import { LAPSE_WORDS } from "../../../shared/lapseWords.js";   // TRUTH-5
import { population, populationSentence, unitWords } from "../../../shared/populationWords.js";   // RULES-1: the headline's one unit; FIX-67: the sentence in the report's own years
import { periodChipLabel, fyLabelFromEnd, reportYearsFrom } from "../../../shared/fiscalPeriod";
import { bookkeeperCell } from "../lib/bookkeeperCell";
import { Figure, FigureContext } from "./Figure";
import { Dashboards } from "./Dashboards";
// REPORTS-3 — a dashboard she saved, the tile picker, and the board pack.
import { SavedDashboardView, DashboardBuilder, BoardPackPanel } from "./SavedDashboards";
import { useNavigate } from "react-router-dom";
import { tabHref } from "../lib/appUrls";
import { RecordLink } from "./RecordLink";
import { WhyLink } from "./WhyAnswer";
import { AskBox } from "./AskPanel";
import { WhatWorked } from "./Insights";   // INSIGHTS-1
import EventRaised from "./EventRaised";   // HOME-3
import { yoyView } from "./YearOverYear";   // HISTORY-1
import { countLabel, plural } from "../../../shared/countWords.js";
import DateInput from "./inputs/LazyDateInput";   // POLISH-6: the one date box, loaded when first shown
import { optionLabel } from "../../../shared/dupeNames.js";   // POLISH-8: two campaigns of one name are told apart
import { SaveAsGroup } from "./groups/GroupPickers";   // FLOWS-5: list reports save their people
import { listReportOf, listGroupName, listReportRules } from "../lib/listReports";

// ── Reports (BUILD-02 → FIX-2 B) ────────────────────────────────────────────
// Fixed, parameterized, table-first, CSV-downloadable reports — each one an
// answer to a question a development director or board member actually asks —
// plus the standard reports, the org's saved ones and the builder (BUILD-98).
// All aggregation happens server-side (GET /reports/:key, /saved-reports).
//
// FIX-2 B — ONE WAY IN. The tab row and the "Your reports" list are gone; one
// rail, grouped by the question each report answers, with Build a report at
// its top (client/src/lib/reportsRail.js). Every id a report ever arrived by —
// an old tab id, "std:<key>", a saved report's id — goes through
// resolveReportId, so a Home chip, an Agent link and an email link are one
// mechanism: navigateTo("reports", { report: "lybunt" }).

// BUILD-12: the per-report `q` ("question this answers") strings were removed —
// they rendered as a decorative grey subtitle line that Part 1 cut as clutter.
// These are the reports this file draws itself, with their controls; the rail
// takes their labels from here.
const REPORT_DEFS = [
  { key: "giving-summary", label: "Giving summary" },
  { key: "by-group", label: "Gifts by fund" },
  { key: "lybunt", label: LAPSE_WORDS.lybunt.label },   // TRUTH-5: the word, one population
  { key: "sybunt", label: "Gave before last year, not last year or this" },
  { key: "retention", label: "Retention" },
  { key: "top-donors", label: "Top donors" },
  // BUILD-17 — the development reporting cadence.
  { key: "week-in-review", label: "Week in review" },
  { key: "three-year", label: "3-year comparison" },
  { key: "year-over-year", label: "Year over year" },   // HISTORY-1
  { key: "annual", label: "Annual report" },
  { key: "solicitations", label: "Solicitations", team: true },
  // BUILD-87 Part 4 — the file the person who reconciles the bank actually
  // needs. Fixed columns, one row per gift, and a totals-by-fund section.
  { key: "bookkeeper", label: "Gifts for the bookkeeper" },
];

// Which reports take which controls
const PERIOD_REPORTS = ["giving-summary", "by-group", "top-donors", "bookkeeper"];
// Reports that take a year dropdown + fiscal/calendar toggle (BUILD-17 added
// three-year/annual to the year-selecting family).
const YEAR_SELECT_REPORTS = ["lybunt", "sybunt", "three-year", "annual"];
const YEARMODE_TOGGLE_REPORTS = ["lybunt", "sybunt", "retention", "three-year", "annual", "solicitations"];
const DIGEST_REPORTS = ["week-in-review"]; // fetched from /digests/preview, not /reports/:key

// FIX-3 E — the fiscal year is the ORG's (its start month comes back on the
// giving summary, from the vocabulary the Board reads), labelled by the year
// it ends in, as the server labels it. July until the server has said.
// NUMBERS-4: which fiscal year is "this" one comes from the server too (the
// giving summary's `fiscalYear`, on the org's own calendar), never from the
// browser's clock; until it answers, the period reports wait (presetPending).
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fyLastMonth = start => MON[(start + 10) % 12];
const fyRangeLabel = (y, start) => `${MON[start - 1]} ${y - 1} – ${fyLastMonth(start)} ${start === 1 ? y - 1 : y}`;
// FIX-10 Part B — EVERY CHIP SAYS WHICH YEAR IT IS. Reports defaults itself to
// LAST year when the current one is nearly empty, which is kind and was also
// silent: the chip read "Last FY" with no year on it, so the total on screen
// belonged to a year the reader had neither chosen nor been told. The labels
// come from shared/fiscalPeriod.js, the same function the server's
// finPeriodBounds uses for "FY 2026–27", so Reports and Fundraising cannot
// name the same year two ways.
// LEDGER-2: both years are the server's (reportYearsFrom); the browser's clock
// never names one. Until the server has answered there are no chips.
const presetsFor = (years, fiscalStartMonth = 7) => years ? [
  { id: "thisFY", label: periodChipLabel("thisFY", { fy: years.fy, cy: years.cy, fiscalStartMonth }), year: years.fy, yearMode: "fiscal" },
  { id: "lastFY", label: periodChipLabel("lastFY", { fy: years.fy, cy: years.cy, fiscalStartMonth }), year: years.fy - 1, yearMode: "fiscal" },
  { id: "thisCY", label: periodChipLabel("thisCY", { fy: years.fy, cy: years.cy, fiscalStartMonth }), year: years.cy, yearMode: "calendar" },
  { id: "lastCY", label: periodChipLabel("lastCY", { fy: years.fy, cy: years.cy, fiscalStartMonth }), year: years.cy - 1, yearMode: "calendar" },
  { id: "custom", label: "Custom range" },   // POLISH-6 (W-1107-Fundraising-07X): said as what it is
] : [];
const pctStr = v => v === null || v === undefined ? "None yet" : `${v}%`;
// REPORTS-4 · A REPORT'S FIGURE. Every number a report states is one of its
// `figures` (the server computed it through the source that opens it), drawn
// as a <Figure>: it opens its rows, foots, and has its "?". `fig` is the
// figures entry; `kind` money | count | percent.
const RF = ({ f, kind = "count", label, variant = "inline", unit }) => f
  ? <Figure variant={variant} kind={kind} value={f.value} blank={f.blank} label={label} definition={f.definition} source={f.source} unit={unit} />
  : null;
// A table cell that opens its rows when the row names a source.
const cellFig = (kind, label, valueKey = "total") => r => r.source
  ? <Figure variant="cell" kind={kind} value={r[valueKey]} label={label} definition={undefined} source={r.source} />
  : kind === "money" ? fmtFull(r[valueKey]) : r[valueKey];
const cap = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
// HOME-3: a figure that counts only received money says "received".
const RECEIVED_WORDS = "Every gift received and dated in the period you picked. A pledge counts when it is paid; what an event raised, pledges included, is said under Events in this period.";
// HOME-3 item 3: an amount, then its count on the line under it ("99 gifts"),
// each with its own "?" beside it, never "$119,111.96 ? ( 99 ? )".
const AmountAndCount = ({ total, count, label }) => <>
  <div><RF f={total} kind="money" label={label} /></div>
  {count && <div data-testid="amount-count" style={{ fontSize: 13, fontWeight: 600, color: T.ink3, marginTop: 2 }}>
    <Figure variant="inline" kind="count" value={count.value} suffix={count.value === 1 ? " gift" : " gifts"} label={`${label} gifts`} definition={count.definition} source={count.source} />
  </div>}
</>;

// The rail at desktop width; below 760px the list folds into one <select>
// (the compact picker), so nothing on Reports ever scrolls sideways.
const REPORTS_CSS = `
  .reports-layout{display:grid;grid-template-columns:248px minmax(0,1fr);gap:22px;align-items:start;}
  .reports-picker{display:none;}
  .reports-rail-item:hover{background:${T.white};}
  .reports-rail-item:focus-visible,.reports-group-toggle:focus-visible{outline:2px solid ${T.greenLine};outline-offset:1px;}
  .reports-group-toggle:hover{color:${T.ink};}
  @media (max-width:760px){
    .reports-layout{grid-template-columns:minmax(0,1fr);gap:14px;}
    .reports-rail-list{display:none;}
    .reports-rail-list.is-searching{display:block;}
    .reports-picker{display:block;}
  }
`;

// Free visual: % share as a thin brass bar.
function PctBar({ pct }) {
  return <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 120 }}>
    <div style={{ flex: 1, height: 6, background: T.bg2, borderRadius: 99, overflow: "hidden" }}>
      <div style={{ width: `${Math.min(pct, 100)}%`, height: "100%", background: T.gold, borderRadius: 99 }} />
    </div>
    <span style={{ fontSize: 12, color: T.ink3, minWidth: 42, textAlign: "right" }}>{pct}%</span>
  </div>;
}

// ── THE ONE RAIL ────────────────────────────────────────────────────────────
// Active item (the common brief's rule): white ground, ink, weight 700, and a
// 3px emerald rule on the leading edge — never a solid green block.
//
// FIX-3 E (finding 12): seven groups, each folds under its header; the fold is
// remembered per viewer in this browser (a convenience, so storage that throws
// or comes back empty only means every group starts open). The group holding
// the open report is always opened when the report opens. A search box at the
// top finds a report by name across every group, folded or not; Escape clears
// it. Below 760px the same groups and the same search drive the <select>, and
// while a search is typed its matches are listed under the box as well, so a
// phone can tap one.
const viewerId = () => { try { return (JSON.parse(localStorage.getItem("npe_user") || "{}") || {}).id || null; } catch { return null; } };
const readFolded = key => { try { const v = JSON.parse(localStorage.getItem(key) || "[]"); return Array.isArray(v) ? v.filter(x => typeof x === "string") : []; } catch { return []; } };
const writeFolded = (key, ids) => { try { localStorage.setItem(key, JSON.stringify(ids)); } catch { /* remembered only where the browser lets it be */ } };

function Chevron({ open }) {
  return <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"
    style={{ flex: "none", transform: open ? "rotate(90deg)" : "none", transition: "transform .15s" }}>
    <path d="M3 1.5 L7 5 L3 8.5" fill="none" stroke={T.ink3} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

function ReportsRail({ groups, active, activeLabel, onPick }) {
  // REPORTS-5: the first door to the one old-reports wizard (the second is
  // the Import menu on Donors). Done lands on Past reports.
  const [oldImport, setOldImport] = useState(false);
  const [key] = useState(() => collapseKey(viewerId()));
  const openGroup = groupOfReport(active);
  const [folded, setFolded] = useState(() => readFolded(key).filter(g => g !== openGroup));
  const [seenOpen, setSeenOpen] = useState(openGroup);
  const [search, setSearch] = useState("");
  // A report opening inside a folded group opens that group.
  if (openGroup !== seenOpen) {
    setSeenOpen(openGroup);
    if (openGroup && folded.includes(openGroup)) setFolded(folded.filter(g => g !== openGroup));
  }
  useEffect(() => { writeFolded(key, folded); }, [key, folded]);
  const toggle = id => setFolded(f => f.includes(id) ? f.filter(g => g !== id) : [...f, id]);
  const searching = search.trim() !== "";
  const shown = filterRail(groups, search);

  const item = it => {
    const on = active === it.id;
    // FIX-13 Part 6 — a real link to the report, so it opens in a new tab.
    return <RecordLink key={it.id} to={tabHref("reports", { report: it.id })} className="reports-rail-item" data-testid={`rail-item-${it.id}`} data-report-id={it.id}
      aria-current={on ? "page" : undefined} onOpen={() => onPick(it.id)}
      style={{ display: "block", width: "100%", textAlign: "left", background: on ? T.white : "transparent", border: "none",
        borderLeft: `3px solid ${on ? T.mark : "transparent"}`, borderRadius: "0 8px 8px 0", padding: "7px 10px",
        color: on ? T.ink : T.ink2, fontWeight: on ? 700 : 500, fontSize: 13, lineHeight: 1.35, cursor: "pointer" }}>
      {it.label}{it.sub ? <span style={{ color: T.ink3, fontWeight: 500 }}> · {it.sub}</span> : null}
    </RecordLink>;
  };
  const inPicker = shown.some(g => g.items.some(i => i.id === active));
  // While the builder is open its own Save is the screen's one emerald action,
  // so this button steps down to an outline.
  return <nav data-testid="reports-rail" aria-label="Reports" style={{ minWidth: 0 }}>
    {/* REPORTS-7: Build a report is the box at the top of the page, so the rail no longer repeats it. */}
    <button type="button" data-testid="reports-import-old" onClick={() => setOldImport(true)}
      style={{ width: "100%", background: T.white, color: T.greenText, border: `1.5px solid ${T.greenLine}`, borderRadius: 10, padding: "9px 14px",
        fontSize: 13, fontWeight: 700, cursor: "pointer", marginBottom: 10 }}>
      Import old reports
    </button>
    {oldImport && <OldReportsImport onClose={() => setOldImport(false)} onDone={() => onPick(STORED_REPORTS_ID)} />}
    <input type="text" data-testid="reports-search" className="reports-search" aria-label="Find a report by name" placeholder="Find a report"
      value={search} onChange={e => setSearch(e.target.value)}
      onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); setSearch(""); } }}
      style={{ width: "100%", maxWidth: "100%", boxSizing: "border-box", padding: "9px 12px", borderRadius: 10, border: `1.5px solid ${T.bg3}`,
        background: T.white, color: T.ink, fontSize: 13, fontFamily: "var(--font-sans)", marginBottom: 12 }} />
    <select data-testid="reports-picker" className="reports-picker" aria-label="Choose a report" value={active === BUILD_ID ? "" : active}
      onChange={e => e.target.value && onPick(e.target.value)}
      style={{ width: "100%", maxWidth: "100%", padding: "10px 12px", borderRadius: 10, border: `1.5px solid ${T.bg3}`, background: T.white,
        color: T.ink, fontSize: 14, fontWeight: 600, fontFamily: "var(--font-sans)" }}>
      {active === BUILD_ID && <option value="">Building a report</option>}
      {active !== BUILD_ID && !inPicker && <option value={active}>{activeLabel || "This report"}</option>}
      {shown.map(g => g.items.length > 0 && <optgroup key={g.id} label={g.question}>
        {g.items.map(it => <option key={it.id} value={it.id}>{it.label}</option>)}
      </optgroup>)}
    </select>
    {searching && shown.length === 0 && <div data-testid="rail-no-match" style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5, padding: "8px 2px 0" }}>
      No report has &ldquo;{search.trim()}&rdquo; in its name.
    </div>}
    <div data-testid="rail-list" className={`reports-rail-list${searching ? " is-searching" : ""}`}>
      {shown.map(g => {
        const open = searching || !folded.includes(g.id);
        return <div key={g.id} data-testid="rail-group" data-group-id={g.id} style={{ marginBottom: open ? 12 : 4 }}>
          <button type="button" data-testid="rail-group-toggle" className="reports-group-toggle" aria-expanded={open ? "true" : "false"}
            aria-controls={`rail-group-${g.id}`} onClick={() => { if (!searching) toggle(g.id); }}
            style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, width: "100%", background: "transparent",
              border: "none", borderRadius: 8, padding: "6px 10px 6px 13px", margin: "0 0 2px", cursor: searching ? "default" : "pointer",
              fontSize: 11, fontWeight: 800, color: T.ink3, textAlign: "left",
              fontFamily: "var(--font-sans)" }}>
            <span>{g.question}</span>
            <Chevron open={open} />
          </button>
          {open && <div id={`rail-group-${g.id}`}>
            {g.items.map(item)}
            {g.id === "saved" && g.items.length === 0 && <div style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5, padding: "2px 10px 0 13px" }}>
              Nothing saved yet. Build a report and save it, and it appears here.
            </div>}
          </div>}
        </div>;
      })}
    </div>
  </nav>;
}

// initialReport/initialParams (attribution FIX): the Home hero chips deep-link
// here — "This FY" lands on Giving Summary for the current fiscal year,
// "This week" lands on Giving Summary with a custom from/to matching the
// chip's exact Monday-based week, so the destination shows the SAME number
// the chip claimed. Consumed on mount only (App remounts via navNonce).
export function Reports({ appData, onNavigate, initialReport, initialParams, initialSavedReport }) {
  const [start] = useState(() => resolveReportId(initialSavedReport || initialReport));
  const [active, setActive] = useState(start.id);
  useEffect(() => { if (active) track("report_opened", { report: String(active).slice(0, 64) }); }, [active]);   // ANALYTICS-1: which report, by its id
  const [list, setList] = useState(null);   // /saved-reports: { standard, saved }
  // NAV-1 §2 — the server's own list of dashboards, so the rail's first group
  // cannot drift from what exists. A failure is silent and the group simply
  // does not appear: Reports is not broken by a dashboard list that would not
  // load.
  const [dashboards, setDashboards] = useState([]);
  // REPORTS-3 — the org's own saved dashboards, filled from the server the
  // same way, so the rail's first group holds exactly what exists.
  const [savedDashboards, setSavedDashboards] = useState([]);
  const [editingDash, setEditingDash] = useState(null);   // a dashboard id, or "" for a new one
  const [builderStart, setBuilderStart] = useState(null);   // REPORTS-7: { def, blank } the builder opens on
  const [yearMode, setYearModeState] = useState(() => initialParams?.yearMode || localStorage.getItem("steward_reports_yearmode") || "fiscal");
  const [preset, setPreset] = useState(() => (initialParams?.from && initialParams?.to) ? "custom" : (initialParams?.preset || null)); // null → default per yearMode
  const [customFrom, setCustomFrom] = useState(initialParams?.from || "");
  const [customTo, setCustomTo] = useState(initialParams?.to || "");
  const [year, setYear] = useState(() => (initialParams?.year ? Number(initialParams.year) || null : null)); // LYBUNT/SYBUNT; null → current per yearMode (NUMBERS-8: the chip's year comes with it)
  // NUMBERS-8 item 4 (W-1124-Donors-T2): LYBUNT lists the unit its link named, people or households.
  const [buntUnit, setBuntUnit] = useState(() => (initialParams?.unit === "people" ? "people" : "households"));
  const [groupBy, setGroupBy] = useState(start.params?.groupBy || "funds");
  const [scope, setScope] = useState(start.params?.scope || "period");
  const [fundId, setFundId] = useState("");
  const [campaignId, setCampaignId] = useState("");
  const [funds, setFunds] = useState([]);
  const [orgHasGifts, setOrgHasGifts] = useState(null);   // SWEEP-5: null until known
  const [campaigns, setCampaigns] = useState([]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [digestType, setDigestType] = useState("weekly"); // week-in-review: weekly | monthly
  const [downloading, setDownloading] = useState(false);
  const [fiscalStart, setFiscalStart] = useState(null); // the org's first fiscal month; null until the server says
  const [serverYears, setServerYears] = useState(null); // NUMBERS-4, LEDGER-2: { fy, cy }, as the server names them

  // The default period resolves from data, not the calendar: early in a new
  // fiscal year "This FY" is nearly empty (e.g. two weeks in), which makes a
  // terrible first impression — so until the current year has real volume
  // (≥10 gifts, or ≥1% of the prior year's dollars), default to Last FY/CY.
  // The user picking any chip overrides this permanently for the session.
  const [autoDefault, setAutoDefault] = useState(null); // null = still resolving

  const setYearMode = v => { localStorage.setItem("steward_reports_yearmode", v); setYearModeState(v); setYear(null); };

  const [askedFor] = useState(() => !!(initialSavedReport || initialReport));
  const [picked, setPicked] = useState(false);
  // FIX-74 item 1: with nothing asked for, which report opens depends on the saved list, so Reports
  // waits for it rather than drawing Giving summary for a moment and then jumping to Your dashboard.
  const startWaiting = !askedFor && !picked && (!list || (!(list.saved || []).length && active === DEFAULT_REPORT));   // …and until the move to Your dashboard below has landed
  // FIX-13 Part 6 — the open report is in the URL (/app/reports?report=lybunt),
  // so a report opens, reloads and shares as itself.
  const routerNavigate = useNavigate();
  useEffect(() => {
    if (startWaiting) return;   // FIX-74 item 1: the address names the report that opens, not the one before it
    if (!active || !/^\/app\/reports\/?$/.test(window.location.pathname)) return;
    // FIX-14 Part 5: the URL already on this report keeps its ?sort=.
    if (new URLSearchParams(window.location.search).get("report") === active) return;
    const href = tabHref("reports", { report: active });
    if (href !== window.location.pathname + window.location.search) routerNavigate(href, { replace: true, state: { internal: true } });
  }, [active, startWaiting]);   // eslint-disable-line react-hooks/exhaustive-deps

  const isTab = isTabReport(active);
  // NAV-1 §2 — a dashboard is neither a tab report, a standard one nor a saved
  // one; it is the Dashboards screen. Declared beside isTab so every branch
  // below reads one word instead of a prefix test.
  const onDashboard = isDashboard(active);
  // REPORTS-3 — the three other things that live in the Dashboards group: one
  // she saved, the board pack, and the tile picker. Declared beside isTab for
  // the same reason, so every branch below reads one word.
  const onSavedDashboard = isSavedDashboard(active);
  const onBoardPack = active === BOARD_PACK_ID;
  const onNewDashboard = active === NEW_DASH_ID;
  const onStored = active === STORED_REPORTS_ID;
  const onWorked = active === WHAT_WORKED_ID;   // INSIGHTS-1
  const onStaffMeetings = active === STAFF_MEETINGS_ID;
  const onYourDash = active === YOUR_DASH_ID;   // REPORTS-6
  // REPORTS-7: an org's own saved report (not a ready-made one) opens in the sentence builder.
  const onSavedReport = !!resolveReportId(active).saved && active !== BUILD_ID;
  const builderOpen = active === BUILD_ID || onSavedReport;
  const fsm = fiscalStart || 7;
  const CUR_FY = serverYears ? serverYears.fy : null;
  const CUR_CY = serverYears ? serverYears.cy : null;
  const PRESETS = presetsFor(serverYears, fsm);
  const effPreset = preset || autoDefault;
  const effYear = year || (yearMode === "fiscal" ? CUR_FY : CUR_CY);
  const isPeriodReport = PERIOD_REPORTS.includes(active) && !(active === "top-donors" && scope === "lifetime");
  const showFilters = PERIOD_REPORTS.includes(active) && active !== "bookkeeper" && !(active === "top-donors" && scope === "lifetime");
  const presetPending = (isPeriodReport && !effPreset) || (isTab && (fiscalStart === null || !serverYears));

  // Every pick goes through the resolver too: an alias (std:top-50) brings the
  // controls the standard version fixes.
  const pickNow = id => {
    setPicked(true);
    const r = resolveReportId(id);
    if (r.params?.scope) setScope(r.params.scope);
    if (r.params?.groupBy) setGroupBy(r.params.groupBy);
    setActive(r.id);
  };
  // REPORTS-7: a report with unsaved changes in the builder asks before another report replaces it.
  const pick = id => leaveIfClean(() => pickNow(id));


  const loadList = () => apiFetch("/saved-reports").then(setList).catch(() => setList({ standard: [], saved: [] }));
  // REPORTS-6 item 4: with nothing asked for and no saved reports, Reports opens on Your dashboard.
  useEffect(() => {
    if (askedFor || picked || !list || (list.saved || []).length) return;
    if (active === DEFAULT_REPORT) setActive(YOUR_DASH_ID);
  }, [list]);
  const loadSavedDashboards = () => apiFetch("/saved-dashboards")
    .then(r => setSavedDashboards(r.dashboards || [])).catch(() => setSavedDashboards([]));
  // FIX-66 item 6 (Jarvis, 17-18 Dec: "a saved report stayed in the sidebar"). A saved report or dashboard deleted,
  // put back or saved anywhere (another tab, Recent changes' Undo, Atlas) re-reads the rail; a report on screen that
  // is gone leaves for the default, as the Delete on this screen does.
  useLive("reports.saved", ["report"], () => {
    const had = new Set(((list && list.saved) || []).map(r => r.id));
    apiFetch("/saved-reports").then(l => {
      setList(l);
      if (had.has(active) && !((l && l.saved) || []).some(r => r.id === active)) pick("");
    }).catch(() => {});
    loadSavedDashboards();
  });
  useEffect(() => {
    loadList();
    apiFetch("/dashboards").then(r => setDashboards(r.dashboards || [])).catch(() => {});
    loadSavedDashboards();
    apiFetch("/finance/funds").then(setFunds).catch(() => {});
    apiFetch("/reports/top-donors?scope=lifetime&limit=1").then(r => setOrgHasGifts((r.rows || []).length > 0)).catch(() => {});
    apiFetch("/campaigns").then(setCampaigns).catch(() => {});
    const fiscal = yearMode === "fiscal";
    const thisId = fiscal ? "thisFY" : "thisCY", lastId = fiscal ? "lastFY" : "lastCY";
    // No year: the server answers for its current one, in the org's own
    // fiscal year, and says which month that year starts in.
    // LEDGER-2: a failed answer is asked again (a few times, further apart),
    // never replaced by the browser's own year.
    const ask = n => apiFetch(`/reports/giving-summary?yearMode=${yearMode}`)
      .then(d => {
        setFiscalStart(Number(d.fiscalStartMonth) || 7);
        setServerYears(reportYearsFrom(d));
        const lowVolume = d.prior.total > 0 && d.giftCount < 10 && d.total < d.prior.total * 0.01;
        setAutoDefault(lowVolume ? lastId : thisId);
      })
      .catch(() => { if (n < 4) setTimeout(() => ask(n + 1), 1500 * (n + 1)); });
    ask(0);
  }, []);

  function buildParams() {
    const q = new URLSearchParams();
    // A standard or saved report, or the builder, has no period of its own.
    // It must return BEFORE the period branch: on a first render opened
    // straight onto one (the weekly email's link) the default preset has not
    // resolved yet, and reading `.year` off it took the whole page down
    // (BUILD-98 switch Part 3).
    if (!isTab) return q;
    if (DIGEST_REPORTS.includes(active)) { q.set("type", digestType); return q; }
    if (active === "solicitations") { q.set("yearMode", yearMode); return q; }
    if (active === "retention") { q.set("yearMode", yearMode); return q; }
    if (YEAR_SELECT_REPORTS.includes(active)) { q.set("year", effYear); q.set("yearMode", yearMode); return q; }
    if (active === "top-donors" && scope === "lifetime") { q.set("scope", "lifetime"); q.set("limit", 50); return q; }
    // Period reports: preset chips encode year+mode; custom sends from/to
    const pr = PRESETS.find(x => x.id === effPreset);
    if (effPreset === "custom") { q.set("from", customFrom); q.set("to", customTo); }
    else { q.set("year", pr.year); q.set("yearMode", pr.yearMode); }
    if (active === "by-group") q.set("groupBy", groupBy);
    if (active === "top-donors") { q.set("scope", "period"); q.set("limit", 50); }
    if (showFilters && fundId) q.set("fundId", fundId);
    if (showFilters && campaignId) q.set("campaignId", campaignId);
    return q;
  }

  const paramsStr = presetPending ? "" : buildParams().toString();
  const customIncomplete = isPeriodReport && effPreset === "custom" && (!customFrom || !customTo);

  useEffect(() => {
    if (customIncomplete || presetPending) return;
    // A standard or saved report (or the builder) fetches its own; nothing here.
    if (!isTab) return;
    let dead = false;
    setLoading(true); setErr("");
    const url = DIGEST_REPORTS.includes(active) ? `/digests/preview?${paramsStr}` : `/reports/${active}?${paramsStr}`;
    // POOL-2 item 3: a stored answer said to be stale is being refreshed in the background; it is
    // asked for again, quietly, every few seconds (five times at most) until the new one is in.
    let timer = null;
    function again(n, job) {
      if (n > 5 && !job) return;   // FIX-71: while an import runs it keeps asking, more slowly, until the import is done
      timer = setTimeout(() => apiFetch(url).then(d => { if (dead) return; setData({ key: active, params: paramsStr, d }); if (d && d.storedAnswer && d.storedAnswer.stale) again(n + 1, d.storedAnswer.job); }).catch(() => {}), job ? 15000 : 3000);
    }
    apiFetch(url)
      // Tag the payload with the report key it belongs to — between
      // switching reports and the effect firing there's one render where
      // `data` still holds the previous report's shape.
      .then(d => { if (!dead) { setData({ key: active, params: paramsStr, d }); setLoading(false); } if (!dead && d && d.storedAnswer && d.storedAnswer.stale) again(1, d.storedAnswer.job); })
      .catch(e => { if (!dead) { setErr(e.message); setLoading(false); } });
    return () => { dead = true; clearTimeout(timer); };
  }, [active, isTab, paramsStr, customIncomplete, presetPending]);

  async function fetchFile(path, name) {
    setDownloading(true);
    await downloadFile(path, name);
    setDownloading(false);
  }
  function downloadCsv() {
    // Content-Disposition isn't CORS-exposed cross-origin, so build the
    // filename client-side (mirrors the server's naming).
    const suffix = active === "retention" ? yearMode
      : active === "top-donors" && scope === "lifetime" ? "lifetime"
      : YEAR_SELECT_REPORTS.includes(active) ? `${yearMode === "fiscal" ? "fy" : "cy"}${effYear}`
      : active === "solicitations" ? yearMode
      : effPreset === "custom" ? `${customFrom}_${customTo}`
      : effPreset ? effPreset.toLowerCase() : "report";
    return fetchFile(`/reports/${active}?${paramsStr}&format=csv`, `${active}-${suffix}.csv`);
  }
  // The PDF of the standard report that IS this one, offered only while the
  // screen's controls are the ones the standard fixes — the same rows.
  const pdfTwin = PDF_TWIN[active] && (active === "top-donors" ? scope === "lifetime"
    : yearMode === "fiscal" && (active === "retention" || year === null)) ? PDF_TWIN[active] : null;

  // Every person row opens that person, through the app's own navigation.
  const openPerson = id => onNavigate && id && onNavigate("donors", { selectDonorId: id });
  const byId = r => r.id || null;

  // ── Controls ──────────────────────────────────────────────────────────────
  const chipStyle = on => ({ background: T.white, color: T.ink, border: `1.5px solid ${T.bg3}`, borderRadius: 99, padding: "6px 14px", fontSize: 12, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap", ...activeMark(on) });
  const selStyle = { padding: "7px 10px", borderRadius: 8, fontSize: 12, fontFamily: "var(--font-sans)", maxWidth: 180 };
  const segStyle = on => ({ background: T.white, color: T.ink3, border: "none", padding: "6px 14px", fontSize: 12, fontWeight: 700, cursor: "pointer", ...activeMark(on) });

  const yearModeToggle = <div style={{ display: "flex", border: `1.5px solid ${T.bg3}`, borderRadius: 99, overflow: "hidden" }}>
    {["fiscal", "calendar"].map(m => <button key={m} onClick={() => setYearMode(m)} aria-pressed={yearMode === m} style={segStyle(yearMode === m)}>
      {m === "fiscal" ? `Fiscal (${MON[fsm - 1]}–${fyLastMonth(fsm)})` : "Calendar"}
    </button>)}
  </div>;

  const yearOptions = serverYears ? Array.from({ length: 6 }, (_, i) => (yearMode === "fiscal" ? CUR_FY : CUR_CY) - i) : [];
  const subhead = t => <div style={{ fontSize: 12, fontWeight: 800, color: T.ink3, margin: "22px 0 8px" }}>{t}</div>;

  // ── Narrative + table per report ──────────────────────────────────────────
  let narrative = null, table = null, empty = false;
  // ARCH-1: a ready marker for the browser legs, never drawn. "ready" once the
  // answer for THIS report and THESE settings has come back (or failed), so a
  // check reads the report's own rows and figures, not the last report's or
  // nothing; "other" for a report another component fetches for itself.
  const reportCurrent = !!data && data.key === active && data.params === paramsStr;
  // FRESH-6: the rows on screen are this report's at these settings, or none: another period's or
  // another report's answer never shows under this heading, even for the render before the read starts.
  const d = reportCurrent ? data.d : null;
  const waiting = isTab && !customIncomplete && !err && !reportCurrent;
  const reportState = !isTab ? "other" : customIncomplete || (!loading && (reportCurrent || !!err)) ? "ready" : "loading";

  if (isTab && !loading && !err && d) {
    if (active === "giving-summary") {
      empty = d.giftCount === 0;
      // FIX-3 E (finding 13) — the comparison is the same point last year,
      // the Board's figure through the Board's own source, and the sentence
      // says so. Both figures open onto the gifts that make them.
      const c = d.comparison;
      // HOME-3: every figure here counts gifts RECEIVED, and says so; what an
      // event raised (received + pledged) is its own line, below.
      narrative = <span data-testid="gs-narrative">You've received <strong><Figure variant="inline" kind="money" value={d.total} figureKey="givingThisPeriod"
          label="Received this period" definition={RECEIVED_WORDS} source={d.totalSource} /></strong> from <strong><RF f={d.figures?.giftCount} label="Gifts" unit={plural(d.giftCount, "gift")} /></strong> this period
        {c && c.value > 0 && <>, {d.total >= c.value ? "up" : "down"} from <Figure variant="inline" kind="money" value={c.value} figureKey="samePointLastYear"
          label={c.label} definition={c.definition} source={c.source} /> at the same point last year{c.imported ? " (from your old system)" : ""}</>}.
        {/* WHY-1 — a number down against last year asks why: the campaign's
            own question when the report is filtered to one, else retention. */}
        {c && c.value > 0 && d.total < c.value && <WhyLink payload={showFilters && campaignId ? { key: "appeal", campaign: campaignId } : { key: "retention" }} />}
        {d.importedThisPeriod && <> Your old system's report said <Figure variant="inline" kind="money" value={d.importedThisPeriod.value} label="This period, from your old system" definition={d.importedThisPeriod.note} source={d.importedThisPeriod.source} /> for this period{d.importedThisPeriod.system ? ` (${d.importedThisPeriod.system})` : ""}, kept beside Steward's number.</>}
        {" "}<strong><RF f={d.figures?.uniqueDonors} label="Donors who gave" unit={plural(d.uniqueDonors, "donor")} /></strong> gave: <RF f={d.figures?.newDonors} label="New donors" unit="new" /> and <RF f={d.figures?.returningDonors} label="Returning donors" unit="returning" />; the median gift was <strong><RF f={d.figures?.medianGift} kind="money" label="Median gift" /></strong>.</span>;
      table = <>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))", gap: 10, marginBottom: 18 }}>
          {/* WIRE-1: the two cards that are the period's gifts open them. */}
          {[["Total received", d.totalSource ? <Figure variant="inline" kind="money" value={d.total} label="Total received" definition={RECEIVED_WORDS} source={d.totalSource} /> : fmtFull(d.total)],
            ["Gifts", <RF f={d.figures?.giftCount} label="Gifts" />], ["Unique donors", <RF f={d.figures?.uniqueDonors} label="Unique donors" />],
            ["Average gift", <RF f={d.figures?.avgGift} kind="money" label="Average gift" />], ["Median gift", <RF f={d.figures?.medianGift} kind="money" label="Median gift" />],
            ["New donors", <RF f={d.figures?.newDonors} label="New donors" />], ["Returning donors", <RF f={d.figures?.returningDonors} label="Returning donors" />],
            // HOME-3 item 3: the amount, then the count on its own line, each
            // with its "?" beside it and never inside parentheses.
            ["Online", <AmountAndCount total={d.figures?.onlineTotal} count={d.figures?.onlineCount} label="Online" />],
            ["Offline", <AmountAndCount total={d.figures?.offlineTotal} count={d.figures?.offlineCount} label="Offline" />],
          ].map(([l, v]) => <div key={l} style={{ background: T.white, border: `1px solid ${T.bg3}`, borderRadius: 10, padding: "10px 14px" }}>
            <div style={{ fontSize: 9, fontWeight: 800, color: T.ink3 }}>{l}</div>
            <div style={{ fontSize: 18, fontWeight: 800, color: T.ink, marginTop: 2 }}>{v}</div>
          </div>)}
        </div>
        {/* POLISH-1 Part 6: "Online $0 (0)" beside a live giving page read as a
            broken connection. When it is zero, one line says what online
            counts and so why it can be zero. */}
        {d.giftCount > 0 && !d.onlineCount && <div data-testid="gs-online-zero" style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.55, margin: "-8px 0 16px" }}>
          No gift this period was paid online. Online counts gifts paid through your giving pages or a connected giving source like PayPal; gifts brought in from a file count as offline, because Steward can't see how they were paid.
        </div>}
        {/* A month's unique donors do not add up to the period's (one person
            can give in two months), so that column has no foot. */}
        <ReportTable cols={[
          { key: "month", label: "Month", type: "month" },
          { key: "gifts", label: "Gifts", type: "count", render: r => r.source ? <Figure variant="cell" kind="count" value={r.gifts} label={`Gifts in ${r.month}`} source={{ ...r.source, params: { ...r.source.params, measure: "count" } }} /> : r.gifts },
          { key: "total", label: "Received", type: "money", render: cellFig("money", "Received that month") },
          // FIX-40: each month's givers open, through the same "givers" source the period's count uses.
          { key: "donors", label: "Unique donors", type: "number", render: r => r.source ? <Figure variant="cell" kind="count" value={r.donors} label={`Donors who gave in ${r.month}`} source={{ key: "givers", params: (({ measure, ...rest }) => rest)(r.source.params || {}) }} /> : r.donors },
        ]} rows={d.monthly} />
        {/* HOME-3: what each event in the period raised, the way she says it. */}
        {(d.events || []).length > 0 && <div data-testid="gs-events" style={{ marginTop: 18 }}>
          {subhead("Events in this period")}
          {d.events.map(e => <EventRaised key={e.id} e={e} />)}
        </div>}
      </>;
    } else if (active === "by-group") {
      empty = d.rows.length === 0;
      const top = d.rows[0];
      narrative = top && <>Your largest {groupBy === "funds" ? "fund" : groupBy === "campaigns" ? "campaign" : "giving page"} this period is <strong>{top.name}</strong> at <strong>{top.source ? <Figure variant="inline" kind="money" value={top.total} label={top.name} source={top.source} /> : fmtFull(top.total)}</strong>, {top.pct}% of the <RF f={d.figures?.grandTotal} kind="money" label="Received this period" /> received.</>;
      table = <ReportTable cols={[
        { key: "name", label: groupBy === "funds" ? "Fund" : groupBy === "campaigns" ? "Campaign" : "Giving page", type: "text" },
        { key: "total", label: "Received", type: "money", render: cellFig("money", "Received") },
        { key: "giftCount", label: "Gifts", type: "count", footValue: d.figures?.grandCount ? d.figures.grandCount.value : undefined, render: r => r.source ? <Figure variant="cell" kind="count" value={r.giftCount} label="Gifts" source={{ ...r.source, params: { ...r.source.params, measure: "count" } }} /> : r.giftCount },
        { key: "uniqueDonors", label: "Unique donors", type: "number"},
        { key: "pct", label: "% of total", type: "pct", render: r => <PctBar pct={r.pct} /> },
      ]} rows={d.rows} />;
    } else if (active === "lybunt" || active === "sybunt") {
      empty = d.rows.length === 0;
      const atStake = d.figures?.atStake ? d.figures.atStake.value : d.rows.reduce((s, r) => s + r.priorYearTotal, 0);
      const yl = yearMode === "fiscal" ? fyLabelFromEnd(d.year, fsm) : d.year;
      const priorLabel = yearMode === "fiscal" ? fyLabelFromEnd(d.year - 1, fsm) : String(d.year - 1);
      // TRUTH-4 (W-1108-Fundraising-07): the header counts the rows on screen. A
      // household is one row, so its people are counted once, and the people
      // behind the rows are said beside it (and open, through the bunt source).
      const byPerson = active === "lybunt" && buntUnit === "people";
      const shownRows = (!byPerson && d.units) || d.rows;
      const canFold = active === "lybunt" && d.units && d.units.length !== d.rows.length;
      const folded = shownRows.length !== d.rows.length;
      const havent = shownRows.length === 1 ? "hasn't" : "haven't";
      // RULES-1 (Jarvis, Nov 23: "464 donors and 465 people in the same headline"): one unit, the
      // registry's, said once. Households folded, it is LYBUNT households (a household's givers are one
      // line, so one fewer than the people); otherwise LYBUNT, in people. The sentence is written under it.
      const buntPop = active === "lybunt" ? population(folded ? "lybunt_households" : "lybunt") : null;
      // FIX-67 item 1: the definition under the list names the years it was counted in (F2), and SYBUNT has one too (F1).
      const buntSentence = populationSentence(buntPop ? buntPop.id : "sybunt", yearMode);
      narrative = <>{buntPop && <><abbr data-testid="bunt-word" data-population={buntPop.id} title={populationSentence("lybunt", yearMode)} style={{ textDecoration: "underline dotted", cursor: "help" }}>{buntPop.name}</abbr>: </>}<strong data-testid="bunt-header-count">{buntPop
        ? (folded ? `${shownRows.length.toLocaleString("en-US")} ${unitWords(buntPop.id, shownRows.length)}`
          : d.figures?.people ? <RF f={d.figures.people} label="Gave last year, not this year" unit={unitWords(buntPop.id, d.rows.length)} /> : `${d.rows.length.toLocaleString("en-US")} ${unitWords(buntPop.id, d.rows.length)}`)
        : folded ? `${shownRows.length} ${shownRows.some(r => r.unit === "household") ? plural(shownRows.length, "donor or household", "donors and households") : plural(shownRows.length, "donor")}` : d.figures?.people ? <RF f={d.figures.people} label="Gave before last year, not last year or this" unit={plural(d.rows.length, "donor")} /> : `${d.rows.length} ${plural(d.rows.length, "donor")}`}</strong>{folded && !buntPop && <> ({d.figures?.people ? <RF f={d.figures.people} label="People on these rows" unit={plural(d.rows.length, "person", "people")} /> : `${d.rows.length} people`}, each counted once)</>} {active === "lybunt" ? `gave in ${priorLabel} but ${havent} yet given in ${yl}` : `gave before ${priorLabel}, but nothing in ${priorLabel} or ${yl}`}
{active === "lybunt" && atStake > 0 && <>: <strong><RF f={d.figures?.atStake} kind="money" label="Last year's giving at stake" /></strong> of last year's giving is at stake</>}. This is a call list, not a chart.
        {canFold && <div data-testid="bunt-unit-pick" style={{ display: "flex", gap: 8, marginTop: 6, fontSize: 12.5 }}>
          {[["people", `One row per person (${d.rows.length.toLocaleString("en-US")})`], ["households", `One row per household (${d.units.length.toLocaleString("en-US")})`]].map(([u, w]) => (
            <button key={u} type="button" data-testid={`bunt-unit-${u}`} aria-pressed={buntUnit === u} onClick={() => setBuntUnit(u)}
              style={{ background: buntUnit === u ? T.inkFill : T.white, color: buntUnit === u ? T.onFill : T.ink, border: "1px solid " + T.bg3, borderRadius: 8, padding: "3px 10px", font: "inherit", cursor: "pointer" }}>{w}</button>))}
        </div>}
        {buntSentence && <div data-testid="bunt-population-sentence" style={{ fontSize: 12.5, color: T.ink3, marginTop: 4, lineHeight: 1.45 }}>{buntSentence}</div>}
        {/* FLOWS-5 (W-1110-Fundraising-14): offered every time, from the list report's definition. */}
        {listReportOf(active) && d.rows.length > 0 && <span style={{ marginLeft: 8 }}><SaveAsGroup name={listGroupName(active)} donorIds={d.rows.map(r => r.id || r._pid).filter(Boolean)} testid="report-save-group"
          fromReport={year == null && yearMode === "fiscal" ? active : null} reportRules={year == null && yearMode === "fiscal" ? listReportRules(active) : null} /></span>}</>;
      table = <ReportTable personOf={byId} onOpen={openPerson} cols={[
        // INTEGRITY-1: a household or a gives-through link is one line, named for the household
        { key: "name", label: "Donor", type: "text", person: true, ...(d.units && shownRows === d.units ? { render: r => <span data-testid={r.members ? "bunt-unit" : undefined}>{r.name}{r.members && <span style={{ color: T.ink3, fontWeight: 400 }}>{` (${r.unit}: ${r.members.map(m => m.name).join(", ")})`}</span>}
          {/* TRUTH-5: gives through / works at is an affiliation, never money in this row */}
          {r.connected && <span data-testid="bunt-connected" style={{ display: "block", color: T.ink3, fontWeight: 400, fontSize: 12 }}>{`Also connected: ${r.connected.map(c => `${c.name} (${c.how}; their own ${fmtFull(c.priorYearTotal)}, on their own row)`).join(", ")}`}</span>}</span> } : {}) },
        // LEDGER-1: SYBUNT's amount is the last year each person gave, named on the row
        { key: "priorYearTotal", label: active === "lybunt" ? `Gave ${priorLabel}` : "Gave in their last year", type: "money",
          ...(active === "sybunt" ? { render: r => `${fmtFull(r.priorYearTotal)}${r.lastYear ? ` · ${yearMode === "fiscal" ? fyLabelFromEnd(Number(String(r.lastYear.to).slice(0, 4)), fsm) : String(r.lastYear.from).slice(0, 4)}` : ""}` } : {}) },
        { key: "lastGiftDate", label: "Last gift", type: "date", render: r => `${displayDate(r.lastGiftDate) || "No date"}${r.lastGiftAmount ? ` · ${fmtFull(r.lastGiftAmount)}` : ""}` },
        // NUMBERS-9 item 4 (W-1126-Atlas-01): a household line's Lifetime is its people's, added, and says so, each
        // person at their own profile's Lifetime (shared/numbers/lifetime.js, live); never one name beside the sum.
        { key: "lifetimeGiving", label: "Lifetime", type: "money", render: r => r.members && r.members.every(m => m.lifetimeGiving != null)
          ? <span data-testid="bunt-unit-lifetime">{fmtFull(r.lifetimeGiving)}<span style={{ display: "block", color: T.ink3, fontWeight: 400, fontSize: 12 }}>{`household: ${r.members.map(m => `${m.name} ${fmtFull(m.lifetimeGiving)}`).join(" + ")}`}</span></span>
          : fmtFull(r.lifetimeGiving) },
        { key: "assignedTo", label: "Assigned to", type: "text", render: r => r.assignedTo || <span style={{ color: T.ink3 }}>Nobody</span>, hideWhenEmpty: true },
        { key: "email", label: "Email", type: "text", render: r => r.email || <span style={{ color: T.ink3 }}>No email</span> },
      ]} rows={shownRows} />;
    } else if (active === "retention") {
      empty = d.rows.every(r => r.priorDonors === 0);
      const latest = [...d.rows].reverse().find(r => r.retentionRate !== null);
      const earlier = latest ? [...d.rows].reverse().filter(r => r.retentionRate !== null)[1] : null;
      narrative = latest
        ? <>In <strong>{latest.label}</strong> you retained <strong><RF f={latest.figures?.retentionRate} kind="percent" label="Retention" /></strong> of the prior year's donors, <RF f={latest.figures?.retainedDonors} label="Retained" /> of <RF f={latest.figures?.priorDonors} label="Prior-year donors" />, and <strong><RF f={latest.figures?.dollarRetentionRate} kind="percent" label="Dollars retained" /></strong> of their dollars.{earlier && latest.retentionRate < earlier.retentionRate && <WhyLink payload={{ key: "retention" }} />}{latest.firstYearRetentionRate !== null && <> First-year donors came back at <strong><RF f={latest.figures?.firstYearRetentionRate} kind="percent" label="First-year retention" /></strong>; that number is what stewardship moves.</>}</>
        : <>Not enough multi-year giving history yet to compute retention.</>;
      // Each row is a different year's cohort; they do not add up, so no foot.
      table = <ReportTable foot={false} cols={[
        { key: "label", label: "Year", type: "text" },
        { key: "priorDonors", label: "Prior-yr donors", type: "number", render: r => <RF f={r.figures?.priorDonors} variant="cell" label={`${r.label}: prior-year donors`} /> },
        { key: "retainedDonors", label: "Retained", type: "number", render: r => <RF f={r.figures?.retainedDonors} variant="cell" label={`${r.label}: retained`} /> },
        { key: "retentionRate", label: "Retention", type: "pct", render: r => <RF f={r.figures?.retentionRate} variant="cell" kind="percent" label={`${r.label}: retention`} /> },
        { key: "dollarRetentionRate", label: "$ retained", type: "pct", render: r => <><RF f={r.figures?.dollarRetentionRate} variant="cell" kind="percent" label={`${r.label}: dollars retained`} />{r.priorDollars > 0 && <> of <RF f={r.figures?.priorDollars} variant="cell" kind="money" label={`${r.label}: prior-year dollars`} /></>}</> },
        { key: "firstYearDonors", label: "First-yr donors", type: "number", render: r => <RF f={r.figures?.firstYearDonors} variant="cell" label={`${r.label}: first-year donors`} /> },
        { key: "firstYearRetentionRate", label: "First-yr retention", type: "pct", render: r => <RF f={r.figures?.firstYearRetentionRate} variant="cell" kind="percent" label={`${r.label}: first-year retention`} /> },
      ]} rows={d.rows.filter((r, i) => r.priorDonors > 0 || d.rows.slice(0, i).some(x => x.priorDonors > 0))} />;
    } else if (active === "top-donors") {
      empty = d.rows.length === 0;
      const sum = d.rows.reduce((s, r) => s + r.total, 0);
      narrative = d.rows.length > 0 && <>Your top <strong>{d.rows.length}</strong> donors {scope === "lifetime" ? "have given" : "gave"} <strong>{d.figures?.topTotal ? <RF f={d.figures.topTotal} kind="money" label={`Top ${d.rows.length} donors`} /> : fmtFull(sum)}</strong>{scope === "lifetime" ? " all-time" : " this period"}.
        {scope === "lifetime" && d.figures?.allTime && <span data-testid="top-donors-all-time"> Everyone together has given <strong><RF f={d.figures.allTime} kind="money" label="All-time giving" /></strong> all time: every gift on file, dated or not, the same figure as Finance. {d.allTimeNote} The rows above are each person's lifetime, which also counts any total an import stated.</span>}
        {d.periodWords && <span data-testid="top-donors-period" style={{ display: "block", marginTop: 4, fontSize: 12.5, color: T.ink3 }}>{d.periodWords}</span>}</>;
      table = <ReportTable personOf={byId} onOpen={openPerson} cols={[
        { key: "rank", label: "#", type: "number" },
        { key: "name", label: "Donor", type: "text", person: true },
        { key: "total", label: scope === "lifetime" ? "Lifetime giving" : "Total this period", type: "money" },
        { key: "giftCount", label: "Gifts", type: "count" },
        { key: "lastGiftDate", label: "Last gift", type: "date" },
      ]} rows={d.rows} />;
    } else if (active === "year-over-year") {
      ({ narrative, table, empty } = yoyView(d));
    } else if (active === "three-year") {
      empty = d.years.every(y => y.total === 0);
      const g = d.orgGrowthPct;
      narrative = <>Across the last three years your giving went {d.years.map((y, i) => <span key={y.year}>{i ? " → " : ""}<strong>{y.source ? <Figure variant="inline" kind="money" value={y.total} label={`Giving in ${y.label}`} source={y.source} /> : fmtFull(y.total)}</strong> ({y.label})</span>)}
        {g !== null && <>: {g >= 0 ? "up " : "a change of "}<strong><RF f={d.figures?.growth} kind="percent" label="Change on the year before" /></strong> on the year before</>}.
        {/* FIX-60: every column is the same span of days, and the page says which. */}
        {d.span?.sentence && <span data-testid="three-year-span"> {d.span.cut ? "The year is still running, so every year is counted over the same days" : "Every year is counted whole"}: {d.span.sentence}.</span>} Each row compares a donor across the three years.</>;
      const chg = r => r.changePct === null ? <span style={{ color: T.brassText, fontWeight: 700 }}>new</span>
        : <span style={{ color: T.ink, fontWeight: 700 }}>{r.changePct > 0 ? "+" : ""}{r.changePct}%</span>;
      table = <>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 10, marginBottom: 18 }}>
          {d.years.map(y => <div key={y.year} style={{ background: T.white, border: `1px solid ${T.bg3}`, borderRadius: 10, padding: "10px 14px", minWidth: 0 }}>
            <div style={{ fontSize: 9, fontWeight: 800, color: T.ink3 }}>{y.label}</div>
            <div style={{ fontSize: 18, fontWeight: 800, color: T.ink, marginTop: 2 }}>{y.source ? <Figure variant="inline" kind="money" value={y.total} label={`Giving in ${y.label}`} source={y.source} /> : fmtFull(y.total)}</div>
            <div style={{ fontSize: 11, color: T.ink3 }}>{y.donorsSource ? <Figure variant="inline" kind="count" value={y.donors} label={`Donors in ${y.label}`} source={y.donorsSource} unit={plural(y.donors, "donor")} /> : `${y.donors} ${plural(y.donors, "donor")}`}</div>
            {/* REPORTS-5: what an old system's report said for this year,
                labelled, beside Steward's number and never added into it. */}
            {y.imported && <div data-testid="three-year-imported" style={{ fontSize: 11.5, color: T.ink, marginTop: 6, lineHeight: 1.4 }}>
              <Figure variant="inline" kind="money" value={y.imported.value} label={`${y.label}, from your old system`} definition={y.imported.note} source={y.imported.source} /> from your old system{y.imported.system ? ` (${y.imported.system})` : ""}
              {/* RECONCILE-1: when Steward has gifts for the year too, say both. */}
              {y.total > 0 && y.source && <span data-testid="three-year-steward-has">, Steward has <Figure variant="inline" kind="money" value={y.total} label={`Giving in ${y.label}, in Steward`} source={y.source} /></span>}
            </div>}
          </div>)}
        </div>
        <ReportTable sticky personOf={byId} onOpen={openPerson} cols={[
          { key: "name", label: "Donor", type: "text", person: true },
          { key: "y2", label: d.labels.y2, type: "money" },
          { key: "y1", label: d.labels.y1, type: "money" },
          { key: "y0", label: d.labels.y0, type: "money" },
          { key: "changePct", label: "YoY change", type: "pct", render: chg, sortVal: r => r.changePct ?? Infinity },
          { key: "assignedTo", label: "Assigned to", type: "text", render: r => r.assignedTo || <span style={{ color: T.ink3 }}>Nobody</span>, hideWhenEmpty: true },
        ]} rows={d.rows} />
      </>;
    } else if (active === "annual") {
      empty = d.giftCount === 0;
      // FIX-60: a year still running is "so far", and its change is against
      // the SAME days of the year before (the server cuts both, `span`), said
      // in those words: "down 69%" for four months against twelve read as a
      // collapse, and was one.
      const running = d.span ? !!d.span.cut : d.year === (yearMode === "fiscal" ? CUR_FY : CUR_CY);
      narrative = <>In <strong>{d.label}</strong>{running ? " so far" : ""} you received <strong><RF f={d.figures?.total} kind="money" label={`Received in ${d.label}`} /></strong> from <strong>{d.figures?.uniqueDonors ? <RF f={d.figures.uniqueDonors} label="Donors" unit={plural(d.uniqueDonors, "donor")} /> : `${d.uniqueDonors} ${plural(d.uniqueDonors, "donor")}`}</strong>
        {d.growthPct !== null && <>: {d.growthPct >= 0 ? "up " : "a change of "}<RF f={d.figures?.growthPct} kind="percent" label="Change on the year before" /> on <RF f={d.figures?.priorTotal} kind="money" label={`${d.priorLabel}, the same days`} /> in {d.priorLabel}</>}
        {d.span?.sentence && <span data-testid="annual-span"> ({running ? "the same days" : "the whole year"}, {d.span.sentence})</span>}.
        {/* FIX-67 item 2 (F4): the period by its dates and its kind of year, and why Year over year can differ. */}
        {d.span?.from && <span data-testid="annual-period">{` Counted in ${yearMode === "fiscal" ? "fiscal" : "calendar"} years: ${d.label} is ${displayDate(d.span.from)} to ${displayDate(d.span.to)}.`}{yearMode !== "fiscal" && fsm !== 1 ? " Year over year counts fiscal years, which start on a different day, so its donors and gifts for a year that reads the same differ." : ""}</span>}
        {d.growthPct !== null && d.growthPct < 0 && <WhyLink payload={{ key: "lapse" }} />}
        {" "}<RF f={d.figures?.newDonors} label="New donors" unit="new" />, <RF f={d.figures?.returningDonors} label="Returning donors" unit="returning" />{d.retentionRate !== null && <>; you kept <strong><RF f={d.figures?.retentionRate} kind="percent" label="Retention" /></strong> of {d.priorLabel}'s donors</>}.</>;
      table = <>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))", gap: 10, marginBottom: 18 }}>
          {[["Total received", <RF f={d.figures?.total} kind="money" label="Total received" />], ["Gifts", <RF f={d.figures?.giftCount} label="Gifts" />],
            ["Unique donors", <RF f={d.figures?.uniqueDonors} label="Unique donors" />], ["Average gift", <RF f={d.figures?.avgGift} kind="money" label="Average gift" />],
            [running ? `Against ${d.priorLabel}, same days` : `Against ${d.priorLabel}`, <RF f={d.figures?.growthPct} kind="percent" label="Growth vs prior" />], ["New donors", <RF f={d.figures?.newDonors} label="New donors" />],
            ["Returning donors", <RF f={d.figures?.returningDonors} label="Returning donors" />], ["Donor retention", <RF f={d.figures?.retentionRate} kind="percent" label="Donor retention" />],
          ].map(([l, v]) => <div key={l} style={{ background: T.white, border: `1px solid ${T.bg3}`, borderRadius: 10, padding: "10px 14px" }}>
            <div style={{ fontSize: 9, fontWeight: 800, color: T.ink3 }}>{l}</div>
            <div style={{ fontSize: 18, fontWeight: 800, color: T.ink, marginTop: 2 }}>{v}</div>
          </div>)}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(280px,1fr))", gap: 18 }}>
          <div style={{ minWidth: 0 }}>{subhead("By fund")}
            <ReportTable cols={[{ key: "name", label: "Fund", type: "text" }, { key: "total", label: "Total", type: "money", render: cellFig("money", "Given to this fund") }, { key: "pct", label: "% ", type: "pct", render: r => <PctBar pct={r.pct} /> }]} rows={d.byFund} /></div>
          <div style={{ minWidth: 0 }}>{subhead("By campaign")}
            <ReportTable cols={[{ key: "name", label: "Campaign", type: "text" }, { key: "total", label: "Total", type: "money", render: cellFig("money", "Given in this campaign") }, { key: "pct", label: "% ", type: "pct", render: r => <PctBar pct={r.pct} /> }]} rows={d.byCampaign} /></div>
        </div>
      </>;
    } else if (active === "bookkeeper") {
      empty = d.rows.length === 0;
      narrative = <>{d.figures?.giftCount ? <RF f={d.figures.giftCount} label="Gifts in the file" unit={plural(d.giftCount, "gift")} /> : `${d.giftCount} ${plural(d.giftCount, "gift")}`} between <strong>{displayDate(d.from)}</strong> and <strong>{displayDate(d.to)}</strong>, totalling <strong>{d.figures?.total ? <RF f={d.figures.total} kind="money" label="Bookkeeper total" /> : fmtFull(Number(d.total))}</strong>. One row per gift (a gift split across funds is a row per fund), sorted by date then donor.</>;
      // SWEEP-5: the two ids are for the bookkeeper's file, not for reading.
      const BK_FILE_ONLY = new Set(["donorId", "giftId"]);
      const bkType = c => c.money ? "money" : c.key === "date" ? "date" : "text";
      table = <>
        {/* ONE line, above the button, saying what is deliberately not here. */}
        <div data-testid="bk-exclusion-note" style={{ fontSize: 12.5, color: T.ink3, marginBottom: 14, lineHeight: 1.6 }}>
          Soft credits and matched-gift relationships are left out on purpose: the bookkeeper reconciles money that arrived, and a soft credit is not money. A donor-advised fund grant is money, so it is here under the fund that sent it.
        </div>
        {!d.balanced && <div data-testid="bk-refused" style={{ fontSize: 12.5, color: T.terraText, background: T.terra100, border: `1px solid ${T.terra200}`, borderRadius: 8, padding: "10px 12px", marginBottom: 14 }}>
          {d.exportRefused}
        </div>}
        {/* The file carries every column as it is; the screen reads it. The
            amount sums from the server's own integer cents. */}
        <ReportTable personOf={r => r.donorId || null} onOpen={openPerson}
          cols={d.columns.filter(c => !BK_FILE_ONLY.has(c.key)).map(c => ({ key: c.key, label: c.label, type: bkType(c), person: c.key === "donorName",
            ...(c.money ? { value: r => bookkeeperCell(c, r) } : {}) }))} rows={d.rows} />
        {subhead("Totals by fund")}
        <ReportTable foot={false} cols={[
          { key: "name", label: "Fund or designation", type: "text" },
          { key: "giftCount", label: "Gifts", type: "count" },
          { key: "amount", label: "Amount", type: "money" },
        ]} rows={d.byFund} />
        {d.byFundSentence && <div data-testid="bk-fund-def" style={{ fontSize: 12, color: T.ink3, marginTop: 6 }}>{d.byFundSentence}</div>}
        <div data-testid="bk-fund-total" style={{ fontSize: 13, fontWeight: 800, color: T.ink, marginTop: 10, textAlign: "right" }}>
          Total {d.figures?.total ? <RF f={d.figures.total} kind="money" label="Bookkeeper total" /> : fmtFull(Number(d.total))}
        </div>
      </>;
    } else if (active === "solicitations") {
      empty = d.forecast.open === 0 && d.byOfficer.every(o => o.asksMade === 0 && o.giftsClosed === 0);
      narrative = <>You have <strong>{fmtFull(d.forecast.open)}</strong> in open asks; the stage-weighted forecast is <strong>{fmtFull(d.forecast.weighted)}</strong>. Below: asks by stage, activity by officer, and the prospects that have stalled longest.</>;
      table = <>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 10, marginBottom: 18 }}>
          {[["Open asks", fmtFull(d.forecast.open)], ["Stage-weighted forecast", fmtFull(d.forecast.weighted)]].map(([l, v]) =>
            <div key={l} style={{ background: T.white, border: `1px solid ${T.bg3}`, borderRadius: 10, padding: "10px 14px" }}>
              <div style={{ fontSize: 9, fontWeight: 800, color: T.ink3 }}>{l}</div>
              <div style={{ fontSize: 20, fontWeight: 800, color: T.ink, marginTop: 2 }}>{v}</div>
            </div>)}
        </div>
        {subhead("Open asks by stage")}
        <ReportTable cols={[
          { key: "stage", label: "Stage", type: "text", render: r => cap(r.stage) },
          { key: "count", label: "Open asks", type: "count" },
          { key: "ask", label: "Ask total", type: "money" },
          { key: "weight", label: "Close prob.", type: "pct", render: r => `${Math.round(r.weight * 100)}%` },
          { key: "weighted", label: "Weighted", type: "money" },
        ]} rows={d.byStage} />
        {subhead("Asks vs. closes by officer")}
        <ReportTable foot={false} cols={[
          { key: "name", label: "Officer", type: "text", render: r => <span style={{ fontWeight: 700, color: T.ink }}>{r.name}</span> },
          { key: "openAsks", label: "Open", type: "number", render: r => `${r.openAsks} · ${fmtFull(r.openAskAmount)}` },
          { key: "asksMade", label: "Made", type: "number", render: r => `${r.asksMade} · ${fmtFull(r.asksMadeAmount)}` },
          { key: "giftsClosed", label: "Won", type: "number", render: r => `${r.giftsClosed} · ${fmtFull(r.giftsClosedAmount)}` },
          { key: "lostAsks", label: "Lost", type: "number", render: r => `${r.lostAsks ?? 0}` },
          { key: "winRate", label: "Win rate", type: "pct", render: r => r.winRate === null
            ? <span title="No decided asks yet" style={{ color: T.ink3 }}>None decided</span>
            : `${r.winRate}%` },
        ]} rows={d.byOfficer} />
        <div style={{ fontSize: 11, color: T.ink3, marginTop: 6 }}>Win rate = won ÷ (won + lost), decided asks only. Open asks aren't losses, and "None decided" means no ask has been won or lost yet.</div>
        {d.aging.length > 0 && <>
          {subhead("Aging prospects")}
          <ReportTable personOf={byId} onOpen={openPerson} cols={[
            { key: "name", label: "Prospect", type: "text", person: true },
            { key: "stage", label: "Stage", type: "text", render: r => cap(r.stage) },
            { key: "ask", label: "Ask", type: "money" },
            { key: "stageAge", label: "Days in stage", type: "number", render: r => <strong style={{ color: r.stageAge > 60 ? T.brassText : T.ink }}>{r.stageAge}</strong> },
            { key: "assignedTo", label: "Officer", type: "text", render: r => r.assignedTo || <span style={{ color: T.ink3 }}>Nobody</span> },
          ]} rows={d.aging} />
        </>}
      </>;
    } else if (active === "week-in-review") {
      if (d.type === "monthly") {
        const r = d.report;
        empty = false;
        narrative = <>Your month at a glance, <strong>{r.officerName}</strong>, {displayDate(d.window.start)} to {displayDate(d.window.end)}.</>;
        table = <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 10 }}>
          {[["Asks made", `${r.asksMade} · ${fmtFull(r.asksMadeAmount)}`], ["Moves made", r.movesMade],
            ["Gifts closed", `${r.giftsClosed} · ${fmtFull(r.giftsClosedAmount)}`], ["Portfolio", `${r.portfolioCount} · ${fmtFull(r.portfolioValue)}`]].map(([l, v]) =>
            <div key={l} style={{ background: T.white, border: `1px solid ${T.bg3}`, borderRadius: 10, padding: "12px 16px" }}>
              <div style={{ fontSize: 9, fontWeight: 800, color: T.ink3 }}>{l}</div>
              <div style={{ fontSize: 20, fontWeight: 800, color: T.ink, marginTop: 2 }}>{v}</div>
            </div>)}
        </div>;
      } else {
        const s = d.sections, tt = s.totals;
        empty = false;
        narrative = <><strong>{displayDate(d.window.start)}</strong> to <strong>{displayDate(d.window.end)}</strong>{d.scope === "officer" ? " · your portfolio" : ""}, <strong>{fmtFull(tt.giftTotal)}</strong> in {countLabel(tt.giftCount, "gift")}, {countLabel(tt.askCount, "ask")}, {countLabel(tt.moveCount, "move")}, <strong style={{ color: tt.pastDueCount ? T.brassText : T.ink2 }}>{countLabel(tt.pastDueCount, "past-due task")}</strong>.{d.teamRollup && <> Team-wide this week: {fmtFull(d.teamRollup.giftTotal)} across {d.teamRollup.giftCount} gifts.</>}</>;
        const Section = ({ title, items, empty: e, render }) => <div style={{ marginBottom: 18, minWidth: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: T.ink3, marginBottom: 8 }}>{title}</div>
          {items.length === 0 ? <div style={{ fontSize: 13, color: T.ink3 }}>{e}</div>
            : <div style={{ border: `1px solid ${T.bg3}`, borderRadius: 10, overflow: "hidden" }}>{items.map((it, i) => <div key={i}
                onClick={it.donorId ? () => openPerson(it.donorId) : undefined} className={it.donorId ? "rpt-row-click" : undefined}
                style={{ padding: "9px 14px", borderTop: i ? `1px solid ${T.hair}` : "none", display: "flex", justifyContent: "space-between", gap: 12, fontSize: 13.5, color: T.ink, cursor: it.donorId ? "pointer" : "default" }}>{render(it)}</div>)}</div>}
        </div>;
        table = <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(280px,1fr))", gap: 20 }}>
          <Section title="Gifts received" items={s.gifts} empty="No gifts this week." render={g => <><span>{g.donorName}</span><strong>{fmtFull(g.amount)}</strong></>} />
          <Section title="Asks / pledges made" items={s.asks} empty="No new asks this week." render={a => <><span>{a.donorName}{a.name ? ` · ${a.name}` : ""}</span><strong>{fmtFull(a.targetAmount)}</strong></>} />
          <Section title="Moves" items={s.moves} empty="No pipeline moves this week." render={m => <div style={{ width: "100%" }}><div style={{ fontWeight: 600 }}>{m.donorName} · {m.fromStage || "No stage"} → {m.toStage}</div><div style={{ fontSize: 12, color: T.ink3 }}>{m.description}</div></div>} />
          <Section title="Past-due tasks" items={s.pastDueTasks} empty="Nothing past due, nice." render={t => <><span>{t.title}{t.donorName ? ` · ${t.donorName}` : ""}</span><span style={{ color: T.brassText, fontSize: 12, whiteSpace: "nowrap" }}>due {displayDate(t.due)}</span></>} />
        </div>;
      }
    }
  }

  const standard = list?.standard || [], saved = list?.saved || [];
  const groups = railGroups(REPORT_DEFS, standard, saved, dashboards, savedDashboards);
  const label = reportLabel(active, REPORT_DEFS, standard, saved, dashboards, savedDashboards);
  const stdMeta = [...standard, ...saved].find(r => r.id === active) || null;

  if (startWaiting) return <SkeletonPage label="Loading your reports" />;
  return <FigureContext.Provider value={{ openPerson }}><div className="fade-in">
    <style>{REPORTS_CSS}</style>
    {!builderOpen && <PageTitle main="Your" accent="reports." />}

    {/* REPORTS-7 item 1: Build a report comes first, on every report but the builder itself. Its starting
        sentence is the old first-visit signpost's list (gave last year, not this year), now with its answer. */}
    {!builderOpen && <BuildBox onBuild={(def, o) => { setBuilderStart({ def, blank: !!(o && o.blank), n: Date.now() }); pick(BUILD_ID); }} />}

    {/* PARITY-4: Show me: a plain question becomes a list. */}
    {!builderOpen && <div style={{ marginBottom: 14 }}><AskBox testid="reports-ask" /></div>}

    {/* REPORTS-7: the builder is a page of its own, full width (‹ Reports goes back); the rail waits beside the rest. */}
    <div className="reports-layout" style={builderOpen ? { gridTemplateColumns: "minmax(0,1fr)" } : undefined}>
      {!builderOpen && <ReportsRail groups={groups} active={active} activeLabel={label} onPick={pick} />}

      <div style={{ minWidth: 0 }} data-report-active={active} data-report-state={reportState}>
        {/* REPORTS-7 item 2: the builder is a sentence; a saved report opens in it with its sentence filled in. */}
        {active === BUILD_ID && <SentenceBuilder key={builderStart ? builderStart.n : "build"} startDef={builderStart && builderStart.def} blank={!!(builderStart && builderStart.blank)}
          onOpen={openPerson} onBack={() => pick("")} onSaved={id => { loadList().then(() => setActive(id)); }} />}
        {onSavedReport && <SentenceBuilder key={active} savedId={active} meta={stdMeta} onOpen={openPerson} onBack={() => pick("")}
          onSaved={id => { loadList().then(() => setActive(id)); }}
          onListChanged={back => { loadList(); if (back === null) pickNow(""); else if (back) pickNow(back); }} />}

        {/* NAV-1 §2 — a dashboard, drawn by the component that always drew it.
            It has no rail of its own in here: this rail IS its rail, which is
            the whole point of the fold (FIX-2 B — Reports has ONE way in). */}
        {onDashboard && <Dashboards data={appData} onNavigate={onNavigate} dashKey={dashKeyOf(active)} dashLabel={label} />}

        {/* REPORTS-3 — a dashboard she built. Editing it is the tile picker
            over the same screen, so "edit" is not a second destination. */}
        {onSavedDashboard && (editingDash === savedDashIdOf(active)
          ? <DashboardBuilder editId={savedDashIdOf(active)} onCancel={() => setEditingDash(null)}
              onSaved={id => { setEditingDash(null); loadSavedDashboards().then(() => setActive(SDASH_PREFIX + id)); }} />
          : <SavedDashboardView key={active} id={savedDashIdOf(active)} name={label} onNavigate={onNavigate}
              onEdit={() => setEditingDash(savedDashIdOf(active))}
              onDeleted={() => { loadSavedDashboards(); pick(""); }} />)}

        {onNewDashboard && <DashboardBuilder onCancel={() => pick("")}
          onSaved={id => { loadSavedDashboards().then(() => setActive(SDASH_PREFIX + id)); }} />}

        {onBoardPack && <BoardPackPanel onNavigate={onNavigate}
          onOpenSettings={() => onNavigate && onNavigate("settings", { section: "org", focus: "board-pack" })} />}

        {onYourDash && <YourDashboard onPick={pick} />}
        {onStored && <StoredReports onNavigate={onNavigate} />}
        {onWorked && <WhatWorked />}
        {/* INT-BUILD-1 Part 6, FIX-64 item 1: its own place in the list (fleet: the table stood under every report) */}
        {onStaffMeetings && <MeetingsByStaffCard />}

        {!isTab && !onDashboard && !onSavedDashboard && !onBoardPack && !onNewDashboard && !onStored && !onWorked && !onYourDash && !onStaffMeetings && active !== BUILD_ID && !onSavedReport
          && <ReportRunView id={active} meta={stdMeta} onOpen={openPerson}
               onListChanged={back => { loadList(); if (back === null) pick(""); else if (back) pick(back); }} />}

        {isTab && <Card style={{ padding: "18px 22px" }}>
          <div style={{ fontSize: 17, fontWeight: 800, color: T.ink, marginBottom: 12 }}>{label}</div>
          {/* Param bar */}
          <div className="reports-parambar" style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 16 }}>
            {isPeriodReport && PRESETS.map(p => <button key={p.id} onClick={() => setPreset(p.id)} aria-pressed={effPreset === p.id} style={chipStyle(effPreset === p.id)}>{p.label}</button>)}
            {isPeriodReport && effPreset === "custom" && <>
              <DateInput aria-label="Start of the range" data-testid="report-range-from" value={customFrom} onChange={e => setCustomFrom(e.target.value)} style={selStyle} />
              <span style={{ color: T.ink3, fontSize: 12 }}>to</span>
              <DateInput aria-label="End of the range" data-testid="report-range-to" value={customTo} onChange={e => setCustomTo(e.target.value)} max={undefined} min={customFrom || undefined} style={selStyle} />
            </>}
            {YEARMODE_TOGGLE_REPORTS.includes(active) && yearModeToggle}
            {YEAR_SELECT_REPORTS.includes(active) && <select value={effYear} onChange={e => setYear(parseInt(e.target.value, 10))} style={{ ...selStyle, maxWidth: 230 }}>
              {yearOptions.map(y => <option key={y} value={y}>{yearMode === "fiscal" ? `${fyLabelFromEnd(y, fsm)} (${fyRangeLabel(y, fsm)})` : y}</option>)}
            </select>}
            {active === "week-in-review" && <div style={{ display: "flex", border: `1.5px solid ${T.bg3}`, borderRadius: 99, overflow: "hidden" }}>
              {["weekly", "monthly"].map(s => <button key={s} onClick={() => setDigestType(s)} aria-pressed={digestType === s}
                style={{ ...segStyle(digestType === s), textTransform: "capitalize" }}>{s}</button>)}
            </div>}
            {active === "by-group" && <select value={groupBy} onChange={e => setGroupBy(e.target.value)} style={selStyle}>
              <option value="funds">By fund</option>
              <option value="campaigns">By campaign</option>
              <option value="giving_pages">By giving page</option>
            </select>}
            {active === "top-donors" && <div style={{ display: "flex", border: `1.5px solid ${T.bg3}`, borderRadius: 99, overflow: "hidden" }}>
              {["period", "lifetime"].map(s => <button key={s} onClick={() => setScope(s)} aria-pressed={scope === s}
                style={{ ...segStyle(scope === s), textTransform: "capitalize" }}>{s}</button>)}
            </div>}
            {showFilters && funds.length > 0 && <select value={fundId} onChange={e => setFundId(e.target.value)} style={selStyle}>
              <option value="">All funds</option>
              {funds.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>}
            {showFilters && campaigns.length > 0 && <select value={campaignId} onChange={e => setCampaignId(e.target.value)} style={selStyle}>
              <option value="">All campaigns</option>
              {campaigns.map(c => <option key={c.id} value={c.id}>{optionLabel(c, campaigns)}</option>)}
            </select>}
            <div style={{ flex: 1 }} />
            {!DIGEST_REPORTS.includes(active) && <button onClick={downloadCsv} disabled={downloading || loading || customIncomplete}
              style={{ background: T.white, border: `1.5px solid ${T.greenLine}`, borderRadius: 10, padding: "7px 16px", color: T.greenText, fontSize: 12, fontWeight: 700, cursor: downloading ? "wait" : "pointer", whiteSpace: "nowrap", opacity: downloading || loading ? 0.6 : 1 }}>
              {downloading ? "Downloading…" : "Download CSV"}
            </button>}
            {pdfTwin && <button onClick={() => fetchFile(`/saved-reports/${encodeURIComponent(pdfTwin)}/pdf`, `${label || active}.pdf`)} disabled={downloading || loading}
              style={{ background: T.white, border: `1.5px solid ${T.bg3}`, borderRadius: 10, padding: "7px 16px", color: T.ink, fontSize: 12, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap", opacity: downloading || loading ? 0.6 : 1 }}>
              PDF
            </button>}
          </div>

          {DIGEST_REPORTS.includes(active) && <div style={{ fontSize: 12.5, color: T.ink3, marginBottom: 14, marginTop: -4 }}>
            {digestType === "weekly"
              ? "This is the Week in Review that's emailed to your whole team every Monday, the last completed week's gifts, asks, moves, and past-due tasks."
              : "This is your Monthly Report, emailed at the start of each month, your asks, moves, gifts closed, and portfolio."}
          </div>}

          {customIncomplete && <div style={{ fontSize: 13, color: T.ink3, padding: "24px 0", textAlign: "center" }}>Pick a start and end date to run this report.</div>}

          {!customIncomplete && (loading || waiting) && <div style={{ display: "flex", alignItems: "center", gap: 10, justifyContent: "center", padding: "48px 0", color: T.ink3, fontSize: 13 }}>
            <span style={{ display: "inline-block", width: 14, height: 14, border: `2px solid ${T.bg3}`, borderTopColor: T.greenLine, borderRadius: "50%", animation: "sp 0.7s linear infinite" }} />
            Running {label}…
          </div>}

          {(() => {
            const errBlock = err && <div style={{ fontSize: 13, color: T.terraText, padding: "24px 0", textAlign: "center" }}>{err}</div>;
            // SWEEP-5: an org with no gifts at all is told how to bring them
            // in, never "that's good news" about a list it cannot have.
            const body = !err && d && (empty
              ? (orgHasGifts === false
                ? <EmptyState title="No gifts in Steward yet" message="Bring in your giving history from a spreadsheet and every report here fills in from it."
                    action="Import a spreadsheet" onAction={() => onNavigate && onNavigate("donors", { openImport: true })} />
                : <EmptyState icon="▤" title={active === "lybunt" || active === "sybunt" ? "No one, that's good news" : "No gifts in this period yet"}
                  message={active === "lybunt" ? "Every donor who gave last year has already given this year." : active === "sybunt" ? "Everyone who gave before last year has given again, last year or this year." : `${d.alsoOnFile ? d.alsoOnFile.sentence + " " : ""}Once gifts land in this period, this report fills in automatically. Try another period above.`} />)
              : d ? <>
                  {d.storedAnswer && d.storedAnswer.stale && <div data-testid="report-refreshing" style={{ fontSize: 13, color: T.ink3, marginBottom: 12 }}>{d.storedAnswer.job ? d.storedAnswer.sentence : <>Updating: these figures are from {new Date(d.storedAnswer.computedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}, and something has changed since. The new ones appear here in a moment.</>}</div>}
                  {narrative && <div style={{ fontSize: 14, color: T.ink2, lineHeight: 1.7, marginBottom: 16, paddingBottom: 14, borderBottom: `1px solid ${T.hair}` }}>{narrative}{d.alsoOnFile && <span data-testid="report-also-on-file"> {d.alsoOnFile.sentence}</span>}{d.scheduled && <span data-testid="report-scheduled" title="A gift dated after today counts on its date, not before."> {d.scheduled.sentence}</span>}</div>}
                  {!DIGEST_REPORTS.includes(active) && <ReportActions spec={{ kind: "tab", key: active, query: paramsStr, label }} />}
                  {table}
                </> : null);
            if (customIncomplete || loading || waiting) return null;
            return <>{errBlock}{body}</>;
          })()}
        </Card>}
      </div>
    </div>
  </div></FigureContext.Provider>;
}
