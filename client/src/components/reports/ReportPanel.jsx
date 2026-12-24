// client/src/components/reports/ReportPanel.jsx · REPORTS-9 items 2 to 4. THE FILTERS AND THE COLUMNS, ALL IN VIEW.
//
// One card with two tabs. Every box here is a rule in the one saved definition: shared/reportPanel.js says which
// group a filter sits in, what control fits it, and how a check reads and writes the definition; this file draws it.
// The number beside a choice is how many match that choice by itself (GET /report-builder/choices): read when its
// group is first opened, one read per group, kept until a person or a gift changes, and never shown before it is
// known. The table waits for none of it.
import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "../../api";
import { useLiveRev } from "../../lib/liveRead";
import { T } from "../shared";
import * as P from "../../../../shared/reportPanel.js";
import * as S from "../../lib/reportSentence";
import AmountInput, { typedCents } from "../inputs/AmountInput";
import DateInput from "../inputs/LazyDateInput";
import { Glass } from "./ReportSentence";

const TOP = 6;   // choices shown before "Show all"
const n0 = n => Number(n).toLocaleString("en-US");
export const PANEL_CSS = `
  .r9-seg{display:flex;border:1px solid ${T.bg3};border-radius:10px;overflow:hidden;}
  .r9-seg button{all:unset;box-sizing:border-box;flex:1;cursor:pointer;text-align:center;font-size:15px;padding:7px 10px;color:${T.ink};background:${T.white};}
  .r9-seg button[aria-selected="true"],.r9-seg button[aria-checked="true"]{background:${T.inkFill};color:${T.inkInverse};font-weight:600;}
  .r9-seg button:focus-visible{outline:2px solid ${T.mark};outline-offset:-3px;}
  .r9-field{box-sizing:border-box;display:flex;align-items:center;gap:9px;border:1px solid ${T.bg3};border-radius:10px;padding:0 11px;min-height:36px;background:${T.white};color:${T.ink};font-size:15px;}
  .r9-field:focus-within{border-color:${T.mark};box-shadow:0 0 0 1px ${T.mark};}
  .r9-field select,.r9-field input{flex:1;min-width:0;border:none;outline:none;background:transparent;color:${T.ink};font-family:var(--font-sans);font-size:15px;padding:7px 0;}
  .r9-field select option{background:${T.white};color:${T.ink};}
  .r9-field input::placeholder,.r9-in::placeholder{font-style:normal;}
  .r9-field input::placeholder,.r9-in::placeholder{color:${T.ink3};opacity:1;}
  .r9-field input:focus,.r9-field select:focus{box-shadow:none !important;outline:none !important;}
  .r9-in[data-date-input]{padding:6px 7px;font-size:13px;}
  .r9-in{box-sizing:border-box;width:100%;min-width:0;border:1px solid ${T.bg3};border-radius:8px;padding:6px 10px;min-height:32px;background:${T.white};color:${T.ink};font-family:var(--font-sans);font-size:14px;}
  .r9-group{border-top:1px solid ${T.hair};}
  .r9-head{all:unset;box-sizing:border-box;cursor:pointer;display:flex;align-items:center;gap:8px;width:100%;padding:11px 16px;font-size:16px;font-weight:600;color:${T.ink};}
  .r9-head:focus-visible{outline:2px solid ${T.mark};outline-offset:-3px;}
  .r9-head>span:first-child{white-space:nowrap;}
  .r9-hint{margin-left:auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13.5px;font-weight:400;color:${T.ink3};text-align:right;}
  .r9-pill{background:${T.inkFill};color:${T.inkInverse};border-radius:99px;font-size:13px;font-weight:600;line-height:18px;min-width:12px;text-align:center;padding:0 7px;}
  .r9-sub{font-size:13.5px;font-weight:600;color:${T.brassText};margin:12px 0 6px;display:flex;align-items:center;justify-content:space-between;gap:8px;white-space:nowrap;} .r9-sub>span{overflow:hidden;text-overflow:ellipsis;}
  .r9-sub select{field-sizing:content;border:none;background:transparent;color:${T.ink3};font-family:var(--font-sans);font-size:13px;max-width:140px;}
  .r9-row{display:flex;align-items:center;gap:10px;min-height:29px;font-size:15px;color:${T.ink};cursor:pointer;}
  .r9-row input{width:18px;height:18px;margin:0;flex-shrink:0;accent-color:${T.greenLine};cursor:pointer;}
  .r9-row input:focus-visible{outline:2px solid ${T.mark};outline-offset:2px;}
  .r9-row .t{flex:1;min-width:0;overflow-wrap:anywhere;line-height:1.3;}
  .r9-row .n{color:${T.ink3};font-size:13.5px;font-variant-numeric:tabular-nums;}
  .r9-link{all:unset;cursor:pointer;color:${T.brassText};font-weight:600;font-size:14px;}
  .r9-link:focus-visible{outline:2px solid ${T.mark};outline-offset:2px;border-radius:2px;}
  .r9-win{all:unset;cursor:pointer;font-size:13px;color:${T.ink};border:1px solid ${T.bg3};border-radius:99px;padding:3px 9px;}
  .r9-win[aria-pressed="true"]{background:${T.inkFill};color:${T.inkInverse};border-color:${T.inkFill};}
  .r9-win:focus-visible,.r9-grip:focus-visible{outline:2px solid ${T.mark};outline-offset:2px;}
  .r9-grip{all:unset;box-sizing:border-box;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;color:${T.ink3};padding:4px 6px 4px 2px;display:inline-flex;border-radius:4px;}
  .r9-col[data-lifted]{background:${T.wash};box-shadow:inset 3px 0 0 ${T.mark};}
  .r9-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;}
  .r9-list{max-height:280px;overflow-y:auto;}
  @media (max-width:980px){ .r9-row,.r9-field{min-height:44px;} .r9-in{min-height:44px;font-size:16px;} .r9-field input,.r9-field select{font-size:16px;} .r9-head{min-height:50px;} .r9-win,.r9-grip,.r9-link{min-height:44px;min-width:36px;display:inline-flex;align-items:center;justify-content:center;} .r9-seg button{padding:12px 10px;} .r9-sub select{min-height:44px;font-size:16px;} }
`;
const Chev = ({ open }) => <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true" style={{ flexShrink: 0, transform: open ? "rotate(180deg)" : undefined }}><path d="M2.5 5L7 9.5 11.5 5" /></svg>;

