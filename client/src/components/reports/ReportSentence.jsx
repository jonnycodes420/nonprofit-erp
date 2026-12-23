// client/src/components/reports/ReportSentence.jsx · REPORTS-7. BUILD A REPORT BY FINISHING A SENTENCE.
//
// The sentence (SentenceLine), its gold words' lists (WordMenu), its live answer (useSentenceAnswer) and the
// box at the top of Reports (BuildBox). The sentence is a view of the definition the engine already saves
// (lib/reportSentence.js): a word changed writes one place in the definition and nothing else.
//
// The answer waits 400 ms after the last change, cancels the read before it, and says "Counting…" meanwhile;
// it never shows a number beside a sentence it was not counted for. It is the server's count of the same
// statement the builder's table runs (GET /report-builder/run, countOnly).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "../../api";
import { useLiveRev } from "../../lib/liveRead";
import AmountInput, { typedCents } from "../inputs/AmountInput";
import { T, alpha } from "../shared";
import * as S from "../../lib/reportSentence";

const ANSWER_WAIT_MS = 400;
const SHEET_CSS = `
  .r7-word{all:unset;cursor:pointer;color:${T.gold500};border-bottom:2px solid ${alpha(T.gold500, "88")};padding:0 1px;line-height:1.25;}
  .r7-word:hover{border-bottom-color:${T.gold500};}
  .r7-word:focus-visible{outline:2px solid ${T.gold500};outline-offset:2px;border-radius:2px;}
  .r7-chev{display:inline-block;margin-left:4px;font-size:.6em;vertical-align:.25em;}
  .r7-menu{position:absolute;z-index:40;top:calc(100% + 6px);left:0;width:290px;max-width:calc(100vw - 32px);max-height:420px;overflow:auto;
    background:${T.white};color:${T.ink};border:1px solid ${T.bg3};border-radius:12px;box-shadow:${T.shadowLg};padding:10px;font-family:var(--font-sans);font-size:14px;line-height:1.3;}
  .r7-menu-item{all:unset;box-sizing:border-box;display:block;width:100%;cursor:pointer;padding:8px 10px;border-radius:8px;color:${T.ink};border-left:3px solid transparent;}
  .r7-menu-item:hover,.r7-menu-item:focus-visible{background:${T.wash};}
  .r7-menu-item[aria-selected="true"]{background:${T.wash};border-left-color:${T.mark};font-weight:600;}
  .r7-menu-head{font-size:12px;color:${T.ink3};padding:8px 10px 4px;}
  .r7-menu-close{display:none;}
  @media (max-width:600px){
    .r7-menu{position:fixed;inset:0;top:0;left:0;z-index:2000;width:auto;max-width:none;max-height:none;height:100%;border-radius:0;padding:16px;padding-top:max(16px,env(safe-area-inset-top));}
    .r7-menu-close{display:block;}
  }
`;

// The org's funds by id, for the word that names one; read again when a fund changes.
const NO_NAMES = { funds: {}, fundList: [] };
function useNames(need) {
  const [names, setNames] = useState(NO_NAMES);
  const rev = useLiveRev("reports.sentence-funds", ["fund"]);
  useEffect(() => {
    if (!need) return;
    let live = true;
    apiFetch("/finance/funds").catch(() => []).then(f => {
      const fl = (Array.isArray(f) ? f : f.funds || []).map(x => ({ id: x.id, name: x.name }));
      if (live) setNames({ fundList: fl, funds: Object.fromEntries(fl.map(x => [x.id, x.name])) });
    });
    return () => { live = false; };
  }, [need, rev]);
  return names;
}

// ── THE LIVE ANSWER ──────────────────────────────────────────────────────────────────────────────
// { state: "counting" | "done" | "error" | "unfinished", totals, retry }. `run` (optional) asks for rows too.
export function useSentenceAnswer(def, { cat, rows = false } = {}) {
  const key = JSON.stringify(def || null);
  const [ans, setAns] = useState({ key: null, state: "counting" });
  const [nonce, setNonce] = useState(0);
  // A gift, a person or a saved report changing anywhere counts the sentence again.
  const rev = useLiveRev("reports.sentence-answer", ["person", "gift", "pledge", "report"]);
  const unfinished = cat && def ? S.unfinishedRule(cat, def) >= 0 : false;
  useEffect(() => {
    if (!def || !def.entity || unfinished) return;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      // A GET (the run reads and writes nothing): a POST would tell every view on the page that something changed.
      apiFetch(`/report-builder/run?definition=${encodeURIComponent(JSON.stringify(def))}${rows ? "" : "&countOnly=1"}`, { signal: ctl.signal })
        .then(out => { if (!ctl.signal.aborted) setAns({ key, state: "done", out }); })
        .catch(e => { if (!ctl.signal.aborted) setAns({ key, state: "error", message: e && e.message }); });
    }, ANSWER_WAIT_MS);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [key, nonce, unfinished, rev]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (unfinished) return { state: "unfinished" };
  // Never an old number beside a new sentence: an answer for another definition is "Counting…".
  if (ans.key !== key) return { state: "counting", retry: () => setNonce(n => n + 1) };
  return { ...ans, retry: () => { setAns({ key: null, state: "counting" }); setNonce(n => n + 1); } };
}

