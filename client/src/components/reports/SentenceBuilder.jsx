// client/src/components/reports/SentenceBuilder.jsx · REPORTS-7 item 2. THE BUILDER, AS A SENTENCE.
//
// Top to bottom: ‹ Reports, the title, the sentence with + Add a rule and its answer, then Columns and Total
// by, then the live table ("7 of 61" and Show all) with "Do something with these" under it (ReportActions).
// On the right (below the table on a phone), Keep this report: name, email it, share, Save, Download, Print.
// A saved report opens here with its sentence filled in. The definition is held as it was saved
// (lib/reportSentence.js fromSaved/toSaved), so a rule the sentence cannot say is kept, shown as "and N more
// rules", and edited in the rule editor that has always edited the whole definition.
import { useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "../../api";
import { T, Card, alpha } from "../shared";
import { errorMessage } from "../../lib/domainError";
import { useDirtyGuard } from "../../lib/dirtyGuard";
import { useLiveRev } from "../../lib/liveRead";
import * as S from "../../lib/reportSentence";
import { SentenceLine, AnswerText, useSentenceAnswer } from "./ReportSentence";
import { ReportTable, GroupEditor } from "../ReportBuilder";
import { ReportActions } from "./ReportActions";
import { ScheduleButton } from "./ScheduleDialog";
import { ReportFiles } from "./ReportFiles";
import { askAndRemove, offerRemovalUndo } from "../../lib/removeThrough";
import { askConfirm } from "../ConfirmDialog";

const FIRST_ROWS = 10;
const CSS = `
  .r7-build-grid{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:20px;align-items:start;}
  .r7-sentence-box{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:24px;align-items:center;}
  .r7-entity-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;}
  .r7-ctl{all:unset;box-sizing:border-box;cursor:pointer;display:inline-flex;gap:8px;align-items:center;background:${T.white};border:1px solid ${T.bg3};border-radius:10px;padding:9px 14px;font-size:14px;color:${T.ink};}
  @media (max-width:980px){ .r7-build-grid{grid-template-columns:minmax(0,1fr);} .r7-entity-grid{grid-template-columns:repeat(2,minmax(0,1fr));} }
  @media (max-width:600px){ .r7-sentence-box{grid-template-columns:minmax(0,1fr);gap:12px;} .r7-entity-grid{grid-template-columns:minmax(0,1fr);} }
  @media print{ .r7-keep,.r7-controls,.r7-back{display:none !important;} }
`;
const btn = primary => ({ background: primary ? T.greenDk : T.white, color: primary ? T.onFill : T.ink, border: primary ? "none" : `1px solid ${T.bg3}`,
  borderRadius: 10, padding: "10px 14px", fontSize: 14, fontWeight: primary ? 700 : 500, cursor: "pointer" });

function Toggle({ on, onChange, label, sub, testid }) {
  return <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "12px 0", borderTop: `1px solid ${T.hair}`, cursor: "pointer" }}>
    <span><span style={{ display: "block", fontSize: 14, fontWeight: 600, color: T.ink }}>{label}</span>{sub && <span style={{ display: "block", fontSize: 12.5, color: T.ink3 }}>{sub}</span>}</span>
    <input type="checkbox" role="switch" data-testid={testid} checked={on} onChange={e => onChange(e.target.checked)} style={{ width: 18, height: 18, accentColor: T.greenLine }} />
  </label>;
}