// ── THE NUMBERS BESIDE THE CHOICES ──────────────────────────────────────────────────────────────────
// { of(group) → { state, lists, checks, more } | undefined, open(group), retry(group) }. One read per group.
export function useChoices(entity) {
  const [got, setGot] = useState({});
  const wanted = useRef(new Set());
  const rev = useLiveRev("reports.choices", ["person", "gift", "fund"]);
  const read = useCallback(group => {
    const at = `${entity}|${group}`;
    setGot(g => ({ ...g, [at]: { ...(g[at] || {}), state: "reading" } }));
    apiFetch(`/report-builder/choices?entity=${encodeURIComponent(entity)}&group=${encodeURIComponent(group)}`)
      .then(c => setGot(g => ({ ...g, [at]: { state: "done", ...c } })))
      .catch(() => setGot(g => ({ ...g, [at]: { ...(g[at] || {}), state: "error" } })));
  }, [entity]);
  const open = useCallback(group => { const at = `${entity}|${group}`; if (wanted.current.has(at)) return; wanted.current.add(at); read(group); }, [entity, read]);
  // A person or a gift changed: the open groups of this kind are read again, and the rest when next opened.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const mine = [...wanted.current].filter(k => k.startsWith(entity + "|"));
    wanted.current = new Set(mine);
    mine.forEach(k => read(k.slice(entity.length + 1)));
  }, [rev]);   // eslint-disable-line react-hooks/exhaustive-deps
  return { of: group => got[`${entity}|${group}`], open, retry: read };
}

// ── CONTROLS ────────────────────────────────────────────────────────────────────────────────────────
function Check({ on, onChange, label, n, testid = "r9-check", id, blocked }) {
  return <label className="r9-row">
    <input type="checkbox" data-testid={testid} data-check={id} checked={on} onChange={() => { if (!on && blocked) blocked(); else onChange(); }} />
    <span className="t">{label}</span>{typeof n === "number" && <span className="n" data-n={n}>{n0(n)}</span>}
  </label>;
}

