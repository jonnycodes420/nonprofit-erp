// BUILD-98 (switch) Part 3 — REPORTS PEOPLE CAN BUILD.
//
// The standard reports, the org's saved ones, and a builder. The builder
// writes a DEFINITION — a list of field names from the server's catalogue —
// never SQL; the server compiles it (shared/reportBuilder.js).
//
// FIX-2 B — this file no longer keeps a list of reports of its own: Reports'
// one rail (client/src/lib/reportsRail.js) picks the report, and this file
// runs it (ReportRunView) or builds one (BuilderView). ReportTable is the one
// results table both files draw: human dates, whole dollars unless cents, a
// totals row summed from the rows in cents, sortable headers with the total
// kept at the foot, and every person row opening that person.
import { useState, useEffect, useMemo } from "react";
import { DATE_WINDOWS, dayWords } from "../../../shared/reportPanel.js";   // REPORTS-9: the date words a saved rule may hold
import { apiFetch } from "../api";
import { useAnswerFor, useLiveRev } from "../lib/liveRead";
import { T, Card } from "./shared";
import { Figure } from "./Figure";   // FIX-211: the lines under a list, each opening its people
import { errorMessage } from "../lib/domainError";
import { cellText, centsOf, footCents, footCount, sortValue, nextSort, sortRows, splitHandlerRows } from "../lib/reportFormat";
import { DonorLink, useUrlWriter } from "./RecordLink";
import { SaveAsGroup } from "./groups/GroupPickers";   // FLOWS-5: list reports save their people
import { listReportOf, listGroupName } from "../lib/listReports";
import { ReportActions } from "./reports/ReportActions";   // REPORTS-6 item 2: do something with these people
import { ScheduleButton } from "./reports/ScheduleDialog";   // REPORTS-6 item 1: send it on a schedule
import { PagedReportHead } from "./reports/PagedReportHead";   // POLISH-14 item 6
import { askAndRemove, offerRemovalUndo } from "../lib/removeThrough";   // SAFE-5 item 5: Delete, with its confirm and Undo
import { askConfirm } from "./ConfirmDialog";
import { useReportOpen, ReportHead, AnswerSentence, NextStep } from "./reports/ReportAnswer";   // REPORTS-8: opens on its answer
import { downloadFile } from "../lib/downloadFile";

const inp = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "7px 9px", fontSize: 13, color: T.ink };
const btn = (primary) => ({ background: primary ? T.greenDk : T.white, border: primary ? "none" : "1px solid " + T.bg3, borderRadius: 9,
  padding: "8px 14px", fontSize: 13, fontWeight: 700, color: primary ? T.onFill : T.ink, cursor: "pointer" });
const SUMMED = new Set(["money", "count"]);

