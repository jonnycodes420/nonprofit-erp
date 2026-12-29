// client/src/components/reports/ReportMaker.jsx · REPORTS-9. BUILD A REPORT BY WRITING IT OR CHECKING IT OFF.
//
// ‹ Reports, the box she writes in, then three columns: the filters and columns (ReportPanel), the answer with its
// tags and its live table, and Keep this report. It holds the definition the engine has always saved
// (shared/reportBuilder.js), exactly as it was saved: a box, a tag and a sentence each write rules in it, a rule no
// box can show is a tag that opens the rule editor (GroupEditor), and nothing in it is ever dropped.
//   over 1,280 wide   three columns        981 to 1,280   Keep this report moves under the table
//   980 and under     one column; Filters opens the panel full screen, with "Show 41 people" at the bottom
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { apiFetch } from "../../api";
import { T, Card, Modal, alpha } from "../shared";
import { errorMessage } from "../../lib/domainError";
import { useDirtyGuard } from "../../lib/dirtyGuard";
import { useLiveRev } from "../../lib/liveRead";
import * as S from "../../lib/reportSentence";
import * as P from "../../../../shared/reportPanel.js";
import { useReportRun } from "./ReportSentence";
import { WriteBox, useOffers, readSentence } from "./ReportWrite";
import { ReportPanel, PANEL_CSS, useChoices } from "./ReportPanel";
import { ReportTable, GroupEditor } from "../ReportBuilder";
import { ReportActions } from "./ReportActions";
import { ScheduleButton } from "./ScheduleDialog";
import { ReportFiles } from "./ReportFiles";
import { askAndRemove, offerRemovalUndo } from "../../lib/removeThrough";
import { offerUndo } from "../EditHistory";
import { askConfirm } from "../ConfirmDialog";

const FIRST_ROWS = 10;
const NO_REPORTS = [];
const NARROW = "(max-width:980px)";
const CSS = PANEL_CSS + `
  .r9-page{display:grid;grid-template-columns:270px minmax(0,1fr) 236px;grid-template-areas:"panel main keep";gap:18px;align-items:start;margin-top:14px;}
  .r9-card{background:${T.white};border:1px solid ${T.bg3};border-radius:14px;} .r9-panel{grid-area:panel;overflow:hidden;min-width:0;} .r9-main{grid-area:main;min-width:0;} .r9-keep{grid-area:keep;}
  .r9-tag{display:inline-flex;align-items:center;background:${T.inkFill};color:${T.inkInverse};border-radius:99px;font-size:15px;max-width:100%;}
  .r9-tag .w{padding:6px 2px 6px 13px;overflow-wrap:anywhere;} .r9-tag button.w{all:unset;cursor:pointer;padding:6px 2px 6px 13px;text-decoration:underline;text-decoration-color:${alpha(T.inkInverse, "66")};text-underline-offset:3px;}
  .r9-tag .x{all:unset;cursor:pointer;color:${T.gold500};padding:6px 12px 6px 7px;font-size:14px;line-height:1;}
  .r9-tag button:focus-visible,.r9-text:focus-visible{outline:2px solid ${T.mark};outline-offset:2px;border-radius:99px;}
  .r9-text{all:unset;cursor:pointer;color:${T.brassText};font-weight:600;font-size:14px;}
  .r9-back{all:unset;cursor:pointer;font-size:15px;font-weight:600;color:${T.ink};padding:4px 0;margin-bottom:8px;}
  .r9-back:focus-visible{outline:2px solid ${T.mark};outline-offset:2px;}
  .r9-openpanel{display:none;}
  .r9-main table{font-size:14.5px !important;} .r9-main th{font-size:13px !important;font-weight:500 !important;} .r9-main .rpt-row-click:hover td{background:${T.wash} !important;}
  .r9-switch{appearance:none;-webkit-appearance:none;position:relative;box-sizing:border-box;width:36px;height:20px;margin:0;flex-shrink:0;border-radius:99px;border:1px solid ${T.ink3};background:${T.bg3};cursor:pointer;}
  .r9-switch::after{content:"";position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:${T.onFill};transition:left .15s;}
  .r9-switch:checked{background:${T.greenDk};border-color:${T.greenDk};} .r9-switch:checked::after{left:18px;}
  .r9-switch:focus-visible{outline:2px solid ${T.mark};outline-offset:2px;}
  .r9-controls select{field-sizing:content;max-width:210px;}
  .r9-sheet{position:fixed;inset:0;z-index:1500;background:${T.white};display:flex;flex-direction:column;}
  @media (max-width:1280px){ .r9-page{grid-template-columns:270px minmax(0,1fr);grid-template-areas:"panel main" "panel keep";grid-template-rows:auto 1fr;} }
  @media (max-width:980px){ .r9-page{grid-template-columns:minmax(0,1fr);grid-template-areas:"main" "keep";grid-template-rows:auto;} .r9-openpanel{display:inline-flex;align-items:center;gap:8px;}
    .r9-back,.r9-text{min-height:44px;display:inline-flex;align-items:center;} .r9-tag .w,.r9-tag button.w{padding-top:11px;padding-bottom:11px;} .r9-tag .x{padding:14px 15px 14px 10px;} }
  @media print{ .r9-panel,.r9-keep,.r9-back,.r9-controls,.r9-match,.r9-openpanel,.r9-actions,.r9-text,.r9-tag .x{display:none !important;} .r9-page{display:block;} .r9-main .reports-table-wrap{overflow:visible !important;max-height:none !important;} .r9-main table{font-size:10px !important;} .r9-main td,.r9-main th{white-space:normal !important;min-width:0 !important;padding:4px 5px !important;} }
`;
const btn = primary => ({ background: primary ? T.greenDk : T.white, color: primary ? T.onFill : T.ink, border: primary ? "none" : `1px solid ${T.bg3}`,
  borderRadius: 10, padding: "10px 14px", minHeight: 40, fontSize: 15, fontWeight: primary ? 600 : 500, cursor: "pointer", fontFamily: "var(--font-sans)" });