function ListChoices({ f, def, entity, items, state, more, period, onPick, blocked, label }) {
  const [all, setAll] = useState(false), [find, setFind] = useState("");
  const picked = P.listValues(def, entity, f);
  const nOf = it => (state !== "done" ? undefined : it && it.n && typeof it.n === "object" ? it.n[period] : it ? it.n : undefined);
  const known = items || [];
  // What is on the report shows first when the list does not hold it (a city no one lives in now).
  const extra = picked.filter(v => !known.some(i => String(i.value).toLowerCase() === String(v).toLowerCase())).map(v => ({ value: v, label: f.takes === "fund" ? "A fund that is gone" : undefined, n: undefined }));
  const every = [...(items ? extra : picked.map(v => ({ value: v }))), ...known];
  const words = i => i.label || P.choiceWords(f, i.value);
  const t = find.trim().toLowerCase();
  let shown = t ? every.filter(i => words(i).toLowerCase().includes(t)) : every;
  if (!all && !t) shown = [...shown.slice(0, TOP), ...shown.slice(TOP).filter(i => P.isChecked(def, entity, f, i.value))];
  const typed = more && t && !every.some(i => words(i).toLowerCase() === t) ? find.trim() : null;
  if (items && !every.length) return <div style={{ fontSize: 14, color: T.ink3, padding: "4px 0" }}>None yet.</div>;
  return <div role="group" aria-label={label}>
    {all && every.length > TOP && <input type="search" data-no-guard="" className="r9-in" aria-label={`Find in ${label}`} placeholder="Find a choice" value={find} onChange={e => setFind(e.target.value)} style={{ marginBottom: 4 }} />}
    <div className={all ? "r9-list" : undefined}>
      {shown.map(i => <Check key={String(i.value)} id={`${f.key}=${i.value}`} on={P.isChecked(def, entity, f, i.value)} label={words(i)} n={nOf(i)} blocked={picked.length ? null : blocked} onChange={() => onPick(i.value)} />)}
      {typed && <Check id={`${f.key}=${typed}`} on={false} label={`Use "${typed}"`} blocked={picked.length ? null : blocked} onChange={() => { onPick(typed); setFind(""); }} />}
      {t && !shown.length && !typed && <div style={{ fontSize: 14, color: T.ink3, padding: "4px 0" }}>No choice has that in it.</div>}
    </div>
    {all && more && !t && <div style={{ fontSize: 13, color: T.ink3, padding: "4px 0" }}>The 500 most common are here. Type any other to use it.</div>}
    {every.length > TOP && <button type="button" className="r9-link" onClick={() => { setAll(a => !a); setFind(""); }} style={{ padding: "4px 0" }}>{all ? "Show fewer" : `Show all ${n0(known.length)}${more ? "+" : ""}`}</button>}
  </div>;
}

function FromTo({ f, def, entity, money, label, onSet }) {
  const [low, high] = P.rangeOf(def, entity, f);
  // What she has typed that is not an amount yet ("$") is hers to finish; only an amount, or nothing, reaches the report.
  const set = (i, v) => { const c = String(v).trim() === "" ? "" : typedCents(v); if (c === null || c < 0) return; const n = c === "" ? "" : c / 100; onSet(i === 0 ? n : low, i === 1 ? n : high); };
  const shown = v => (v === "" || !money ? v : `$${v}`);
  const wrong = low !== "" && high !== "" && Number(low) > Number(high);
  const box = i => <AmountInput className="r9-in" aria-label={`${label}, ${i ? "to" : "from"}`} data-testid={`r9-${f.key}-${i ? "to" : "from"}`} placeholder={i ? "Any" : money ? "$0" : "0"} value={shown(i ? high : low)} onChange={e => set(i, e.target.value)} />;
  return <><div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto minmax(0,1fr)", gap: 8, alignItems: "center", fontSize: 14, color: T.ink3 }}><div>{box(0)}</div>to<div>{box(1)}</div></div>
    {wrong && <div role="alert" style={{ fontSize: 13, color: T.ink, marginTop: 4 }}>The first amount is higher than the second, so no one matches.</div>}</>;
}
function Dates({ f, def, entity, label, onSet, onWindow }) {
  const win = P.dateWindow(def, entity, f), [from, to] = win ? ["", ""] : P.rangeOf(def, entity, f);
  return <>
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 7 }}>
      {P.DATE_WINDOWS.map(w => <button key={w.key} type="button" className="r9-win" aria-pressed={win === w.key ? "true" : "false"} aria-label={`${label}: ${w.label}`} onClick={() => onWindow(win === w.key ? null : w.key)}>{w.label}</button>)}
    </div>
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto minmax(0,1fr)", gap: 8, alignItems: "start", fontSize: 14, color: T.ink3 }}>
      <DateInput className="r9-in" aria-label={`${label}, from`} data-testid={`r9-${f.key}-from`} value={from} onChange={e => onSet(e.target.value, to)} />
      <span style={{ paddingTop: 7 }}>to</span>
      <DateInput className="r9-in" aria-label={`${label}, to`} data-testid={`r9-${f.key}-to`} value={to} onChange={e => onSet(from, e.target.value)} />
    </div>
  </>;
}

