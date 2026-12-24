// client/src/components/reports/ReportsHome.jsx · REPORTS-7 items 4 and 5. REPORTS WITH NO REPORT OPEN.
//
// Under the box she writes in (REPORTS-9): Your reports (up to three of the org's saved reports as cards, each with its
// answer, then "All N saved"), Find a report, and eight tabs of rows. A row is a report's name, its question and
// its answer on the right; anywhere on it, the answer included, opens the report. The list of what is where is
// lib/reportsRail.js (REPORT_TABS); the answers are GET /reports/answers (server/reports/rowAnswers.js), read
// from the stored answers: a row with no current answer shows no number, never an old one, and fills in when
// the worker has it. The page is usable before any answer arrives, and one slow report holds up no other.
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../../api";
import { useLiveRev } from "../../lib/liveRead";
import { T } from "../shared";
import { RecordLink } from "../RecordLink";
import { tabHref } from "../../lib/appUrls";
import { findReports } from "../../lib/reportsRail";
import { rowAnswerWords } from "../../lib/reportSentence";
import { Glass } from "./ReportSentence";

const CARDS = 3;
// Answers not yet worked out are asked for again, further apart each time, seven times at most.
// FIX-90: sooner at first, since a report deleted elsewhere left every answer blank for four seconds.
const AGAIN_MS = [500, 1000, 1500, 2500, 4000, 8000, 12000];
const HOME_CSS = `
.r7-cards { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
.r7-tabs { position: relative; display: flex; gap: 24px; overflow-x: auto; border-bottom: 1px solid ${T.hair}; margin-bottom: 4px; scrollbar-width: none; }
.r7-tabs::-webkit-scrollbar { display: none; }
.r7-tab:focus-visible { outline: 2px solid ${T.mark}; outline-offset: 2px; }
.r7-rows { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); column-gap: 44px; }
.r7-row:hover span span:first-child { text-decoration: underline; text-decoration-color: ${T.mark}; }
@media (max-width: 900px) { .r7-cards { grid-template-columns: minmax(0, 1fr); } .r7-rows { grid-template-columns: minmax(0, 1fr); } }
`;

export function useReportAnswers() {
  const [state, setState] = useState({ answers: {}, pending: 0 });
  // A gift, a person, a pledge or a saved report changing anywhere asks again.
  const rev = useLiveRev("reports.answers", ["person", "gift", "pledge", "report"]);
  useEffect(() => {
    let alive = true, timer = null, tries = 0;
    const read = () => apiFetch("/reports/answers").then(d => {
      if (!alive) return;
      const pending = (d && d.pending) || 0, again = pending > 0 && tries < AGAIN_MS.length;
      // FIX-90: a row whose answer is being counted again says "Updating…", as a profile does; blank read as no answer at all.
      setState(was => ({ answers: { ...(again ? Object.fromEntries(Object.keys(was.answers).map(id => [id, { updating: true }])) : {}), ...((d && d.answers) || {}) }, pending }));
      if (again) timer = setTimeout(read, AGAIN_MS[tries++]);
    }).catch(() => { /* a row with no answer says nothing; the page is the same */ });
    read();
    return () => { alive = false; clearTimeout(timer); };
  }, [rev]);
  return state.answers;
}

function Answer({ a, big = false }) {
  if (a && a.updating) return <span data-testid="report-answer-updating" title="Steward is counting this again after the latest change." style={{ display: "block", textAlign: big ? "left" : "right", whiteSpace: "nowrap", fontSize: 13, color: T.ink3 }}>Updating…</span>;
  const w = rowAnswerWords(a);
  if (!w) return null;
  return <span data-testid="report-answer" style={{ display: "block", textAlign: big ? "left" : "right", whiteSpace: "nowrap" }}>
    <span style={{ display: "block", fontFamily: "var(--font-serif)", fontSize: big ? 24 : 17, color: T.ink, lineHeight: 1.2 }}>{w.head}</span>
    {w.tail && (big || a.entity !== "people") && <span style={{ display: "block", fontSize: 12.5, color: T.ink3, marginTop: 2 }}>{w.tail}</span>}
  </span>;
}

function Row({ item, answer, onPick, tab }) {
  return <RecordLink to={tabHref("reports", { report: item.id })} onOpen={() => onPick(item.id)} className="r7-row"
    data-testid="reports-row" data-report-id={item.id} data-answer={answer ? (rowAnswerWords(answer) || {}).head || "" : ""}
    style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, padding: "13px 2px",
      borderBottom: `1px solid ${T.hair}`, color: T.ink, textDecoration: "none", minWidth: 0 }}>
    <span style={{ minWidth: 0 }}>
      <span style={{ display: "block", fontSize: 14.5, fontWeight: 700, color: T.ink }}>{item.label}</span>
      {(item.question || tab) && <span style={{ display: "block", fontSize: 13, color: T.ink3, marginTop: 2, lineHeight: 1.4 }}>
        {item.question}{tab ? <>{item.question ? " · " : ""}{tab}</> : null}
      </span>}
    </span>
    <Answer a={answer} />
  </RecordLink>;
}