const copy = d => JSON.parse(JSON.stringify(d));

function useNarrow() {
  const [n, setN] = useState(() => window.matchMedia(NARROW).matches);
  useEffect(() => { const m = window.matchMedia(NARROW), f = () => setN(m.matches); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, []);
  return n;
}

function Toggle({ on, onChange, label, sub, testid }) {
  return <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "12px 0", borderTop: `1px solid ${T.hair}`, cursor: "pointer" }}>
    <span><span style={{ display: "block", fontSize: 15, fontWeight: 600, color: T.ink }}>{label}</span>{sub && <span style={{ display: "block", fontSize: 13.5, color: T.ink3 }}>{sub}</span>}</span>
    <input type="checkbox" role="switch" data-testid={testid} checked={on} onChange={e => onChange(e.target.checked)} className="r9-switch" />
  </label>;
}

// THE RULE EDITOR that has always edited the whole definition, on a copy: Done puts it back, Cancel leaves the report as it was.
const undone = (E, r) => {
  if (Array.isArray(r.rules)) return r.rules.some(x => undone(E, x));
  const f = E.fields.find(x => x.key === r.field), v = [].concat(r.value ?? "").filter(x => String(x).trim() !== "");
  if (!f || !r.cmp) return true;
  if (["empty", "not_empty"].includes(r.cmp)) return false;
  if (f.type === "when") return (!!f.period && !r.period) || (!!f.takes && !v.length);
  return r.cmp === "between" ? v.length < 2 : !v.length;
};
const tidy = (E, g) => ({ ...g, rules: g.rules.map(r => {
  if (Array.isArray(r.rules)) return tidy(E, r);
  const f = E.fields.find(x => x.key === r.field);
  if (r.cmp === "in" && typeof r.value === "string") return { ...r, value: r.value.split(",").map(x => x.trim()).filter(Boolean) };
  return f && f.takes === "money" && typeof r.value === "string" ? { ...r, value: Number(r.value.replace(/[$,\s]/g, "")) } : r;
}).filter(r => !Array.isArray(r.rules) || r.rules.length) });
function RuleEditor({ cat, def, start, lists, onDone, onClose }) {
  const [g, setG] = useState(() => copy(start)), [say, setSay] = useState("");
  const E = S.entityOf(cat, def.entity);
  const done = () => {
    const next = tidy(E, g);
    if (P.countRules(next) > P.MAX_RULES) { setSay(P.TOO_MANY); return; }
    if (next.rules.some(r => undone(E, r))) { setSay("One filter isn't finished. Fill it in, or take it off with ×."); return; }
    onDone(next.rules.length ? { ...def, filter: next } : P.clearAll(def));
  };
  return <Modal title="Every filter in this report" subtitle="A group is filters that go together, like this city or that tag." width={760} onClose={onClose}
    footer={<><button type="button" onClick={onClose} style={btn(false)}>Cancel</button><button type="button" data-testid="r9-editor-done" onClick={done} style={btn(true)}>Done</button></>}>
    <div data-testid="r9-rule-editor"><GroupEditor group={g} fields={E.fields.filter(f => !f.columnOnly)} ops={cat.ops} periods={cat.periods} lists={lists} onChange={x => { setSay(""); setG(x); }} /></div>
    {say && <div role="alert" style={{ marginTop: 12, fontSize: 14, color: T.ink }}>{say}</div>}
  </Modal>;
}