// ── THE ONE RESULTS TABLE ──────────────────────────────────────────────────
// cols: { key, label, type, align?, value?(r) raw, render?(r) node, sum?,
//         sortVal?(r), person? (this cell links the row's person),
//         hideWhenEmpty? (POLISH-1: a column empty on every row is not drawn,
//         so a report never shows "Assigned to: Not set" a thousand times) }
// personOf(r) → the person id a row opens, or null (a month, a fund).
// foot: draw the totals row (every `sum` column: money in cents, counts).
// sticky: POLISH-1 Part 6. A long table scrolls inside its own frame with the
// column headers and the first column held in place, so a number scrolled to
// row 900, or scrolled sideways on a phone, still says whose and which year.
export function ReportTable({ cols: allCols, rows, personOf, onOpen, foot = true, footLabel = "Total", testid = "report-table", sticky = false, whole = false, closing = null }) {
  const isBlank = v => v === null || v === undefined || String(v).trim() === "";
  const cols = allCols.filter(c => !c.hideWhenEmpty || rows.some(r => !isBlank(c.value ? c.value(r) : r[c.key])));
  // FIX-14 Part 5: on Reports the sort is in the URL (?sort=-total is
  // descending, ?sort=name ascending), so a sorted report reloads, and opens
  // in a new tab, sorted. Rows are all loaded, so the table sorts them here.
  const goUrl = useUrlWriter();
  const onReports = () => /^\/app\/reports\/?$/.test(window.location.pathname);
  const urlSort = () => {
    if (!onReports()) return null;
    const v = new URLSearchParams(window.location.search).get("sort");
    const key = v && v.replace(/^-/, "");
    return key && cols.some(c => c.key === key) ? { key, dir: v.startsWith("-") ? "desc" : "asc" } : null;
  };
  const [sort, setSortRaw] = useState(urlSort);
  const colKey = cols.map(c => c.key).join(",");
  useEffect(() => { setSortRaw(urlSort()); }, [colKey, rows]);   // eslint-disable-line react-hooks/exhaustive-deps
  const setSort = n => {
    setSortRaw(n);
    if (!onReports()) return;
    const q = new URLSearchParams(window.location.search);
    if (n) q.set("sort", (n.dir === "desc" ? "-" : "") + n.key); else q.delete("sort");
    const qs = q.toString();
    goUrl(window.location.pathname + (qs ? "?" + qs : ""), true);
  };
  const valueOf = (r, key) => { const c = cols.find(x => x.key === key); return c.sortVal ? c.sortVal(r) : sortValue(c.value ? c.value(r) : r[key], c.type); };
  const sorted = useMemo(() => sortRows(rows, sort, valueOf), [rows, sort, colKey]);
  const raw = (c, r) => (c.value ? c.value(r) : r[c.key]);
  const summed = c => c.sum !== undefined ? c.sum : SUMMED.has(c.type);
  // FIX-211: `closing` (server/reports/topDonors.js) stands in for the Total row: the list's own sum first, then what it
  // leaves out, then the period's total. Its words take the columns before the amount and wrap; the amount opens its people.
  const closes = !!(closing && closing.length), at = closes ? cols.findIndex(c => c.type === "money") : -1;
  const showFoot = !closes && foot && rows.length > 0 && cols.some(summed);
  const open = r => { const id = personOf && personOf(r); if (id && onOpen) onOpen(id); };
  const align = c => c.align || (["money", "count", "number", "pct", "price"].includes(c.type) ? "right" : "left");
  const th = { padding: "8px 10px", borderBottom: `2px solid ${T.bg3}`, fontSize: 10, fontWeight: 800, color: T.ink3, whiteSpace: "nowrap" };
  const td = { padding: "9px 10px", borderBottom: `1px solid ${T.hair}`, whiteSpace: "nowrap", color: T.ink2 };
  // A figure or a date stays on one line; words (a name, an email, a note) may
  // wrap, so a six-column report fits its card at 1440 instead of hiding its
  // last column behind a scrollbar the Mac does not draw (the FIX-2 walk).
  // a text cell wraps, and keeps a line break it holds (ASKS-1: the full mailing address is two lines)
  const wraps = c => !["money", "count", "number", "pct", "price", "date"].includes(c.type);
  const cell = (c, r) => {
    const v = raw(c, r);
    const body = c.render ? c.render(r) : cellText(v, c.type === "price" ? "money" : c.type);
    const pid = c.person && personOf ? personOf(r) : null;
    return pid
      ? <DonorLink id={pid} onOpen={onOpen ? () => onOpen(pid) : undefined}
          style={{ color: T.ink, fontWeight: 700, textDecoration: "none" }}>{body}</DonorLink>
      : body;
  };
  // Sticky cells need an opaque ground and the separate border model (a
  // collapsed border scrolls away from a sticky cell in Chrome and Safari).
  // `whole` (REPORTS-9's builder): an email or a name is never cut across two lines; the table scrolls inside its own frame instead.
  const stickTop = sticky ? { position: "sticky", top: 0, zIndex: 2, background: T.white } : null;
  // REPORTS-9: the column held in place is the one that names the row (the person), wherever she has put it.
  const held = Math.max(0, cols.findIndex(c => c.person));
  const stickLeft = (i, ground) => sticky && i === held ? { position: "sticky", left: 0, zIndex: 1, background: ground } : null;
  return <div className="reports-table-wrap" data-sticky={sticky ? "" : undefined}
    style={{ overflowX: "auto", ...(sticky ? { overflowY: "auto", maxHeight: "min(72vh, 760px)" } : null) }}>
    <table data-testid={testid} style={{ width: "100%", fontSize: 13, ...(sticky ? { borderCollapse: "separate", borderSpacing: 0 } : { borderCollapse: "collapse" }) }}>
      <thead>
        <tr>
          {cols.map((c, ci) => {
            const on = sort?.key === c.key;
            return <th key={c.key} aria-sort={on ? (sort.dir === "asc" ? "ascending" : "descending") : "none"} style={{ ...th, textAlign: align(c), ...stickTop, ...(sticky && ci === held ? { left: 0, zIndex: 3 } : null) }}>
              <button type="button" data-sort-key={c.key} onClick={() => setSort(nextSort(sort, c.key))}
                data-ring="own" style={{ all: "unset", cursor: "pointer", font: "inherit", letterSpacing: "inherit", textTransform: "inherit", color: on ? T.ink : T.ink3 }}>
                {c.label}{on ? (sort.dir === "desc" ? " ↓" : " ↑") : ""}
              </button>
            </th>;
          })}
        </tr>
      </thead>
      <tbody>
        {sorted.map((r, i) => {
          const pid = personOf ? personOf(r) : null;
          return <tr key={r.id || r._pid || i} data-testid="report-row" data-person-id={pid || undefined}
            onClick={pid ? () => open(r) : undefined} className={pid ? "rpt-row-click" : undefined}
            style={{ cursor: pid ? "pointer" : "default" }}>
            {cols.map((c, ci) => <td key={c.key} data-cents={c.type === "money" && summed(c) ? centsOf(raw(c, r)) : undefined}
              style={{ ...td, textAlign: align(c), ...(wraps(c) ? { whiteSpace: "pre-line", overflowWrap: whole ? "break-word" : "anywhere", minWidth: 96 } : null), ...(whole && (c.person || String(raw(c, r) ?? "").length <= 28) && !String(raw(c, r) ?? "").includes("\n") ? { whiteSpace: "nowrap" } : null), ...stickLeft(ci, T.white) }}>{cell(c, r)}</td>)}
          </tr>;
        })}
      </tbody>
      {/* FIX-40: the foot is the sum of the rows above it, each of which opens; it is plain on purpose. */}
      {showFoot && <tfoot data-plain-on-purpose="the total of the rows above">
        <tr data-testid="report-total-row">
          {cols.map((c, i) => {
            const style = { padding: "10px 10px", borderTop: `2px solid ${T.bg3}`, fontWeight: 800, color: T.ink, whiteSpace: "nowrap", textAlign: align(c), ...(sticky ? { position: "sticky", bottom: 0, zIndex: i === held ? 3 : 2, background: T.white, ...(i === held ? { left: 0 } : null) } : null) };
            if (summed(c) && c.type === "money") {
              const cents = footCents(rows, r => raw(c, r));
              return <td key={c.key} data-cents={cents} style={style}>{cellText(cents / 100, "money")}</td>;
            }
            // FLOWS-9: a column whose total is not the sum of its rows (a split gift in two funds) carries its own.
            if (summed(c) && c.footValue != null) return <td key={c.key} style={style}>{cellText(c.footValue, "count")}</td>;
            if (summed(c)) return <td key={c.key} style={style}>{cellText(footCount(rows, r => raw(c, r)), "count")}</td>;
            return <td key={c.key} style={style}>{i === 0 ? footLabel : ""}</td>;
          })}
        </tr>
      </tfoot>}
      {closes && <tfoot data-testid="report-closing">
        {closing.map((l, i) => {
          const past = cols.slice(at + 1), beside = l.note && past.length > 0 && window.innerWidth > 700;   // on a phone the note goes under the words, where it can be read
          const rule = l.strong ? `3px solid ${T.ink}` : i === 0 ? `2px solid ${T.bg3}` : `1px solid ${T.hair}`;
          const base = { padding: "10px 10px", borderTop: rule, color: T.ink, verticalAlign: "top", fontWeight: l.strong || i === 0 ? 800 : 400 };
          return <tr key={l.key} data-testid={`closing-${l.key}`}>
            <td colSpan={at} style={{ ...base, lineHeight: 1.45 }}>
              {l.label}
              {l.note && !beside && <div style={{ fontSize: 12, fontWeight: 400, color: T.ink3, marginTop: 2 }}>{l.note}</div>}
            </td>
            <td style={{ ...base, textAlign: "right", whiteSpace: "nowrap", fontWeight: l.strong || i === 0 ? 800 : 600 }}>
              <Figure variant="cell" kind="money" value={l.figure.value} label={l.label} source={l.figure.source} definition={l.figure.definition} />
            </td>
            {beside ? <td colSpan={past.length} style={{ ...base, fontWeight: 400, color: T.ink2 }}>{l.note}</td>
              : past.map(c => <td key={c.key} style={{ ...base, textAlign: align(c) }}>{l.key === "listed" && summed(c) && c.type === "count" ? cellText(footCount(rows, r => raw(c, r)), "count") : ""}</td>)}
          </tr>;
        })}
      </tfoot>}
    </table>
  </div>;
}