function YourReports({ saved, answers, onPick }) {
  const [all, setAll] = useState(false);
  const shown = all ? saved : saved.slice(0, CARDS);
  return <section data-testid="your-reports" style={{ marginBottom: 26 }}>
    <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, marginBottom: 10 }}>
      <h2 style={{ fontFamily: "var(--font-serif)", fontSize: 21, fontWeight: 500, color: T.ink, margin: 0 }}>Your reports</h2>
      {saved.length > CARDS && <button type="button" data-testid="your-reports-all" onClick={() => setAll(a => !a)}
        style={{ all: "unset", cursor: "pointer", color: T.brassText, fontWeight: 700, fontSize: 14 }}>
        {all ? "Fewer" : `All ${saved.length} saved`}
      </button>}
    </div>
    {saved.length === 0
      ? <div data-testid="your-reports-none" style={{ fontSize: 14, color: T.ink3 }}>Reports you save show up here.</div>
      : <div className="r7-cards">
        {shown.map(s => <RecordLink key={s.id} to={tabHref("reports", { report: s.id })} onOpen={() => onPick(s.id)}
          data-testid="saved-card" data-report-id={s.id}
          style={{ display: "block", background: T.white, border: `1px solid ${T.bg3}`, borderRadius: 12, padding: "16px 18px", color: T.ink, textDecoration: "none", minWidth: 0 }}>
          <span style={{ display: "block", fontSize: 13, color: T.ink3, marginBottom: 6, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {s.name}{s.mine && !s.shared ? " · just you" : ""}
          </span>
          {answers[s.id] ? <span style={{ display: "block", textAlign: "left" }}><Answer a={answers[s.id]} big /></span>
            : <span style={{ display: "block", minHeight: 29 }} />}
        </RecordLink>)}
      </div>}
  </section>;
}

export function ReportsHome({ tabs, tab, onTab, saved = [], onPick, onImportOld }) {
  const answers = useReportAnswers();
  const [search, setSearch] = useState("");
  const found = findReports(tabs, search);
  const searching = search.trim() !== "";
  const current = tabs.find(t => t.id === tab) || tabs[0];
  const half = Math.ceil(current.items.length / 2);
  // At 390 the tab row scrolls sideways; the chosen tab (from the address, or a tap) is always in view.
  const tabRow = useRef(null);
  useEffect(() => {
    const row = tabRow.current, el = row && row.querySelector('[aria-selected="true"]');
    // The row alone moves sideways; the page never scrolls to it.
    if (el && (el.offsetLeft < row.scrollLeft || el.offsetLeft + el.offsetWidth > row.scrollLeft + row.clientWidth)) row.scrollLeft = el.offsetLeft - 16;
  }, [current.id, searching]);
  return <div data-testid="reports-home">
    <style>{HOME_CSS}</style>
    <YourReports saved={saved} answers={answers} onPick={onPick} />
    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 6 }}>
      <span style={{ position: "relative", flex: "1 1 220px", maxWidth: 330, display: "flex", alignItems: "center" }}>
      <span style={{ position: "absolute", left: 15, display: "inline-flex", pointerEvents: "none" }}><Glass color={T.ink3} /></span>
      <input type="search" data-testid="reports-search" aria-label="Find a report by name or question" placeholder="Find a report"
        value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); setSearch(""); } }}
        style={{ width: "100%", minWidth: 0, boxSizing: "border-box", padding: "9px 12px 9px 41px", minHeight: 40, borderRadius: 10, border: `1px solid ${T.bg3}`,
          background: T.white, color: T.ink, fontSize: 15, fontFamily: "var(--font-sans)" }} /></span>
      <div style={{ flex: 1 }} />
      <button type="button" data-testid="reports-import-old" onClick={onImportOld}
        style={{ background: T.white, color: T.greenText, border: `1px solid ${T.greenText}`, borderRadius: 10, padding: "9px 16px", minHeight: 40, cursor: "pointer", fontWeight: 600, fontSize: 15, fontFamily: "var(--font-sans)" }}>Import old reports</button>
    </div>
    {searching
      ? <div data-testid="reports-found">
        {found.length === 0
          ? <div data-testid="reports-no-match" style={{ fontSize: 14, color: T.ink3, padding: "14px 2px" }}>No report has &ldquo;{search.trim()}&rdquo; in its name or question.</div>
          : found.map(i => <Row key={i.id} item={i} tab={i.tab} answer={answers[i.id]} onPick={onPick} />)}
      </div>
      : <>
        <div role="tablist" aria-label="Kinds of report" className="r7-tabs" data-testid="reports-tabs" ref={tabRow}>
          {tabs.map(t => <button key={t.id} type="button" role="tab" data-tab={t.id} aria-selected={t.id === current.id ? "true" : "false"}
            onClick={() => onTab(t.id)} className="r7-tab"
            style={{ all: "unset", cursor: "pointer", whiteSpace: "nowrap", padding: "10px 2px 9px", fontSize: 14.5,
              color: t.id === current.id ? T.ink : T.ink3, fontWeight: t.id === current.id ? 700 : 500,
              borderBottom: `3px solid ${t.id === current.id ? T.mark : "transparent"}` }}>{t.label}</button>)}
        </div>
        <div role="tabpanel" data-testid="reports-list" data-tab={current.id} className="r7-rows">
          <div>{current.items.slice(0, half).map(i => <Row key={i.id} item={i} answer={answers[i.id]} onPick={onPick} />)}</div>
          <div>{current.items.slice(half).map(i => <Row key={i.id} item={i} answer={answers[i.id]} onPick={onPick} />)}</div>
        </div>
      </>}
  </div>;
}