// On a phone the panel is a page of its own, over the report.
function PanelSheet({ title, words, onClose, children }) {
  const box = useRef(null), close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const opener = document.activeElement, was = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (box.current) box.current.focus();
    const key = e => {
      if (!box.current || document.querySelector(".modal-overlay")) return;
      if (e.key === "Escape") { close.current(); return; }
      if (e.key !== "Tab") return;
      const all = [...box.current.querySelectorAll("button,input,select,[href]")].filter(x => !x.disabled && x.tabIndex >= 0 && x.offsetParent !== null);
      const first = all[0], last = all[all.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === box.current)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("keydown", key); document.body.style.overflow = was; if (opener && opener.focus) opener.focus(); };
  }, []);
  return createPortal(<div ref={box} className="r9-sheet" role="dialog" aria-modal="true" aria-label="Filters and columns" tabIndex={-1} data-testid="r9-sheet" style={{ outline: "none", fontFamily: "var(--font-sans)" }}>
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 16px 0", paddingTop: "max(10px, env(safe-area-inset-top))" }}>
      <span style={{ fontFamily: "var(--font-serif)", fontSize: 21, color: T.ink }}>{title}</span>
      <button type="button" className="r9-link" onClick={onClose} style={{ color: T.ink }}>Close</button>
    </div>
    <div style={{ flex: 1, minHeight: 0, overflowY: "auto", overflowX: "hidden" }}>{children}</div>
    <div style={{ borderTop: `1px solid ${T.bg3}`, padding: "12px 16px", paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}>
      <button type="button" data-testid="r9-sheet-show" onClick={onClose} style={{ ...btn(true), width: "100%", minHeight: 48, fontSize: 16 }}>{words}</button>
    </div>
  </div>, document.body);
}