export function AnswerText({ entity, answer, big = 34, align = "left", onInk = true }) {
  const fg = onInk ? T.inkInverse : T.ink, sub = onInk ? alpha(T.inkInverse, "b3") : T.ink3;
  if (answer.state === "unfinished") return <div data-testid="r7-answer" data-state="unfinished" style={{ color: sub, fontSize: 14, textAlign: align }}>Finish the sentence to see the answer.</div>;
  if (answer.state === "counting") return <div data-testid="r7-answer" data-state="counting" aria-live="polite" style={{ color: sub, fontSize: 15, textAlign: align, minHeight: big * 1.2 }}>Counting…</div>;
  if (answer.state === "error") return <div data-testid="r7-answer" data-state="error" role="alert" style={{ color: fg, fontSize: 14, textAlign: align }}>
    That didn't load. <button type="button" onClick={answer.retry} style={{ all: "unset", cursor: "pointer", color: T.gold500, textDecoration: "underline" }}>Try again</button>
  </div>;
  const w = S.answerWords(entity, answer.out && answer.out.totals);
  return <div data-testid="r7-answer" data-state="done" data-count={w ? w.count : ""} aria-live="polite" style={{ textAlign: align }}>
    <div style={{ fontFamily: "var(--font-serif)", fontSize: big, lineHeight: 1.1, color: fg }}>{w ? w.head : ""}</div>
    {w && w.tail && <div style={{ fontSize: 14, color: sub, marginTop: 4 }}>{w.tail}</div>}
  </div>;
}