// startDef: the sentence to start from (the box's, a chip's); blank: ask what it is about first;
// savedId/meta: a saved report. onSaved(id) lands on the saved report.
export function SentenceBuilder({ startDef = null, blank = false, savedId = null, meta = null, onBack, onSaved, onOpen, onListChanged, backLabel = "Reports" }) {
  const [cat, setCat] = useState(null);
  const [st, setSt] = useState(null);           // { def } — the definition itself (S.fromSaved)
  const [base, setBase] = useState(null);       // what "unsaved" is measured from
  const [name, setName] = useState("");
  const [shared, setShared] = useState(false);
  const [weekly, setWeekly] = useState(false);
  const [owner, setOwner] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [colsOpen, setColsOpen] = useState(false);
  const [msg, setMsg] = useState("");
  const [saving, setSaving] = useState(false);

  // A saved report changed elsewhere (renamed, shared, edited in another tab) reads again, unless this one has
  // unsaved changes: those are never written over.
  const rev = useLiveRev("reports.builder", ["report"]);
  const dirtyNow = useRef(false);
  useEffect(() => {
    if (dirtyNow.current) return undefined;
    let live = true;
    const catP = apiFetch("/report-builder/catalogue");
    const repP = savedId ? apiFetch(`/saved-reports/${encodeURIComponent(savedId)}/run`) : Promise.resolve(null);
    Promise.all([catP, repP]).then(([c, rep]) => {
      if (!live) return;
      setCat(c);
      const def = rep ? rep.report.definition : blank ? null : (startDef || c.start);
      const n = rep ? rep.report.name : "", sh = meta ? !!meta.shared : false;
      setSt(def ? S.fromSaved(def) : null);
      setName(n); setShared(sh); setOwner(!savedId || !meta || !!meta.mine);
      setBase(JSON.stringify({ def, name: n, shared: sh, weekly: false }));
    }).catch(e => { if (live) setMsg(errorMessage(e, savedId ? "That report could not open." : "The builder could not load.")); });
    return () => { live = false; };
  }, [savedId, rev]);   // eslint-disable-line react-hooks/exhaustive-deps

  const def = st ? S.toSaved(st) : null;
  const setDef = d => { setSt({ def: d }); setShowAll(false); };
  const dirty = base != null && JSON.stringify({ def, name, shared, weekly }) !== base;
  dirtyNow.current = dirty;
  const release = useDirtyGuard(dirty);
  const run = useSentenceAnswer(def, { cat, rows: true });
  const out = run.state === "done" ? run.out : null;
  const E = cat && def ? S.entityOf(cat, def.entity) : null;

  const cols = useMemo(() => out ? out.columns.map((c, i) => ({ key: c.key, label: c.label, type: out.grouped && c.key === "count" ? "count" : (c.display || c.type), person: i === 0 })) : [], [out]);
  const rows = out ? out.rows : [];
  const shown = showAll ? rows : rows.slice(0, FIRST_ROWS);
  const total = out ? out.totals.count : 0;

  async function save() {
    setMsg(""); setSaving(true);
    const body = { name: name.trim(), shared, definition: def, question: S.sentenceText(cat, def, {}) + "." };
    try {
      let id = savedId;
      if (savedId && owner) await apiFetch(`/saved-reports/${encodeURIComponent(savedId)}`, { method: "PUT", body: JSON.stringify(body) });
      else id = (await apiFetch("/saved-reports", { method: "POST", body: JSON.stringify({ ...body, schedule: weekly ? "weekly" : null }) })).id;
      // A new report moves to its own address: the guard lets go first, so its own Save never asks
      // "Leave without saving?". An edit in place stays guarded; its new baseline makes it clean.
      if (id !== savedId) release && release();
      setBase(JSON.stringify({ def, name, shared, weekly }));
      onSaved && onSaved(id);
    } catch (e) { setMsg(errorMessage(e, "That report could not be saved.")); }
    setSaving(false);
  }

  if (msg && !cat) return <div role="alert" style={{ color: T.terraText, fontSize: 14 }}>{msg}</div>;
  const title = savedId ? (name || (meta && meta.name) || "Report") : "Build a report";

  return <div data-testid="rb-builder" data-r7-builder="" style={{ minWidth: 0 }}>
    <style>{CSS}</style>
    <button type="button" className="r7-back" data-testid="r7-back" onClick={onBack} style={{ all: "unset", cursor: "pointer", fontSize: 14, color: T.ink, marginBottom: 6 }}>‹ {backLabel}</button>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
      <h1 style={{ fontFamily: "var(--font-serif)", fontWeight: 400, fontSize: 30, margin: 0, color: T.ink }}>{title}</h1>
      <span style={{ fontSize: 13, color: T.ink3 }}>Changes show as you make them</span>
    </div>

    {!cat && <Card style={{ padding: 24, color: T.ink3 }}>Loading…</Card>}

    {/* Blank: what is this report about? The seven kinds the engine reports on. */}
    {cat && !def && <>
      <div style={{ background: T.inkFill, borderRadius: 16, padding: "24px 30px", fontFamily: "var(--font-serif)", fontSize: 28, color: T.inkInverse }}>
        Show me <span style={{ color: T.gold500, borderBottom: `2px solid ${T.gold500}` }}>…</span>
      </div>
      <h2 style={{ fontFamily: "var(--font-serif)", fontWeight: 400, fontSize: 21, color: T.ink, margin: "24px 0 12px" }}>What is this report about?</h2>
      <div className="r7-entity-grid" data-testid="r7-entities">
        {cat.entities.map(e => <button key={e.key} type="button" data-entity={e.key} onClick={() => setDef(S.newDefinition(cat, e.key))}
          style={{ all: "unset", boxSizing: "border-box", cursor: "pointer", background: T.white, border: `1px solid ${T.bg3}`, borderRadius: 12, padding: "16px 20px" }}>
          <span style={{ display: "block", fontSize: 16, fontWeight: 600, color: T.ink }}>{S.entityTitle(e.key)}</span>
          <span style={{ display: "block", fontSize: 13.5, color: T.ink3, marginTop: 2 }}>{S.ENTITY_LINES[e.key] || e.label}</span>
        </button>)}
      </div>
    </>}

    {cat && def && <>
      <div style={{ background: T.inkFill, borderRadius: 16, padding: "22px 30px" }}>
        <div className="r7-sentence-box">
          <SentenceLine cat={cat} def={def} onChange={setDef} addRule onMore={() => setMoreOpen(o => !o)} size={28} />
          <AnswerText entity={def.entity} answer={run} align="right" />
        </div>
        {moreOpen && <div data-testid="r7-rule-editor" style={{ background: T.white, borderRadius: 12, padding: 16, marginTop: 14 }}>
          <div style={{ fontSize: 13, color: T.ink3, marginBottom: 8 }}>Every rule in this report. The sentence above shows the ones it can say in words.</div>
          <GroupEditor group={def.filter || { op: "and", rules: [] }} fields={E ? E.fields : []} ops={cat.ops} periods={cat.periods}
            onChange={g => setDef(g.rules.length ? { ...def, filter: g } : S.removeRule({ ...def, filter: { op: "and", rules: [] } }, 0))} />
        </div>}
      </div>

      <div className="r7-controls" style={{ display: "flex", gap: 10, flexWrap: "wrap", margin: "16px 0" }}>
        {!def.groupBy && <span style={{ position: "relative" }}>
          <button type="button" className="r7-ctl" data-testid="r7-columns" aria-expanded={colsOpen ? "true" : "false"} onClick={() => setColsOpen(o => !o)}>
            <span style={{ color: T.ink3 }}>Columns</span> {(def.columns || []).length} <span aria-hidden="true">▾</span>
          </button>
          {colsOpen && <div role="dialog" aria-label="Columns" style={{ position: "absolute", zIndex: 30, top: "calc(100% + 6px)", left: 0, width: 260, maxHeight: 360, overflow: "auto", background: T.white, border: `1px solid ${T.bg3}`, borderRadius: 12, boxShadow: T.shadowLg, padding: 10 }}>
            {(E ? E.fields : []).filter(f => !f.groupOnly && f.type !== "when").map(f => <label key={f.key} style={{ display: "flex", gap: 8, padding: "6px 4px", fontSize: 14, color: T.ink, cursor: "pointer" }}>
              <input type="checkbox" checked={(def.columns || []).includes(f.key)} style={{ accentColor: T.greenLine }}
                onChange={() => setDef({ ...def, columns: (def.columns || []).includes(f.key) ? def.columns.filter(c => c !== f.key) : [...(def.columns || []), f.key] })} />{f.label}
            </label>)}
            <button type="button" onClick={() => setColsOpen(false)} style={{ ...btn(false), width: "100%", marginTop: 6 }}>Done</button>
          </div>}
        </span>}
        <label className="r7-ctl" style={{ cursor: "default" }}>
          <span style={{ color: T.ink3 }}>Total by</span>
          <select data-testid="r7-total-by" value={def.groupBy || ""} style={{ border: "none", background: "transparent", color: T.ink, fontSize: 14, fontFamily: "var(--font-sans)" }}
            onChange={e => { const { groupBy, ...rest } = def; void groupBy; setDef(e.target.value ? { ...rest, groupBy: e.target.value, columns: [] } : { ...rest, columns: (def.columns && def.columns.length) ? def.columns : S.newDefinition(cat, def.entity).columns }); }}>
            <option value="">Nothing</option>
            {(E ? E.fields : []).filter(f => ["text", "date"].includes(f.type)).map(f => <option key={f.key} value={f.key}>{f.label}</option>)}
          </select>
        </label>
      </div>

      <div className="r7-build-grid">
        <div style={{ minWidth: 0 }}>
          <Card style={{ padding: "16px 20px" }}>
            {run.state === "unfinished" && <div style={{ color: T.ink3, fontSize: 14, padding: "12px 0" }}>Choose the word that's still open in the sentence, and the rows show here.</div>}
            {run.state === "counting" && <div style={{ color: T.ink3, fontSize: 14, padding: "12px 0" }}>Counting…</div>}
            {run.state === "error" && <div role="alert" style={{ color: T.ink, fontSize: 14, padding: "12px 0" }}>That didn't load. <button type="button" onClick={run.retry} style={{ all: "unset", cursor: "pointer", color: T.greenText, fontWeight: 700 }}>Try again</button></div>}
            {out && (rows.length === 0
              ? <div data-testid="rb-result" style={{ color: T.ink3, fontSize: 14, padding: "12px 0" }}>Nothing matches this sentence yet.</div>
              : <div data-testid="rb-result">
                  <ReportTable cols={cols} rows={shown} personOf={r => r._pid || null} onOpen={onOpen} foot={shown.length === rows.length && !out.capped} />
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 12, marginTop: 10, fontSize: 13, color: T.ink3 }}>
                    <span data-testid="r7-shown">{shown.length.toLocaleString("en-US")} of {total.toLocaleString("en-US")}{def.groupBy ? "" : `, ${S.sortWords(cat, def)}`}{out.capped && showAll ? `. The first ${rows.length.toLocaleString("en-US")} show here; the file has them all.` : ""}</span>
                    {rows.length > FIRST_ROWS && <button type="button" data-testid="r7-show-all" onClick={() => setShowAll(a => !a)} style={{ all: "unset", cursor: "pointer", color: T.brassText, fontWeight: 700 }}>
                      {showAll ? "Show fewer" : `Show all ${total.toLocaleString("en-US")}`}</button>}
                  </div>
                </div>)}
          </Card>
          {out && rows.length > 0 && <div style={{ marginTop: 16 }}><ReportActions spec={{ kind: "builder", def, label: name.trim() || "This report" }} /></div>}
        </div>

        <Card className="r7-keep" style={{ padding: "18px 20px" }}>
          <h2 style={{ fontFamily: "var(--font-serif)", fontWeight: 400, fontSize: 21, margin: "0 0 12px", color: T.ink }}>Keep this report</h2>
          <label htmlFor="r7-name" style={{ display: "block", fontSize: 13, fontWeight: 600, color: T.ink, marginBottom: 6 }}>Name</label>
          <input id="r7-name" data-testid="rb-name" value={name} onChange={e => setName(e.target.value)} placeholder="Name this report"
            style={{ width: "100%", boxSizing: "border-box", padding: "10px 12px", border: `1px solid ${T.bg3}`, borderRadius: 10, fontSize: 14, background: T.white, color: T.ink, marginBottom: 12 }} />
          {savedId && owner
            ? <div style={{ padding: "12px 0", borderTop: `1px solid ${T.hair}` }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: T.ink, marginBottom: 6 }}>Email it</div>
                <ScheduleButton target={`report:${savedId}`} label="Choose who gets it, and when" style={{ ...btn(false), width: "100%" }} onClosed={onListChanged} />
              </div>
            : <Toggle on={weekly} onChange={setWeekly} testid="r7-weekly" label="Email it every Monday" sub="To you, at 7 AM. After saving, you can send it to others too." />}
          <Toggle on={shared} onChange={setShared} testid="r7-share" label="Share with the team" sub="Everyone here can open it" />
          {msg && <div role="alert" style={{ fontSize: 13, color: T.terraText, margin: "8px 0" }}>{msg}</div>}
          <button type="button" data-testid="rb-save" onClick={save} disabled={!name.trim() || saving || run.state === "unfinished"}
            title={!name.trim() ? "Give it a name to save it" : run.state === "unfinished" ? "Finish the sentence to save it" : undefined}
            style={{ ...btn(true), width: "100%", marginTop: 8, opacity: name.trim() && !saving && run.state !== "unfinished" ? 1 : 0.5 }}>
            {saving ? "Saving…" : savedId && !owner ? "Save a copy" : "Save"}
          </button>
          {!name.trim() && <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 6 }}>Give it a name to save it.</div>}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
            {savedId && !dirty
              ? <ReportFiles id={savedId} name={name} fileQs="" btnStyle={{ ...btn(false), flex: 1 }} />
              : <button type="button" disabled title="Save the report first, then download it" style={{ ...btn(false), flex: 1, opacity: 0.5, cursor: "default" }}>Download</button>}
            <button type="button" data-testid="r7-print" onClick={() => window.print()} style={{ ...btn(false), flex: 1 }}>Print</button>
          </div>
          {savedId && dirty && <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 6 }}>Save your changes to download this version.</div>}
          {savedId && owner && <button type="button" data-testid="rb-view-delete" onClick={async () => {
            try {
              const r = await askAndRemove("saved_report", savedId, `/saved-reports/${encodeURIComponent(savedId)}`, askConfirm);
              if (!r) return;
              release && release();
              offerRemovalUndo(r, "report", () => onListChanged && onListChanged(savedId));
              onListChanged && onListChanged(null);
            } catch (e) { setMsg(errorMessage(e, "The report was not deleted.")); }
          }} style={{ all: "unset", cursor: "pointer", display: "block", marginTop: 14, fontSize: 13, color: T.ink3, textDecoration: "underline", textDecorationColor: alpha(T.ink3, "66") }}>Delete this report</button>}
        </Card>
      </div>
    </>}
  </div>;
}