// A saved or standard report's output → ReportTable columns. A handler
// report's cells are text with a `display` hint; a builder report's are typed.
function outColumns(out) {
  return out.columns.map((c, i) => {
    const type = out.grouped && c.key === "count" ? "count" : (c.display || c.type);
    return { key: c.key, label: c.label, type, person: i === 0 };
  });
}

function ResultTable({ out, onOpen, listId = null }) {
  if (!out) return null;
  const { rows } = splitHandlerRows(out.rows, out.columns[0]?.key);
  const ids = listId && listReportOf(listId) ? [...new Set(rows.map(r => r._pid).filter(Boolean))] : [];
  return (
    <div data-testid="rb-result">
      {/* FLOWS-5 (W-1110-Fundraising-14): a list report offers Save as a group every time it is drawn. */}
      {ids.length > 0 && <div style={{ marginBottom: 8 }}><SaveAsGroup name={listGroupName(listId)} donorIds={ids} testid="report-save-group" /></div>}
      {/* LEDGER-1 item 5: a paged report's foot adds only the page above it, so it says so; the whole range's total is the head's. */}
      <ReportTable cols={outColumns(out)} rows={rows} personOf={r => r._pid || null} onOpen={onOpen}
        footLabel={out.paging && out.paging.pages > 1 ? `This page only (gifts ${((out.paging.page - 1) * out.paging.pageSize + 1).toLocaleString("en-US")} to ${((out.paging.page - 1) * out.paging.pageSize + rows.length).toLocaleString("en-US")} of ${out.totals.count.toLocaleString("en-US")})` : "Total"} />
      <div style={{ fontSize: 12, color: T.ink3, marginTop: 8 }}>
        {out.paging ? `Gifts ${((out.paging.page - 1) * out.paging.pageSize + 1).toLocaleString("en-US")} to ${((out.paging.page - 1) * out.paging.pageSize + rows.length).toLocaleString("en-US")} of ${out.totals.count.toLocaleString("en-US")}, oldest first` : `${rows.length.toLocaleString("en-US")} ${rows.length === 1 ? "row" : "rows"}`}
        {out.capped ? ` · the first ${out.rows.length} are shown here; the file has all ${out.totals.count.toLocaleString("en-US")}` : ""}
      </div>
    </div>
  );
}

