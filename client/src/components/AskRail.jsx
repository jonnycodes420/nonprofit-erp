// ASK-3 — WHY AND WHAT.
//
// Two buttons replace the Ask row on Home and on a donor's profile. Each opens
// a rail on the right with questions Steward can always answer, written from
// the org's own names (GET /ask/guided, shared/askGuide.js). Picking one shows
// its answer in the rail; under the answer are two to four follow-ups that
// belong to that answer, and under those the box for a follow-up in plain
// words. The box only ever appears inside the rail, after an answer, and only
// while AI is on: with AI off the rail says so in one line instead of showing
// a box that can only say no.
//
// The rail keeps the thread until it is closed. "Keep this thread" holds the
// questions (never the answers) so Home can open it again, worked out fresh.
// At phone width the rail is a full-screen sheet.
import { useState, lazy, Suspense } from "react";
import { atlasName } from "../lib/atlas";   // AGENT-5
import { createPortal } from "react-dom";
import { T } from "./shared";
import { retryImport } from "../lib/lazyRetry";
import { anotherHere } from "../lib/tabSelf";   // FIX-288
// FIX-61: the panel itself (AskRailPanel.jsx) is fetched when someone reaches for the box or a button, not with Home. Opened
// before it has landed, it is the same frame, saying so, with its own Close.
const panel = () => retryImport(() => import("./AskRailPanel"));
const Panel = lazy(() => panel().then(m => ({ default: m.AskRailPanel })));
const warm = () => { panel().catch(() => {}); };
const REACH = { onPointerEnter: warm, onPointerDown: warm, onFocus: warm };
import { personIntent } from "../../../shared/askGuide.js";