// One group's filters. `change(next)` refuses past 40 rules; `blocked` says so for a box that would add one.
function GroupBody({ group, cat, def, choices, labels, change, blocked }) {
  const entity = def.entity, got = choices.of(group.key) || {}, done = got.state === "done";
  const [wins, setWins] = useState({});
  const checks = group.fields.filter(f => P.controlOf(entity, f) === "check"), rest = group.fields.filter(f => !["check", "tag"].includes(P.controlOf(entity, f)));
  const many = rest.length + (checks.length ? 1 : 0) > 1;
  return <div style={{ padding: "0 16px 14px" }}>
    {got.state === "error" && <div role="alert" style={{ fontSize: 13.5, color: T.ink, paddingBottom: 6 }}>The numbers here didn't load. <button type="button" className="r9-link" onClick={() => choices.retry(group.key)}>Try again</button></div>}
    {P.inOrder(checks.flatMap(f => P.checksOf(f))).map(c => <Check key={c.field + c.cmp} id={`${c.field}:${c.cmp}`} on={P.hasCheck(def, c)} label={c.label} n={done ? got.checks[`${c.field}:${c.cmp}`] : undefined} blocked={blocked} onChange={() => change(P.toggleCheck(def, c))} />)}
    {rest.map(f => {
      const control = P.controlOf(entity, f), label = P.controlLabel(f, labels), timed = !!f.period;
      const held = P.shownIn(def, entity, f) >= 0, period = P.periodOf(def, entity, f, wins[f.key] || (control === "between" ? "this_year" : "ever"));
      const put = next => change(timed ? P.setPeriod(next, entity, f, period) : next);
      return <div key={f.key} data-filter={f.key}>
        {(many || timed || label.toLowerCase() !== group.label.toLowerCase()) && <div className="r9-sub"><span>{label}</span>
          {timed && <select aria-label={`${label}: when`} data-testid={`r9-${f.key}-when`} value={period} onChange={e => { const w = e.target.value; setWins(x => ({ ...x, [f.key]: w })); if (held) change(P.setPeriod(def, entity, f, w)); }}>
            {(cat.periods || []).map(p => <option key={p.key} value={p.key}>{p.words}</option>)}
          </select>}</div>}
        {["list", "funds", "methods"].includes(control) && (got.state === "reading" && !(got.lists || {})[f.key] ? <div style={{ fontSize: 14, color: T.ink3 }}>Loading…</div>
          : <ListChoices f={f} def={def} entity={entity} items={(got.lists || {})[f.key]} state={got.state} more={(got.more || []).includes(f.key)} period={period} label={label} blocked={blocked} onPick={v => put(P.toggleValue(def, entity, f, v))} />)}
        {(control === "range" || control === "between") && <FromTo f={f} def={def} entity={entity} money={f.type === "money" || control === "between"} label={label} onSet={(a, b) => put(P.setRange(def, entity, f, a, b))} />}
        {control === "dates" && <Dates f={f} def={def} entity={entity} label={label} onSet={(a, b) => change(P.setRange(def, entity, f, a, b))} onWindow={k => change(P.setDateWindow(def, entity, f, k))} />}
        {control === "yesno" && <div role="group" aria-label={label}>{[true, false].map(v => <Check key={String(v)} id={`${f.key}:${v}`} on={P.yesNoOf(def, entity, f) === v} label={v ? "Yes" : "No"} n={done ? got.checks[`${f.key}:${v}`] : undefined} blocked={held ? null : blocked} onChange={() => change(P.setYesNo(def, entity, f, P.yesNoOf(def, entity, f) === v ? null : v))} />)}</div>}
        {control === "words" && <input className="r9-in" data-no-guard="" aria-label={`${label} has these words`} placeholder="Has these words" value={P.wordsOf(def, entity, f)} onChange={e => change(P.setWords(def, entity, f, e.target.value))} />}
      </div>;
    })}
  </div>;
}

function Filters({ cat, E, def, choices, change, blocked, onAddGroup, onClear }) {
  const [find, setFind] = useState("");
  const labels = P.labelsOf(E.fields), groups = P.groupsFor(def.entity, E.fields);
  const [open, setOpen] = useState(() => new Set([groups[0] && groups[0].key]));
  const t = find.trim().toLowerCase();
  const hit = f => [P.controlLabel(f, labels), labels[f.key], ...P.checksOf(f).map(c => c.label)].some(x => x.toLowerCase().includes(t));
  const shown = t ? groups.map(g => ({ ...g, fields: g.label.toLowerCase().includes(t) ? g.fields : g.fields.filter(hit) })).filter(g => g.fields.some(f => P.controlOf(def.entity, f) !== "tag")) : groups;
  const isOpen = g => !!t || open.has(g.key);
  const opened = shown.filter(isOpen).map(g => g.key).join();
  const openChoices = choices.open;
  useEffect(() => { opened.split(",").filter(Boolean).forEach(openChoices); }, [opened, openChoices]);
  return <>
    <div style={{ padding: "8px 16px 12px" }}>
      <label className="r9-field"><Glass color={T.ink3} /><input type="search" data-no-guard="" data-testid="r9-find-filter" aria-label="Find a filter" placeholder="Find a filter" value={find} onChange={e => setFind(e.target.value)} /></label>
      <div style={{ fontSize: 13, color: T.ink3, marginTop: 8, lineHeight: 1.4 }}>The number beside a choice is how many match it by itself.</div>
    </div>
    {shown.length === 0 && <div className="r9-group" style={{ padding: "14px 16px", fontSize: 14, color: T.ink3 }}>No filter has that in its name.</div>}
    {shown.map(g => { const on = isOpen(g), n = P.picksIn(def, g);
      return <section key={g.key} className="r9-group" data-group={g.key}>
        <button type="button" className="r9-head" aria-expanded={on ? "true" : "false"} data-testid="r9-group" onClick={() => setOpen(o => { const s = new Set(o); if (s.has(g.key)) s.delete(g.key); else s.add(g.key); return s; })}>
          <span>{g.label}</span>{n > 0 && <span className="r9-pill" aria-label={`${n} on`}>{n}</span>}
          <span className="r9-hint">{!on && !n ? g.hint : ""}</span><Chev open={on} />
        </button>
        {on && <GroupBody group={g} cat={cat} def={def} choices={choices} labels={labels} change={change} blocked={blocked} />}
      </section>; })}
    <div className="r9-group" style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "13px 16px" }}>
      <button type="button" className="r9-link" data-testid="r9-add-group" onClick={onAddGroup}>Add a group</button>
      {P.rulesOf(def).length > 0 && <button type="button" className="r9-link" data-testid="r9-clear" onClick={onClear}>Clear all</button>}
    </div>
  </>;
}