// REPORTS-9: what a rule is compared with, by its kind. A date a ready-made report wrote as words ("the start of this
// year") shows as those words, never as an empty date box.
const plainTokens = v => typeof v === "string" && /^\{\{\w+\}\}$/.test(v);
function RuleValue({ rule, f, lists, onChange }) {
  const set = value => onChange({ ...rule, value }), pair = Array.isArray(rule.value) ? rule.value : [rule.value || "", ""];
  const both = (type, words) => <span style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 13, color: T.ink3 }}>
    {[0, 1].map(i => <span key={i} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>{i ? "to" : ""}
      <input aria-label={i ? "To" : "From"} type={type} inputMode={type === "text" ? "decimal" : undefined} placeholder={words[i]} value={pair[i] ?? ""} onChange={e => set(i ? [pair[0] ?? "", e.target.value] : [e.target.value, pair[1] ?? ""])} style={{ ...inp, width: type === "date" ? 140 : 90 }} /></span>)}
  </span>;
  if (f?.type === "bool") return <select aria-label="Yes or no" value={String(rule.value)} onChange={e => set(e.target.value === "true")} style={inp}><option value="">choose…</option><option value="true">Yes</option><option value="false">No</option></select>;
  if (f?.takes === "range") return both("text", ["$0", "Any"]);
  if (f?.takes === "fund" || f?.takes === "methods") {
    const now = [].concat(rule.value ?? []).filter(Boolean), items = (lists && lists[f.key]) || [];
    return <select multiple aria-label={f.takes === "fund" ? "Funds" : "Ways of paying"} value={now} size={Math.min(4, Math.max(2, items.length))} onChange={e => set([...e.target.selectedOptions].map(o => o.value))} style={{ ...inp, minWidth: 160 }}>
      {now.filter(v => !items.some(i => i.value === v)).map(v => <option key={v} value={v}>{f.takes === "fund" ? "A fund" : v}</option>)}
      {items.map(i => <option key={i.value} value={i.value}>{i.label || i.value}</option>)}
    </select>;
  }
  if (rule.cmp === "between" && f?.type === "date") {
    const named = DATE_WINDOWS.find(w => w.value.join() === pair.join());
    return <><select aria-label="When" value={named ? named.key : ""} onChange={e => { const w = DATE_WINDOWS.find(x => x.key === e.target.value); set(w ? [...w.value] : ["", ""]); }} style={inp}>
      <option value="">these dates</option>{DATE_WINDOWS.map(w => <option key={w.key} value={w.key}>{w.label.toLowerCase()}</option>)}</select>
      {!named && !pair.some(plainTokens) && both("date", ["", ""])}{!named && pair.some(plainTokens) && <span style={{ fontSize: 13, color: T.ink }}>{pair.map(dayWords).join(" to ")}</span>}</>;
  }
  if (rule.cmp === "between") return both("text", ["from", "to"]);
  if (f?.type === "date" && plainTokens(rule.value)) return <span style={{ display: "inline-flex", gap: 8, alignItems: "center", fontSize: 13, color: T.ink }}>{dayWords(rule.value)}
    <button type="button" onClick={() => set("")} style={{ ...btn(false), padding: "5px 9px", fontWeight: 500 }}>Pick a date</button></span>;
  return <input aria-label="Value" value={Array.isArray(rule.value) ? rule.value.join(", ") : rule.value ?? ""} type={f?.type === "date" ? "date" : "text"} placeholder={rule.cmp === "in" ? "a, b, c" : ""} onChange={e => set(e.target.value)} style={{ ...inp, width: 160 }} />;
}