// start: { def } a ready-made start, { text } what she wrote, or {} nothing checked. savedId/meta: a saved report.
export function ReportMaker({ start = null, savedId = null, meta = null, onBack, onSaved, onOpen, onListChanged, backLabel = "Reports", saved = NO_REPORTS, onOpenSaved }) {
  const [cat, setCat] = useState(null);
  const [def, setDefRaw] = useState(null);      // the definition itself, as saved
  const [base, setBase] = useState(null);       // what "unsaved" is measured from
  const [name, setName] = useState("");
  const [shared, setShared] = useState(false);
  const [weekly, setWeekly] = useState(false);
  const [owner, setOwner] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const [words, setWords] = useState((start && (start.text || start.words)) || "");
  const [note, setNote] = useState(null), [reading, setReading] = useState(false);
  const [tab, setTab] = useState("filters"), [sheet, setSheet] = useState(false);
  const [editing, setEditing] = useState(null);   // the filter the rule editor opens on
  const [msg, setMsg] = useState("");
  const [saving, setSaving] = useState(false);
  const [again, setAgain] = useState(0);
  const kinds = useRef({});                       // each kind of report as she left it, so looking at Gifts loses nothing in People
  const asked = useRef(0);
  const narrow = useNarrow();
  const entity = def ? def.entity : "people";
  const choices = useChoices(entity);

  // A box she checks while her sentence is still being read is newer than the sentence: the answer on its way is let go.
  const setDef = d => {
    if (reading) { asked.current++; setReading(false); setNote("You changed the filters while Steward was reading, so your sentence wasn't added. Press Show me to read it again."); }
    setDefRaw(d); setShowAll(false);
  };
  const dirty = base != null && JSON.stringify({ def, name, shared, weekly }) !== base;
  const dirtyNow = useRef(false);
  dirtyNow.current = dirty;
  const release = useDirtyGuard(dirty, true);

  // What she wrote, as a definition. A part it could not read comes back in `note`; every part it could is on.
  const read = async text => {
    const mine = ++asked.current;
    setReading(true);
    try { const r = await readSentence(text); return mine === asked.current ? r : null; }
    catch { if (mine === asked.current) setNote("That didn't load, so nothing changed. Try Show me again."); return null; }
    finally { if (mine === asked.current) setReading(false); }
  };

  // A saved report changed elsewhere (renamed, shared, edited in another tab) reads again, unless this one has
  // unsaved changes: those are never written over.
  const rev = useLiveRev("reports.builder", ["report"]);
  const loaded = useRef(false);
  useEffect(() => {
    if (dirtyNow.current || (loaded.current && !savedId)) return undefined;
    let live = true;
    setMsg("");
    const repP = savedId ? apiFetch(`/saved-reports/${encodeURIComponent(savedId)}/run`) : Promise.resolve(null);
    const readP = !savedId && start && start.text ? read(start.text) : Promise.resolve(null);
    Promise.all([apiFetch("/report-builder/catalogue"), repP, readP]).then(([c, rep, r]) => {
      if (!live) return;
      loaded.current = true;
      setCat(c);
      const d = rep ? copy(rep.report.definition) : (start && start.def) ? copy(start.def) : r ? r.definition : P.newReport("people");
      const n = rep ? rep.report.name : "", sh = meta ? !!meta.shared : false;
      setDefRaw(d); setName(n); setShared(sh); setOwner(!savedId || !meta || !!meta.mine);
      if (r) setNote(r.note);
      // What she wrote and could not read opens on the filters, so the next thing to do is in front of her.
      if (r && r.none && window.matchMedia(NARROW).matches) setSheet(true);
      setBase(JSON.stringify({ def: d, name: n, shared: sh, weekly: false }));
    }).catch(e => { if (live) setMsg(errorMessage(e, savedId ? "That report could not open." : "The builder could not load.")); });
    return () => { live = false; };
  }, [savedId, rev, again]);   // eslint-disable-line react-hooks/exhaustive-deps

  const run = useReportRun(def, { cat });
  const out = run.state === "done" ? run.out : null;
  const E = cat && def ? S.entityOf(cat, def.entity) : null;
  // The names behind fund ids: the Giving group's own read.
  const usesFund = !!def && entity === "people" && JSON.stringify(def.filter || {}).includes("gave_to_fund");
  const openChoices = choices.open;
  useEffect(() => { if (usesFund || (editing && entity === "people")) openChoices("giving"); }, [usesFund, editing, entity, openChoices]);
  const giving = (choices.of("giving") || {}).lists || {};
  const fundList = giving.gave_to_fund;
  const names = useMemo(() => ({ funds: Object.fromEntries((fundList || []).map(f => [f.value, f.label])) }), [fundList]);

  const show = async text => {
    if (!text) { if (narrow) setSheet(true); return; }
    setNote(null);
    const r = await read(text);
    if (!r) return;
    setNote(r.note);
    kinds.current[def.entity] = def;
    // Her columns stay when she has picked her own; a report still on its first columns takes the sentence's.
    const own = def.entity === r.definition.entity && !def.groupBy && def.columns.join() !== P.newReport(def.entity).columns.join();
    setDefRaw(own ? { ...r.definition, columns: def.columns, sort: def.sort } : r.definition); setShowAll(false);
    if (r.none) { setTab("filters"); if (narrow) setSheet(true); }
  };
  const others = useMemo(() => saved.filter(r => r.id !== savedId), [saved, savedId]);
  const offers = useOffers(words, { starters: (cat && cat.starters) || NO_REPORTS, saved: others });
  const takeOffer = o => {
    if (o.kind === "saved") { onOpenSaved && onOpenSaved(o.id); return; }
    asked.current++; setReading(false);   // a sentence still being read is not what she chose
    kinds.current[def.entity] = def; setWords(o.label); setNote(null); setDefRaw(copy(o.def)); setShowAll(false);
  };
  const pickEntity = k => { if (k === def.entity) return; kinds.current[def.entity] = def; setNote(null); setDef(kinds.current[k] || P.newReport(k)); };
  const addGroup = () => { const f = def.filter && def.filter.rules ? copy(def.filter) : { op: "and", rules: [] }; f.rules.push({ op: f.op === "or" ? "and" : "or", rules: [{ field: E.fields.find(x => !x.groupOnly && !x.columnOnly && x.type !== "when").key, cmp: "", value: "" }] }); setEditing(f); };

  const cols = useMemo(() => out ? out.columns.map((c, i) => ({ key: c.key, label: c.label, type: out.grouped && c.key === "count" ? "count" : (c.display || c.type), person: !out.grouped && (def.columns || [])[i] !== undefined && i === Math.max(0, (def.columns || []).findIndex(k => k === "name" || k === "donor")) })) : [], [out]);   // eslint-disable-line react-hooks/exhaustive-deps
  const rows = out ? out.rows : [];
  const shown = showAll ? rows : rows.slice(0, FIRST_ROWS);
  const total = out ? out.totals.count : 0;
  const w = out ? S.answerWords(def.entity, out.totals) : null;
  const tags = cat && def ? P.tagsOf(cat, def, names) : [];
  const picks = tags.length;
  const near = out && out.nearest ? tags.find(t => t.idx.includes(out.nearest.i)) : null;
  const unfinished = run.state === "unfinished";

  async function save() {
    setMsg(""); setSaving(true);
    const body = { name: name.trim(), shared, definition: def, question: S.sentenceText(cat, def, names).slice(0, 298) + "." };
    try {
      let id = savedId;
      if (savedId && owner) {
        const path = `/saved-reports/${encodeURIComponent(savedId)}`, was = JSON.parse(base);
        const r = await apiFetch(path, { method: "PUT", body: JSON.stringify(body) });
        // FIX-181: a group keeps up with it, and an approved email goes to that group.
        if (r.waits) offerUndo({ message: `The report ${body.name} changed. ${r.waits}`, undoAction: async () => {
          const back = await apiFetch(path, { method: "PUT", body: JSON.stringify({ name: was.name, shared: was.shared, definition: was.def, question: S.sentenceText(cat, was.def, names).slice(0, 298) + "." }) });
          setBase(JSON.stringify(was)); onSaved && onSaved(savedId); return back;
        } }, "report");
      }
      else id = (await apiFetch("/saved-reports", { method: "POST", body: JSON.stringify({ ...body, schedule: weekly ? "weekly" : null }) })).id;
      // A new report moves to its own address: the guard lets go first, so its own Save never asks
      // "Leave without saving?". An edit in place stays guarded; its new baseline makes it clean.
      if (id !== savedId) release && release();
      setBase(JSON.stringify({ def, name, shared, weekly }));
      onSaved && onSaved(id);
    } catch (e) { setMsg(errorMessage(e, "That report could not be saved.")); }
    setSaving(false);
  }

  const back = <button type="button" className="r9-back" data-testid="r7-back" onClick={onBack}>‹ {backLabel}</button>;
  if (!cat || !def) return <div data-testid="rb-builder" style={{ minWidth: 0 }}><style>{CSS}</style>{back}
    <Card style={{ padding: 24, color: T.ink3, fontSize: 15 }}>{msg ? <span role="alert" style={{ color: T.ink }}>{msg} <button type="button" className="r9-text" onClick={() => setAgain(n => n + 1)}>Try again</button></span> : reading ? "Reading what you wrote…" : "Loading…"}</Card></div>;

  const panel = <ReportPanel cat={cat} def={def} onChange={setDef} onEntity={pickEntity} onAddGroup={addGroup} choices={choices} tab={tab} onTab={setTab} />;
  const sorts = S.sortChoices(cat, def.entity), sortAt = def.sort ? `${def.sort.field}:${def.sort.dir === "asc" ? "asc" : "desc"}` : "";
  const cap = P.cap;

  return <div data-testid="rb-builder" data-r7-builder="" style={{ minWidth: 0 }}>
    <style>{CSS}</style>
    {back}
    {savedId && <h1 style={{ fontFamily: "var(--font-serif)", fontWeight: 400, fontSize: 28, margin: "0 0 12px", color: T.ink, overflowWrap: "anywhere" }}>{name || (meta && meta.name) || "Report"}</h1>}
    <WriteBox value={words} onChange={setWords} onShow={show} busy={reading} offers={offers} onOffer={takeOffer} placeholder="People who gave over $500 last year but not this year" />
    <div aria-live="polite">{note && <div data-testid="r9-note" style={{ fontSize: 15, color: T.ink, margin: "10px 2px 0", padding: "8px 12px", background: T.wash, boxShadow: `inset 3px 0 0 ${T.mark}`, borderRadius: 6, overflowWrap: "anywhere" }}>{note}</div>}</div>

    <div className="r9-page">
      {!narrow && <section className="r9-card r9-panel" aria-label="Filters and columns">{panel}</section>}
      {narrow && sheet && <PanelSheet title={tab === "columns" ? "Columns" : "Filters"} onClose={() => setSheet(false)} words={w ? `Show ${w.head}` : run.state === "counting" ? "Counting…" : "Show the report"}>{panel}</PanelSheet>}

      <div className="r9-main">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", minHeight: 42 }}>
          <div data-testid="r7-answer" data-state={run.state} data-count={w ? w.count : ""} aria-live="polite" aria-atomic="true" style={{ display: "flex", alignItems: "baseline", gap: 11, flexWrap: "wrap", minWidth: 0 }}>
            <span data-testid="r9-count" style={{ fontFamily: "var(--font-serif)", fontSize: 29, lineHeight: 1.2, color: run.state === "done" ? T.ink : T.ink3 }}>{w ? w.head : run.state === "counting" ? "Counting…" : unfinished ? "Not finished" : "No count"}</span>
            {w && w.tail && <span data-testid="r9-money" style={{ fontSize: 16, color: T.ink3 }}>{w.tail}</span>}
          </div>
          {P.rulesOf(def).length > 1 && <div className="r9-match" style={{ display: "flex", alignItems: "center", gap: 9, fontSize: 15, color: T.ink3 }}><span id="r9-match">Match</span>
            <div className="r9-seg" role="radiogroup" aria-labelledby="r9-match" style={{ borderRadius: 8 }}>
              {[["and", "All"], ["or", "Any"]].map(([op, label]) => <button key={op} type="button" role="radio" aria-checked={P.matchOf(def) === op ? "true" : "false"} data-testid={`r9-match-${op}`} title={op === "and" ? "Everyone who matches every filter" : "Everyone who matches at least one"} onClick={() => setDef(P.setMatch(def, op))} style={{ padding: narrow ? "11px 14px" : "4px 11px" }}>{label}</button>)}
            </div></div>}
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "10px 0 12px" }}>
          <button type="button" className="r9-openpanel" data-testid="r9-open-panel" onClick={() => setSheet(true)} style={btn(false)}>Filters{picks > 0 && <span className="r9-pill">{picks}</span>}</button>
          {tags.map(t => <span key={t.key} className="r9-tag" data-testid="r9-tag" data-tag={t.text}>
            {t.editor ? <button type="button" className="w" title="Open this filter" onClick={() => setEditing(copy(def.filter))}>{t.text}</button> : <span className="w">{t.text}</span>}
            <button type="button" className="x" aria-label={`Take off ${t.text}`} data-testid="r9-tag-x" onClick={() => setDef(P.dropTag(cat, def, t))}>✕</button>
          </span>)}
        </div>

        <div className="r9-controls" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
          {!def.groupBy && <label className="r9-field" style={{ maxWidth: "100%" }}><span style={{ color: T.ink3 }}>Sort</span>
            <select data-testid="r9-sort" value={sortAt} onChange={e => setDef(S.setSort(def, (sorts.find(c => c.key === e.target.value) || {}).sort || null))}>
              {!sorts.some(c => c.key === sortAt) && <option value={sortAt}>{cap(S.sortWords(cat, def))}</option>}
              {sorts.map(c => <option key={c.key || "none"} value={c.key}>{cap(c.words)}</option>)}
            </select></label>}
          <label className="r9-field" style={{ maxWidth: "100%" }}><span style={{ color: T.ink3, whiteSpace: "nowrap" }}>Group and total by</span>
            <select data-testid="r7-total-by" value={def.groupBy || ""} onChange={e => { const { groupBy, ...rest } = def; void groupBy; setDef(e.target.value ? { ...rest, groupBy: e.target.value, columns: [] } : { ...rest, columns: (def.columns && def.columns.length) ? def.columns : P.newReport(def.entity).columns }); }}>
              <option value="">Nothing</option>
              {E.fields.filter(f => ["text", "date"].includes(f.type)).map(f => <option key={f.key} value={f.key}>{P.labelsOf(E.fields)[f.key]}</option>)}
            </select></label>
        </div>

        <Card style={{ padding: "8px 8px 14px" }}>
          {unfinished && <div style={{ color: T.ink3, fontSize: 15, padding: "12px 10px" }}>One filter isn't finished. <button type="button" className="r9-text" onClick={() => setEditing(copy(def.filter))}>Finish it</button></div>}
          {run.state === "counting" && <div style={{ color: T.ink3, fontSize: 15, padding: "12px 10px" }}>Counting…</div>}
          {run.state === "error" && <div role="alert" data-testid="r9-failed" style={{ color: T.ink, fontSize: 15, padding: "12px 10px" }}>That didn't load. Your filters are still here. <button type="button" className="r9-text" onClick={run.retry}>Try again</button></div>}
          {out && (rows.length === 0
            ? <div data-testid="rb-result" style={{ color: T.ink, fontSize: 15, padding: "12px 10px", lineHeight: 1.5 }}>
                <div data-testid="r9-none">{picks ? (P.matchOf(def) === "or" ? "Nothing matches any of these." : def.entity === "people" ? "No one matches all of these." : "Nothing matches all of these.") : "Nothing here yet."}</div>
                {near && <div style={{ color: T.ink3 }}>Take off <b style={{ color: T.ink, fontWeight: 600 }}>{near.text}</b> and {S.answerWords(def.entity, { count: out.nearest.count, sums: [] }).head} {out.nearest.count === 1 ? "matches" : "match"}. <button type="button" className="r9-text" data-testid="r9-near" onClick={() => setDef(P.dropRules(def, near.idx))}>Take it off</button></div>}
              </div>
            : <div data-testid="rb-result">
                <ReportTable cols={cols} rows={shown} personOf={r => r._pid || null} onOpen={onOpen} foot={shown.length === rows.length && !out.capped} sticky whole />
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, margin: "12px 10px 0", fontSize: 14, color: T.ink3 }}>
                  <span data-testid="r7-shown">{out.grouped ? `${shown.length.toLocaleString("en-US")} of ${rows.length.toLocaleString("en-US")} groups` : shown.length === total ? `All ${total.toLocaleString("en-US")} shown` : `${shown.length.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}`}{def.groupBy ? "" : `, ${S.sortWords(cat, def)}`}{out.capped && showAll ? `. The first ${rows.length.toLocaleString("en-US")} show here; the file has them all.` : ""}</span>
                  {rows.length > FIRST_ROWS && <button type="button" className="r9-text" data-testid="r7-show-all" onClick={() => setShowAll(a => !a)} style={{ whiteSpace: "nowrap" }}>
                    {showAll ? "Show fewer" : `Show all ${(out.grouped ? rows.length : total).toLocaleString("en-US")}`}</button>}
                </div>
              </div>)}
        </Card>
        {out && rows.length > 0 && <div className="r9-actions" style={{ marginTop: 16 }}><ReportActions spec={{ kind: "builder", def, label: name.trim() || "Unnamed report" }} /></div>}
      </div>

      <section className="r9-card r9-keep" aria-label="Keep this report" style={{ padding: "18px 18px" }}>
        <h2 style={{ fontFamily: "var(--font-serif)", fontWeight: 400, fontSize: 21, margin: "0 0 12px", color: T.ink }}>Keep this report</h2>
        <label htmlFor="r7-name" style={{ display: "block", fontSize: 14.5, fontWeight: 600, color: T.ink, marginBottom: 6 }}>Name</label>
        <input id="r7-name" data-testid="rb-name" value={name} onChange={e => setName(e.target.value)} placeholder="Name this report"
          style={{ width: "100%", boxSizing: "border-box", padding: "9px 13px", minHeight: narrow ? 44 : 40, border: `1px solid ${T.bg3}`, borderRadius: 10, fontSize: narrow ? 16 : 15, background: T.white, color: T.ink, marginBottom: 12, fontFamily: "var(--font-sans)" }} />
        {savedId && owner
          ? <div style={{ padding: "12px 0", borderTop: `1px solid ${T.hair}` }}>
              <div style={{ fontSize: 15, fontWeight: 600, color: T.ink, marginBottom: 6 }}>Email it</div>
              <ScheduleButton target={`report:${savedId}`} label="Choose who gets it, and when" style={{ ...btn(false), width: "100%" }} onClosed={onListChanged} />
            </div>
          : <Toggle on={weekly} onChange={setWeekly} testid="r7-weekly" label="Email it every Monday" sub={weekly ? "To you, at 7 AM. After saving, you can send it to others too." : "To you, at 7 AM"} />}
        <Toggle on={shared} onChange={setShared} testid="r7-share" label="Share with the team" sub="Everyone here can open it" />
        {msg && <div role="alert" style={{ fontSize: 14, color: T.terraText, margin: "8px 0" }}>{msg}</div>}
        <button type="button" data-testid="rb-save" onClick={save} disabled={!name.trim() || saving || unfinished}
          title={!name.trim() ? "Give it a name to save it" : unfinished ? "Finish every filter to save it" : undefined}
          style={{ ...btn(true), width: "100%", marginTop: 8, opacity: name.trim() && !saving && !unfinished ? 1 : 0.5 }}>
          {saving ? "Saving…" : savedId && !owner ? "Save a copy" : "Save"}
        </button>
        {!name.trim() && <div style={{ fontSize: 13.5, color: T.ink3, marginTop: 6 }}>Give it a name to save it.</div>}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
          {savedId && !dirty
            ? <ReportFiles id={savedId} name={name} fileQs="" btnStyle={{ ...btn(false), flex: 1 }} />
            : <button type="button" disabled title="Save the report first, then download it" style={{ ...btn(false), flex: 1, opacity: 0.5, cursor: "default" }}>Download</button>}
          <button type="button" data-testid="r7-print" onClick={() => window.print()} style={{ ...btn(false), flex: 1 }}>Print</button>
        </div>
        {savedId && dirty && <div style={{ fontSize: 13.5, color: T.ink3, marginTop: 6 }}>Save your changes to download this version.</div>}
        {savedId && owner && <button type="button" data-testid="rb-view-delete" onClick={async () => {
          try {
            const r = await askAndRemove("saved_report", savedId, `/saved-reports/${encodeURIComponent(savedId)}`, askConfirm);
            if (!r) return;
            release && release();
            offerRemovalUndo(r, "report", () => onListChanged && onListChanged(savedId));
            onListChanged && onListChanged(null);
          } catch (e) { setMsg(errorMessage(e, "The report was not deleted.")); }
        }} style={{ all: "unset", cursor: "pointer", display: "block", marginTop: 14, fontSize: 14, color: T.ink3, textDecoration: "underline", textDecorationColor: alpha(T.ink3, "66") }}>Delete this report</button>}
      </section>
    </div>
    {editing && <RuleEditor cat={cat} def={def} start={editing} lists={giving} onClose={() => setEditing(null)} onDone={d => { setDef(d); setEditing(null); }} />}
  </div>;
}