// ── A WORD'S LIST ───────────────────────────────────────────────────────────────────────────────
// items: [{ key, label, head?, selected?, onPick }] (head starts a section). `body` replaces the list (an amount).
function WordMenu({ title, items = [], body = null, onClose, search = true }) {
  const [text, setText] = useState("");
  const box = useRef(null);
  useEffect(() => {
    const away = e => { if (box.current && !box.current.contains(e.target)) onClose(); };
    const esc = e => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc, true);
    const first = box.current && box.current.querySelector("input,button.r7-menu-item");
    if (first) first.focus();
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc, true); };
  }, [onClose]);
  const t = text.trim().toLowerCase();
  const shown = t ? items.filter(i => !i.head && String(i.label).toLowerCase().includes(t)) : items;
  return <div ref={box} className="r7-menu" role="dialog" aria-label={title} data-testid="r7-menu" onClick={e => e.stopPropagation()}>
    <div className="r7-menu-close" style={{ marginBottom: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <span style={{ fontFamily: "var(--font-serif)", fontSize: 20, color: T.ink }}>Choose {title}</span>
        <button type="button" onClick={onClose} style={{ all: "unset", cursor: "pointer", color: T.ink, fontSize: 15, fontWeight: 600, padding: "6px 4px" }}>Close</button>
      </div>
    </div>
    {body}
    {!body && search && items.length > 6 && <input type="search" data-no-guard="" aria-label={`Find ${title}`} placeholder="Find a choice" value={text} onChange={e => setText(e.target.value)}
      style={{ width: "100%", boxSizing: "border-box", padding: "9px 12px", border: `1px solid ${T.bg3}`, borderRadius: 8, fontSize: 14, marginBottom: 6, background: T.white, color: T.ink }} />}
    {!body && <div role="listbox" aria-label={title}>
      {shown.map((i, n) => i.head
        ? <div key={"h" + n} className="r7-menu-head">{i.head}</div>
        : <button key={i.key} type="button" role="option" aria-selected={i.selected ? "true" : "false"} className="r7-menu-item" data-choice={i.key}
            onClick={() => { i.onPick(); onClose(); }} style={i.danger ? { color: T.terraText } : undefined}>{i.label}</button>)}
      {shown.length === 0 && <div style={{ padding: "8px 10px", color: T.ink3 }}>No choice has that in it.</div>}
    </div>}
  </div>;
}

function AmountBody({ value, onDone }) {
  const [v, setV] = useState(value === "" || value == null ? "" : String(value));
  const cents = typedCents(v);
  const okay = cents != null && cents >= 0, n = okay ? cents / 100 : null;
  return <form onSubmit={e => { e.preventDefault(); if (okay) onDone(n); }} style={{ display: "flex", gap: 8, alignItems: "center" }}>
    <label style={{ fontSize: 13, color: T.ink3 }} htmlFor="r7-amount">More than $</label>
    <AmountInput id="r7-amount" value={v} onChange={e => setV(e.target.value)} style={{ width: 110, padding: "8px 10px", border: `1px solid ${T.bg3}`, borderRadius: 8, fontSize: 14, background: T.white, color: T.ink }} />
    <button type="submit" disabled={!okay} title={okay ? undefined : "Type an amount first"} style={{ background: T.greenDk, color: T.onFill, border: "none", borderRadius: 8, padding: "8px 12px", fontWeight: 700, cursor: okay ? "pointer" : "default", opacity: okay ? 1 : 0.5 }}>Done</button>
  </form>;
}
function TextBody({ value, type, onDone }) {
  const [v, setV] = useState(Array.isArray(value) ? value.join(", ") : value == null ? "" : String(value));
  return <form onSubmit={e => { e.preventDefault(); onDone(v); }} style={{ display: "flex", gap: 8, alignItems: "center" }}>
    <input aria-label="Value" type={type === "date" ? "date" : "text"} value={v} onChange={e => setV(e.target.value)}
      style={{ flex: 1, minWidth: 0, padding: "8px 10px", border: `1px solid ${T.bg3}`, borderRadius: 8, fontSize: 14, background: T.white, color: T.ink }} />
    <button type="submit" style={{ background: T.greenDk, color: T.onFill, border: "none", borderRadius: 8, padding: "8px 12px", fontWeight: 700, cursor: "pointer" }}>Done</button>
  </form>;
}

// ── THE SENTENCE ────────────────────────────────────────────────────────────────────────────────
// def: the definition. onChange(def). addRule: show "+ Add a rule". onMore: "and N more rules" opens the editor.
export function SentenceLine({ cat, def, onChange, addRule = false, onMore, size = 26, testid = "r7-sentence" }) {
  const [open, setOpen] = useState(null);   // { slot, i } of the word whose list is open
  const E = S.entityOf(cat, def.entity);
  const needNames = !!(def.filter && JSON.stringify(def.filter).match(/gave_to_fund/)) || (open && (open.slot === "value" || open.slot === "field"));
  const names = useNames(needNames);
  const s = useMemo(() => S.sentenceOf(cat, def, names), [cat, def, names]);
  const rules = (def.filter && def.filter.rules) || [];
  const close = useCallback(() => setOpen(null), []);

  const fieldItems = (i, current) => {
    const fields = (E ? E.fields : []).filter(f => !f.groupOnly);
    const when = fields.filter(f => f.type === "when"), other = fields.filter(f => f.type !== "when");
    const pick = key => () => onChange(i == null ? S.addRule(def, S.newRule(cat, def.entity, key)) : S.setRule(def, i, S.newRule(cat, def.entity, key, current)));
    const out = [];
    const cf = current && E && E.fields.find(f => f.key === current.field);
    if (cf && cf.type === "when" && cf.words) {
      out.push({ head: "This rule" },
        { key: "yes", label: cf.words.yes, selected: current.cmp !== "no", onPick: () => onChange(S.setRule(def, i, { ...current, cmp: "yes" })) },
        { key: "no", label: cf.words.no, selected: current.cmp === "no", onPick: () => onChange(S.setRule(def, i, { ...current, cmp: "no" })) });
    }
    if (when.length) out.push({ head: "Giving" }, ...when.map(f => ({ key: f.key, label: f.label, selected: current && current.field === f.key, onPick: pick(f.key) })));
    if (other.length) out.push({ head: def.entity === "people" ? "About them" : "About it" }, ...other.map(f => ({ key: f.key, label: f.label, selected: current && current.field === f.key, onPick: pick(f.key) })));
    if (i != null) out.push({ head: " " }, { key: "__remove", label: "Remove this rule", danger: true, onPick: () => onChange(S.removeRule(def, i)) });
    return out;
  };

  const menuFor = () => {
    if (!open) return null;
    const { slot, i } = open;
    if (slot === "entity") return <WordMenu title="what the report is about" onClose={close}
      items={(cat.entities || []).map(e => ({ key: e.key, label: S.entityTitle(e.key), selected: e.key === def.entity, onPick: () => { if (e.key !== def.entity) onChange(S.newDefinition(cat, e.key)); } }))} />;
    if (slot === "sort") return <WordMenu title="the order" onClose={close}
      items={S.sortChoices(cat, def.entity).map(c => ({ key: c.key || "none", label: c.words, selected: !def.groupBy && (c.sort ? def.sort && def.sort.field === c.sort.field && (def.sort.dir || "desc") === c.sort.dir : !def.sort), onPick: () => onChange(S.setSort(def, c.sort)) }))} />;
    if (slot === "add") return <WordMenu title="a rule to add" onClose={close} items={fieldItems(null, null)} />;
    const rule = rules[i];
    const f = E && E.fields.find(x => x.key === rule.field);
    if (slot === "field") return <WordMenu title="this rule" onClose={close} items={fieldItems(i, rule)} />;
    if (slot === "period") return <WordMenu title="when" onClose={close} search={false}
      items={(cat.periods || []).map(p => ({ key: p.key, label: p.words, selected: (rule.period || "ever") === p.key, onPick: () => onChange(S.setRule(def, i, { ...rule, period: p.key })) }))} />;
    if (slot === "op") return <WordMenu title="how it compares" onClose={close} search={false}
      items={(cat.ops || []).filter(o => f && o.types.includes(f.type)).map(o => ({ key: o.key, label: o.label, selected: rule.cmp === o.key, onPick: () => onChange(S.setRule(def, i, { ...rule, cmp: o.key })) }))} />;
    if (slot === "value") {
      const set = v => onChange(S.setRule(def, i, { ...rule, value: v }));
      if (f && f.takes === "money") return <WordMenu title="the amount" onClose={close} body={<AmountBody value={rule.value} onDone={n => { set(n); close(); }} />} />;
      if (f && f.takes === "fund") return <WordMenu title="the fund" onClose={close}
        items={names.fundList.length ? names.fundList.map(x => ({ key: x.id, label: x.name, selected: rule.value === x.id, onPick: () => set(x.id) })) : [{ head: "No funds yet. Add one in Finance." }]} />;
      if (f && f.type === "bool") return <WordMenu title="yes or no" onClose={close} search={false}
        items={[{ key: "true", label: "yes", selected: rule.value === true, onPick: () => set(true) }, { key: "false", label: "no", selected: rule.value === false, onPick: () => set(false) }]} />;
      return <WordMenu title="the value" onClose={close} body={<TextBody value={rule.value} type={f && f.type} onDone={v => {
        set(rule.cmp === "between" || rule.cmp === "in" ? String(v).split(",").map(x => x.trim()).filter(Boolean) : v); close(); }} />} />;
    }
    return null;
  };

  // A gold word (a plain call, not a component, so its open list is not re-made on every render).
  const word = (slot, i, children) => {
    const on = open && open.slot === slot && open.i === i;
    return <span key={`${slot}-${i}`} style={{ position: "relative", display: "inline-block" }}>
      <button type="button" className="r7-word" aria-haspopup="dialog" aria-expanded={on ? "true" : "false"} data-slot={slot} data-rule={i == null ? undefined : i}
        onClick={() => setOpen(on ? null : { slot, i })}>{children}<span className="r7-chev" aria-hidden="true">▾</span></button>
      {on && menuFor()}
    </span>;
  };
  const gap = " ";
  return <><style>{SHEET_CSS}</style><div data-testid={testid} style={{ fontFamily: "var(--font-serif)", fontSize: size, lineHeight: 1.6, color: T.inkInverse, overflowWrap: "anywhere" }}>
    Show me{gap}{word("entity", undefined, s.entityWord)}
    {s.rules.map(r => <span key={r.i}>{gap}{r.join}{gap}{r.parts.map((p, k) => <span key={k}>{k ? gap : ""}{word(p.slot, r.i, p.text)}</span>)}</span>)}
    {s.more > 0 && <>{gap}<button type="button" data-testid="r7-more" onClick={onMore} className="r7-word" style={{ fontSize: "0.7em" }}>and {s.more} more {s.more === 1 ? "rule" : "rules"}</button></>}
    ,{gap}{word("sort", undefined, s.sort)}
    {addRule && <>{gap}<span style={{ position: "relative", display: "inline-block" }}>
      <button type="button" data-testid="r7-add-rule" onClick={() => setOpen(open && open.slot === "add" ? null : { slot: "add" })}
        style={{ all: "unset", cursor: "pointer", fontFamily: "var(--font-sans)", fontSize: 15, color: T.inkInverse, border: `1px dashed ${alpha(T.inkInverse, "66")}`, borderRadius: 8, padding: "5px 12px", verticalAlign: "middle" }}>+ Add a rule</button>
      {open && open.slot === "add" && menuFor()}
    </span></>}
  </div></>;
}

// ── THE BOX AT THE TOP OF REPORTS ───────────────────────────────────────────────────────────────
// onBuild(def, { blank }) opens the builder with the sentence as it stands, a chip's report, or Blank.
const BOX_CSS = `
  .r7-box{display:grid;grid-template-columns:minmax(0,1fr) 230px;gap:28px;align-items:center;}
  .r7-box-side{border-left:1px solid ${alpha(T.inkInverse, "33")};padding-left:28px;}
  .r7-chip{all:unset;cursor:pointer;font-family:var(--font-sans);font-size:14px;color:${T.inkInverse};border:1px solid ${alpha(T.inkInverse, "55")};border-radius:99px;padding:7px 14px;white-space:nowrap;}
  .r7-chip:hover,.r7-chip:focus-visible{border-color:${T.gold500};}
  @media (max-width:760px){
    .r7-box{grid-template-columns:minmax(0,1fr);gap:16px;}
    .r7-box-side{border-left:none;padding-left:0;border-top:1px solid ${alpha(T.inkInverse, "33")};padding-top:14px;}
  }
`;
export function BuildBox({ onBuild }) {
  const [cat, setCat] = useState(null);
  const [def, setDef] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    apiFetch("/report-builder/catalogue").then(c => { setCat(c); setDef(c.start); }).catch(() => setFailed(true));
  }, []);
  const answer = useSentenceAnswer(def, { cat });
  return <section data-testid="r7-build-box" aria-label="Build a report" style={{ background: T.inkFill, color: T.inkInverse, borderRadius: 16, padding: "26px 30px", marginBottom: 22 }}>
    <style>{BOX_CSS}</style>
    <div className="r7-box">
      <div style={{ minWidth: 0 }}>
        <h2 style={{ fontFamily: "var(--font-serif)", fontWeight: 400, fontSize: 28, margin: 0, color: T.inkInverse }}>Build a report</h2>
        <div style={{ fontSize: 14, color: alpha(T.inkInverse, "b3"), margin: "4px 0 10px" }}>Say what you want to see. The answer fills in as you go.</div>
        {cat && def ? <SentenceLine cat={cat} def={def} onChange={setDef} />
          : <div style={{ fontFamily: "var(--font-serif)", fontSize: 26, color: alpha(T.inkInverse, "88") }}>{failed ? "The builder didn't load. Reload the page to try again." : "Show me …"}</div>}
      </div>
      <div className="r7-box-side">
        {def ? <AnswerText entity={def.entity} answer={answer} /> : <div style={{ minHeight: 40 }} />}
        <button type="button" data-testid="r7-build" disabled={!def} title={def ? undefined : "Waiting for the sentence to load"} onClick={() => onBuild(def)}
          style={{ marginTop: 14, width: "100%", background: T.greenDk, color: T.onFill, border: "none", borderRadius: 10, padding: "12px 16px", fontSize: 15, fontWeight: 700, cursor: def ? "pointer" : "default" }}>
          Build a report
        </button>
      </div>
    </div>
    <div style={{ borderTop: `1px solid ${alpha(T.inkInverse, "33")}`, marginTop: 20, paddingTop: 16, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
      <span style={{ fontSize: 14, color: alpha(T.inkInverse, "b3"), marginRight: 4 }}>Or start from</span>
      <button type="button" className="r7-chip" data-testid="r7-chip-blank" onClick={() => onBuild(null, { blank: true })} style={{ borderColor: T.gold500 }}>Blank</button>
      {(cat ? cat.starters : []).map(c => <button key={c.key} type="button" className="r7-chip" data-testid={`r7-chip-${c.key}`} onClick={() => onBuild(c.def)}>{c.label}</button>)}
    </div>
  </section>;
}