function RuleRow({ rule, fields, ops, periods = [], lists, onChange, onRemove }) {
  const f = fields.find(x => x.key === rule.field) || fields[0];
  const allowed = ops.filter(o => o.types.includes(f?.type) || (rule.cmp === o.key && f?.custom));
  // REPORTS-7: a word (type "when") is yes or no, and takes a value only when it names one (an amount, a fund).
  const needsValue = !["empty", "not_empty"].includes(rule.cmp) && (f?.type !== "when" || !!f?.takes);
  return (
    <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
      <select aria-label="Filter" value={rule.field} onChange={e => onChange({ field: e.target.value, cmp: "", value: "" })} style={{ ...inp, maxWidth: "100%" }}>
        {!fields.some(x => x.key === rule.field) && <option value={rule.field}>{rule.field}</option>}
        {fields.filter(x => !x.groupOnly).map(x => <option key={x.key} value={x.key}>{x.label}</option>)}
      </select>
      <select aria-label="How it compares" value={rule.cmp} onChange={e => onChange({ ...rule, cmp: e.target.value })} style={inp}>
        <option value="">choose…</option>
        {allowed.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
      </select>
      {needsValue && <RuleValue rule={rule} f={f} lists={lists} onChange={onChange} />}
      {f?.type === "when" && f.period && <select aria-label="When" value={rule.period || ""} onChange={e => onChange({ ...rule, period: e.target.value })} style={inp}>
        <option value="">choose…</option>
        {periods.map(p => <option key={p.key} value={p.key}>{p.words}</option>)}
      </select>}
      <button type="button" onClick={onRemove} style={{ ...btn(false), padding: "5px 9px" }} aria-label="Remove this filter">×</button>
    </div>
  );
}

export function GroupEditor({ group, fields, ops, periods = [], lists, onChange, depth = 1 }) {
  const set = (i, r) => onChange({ ...group, rules: group.rules.map((x, j) => j === i ? r : x) });
  const del = i => onChange({ ...group, rules: group.rules.filter((_, j) => j !== i) });
  const first = fields.find(x => !x.groupOnly)?.key || "";
  return (
    <div style={{ borderLeft: depth > 1 ? "2px solid " + T.bg3 : "none", paddingLeft: depth > 1 ? 10 : 0, display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ fontSize: 12, color: T.ink3 }}>
        Match <select value={group.op} onChange={e => onChange({ ...group, op: e.target.value })} style={{ ...inp, padding: "3px 6px" }}>
          <option value="and">all</option><option value="or">any</option></select> of these
      </div>
      {group.rules.map((r, i) => r.rules
        ? <div key={i} style={{ display: "flex", gap: 6, alignItems: "flex-start" }}>
            <GroupEditor group={r} fields={fields} ops={ops} periods={periods} lists={lists} depth={depth + 1} onChange={g => set(i, g)} />
            <button onClick={() => del(i)} style={{ ...btn(false), padding: "5px 9px" }} aria-label="Remove this group">×</button>
          </div>
        : <RuleRow key={i} rule={r} fields={fields} ops={ops} periods={periods} lists={lists} onChange={x => set(i, x)} onRemove={() => del(i)} />)}
      <div style={{ display: "flex", gap: 6 }}>
        <button onClick={() => onChange({ ...group, rules: [...group.rules, { field: first, cmp: "", value: "" }] })} style={btn(false)}>Add a filter</button>
        {depth < 3 && <button onClick={() => onChange({ ...group, rules: [...group.rules, { op: group.op === "and" ? "or" : "and", rules: [] }] })} style={btn(false)}>Add a group</button>}
      </div>
    </div>
  );
}

// One standard or saved report, run: its name, its question, CSV and PDF, and
// the results. `meta` is its entry from /saved-reports, when it is known.
export function ReportRunView({ id, meta, onOpen, onListChanged, onBuilder }) {
  // POLISH-14 item 6: a paged report's range and page ({} is its own default, Home's window).
  // FRESH-6: the range belongs to the report it was picked on, so another report opens on its own default.
  const [askFor, setAskFor] = useState({ id, ask: {} });
  const ask = askFor.id === id ? askFor.ask : {};
  const setAsk = fn => setAskFor(a => ({ id, ask: typeof fn === "function" ? fn(a.id === id ? a.ask : {}) : fn }));
  const qs = new URLSearchParams(Object.entries(ask).filter(([, v]) => v)).toString();
  const fileQs = new URLSearchParams(Object.entries({ from: ask.from, to: ask.to }).filter(([, v]) => v)).toString();
  // FRESH-6: the answer is kept with the report and page that asked (lib/liveRead.js useAnswerFor), so
  // switching reports shows "Running…" until this report's rows land, never the last report's table.
  const [run, putRun] = useAnswerFor([id, qs]);
  const out = run && run.out ? run.out : null;
  const msg = run && run.msg ? run.msg : "";
  const setMsg = m => putRun([id, qs], r => ({ ...(r || {}), msg: m }));
  const liveRev = useLiveRev("reports.run", ["person", "gift", "pledge", "task", "report"]);
  useEffect(() => {
    let dead = false;
    apiFetch(`/saved-reports/${encodeURIComponent(id)}/run${qs ? "?" + qs : ""}`)
      .then(o => { if (!dead) putRun([id, qs], { out: o }); })
      .catch(e => { if (!dead) putRun([id, qs], { msg: errorMessage(e, "That report could not run.") }); });
    return () => { dead = true; };
  }, [id, qs, putRun, liveRev]);
  const name = meta?.name || out?.report?.name || "";
  const question = meta?.question || out?.report?.question || "";
  // REPORTS-8 item 1: the answer this report opens on, and its head (Change in builder, Print, Download).
  const opened = useReportOpen(id, fileQs);
  const [csvBusy, setCsvBusy] = useState(false);
  const csv = async () => { setCsvBusy(true); await downloadFile(`/saved-reports/${encodeURIComponent(id)}/csv${fileQs ? "?" + fileQs : ""}`, `${name || "report"}.csv`); setCsvBusy(false); };
  return (
    <div data-testid="rb-view">
      <ReportHead title={name} open={opened} id={id} qs={fileQs} nameTestid="rb-view-name" onBuilder={onBuilder} onCsv={csv} csvBusy={csvBusy}
        extra={<>
          <ScheduleButton target={`report:${id}`} onClosed={onListChanged} />
          {meta && meta.mine && <button type="button" data-testid="rb-view-delete" style={btn(false)} onClick={async () => {
            try {
              const r = await askAndRemove("saved_report", id, `/saved-reports/${encodeURIComponent(id)}`, askConfirm);
              if (!r) return;
              offerRemovalUndo(r, "report", () => onListChanged && onListChanged(id));
              onListChanged && onListChanged(null);
            } catch (e) { setMsg(errorMessage(e, "The report was not deleted.")); }
          }}>Delete</button>}
        </>} />
      {question && !(opened && opened.answer) && <div style={{ fontSize: 14, color: T.ink3, margin: "-4px 0 14px" }}>{question}</div>}
      <AnswerSentence open={opened} />
      <Card style={{ padding: "18px 22px" }}>
        {msg && <div role="alert" style={{ fontSize: 13, color: T.terraText }}>{msg}</div>}
        {out && out.paging && <PagedReportHead out={out} onRange={(from, to) => setAsk({ from, to, page: 1 })} onPage={page => setAsk(a => ({ ...a, from: out.paging.from, to: out.paging.to, page }))} />}
        {out && out.rows.length > 0 && <ReportActions spec={{ kind: "saved", id, label: name }} />}
        {out ? (out.rows.length ? <ResultTable out={out} onOpen={onOpen} listId={id} /> : <div style={{ color: T.ink3, fontSize: 13 }}>Nothing matches this report yet.</div>)
          : !msg && <div style={{ color: T.ink3, fontSize: 13 }}>Running…</div>}
      </Card>
      <NextStep open={opened} onOpenPerson={onOpen} />
    </div>
  );
}