export const LABEL = { fontSize: 11, fontWeight: 700, color: T.ink3 };
export const CHIP = { background: T.white, color: T.greenText, border: "1px solid " + T.bg3, borderRadius: 999, padding: "7px 12px", fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit", textAlign: "left", lineHeight: 1.35 };
// FIX-82 item 2: a button that is off is a neutral, never emerald at part strength.
export const OFF = { background: T.bg2, color: T.ink3 };
export const BTN = { background: T.greenDk, color: T.onFill, border: "none", borderRadius: 8, padding: "8px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" };
export const KEEP_KEY = "steward_ask_thread";
export const MODES = { why: "Why", what: "What" };
const firstOf = n => String(n || "").trim().split(/\s+/)[0] || "them";
export const BLURB = { why: "The reasons behind your numbers", what: "Results, and who to call next" };
const RAIL_CSS = `
.ask-rail { position: fixed; top: 0; right: 0; bottom: 0; width: 460px; max-width: 100vw; z-index: 1200; display: flex; flex-direction: column;
  background: ${T.white}; border-left: 1px solid ${T.bg3}; box-shadow: -10px 0 32px rgba(var(--t-shade,15,26,18),0.12); }
@media (max-width: 640px) { .ask-rail { width: 100vw; border-left: none; box-shadow: none; } }
.ask-q { display: flex; justify-content: space-between; align-items: center; gap: 12px; width: 100%; text-align: left; background: ${T.white};
  border: none; border-top: 1px solid ${T.hair}; padding: 13px 4px; font: inherit; font-size: 15px; color: ${T.ink}; cursor: pointer; }
.ask-q:hover { background: ${T.bg}; }
.ask-q:focus-visible, .ask-btn:focus-visible { outline: 2px solid ${T.greenLine}; outline-offset: 2px; }
`;

const HERO_CSS = `
.ask-hero-box { display: flex; gap: 10px; align-items: center; background: ${T.white}; border: 1px solid ${T.bg3}; border-radius: 999px;
  padding: 6px 6px 6px 20px; box-shadow: 0 1px 2px rgba(var(--t-shade,15,26,18),0.05); }
.ask-hero-box:focus-within { border-color: ${T.greenLine}; box-shadow: 0 0 0 3px rgba(201,168,76,0.28); }
.ask-doors { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.ask-doors[data-count="1"] { grid-template-columns: 1fr; }
.ask-tries { scrollbar-width: none; }
.ask-tries::-webkit-scrollbar { display: none; }
.ask-door { display: flex; justify-content: space-between; align-items: center; gap: 12px; background: ${T.ground}; border: 1px solid ${T.hair};
  border-radius: 14px; padding: 14px 18px; cursor: pointer; font: inherit; min-width: 0; transition: background .12s ease, border-color .12s ease; }
.ask-door:hover { background: ${T.white}; border-color: ${T.greenLine}; }
.ask-door:focus-visible { outline: 2px solid ${T.greenLine}; outline-offset: 2px; }
@media (max-width: 520px) { .ask-doors { grid-template-columns: 1fr; } }
`;

function readKept() {
  if (anotherHere()) return null;   // FIX-288
  try { const k = JSON.parse(localStorage.getItem(KEEP_KEY) || "null"); return k && Array.isArray(k.turns) && k.turns.length ? k : null; } catch { return null; }
}
// ── THE TWO BUTTONS ────────────────────────────────────────────────────────
// `scope` is { donor: { id, name } } on a profile; nothing on Home.
export function AskButtons({ scope, isReadOnly, onStepTaken, testid = "ask-buttons", compact = false }) {
  const [open, setOpen] = useState(null);       // { mode, replay? }
  const [kept, setKept] = useState(() => (scope ? null : readKept()));
  const donor = scope && scope.donor;
  // HOME-TIDY: in Home's header the two buttons are small pills.
  const pill = mode => (
    <button key={mode} type="button" className="ask-btn" data-testid={`ask-${mode}`} onClick={() => setOpen({ mode, n: Date.now() })}
      aria-expanded={!!open && open.mode === mode} title={BLURB[mode]}
      style={{ background: T.white, border: "1px solid " + T.greenLine, color: T.greenText, borderRadius: 999, padding: "6px 16px",
        fontSize: 14, fontWeight: 700, cursor: "pointer", fontFamily: "var(--font-sans)" }}>{MODES[mode]}</button>
  );
  const btn = mode => compact ? pill(mode) : (
    <button key={mode} type="button" className="ask-btn" data-testid={`ask-${mode}`} onClick={() => setOpen({ mode, n: Date.now() })}
      aria-expanded={!!open && open.mode === mode}
      style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 2, minWidth: 0, flex: "1 1 180px", maxWidth: 300,
        background: T.white, border: "1px solid " + T.bg3, borderRadius: 12, padding: "10px 16px", cursor: "pointer", fontFamily: "inherit", textAlign: "left" }}>
      <span style={{ fontSize: 17, fontWeight: 700, color: T.greenText, fontFamily: "var(--font-serif)" }}>{MODES[mode]}</span>
      <span style={{ fontSize: 12.5, color: T.ink3 }}>{donor ? (mode === "why" ? `Why ${firstOf(donor.name)}'s giving moved` : `What to do next with ${firstOf(donor.name)}`) : BLURB[mode]}</span>
    </button>
  );
  return (
    <div data-testid={testid} {...REACH} style={{ display: "flex", flexWrap: "wrap", gap: compact ? 8 : 10, alignItems: compact ? "center" : "stretch", minWidth: 0 }}>
      <style>{RAIL_CSS}</style>
      {btn("why")}{btn("what")}
      {kept && <button type="button" data-testid="ask-kept" onClick={() => setOpen({ mode: "thread", replay: kept.turns, n: Date.now() })}
        style={{ ...CHIP, alignSelf: "center", maxWidth: 320, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        Kept thread · {kept.turns[0].text}</button>}
      {open && <AskRail key={open.n} mode={open.mode} replay={open.replay} scope={scope} isReadOnly={isReadOnly} onStepTaken={onStepTaken}
        onKept={setKept} kept={kept} onClose={() => setOpen(null)} />}
    </div>
  );
}
// ── HOME-TIDY 2 · THE ASK HERO ─────────────────────────────────────────────
// Home's call to action, under the greeting: one box to ask a question or tell
// Steward what to do, and the two doors, Why and What, each saying what it is.
// A question (ends in "?" or starts like one) opens the rail with its answer;
// anything else is an instruction and goes to Agent, where a plan is read, run
// and undone (agent.onSend). With Agent off, everything typed is a question.
const QUESTION_START = /^\s*(why|what|whats|what's|who|whom|whose|how|which|when|where|did|does|do|is|are|was|were|can|could|should|will|show me|list|tell me)\b/i;
// POLISH-1: "Summarize my call with Emily" has no question mark and starts
// like an instruction, so it went to the Agent while "What did we talk about
// with Emily?" came here. A conversation question is a question wherever it
// is typed, so both get the same answer.
export const isQuestion = t => /\?\s*$/.test(String(t || "")) || QUESTION_START.test(String(t || "")) || personIntent(t) === "talked";
const DOORS = { why: "The reasons behind your numbers", what: "Results, and who to call next" };
// HOME-2: `day` is GET /home/lead's answer. Why and What show only when
// there is something to say today ("Giving this year is $4,200 behind last
// year at this point."); otherwise they fold into the questions under Ask.
// `lead` is the lead slot, drawn between Ask and the agent's daily line.
// Before the day has loaded, the two doors show as they always have.
// ACCESS-3: `collapse` draws the two reserved rows only when they have
// something in them: for someone whose reads behind them are closed, they
// would stay blank and make an empty band above the Thread.
export function AskHero({ isReadOnly, onStepTaken, agent, day, lead, doors: showDoors = true, collapse = false }) {
  const [open, setOpen] = useState(null);
  const [text, setText] = useState("");
  const [kept, setKept] = useState(() => readKept());
  const canAgent = !!(agent && agent.available && agent.onSend);
  const narrow = typeof window !== "undefined" && window.innerWidth < 560;
  const submit = e => {
    e.preventDefault();
    const t = text.trim(); if (!t) return;
    if (canAgent && !isQuestion(t)) { agent.onSend(t); return; }
    setText("");
    setOpen({ mode: "thread", replay: [{ text: t, go: { via: "ask", text: t } }], n: Date.now() });
  };
  const ask = q => setOpen({ mode: "thread", replay: [{ text: q, go: { via: "ask", text: q } }], n: Date.now() });
  const said = day && day.doors ? day.doors : null;
  const door = mode => (
    <button key={mode} type="button" className="ask-door" data-testid={`ask-${mode}`}
      onClick={() => said && said[mode] ? ask(said[mode].question) : setOpen({ mode, n: Date.now() })}
      aria-expanded={!!open && open.mode === mode}>
      <span style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0, textAlign: "left" }}>
        <span style={{ fontFamily: "var(--font-serif)", fontSize: 22, lineHeight: 1.1, color: T.greenText }}>{MODES[mode]}</span>
        <span style={{ fontSize: 13, color: said && said[mode] ? T.ink : T.ink3, lineHeight: 1.35 }}>{said && said[mode] ? said[mode].line : DOORS[mode]}</span>
      </span>
      <span aria-hidden="true" style={{ fontSize: 22, color: T.greenText, lineHeight: 1 }}>›</span>
    </button>
  );
  const doorsShown = showDoors === false ? [] : !said ? ["why", "what"] : ["why", "what"].filter(m => said[m]);
  const tries = day && Array.isArray(day.tries) ? day.tries.slice(0, narrow ? 2 : 3) : [];
  return (
    <div data-testid="ask-hero" {...REACH} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <style>{RAIL_CSS + HERO_CSS}</style>
      <form onSubmit={submit} className="ask-hero-box">
        <input data-testid="ask-hero-input" value={text} onChange={e => setText(e.target.value)}
          aria-label={canAgent ? `Ask a question, or tell ${atlasName()} what to do` : "Ask Steward a question"}
          placeholder={canAgent ? (narrow ? `Ask, or tell ${atlasName()}…` : `Ask a question, or tell ${atlasName()} what to do…`) : "Ask Steward a question…"}
          style={{ flex: 1, minWidth: 0, border: "none", outline: "none", background: "transparent", fontSize: 15.5, fontFamily: "inherit", color: T.ink, padding: "4px 2px" }} />
        <button type="submit" data-testid="ask-hero-go" disabled={!text.trim()}
          style={{ ...BTN, ...(text.trim() ? null : OFF), borderRadius: 999, padding: "9px 20px", fontSize: 14, cursor: text.trim() ? "pointer" : "not-allowed" }}>
          {text.trim() && canAgent && !isQuestion(text) ? "Go" : "Ask"}</button>
      </form>
      {/* SHIFT-2 — THESE TWO ROWS ARE THEIR HEIGHT FROM THE FIRST FRAME. Their
          words come from reads (Home's lead, the agent's day) that can land
          after Home has painted, and when the suggestions did (CI's slower
          runner), the row arrived 68 px tall on a phone, two lines of chips,
          and pushed Your moves down (CLS 0.045). Each row is one line of a fixed
          height, there before its words: the chips scroll sideways rather than
          wrap, and the agent's line ends in an ellipsis. */}
      {(!collapse || tries.length > 0) && <div data-testid="ask-tries" className="ask-tries" aria-hidden={tries.length ? undefined : true}
        style={{ display: "flex", flexWrap: "nowrap", alignItems: "center", gap: 8, height: 26, overflowX: "auto", overflowY: "hidden", fontSize: 13, color: T.ink3, marginTop: -2 }}>
        {tries.length > 0 && <span className="ask-try" style={{ padding: "0 2px", color: T.ink3, flexShrink: 0, lineHeight: "18px" }}>Try:</span>}
        {tries.map(t => <button key={t} type="button" data-testid="ask-try" onClick={() => ask(t)}
          style={{ flexShrink: 0, whiteSpace: "nowrap", border: "1px solid " + T.hair, borderRadius: 16, padding: "3px 12px", lineHeight: "18px", background: T.ground, color: T.ink2, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>{t}</button>)}
      </div>}
      {lead}
      {doorsShown.length > 0 && <div className="ask-doors" data-count={doorsShown.length}>{doorsShown.map(door)}</div>}
      {(!collapse || (agent && agent.line) || kept) && <div data-testid="ask-under" style={{ display: "flex", flexWrap: "nowrap", gap: 12, alignItems: "center", height: 17, minWidth: 0, overflow: "hidden", fontSize: 12.5, color: T.ink3 }}>
        {agent && agent.line && <button type="button" data-testid="agent-daily-line" onClick={agent.onOpen} title={agent.line}
          style={{ background: "none", border: "none", padding: 0, color: T.ink2, fontSize: 12.5, lineHeight: "17px", cursor: "pointer", fontFamily: "inherit", textAlign: "left", minWidth: 0, flex: "0 1 auto", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{agent.line}</button>}
        {kept && <button type="button" data-testid="ask-kept" onClick={() => setOpen({ mode: "thread", replay: kept.turns, n: Date.now() })}
          style={{ background: "none", border: "none", padding: 0, color: T.greenText, fontWeight: 700, fontSize: 12.5, lineHeight: "17px", cursor: "pointer", fontFamily: "inherit", minWidth: 0, flex: "0 1 auto", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          Your kept thread · {kept.turns[0].text}</button>}
      </div>}
      {open && <AskRail key={open.n} mode={open.mode} replay={open.replay} isReadOnly={isReadOnly} onStepTaken={onStepTaken}
        onKept={setKept} kept={kept} onClose={() => setOpen(null)} />}
    </div>
  );
}

// ── THE RAIL ───────────────────────────────────────────────────────────────
function AskRail(props) {
  return <Suspense fallback={createPortal(
    <aside className="ask-rail" role="dialog" aria-label="Why and What" aria-busy="true" data-testid="ask-rail-loading">
      <div style={{ display: "flex", justifyContent: "flex-end", padding: "14px 18px", borderBottom: "1px solid " + T.hair }}>
        <button type="button" aria-label="Close" onClick={props.onClose}
          style={{ background: "none", border: "none", fontSize: 24, lineHeight: 1, cursor: "pointer", color: T.ink3, padding: 4 }}>×</button>
      </div>
      <div role="status" style={{ padding: "14px 18px", fontSize: 14, color: T.ink3 }}>Loading…</div>
    </aside>, document.body)}><Panel {...props} /></Suspense>;
}