// ── COLUMNS ─────────────────────────────────────────────────────────────────────────────────────────
const Dots = () => <svg width="14" height="16" viewBox="0 0 14 16" fill="currentColor" aria-hidden="true">{[3, 8, 13].flatMap(y => [3, 11].map(x => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.4" />))}</svg>;

function ColumnsTab({ E, def, onChange }) {
  const [find, setFind] = useState(""), [shut, setShut] = useState(new Set()), [say, setSay] = useState(""), [full, setFull] = useState(false);
  const [lift, setLift] = useState(null);   // { key, order }: the column in her hand and where it would land
  const list = useRef(null);
  const labels = P.labelsOf(E.fields), t = find.trim().toLowerCase(), has = k => (labels[k] || "").toLowerCase().includes(t);
  const order = lift ? lift.order : def.columns || [];
  const place = (key, order2) => `${labels[key] || key} is now column ${order2.indexOf(key) + 1} of ${order2.length}.`;
  const toggle = k => {
    const next = P.toggleColumn(def, k), was = (def.columns || []).includes(k);
    if (next === def) { setFull(!was); setSay(was ? "A report needs at least one column." : P.TOO_MANY_COLUMNS); return; }
    setFull(false); setSay(was ? `${labels[k]} is off the report.` : `${labels[k]} is on the report.`);
    onChange(next);
  };
  const move = (key, by) => { const i = def.columns.indexOf(key), next = P.moveColumn(def, i, i + by); if (next !== def) { onChange(next); setSay(place(key, next.columns)); } };
  // Dragging: the row in her hand takes the place of the row it is over. Pointer events, so a finger works as a mouse
  // does; heard on the window, because the row itself moves in the list while she holds it.
  const hand = useRef(null);
  hand.current = { lift, def };
  const holding = lift ? lift.key : null;
  const drop = keep => {
    const { lift: l, def: d } = hand.current;
    if (l && keep && l.order.join() !== d.columns.join()) { onChange({ ...d, columns: l.order }); setSay(place(l.key, l.order)); }
    setLift(null);
  };
  useEffect(() => {
    if (!holding) return undefined;
    const over = e => {
      const l = hand.current.lift;
      if (!l || !list.current) return;
      const others = [...list.current.querySelectorAll("[data-col]")].filter(r => r.dataset.col !== l.key);
      const to = others.filter(r => { const b = r.getBoundingClientRect(); return e.clientY > b.top + b.height / 2; }).length, from = l.order.indexOf(l.key);
      if (to !== from) setLift({ key: l.key, order: P.moveColumn({ columns: l.order }, from, to).columns });
    };
    const up = () => drop(true), off = () => drop(false);
    window.addEventListener("pointermove", over); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", off);
    return () => { window.removeEventListener("pointermove", over); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", off); };
  }, [holding]);   // eslint-disable-line react-hooks/exhaustive-deps
  const row = f => <label key={f.key} className="r9-row"><input type="checkbox" data-testid="r9-column" data-column={f.key} checked={false} onChange={() => toggle(f.key)} /><span className="t">{labels[f.key]}</span></label>;
  const groups = P.columnGroupsFor(def.entity, E.fields).map(g => ({ ...g, fields: g.fields.filter(f => !(def.columns || []).includes(f.key) && (!t || has(f.key))) })).filter(g => g.fields.length);
  const mine = order.filter(k => !t || has(k));
  return <>
    <div style={{ padding: "8px 16px 12px" }}>
      <label className="r9-field"><Glass color={T.ink3} /><input type="search" data-no-guard="" data-testid="r9-find-column" aria-label="Find a column" placeholder="Find a column" value={find} onChange={e => setFind(e.target.value)} /></label>
    </div>
    {full && <div role="alert" data-testid="r9-columns-full" style={{ padding: "0 16px 10px", fontSize: 14, color: T.ink, lineHeight: 1.4 }}>{P.TOO_MANY_COLUMNS}</div>}
    {def.groupBy
      ? <div style={{ padding: "0 16px 14px", fontSize: 14, color: T.ink3, lineHeight: 1.45 }}>This report is totaled by {(labels[def.groupBy] || "a group").toLowerCase()}, so its columns are the group, the count and the money. Set "Group and total by" to Nothing to pick columns.</div>
      : <>
        <div style={{ padding: "0 16px 10px" }}>
          <div className="r9-sub" style={{ marginTop: 0 }}>On the report, drag to reorder</div>
          <div ref={list} role="list" aria-label="Columns on the report, in order">
            {mine.map(k => <div key={k} role="listitem" className="r9-row r9-col" data-col={k} data-lifted={lift && lift.key === k ? "" : undefined} style={{ cursor: "default" }}>
              <button type="button" className="r9-grip" data-testid="r9-grip" data-column={k} title="Drag, or use the up and down arrow keys" aria-label={`Move ${labels[k] || k}, column ${order.indexOf(k) + 1} of ${order.length}. Use the up and down arrow keys.`}
                onKeyDown={e => { if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); move(k, e.key === "ArrowUp" ? -1 : 1); } else if (e.key === "Escape" && lift) { e.stopPropagation(); drop(false); } }}
                onPointerDown={e => { if (t || e.button) return; e.preventDefault(); e.currentTarget.focus(); setLift({ key: k, order: [...def.columns] }); }}><Dots /></button>
              <label style={{ display: "flex", alignItems: "center", gap: 10, flex: 1, minWidth: 0, cursor: "pointer" }}>
                <input type="checkbox" data-testid="r9-column" data-column={k} checked onChange={() => toggle(k)} /><span className="t">{labels[k] || k}</span></label>
            </div>)}
          </div>
        </div>
        {groups.map(g => { const on = !!t || !shut.has(g.key); return <section key={g.key} className="r9-group">
          <button type="button" className="r9-head" aria-expanded={on ? "true" : "false"} onClick={() => setShut(o => { const s = new Set(o); if (s.has(g.key)) s.delete(g.key); else s.add(g.key); return s; })}><span style={{ flex: 1 }}>{g.label}</span><Chev open={on} /></button>
          {on && <div style={{ padding: "0 16px 12px" }}>{g.fields.map(row)}</div>}
        </section>; })}
        {t && !mine.length && !groups.length && <div style={{ padding: "0 16px 14px", fontSize: 14, color: T.ink3 }}>No column has that in its name.</div>}
      </>}
    <div aria-live="polite" className="r9-sr" data-testid="r9-columns-say">{say}</div>
  </>;
}

// ── THE CARD ────────────────────────────────────────────────────────────────────────────────────────
export function ReportPanel({ cat, def, onChange, onEntity, onAddGroup, choices, tab, onTab }) {
  const E = S.entityOf(cat, def.entity);
  const [full, setFull] = useState(false);
  const change = next => { if (P.ruleTotal(next) > P.MAX_RULES) setFull(true); else { setFull(false); onChange(next); } };
  const blocked = P.ruleTotal(def) >= P.MAX_RULES ? () => setFull(true) : null;
  const tabs = [["filters", "Filters", null], ["columns", "Columns", def.groupBy ? null : (def.columns || []).length]];
  return <div data-testid="r9-panel">
    <div style={{ padding: "14px 16px 0", display: "grid", gap: 10 }}>
      <div className="r9-seg" role="tablist" aria-label="Filters and columns">
        {tabs.map(([k, label, n]) => <button key={k} type="button" role="tab" id={`r9-tab-${k}`} aria-controls="r9-tabpanel" aria-selected={tab === k ? "true" : "false"} tabIndex={tab === k ? 0 : -1} data-testid={`r9-tab-${k}`} onClick={() => onTab(k)}
          onKeyDown={e => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { const o = k === "filters" ? "columns" : "filters"; onTab(o); const el = document.getElementById(`r9-tab-${o}`); if (el) el.focus(); } }}>{label}{n != null && <span style={{ marginLeft: 8 }}>{n}</span>}</button>)}
      </div>
      <label className="r9-field"><span style={{ color: T.ink3 }}>Report on</span>
        <select data-testid="r9-entity" value={def.entity} onChange={e => onEntity(e.target.value)} style={{ fontWeight: 600 }}>{cat.entities.map(e => <option key={e.key} value={e.key}>{S.entityTitle(e.key)}</option>)}</select></label>
    </div>
    <div role="tabpanel" id="r9-tabpanel" aria-labelledby={`r9-tab-${tab}`}>
      {full && tab === "filters" && <div role="alert" data-testid="r9-filters-full" style={{ margin: "10px 16px 0", padding: "9px 12px", background: T.wash, boxShadow: `inset 3px 0 0 ${T.mark}`, borderRadius: 6, fontSize: 14, color: T.ink, lineHeight: 1.4 }}>{P.TOO_MANY}</div>}
      {tab === "filters"
        ? <Filters key={def.entity} cat={cat} E={E} def={def} choices={choices} change={change} blocked={blocked} onAddGroup={() => (blocked ? blocked() : onAddGroup())} onClear={() => { setFull(false); onChange(P.clearAll(def)); }} />
        : <ColumnsTab key={def.entity} E={E} def={def} onChange={onChange} />}
    </div>
  </div>;
}
