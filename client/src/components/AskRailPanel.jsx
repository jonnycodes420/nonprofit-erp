// components/AskRailPanel.jsx · FIX-61. The panel Why, What and the Ask box open: moved out of AskRail.jsx unchanged, so Home's
// first look does not download it (about 5 KB gzipped). AskRail.jsx draws the box and the buttons, and loads this on reach.
import { useState, useEffect, useRef, lazy, Suspense } from "react";
import { createPortal } from "react-dom";
import { apiFetch } from "../api";
import { useLive } from "../lib/liveRead";
import { track } from "../lib/analyticsDoor";   // ANALYTICS-1
import { T, fmtFull } from "./shared";
import { retryImport } from "../lib/lazyRetry";
import { errorMessage } from "../lib/domainError";
import { anotherHere } from "../lib/tabSelf";   // FIX-288
import { LABEL, CHIP, BTN, KEEP_KEY, MODES, BLURB } from "./AskRail";
// SWEEP-6 (PERF-1): an answer's body loads with the first answer, not with Home.
const AskAnswer = lazy(() => retryImport(() => import("./AskPanel")).then(m => ({ default: m.AskAnswer })));
const WhyAnswerBody = lazy(() => retryImport(() => import("./WhyAnswer")).then(m => ({ default: m.WhyAnswerBody })));
const INPUT = { flex: 1, minWidth: 0, border: "1px solid " + T.bg3, borderRadius: 999, padding: "9px 14px", fontSize: 14, fontFamily: "inherit", background: T.white, color: T.ink };

function writeKept(v) {
  if (anotherHere()) return;   // somebody else is signed in: this conversation isn't theirs to find
  try { if (v) localStorage.setItem(KEEP_KEY, JSON.stringify(v)); else localStorage.removeItem(KEEP_KEY); } catch { /* the thread still works, it just isn't kept */ }
}

// One question to the server, by the way its `go` says it is asked.
function runGo(go, { lastPlan, lastQuery, scope, context }) {
  const post = (path, body) => apiFetch(path, { method: "POST", body: JSON.stringify(body) });
  if (go.via === "why") return post("/why/ask", { key: go.key, ...(go.campaign ? { campaign: go.campaign } : {}), ...(go.donor ? { donor: go.donor } : {}), ...(go.part ? { part: go.part } : {}) });
  if (go.via === "person") return post("/ask", { person: { donor: go.donor, intent: go.intent, ...(go.campaign ? { campaign: go.campaign } : {}) } });
  if (go.plan) return post("/ask", { plan: go.plan });
  if (go.qplan) return post("/ask", { qplan: go.qplan });
  return post("/ask", { text: go.text, previous: go.thread ? lastPlan || null : null, ...(go.thread && lastQuery ? { previousQuery: lastQuery } : {}),
    ...(scope ? { scope } : {}), ...(go.thread && context ? { context } : {}) });
}

// What the thread knows, for the next question: the people the last answer
// named ("her", "them", "the top five", a first name), the person it was
// about, and the appeal it was on.
function threadContext(turns, scope) {
  const people = [], seen = new Set();
  let lastPerson = scope && scope.donor ? { id: scope.donor.id, name: scope.donor.name, intent: null } : null, campaign = null;
  let list = null;
  for (let i = turns.length - 1; i >= 0; i--) {
    const a = turns[i].a;
    if (!a || a.answered === false) continue;
    for (const p of [...(a.who || []), ...(a.people || []), ...(a.rows || [])]) {
      const id = p.donorId || p.id;
      if (id && p.name && !seen.has(id)) { seen.add(id); people.push({ id, name: p.name }); }
    }
    if (!list) list = people.slice();
  }
  for (let i = turns.length - 1; i >= 0; i--) {
    const a = turns[i].a;
    if (!a || a.answered === false) continue;
    if (!campaign) campaign = (a.campaign && a.compare && a.campaign.id) || (a.person && a.person.campaign) || null;
    if (!lastPerson || lastPerson.intent === null) {
      if (a.person) lastPerson = { id: a.person.id, name: a.person.name, intent: a.person.intent };
      else if (a.donor && a.question && a.question.key === "stopped") lastPerson = { id: a.donor.id, name: a.donor.name, intent: "stopped" };
    }
    if (campaign && lastPerson && lastPerson.intent) break;
  }
  return { people: people.slice(0, 60), list: (list || []).slice(0, 60), lastPerson, campaign };
}

// What Steward read the question as, in words, above each answer.
function readAs(a) {
  if (!a || a.answered === false) return "";
  if (a.readAs) return a.readAs;
  if (a.question && a.question.key === "stopped" && a.donor) return `${a.donor.name} · why they stopped`;
  if (a.planWords) return a.person ? `${a.person.name} · ${a.planWords.replace(/^[^·]*·\s*/, "")}` : a.planWords;
  if (a.part && a.campaign) return `${a.campaign.name} · against ${a.compare ? a.compare.name : "last year"} · one part of the change`;
  if (a.campaign) return a.compare ? `${a.campaign.name} · against ${a.compare.name}` : a.campaign.name;
  if (a.donor) return `${a.donor.name} · their record`;
  if (a.kind === "list") return (a.words || []).join(" · ");
  return "";
}

// ── THE RAIL ───────────────────────────────────────────────────────────────
export function AskRailPanel({ mode: startMode, replay, scope, isReadOnly, onStepTaken, onClose, onKept, kept }) {
  const [mode, setMode] = useState(replay ? "thread" : startMode);
  const [lists, setLists] = useState(null);
  const [listErr, setListErr] = useState("");
  const [turns, setTurns] = useState([]);       // [{ text, go, a, err }]
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const endRef = useRef(null);
  const donorId = scope && scope.donor ? scope.donor.id : null;

  const readLists = () => apiFetch(`/ask/guided${donorId ? `?donor=${encodeURIComponent(donorId)}` : ""}`).then(setLists)
    .catch(e => setListErr(errorMessage(e, "The questions did not load.")));
  useEffect(() => { readLists(); }, [donorId]);   // eslint-disable-line react-hooks/exhaustive-deps
  useLive("ask.guided", ["person", "gift", "fund"], readLists);   // FIX-61: a gift saved or a campaign added while it is open
  useEffect(() => {
    const k = e => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  // POLISH-1: while Steward works, the question stays in view; the moment the
  // answer is ready its TOP comes into view (not the end of a long answer),
  // on a phone as on a desk.
  const lastTurnRef = useRef(null);
  useEffect(() => {
    const el = busy ? endRef.current : lastTurnRef.current;
    if (el && el.scrollIntoView) el.scrollIntoView({ block: busy ? "end" : "start", behavior: "smooth" });
  }, [turns.length, busy]);

  const lastPlan = list => { for (let i = list.length - 1; i >= 0; i--) if (list[i].a && list[i].a.plan) return list[i].a.plan; return null; };
  const lastQuery = list => { const a = list.length && list[list.length - 1].a; return a && a.qplan ? a.qplan : null; };
  const ask = async (q, base) => {
    setBusy(true); setMode("thread");
    const before = base || turns;
    setTurns([...before, { text: q.text, go: q.go }]);
    let a = null, err = "";
    try { a = await runGo(q.go, { lastPlan: lastPlan(before), lastQuery: lastQuery(before), scope: donorId ? { donor: donorId } : null, context: threadContext(before, scope) }); }
    catch (e) { err = errorMessage(e, "Steward could not work that out just now."); }
    // ANALYTICS-1: the kind of answer, never the question's words.
    track("atlas_asked", { via: q.go.via || (q.go.plan ? "plan" : q.go.qplan ? "qplan" : "typed"), answer_kind: err ? "error" : !a || a.answered === false ? "unanswered" : (a.kind || (a.question && a.question.key) || "answer"), on_profile: !!donorId, follow_up: before.length > 0 });
    const next = [...before, { text: q.text, go: q.go, a, err }];
    setTurns(next); setBusy(false);
    return next;
  };
  useEffect(() => {
    if (!replay) return;
    (async () => { let acc = []; for (const t of replay) acc = await ask(t, acc); })();
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  const ai = !!(lists && lists.ai);
  const last = turns[turns.length - 1];
  const lastDone = last && !busy && (last.a || last.err);
  const keep = () => { const v = { turns: turns.map(t => ({ text: t.text, go: t.go })) }; writeKept(v); onKept && onKept(v); };
  const unkeep = () => { writeKept(null); onKept && onKept(null); };
  const tab = (key, label) => (
    <button key={key} type="button" role="tab" aria-selected={mode === key} data-testid={`ask-rail-tab-${key}`} onClick={() => setMode(key)}
      style={{ background: mode === key ? T.inkFill : "transparent", color: mode === key ? T.onFill : T.ink, border: "1px solid " + (mode === key ? T.ink : T.bg3),
        borderRadius: 999, padding: "5px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>{label}</button>
  );
  const questions = lists && (mode === "why" || mode === "what") ? lists[mode] : null;

  // On document.body, so no stacking context on the page can sit above it.
  return createPortal(
    <aside className="ask-rail" role="dialog" aria-label={scope && scope.donor && scope.donor.name ? `Ask about ${scope.donor.name}` : "Why and What"} data-testid="ask-rail">
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "14px 18px", borderBottom: "1px solid " + T.hair }}>
        <div role="tablist" style={{ display: "flex", gap: 6, flex: 1, minWidth: 0, flexWrap: "wrap" }}>
          {tab("why", "Why")}{tab("what", "What")}{turns.length > 0 && tab("thread", `Thread · ${turns.length}`)}
        </div>
        <button type="button" aria-label="Close" data-testid="ask-rail-close" onClick={onClose}
          style={{ background: "none", border: "none", fontSize: 24, lineHeight: 1, cursor: "pointer", color: T.ink3, padding: 4 }}>×</button>
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: "14px 18px 24px" }}>
        {questions !== null && mode !== "thread" && (
          <div data-testid={`ask-list-${mode}`}>
            <div style={{ ...LABEL, marginBottom: 8 }}>{scope && scope.donor ? `${MODES[mode]} · ${scope.donor.name}` : `${MODES[mode]} · ${BLURB[mode]}`}</div>
            {(questions || []).map(q => (
              <button key={q.text} type="button" className="ask-q" data-ask-q={q.text} disabled={busy} onClick={() => ask(q)}>
                <span>{q.text}</span><span aria-hidden="true" style={{ color: T.greenText, fontWeight: 700 }}>›</span>
              </button>
            ))}
            {questions && !questions.length && <div style={{ fontSize: 14, color: T.ink2 }}>Nothing to ask here yet. Once there are gifts on file, the questions appear.</div>}
          </div>
        )}
        {!lists && !listErr && mode !== "thread" && <div style={{ fontSize: 14, color: T.ink3 }}>Finding the questions your records can answer…</div>}
        {listErr && mode !== "thread" && <div style={{ fontSize: 14, color: T.ink2 }}>{listErr}</div>}

        {mode === "thread" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
            {turns.map((t, i) => {
              const isLast = i === turns.length - 1;
              const a = t.a;
              const said = readAs(a);
              return (
                <div key={i} data-testid="ask-rail-turn" ref={isLast ? lastTurnRef : null} style={{ display: "flex", flexDirection: "column", gap: 10, scrollMarginTop: 8 }}>
                  <div data-testid="ask-rail-question" style={{ fontSize: 15, fontWeight: 700, color: T.ink }}>{t.text}</div>
                  {/* POLISH-4: a refusal is labelled as one, never "Answer ready" */}
                  {isLast && (a || t.err) && !busy && <div role="status" data-testid="ask-ready" style={{ ...LABEL, color: a && a.refused || t.err ? T.ink3 : T.greenText }}>{a && a.refused || t.err ? "No answer" : "Answer ready"}</div>}
                  {/* ATLAS-9 item 5: with reading off, the Thread's answer says so first, as the Atlas dialog does (GET /ask/guided carries shared/atlasReading.js's line, kept off Home's first-look bundle) */}
                  {lists && lists.readingOff && a && !t.err && <div data-testid="ask-reading-off" style={{ fontSize: 13, color: T.ink2, lineHeight: 1.45 }}>{lists.readingOff}</div>}
                  {said && <div data-testid="ask-rail-read-as" style={{ fontSize: 12.5, color: T.ink3 }}>{said}</div>}
                  {t.err && <div style={{ fontSize: 14, color: T.ink2 }}>{t.err}</div>}
                  {!a && !t.err && <div style={{ fontSize: 14, color: T.ink3 }}>Working it out from your own records…</div>}
                  {a && (a.kind === "answer" || a.refused
                    ? <Suspense fallback={null}><AskAnswer answer={a} isReadOnly={isReadOnly} onAsk={x => ask({ text: x, go: { via: "ask", text: x, thread: true } })} onStepTaken={onStepTaken} inRail /></Suspense>
                    : a.kind === "choose"
                      ? <div data-testid="ask-choose" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                          <div style={{ fontSize: 15, fontWeight: 300, color: T.ink, lineHeight: 1.55 }}>{a.sentence}</div>
                          {(a.candidates || []).map(c => (
                            <button key={c.donorId} type="button" data-testid="ask-candidate" disabled={busy || !isLast} title={busy ? "Wait for this answer first" : !isLast ? "You have already chosen here" : undefined} onClick={() => ask({ text: c.name, go: c.go })}
                              style={{ ...CHIP, borderRadius: 10, display: "flex", flexDirection: "column", gap: 2 }}>
                              <span style={{ fontWeight: 700, color: T.ink }}>{c.name}</span>
                              <span style={{ fontSize: 12.5, fontWeight: 500, color: T.ink3 }}>
                                {[c.lastGift ? `Last gift ${fmtFull(c.lastGift.cents / 100)}, ${c.lastGift.date}` : "No gifts yet", c.city].filter(Boolean).join(" · ")}</span>
                            </button>))}
                        </div>
                    : a.answered === false
                      ? <div data-testid="ask-refused" style={{ fontSize: 15, fontWeight: 300, color: T.ink2, lineHeight: 1.55 }}>{a.sentence}{a.page&&<> <a href={a.page.href} data-testid="ask-open-page" style={{color:T.greenText,fontWeight:700}}>Open {a.page.label}</a></>}</div>
                      : <Suspense fallback={null}><WhyAnswerBody answer={a} isReadOnly={isReadOnly} onStepTaken={onStepTaken} /></Suspense>)}
                  {isLast && a && (a.followUps || []).length > 0 && (
                    <div data-testid="ask-followups" style={{ display: "flex", flexDirection: "column", gap: 6, paddingTop: 4 }}>
                      <div style={LABEL}>{a.answered === false ? "Steward can answer these" : "Ask next"}</div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                        {a.followUps.map(f => <button key={f.text} type="button" data-testid="ask-followup-q" disabled={busy} style={CHIP} onClick={() => ask(f)}>{f.text}</button>)}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            <div ref={endRef} />
          </div>
        )}
      </div>

      {(mode !== "thread" ? !!lists && !busy : lastDone) && (
        <div style={{ borderTop: "1px solid " + T.hair, padding: "12px 18px 16px", display: "flex", flexDirection: "column", gap: 8 }}>
          {ai ? (
            <form data-testid="ask-chat" onSubmit={e => { e.preventDefault(); const v = text.trim(); if (v && !busy) { setText(""); ask({ text: v, go: { via: "ask", text: v, thread: true } }); } }}
              style={{ display: "flex", gap: 8 }}>
              <input aria-label="Ask a follow-up" data-testid="ask-chat-input" value={text} onChange={e => setText(e.target.value)}
                placeholder={mode === "thread" ? "Ask about this in your own words" : mode === "why" ? "Or ask why in your own words" : "Or ask your own question"} style={INPUT} />
              <button type="submit" disabled={busy || !text.trim()} title={busy ? "Wait for this answer first" : !text.trim() ? "Type a question first" : undefined} style={{ ...BTN, opacity: busy || !text.trim() ? 0.5 : 1 }}>Ask</button>
            </form>
          ) : <div data-testid="ask-chat-off" style={{ fontSize: 13, color: T.ink3 }}>{turns.length ? "Follow-up questions return when AI is on." : "Questions in your own words return when AI is on."}</div>}
          {!scope && turns.length > 0 && mode === "thread" && <div style={{ display: "flex", gap: 12 }}>
            {kept && kept.turns[0].text === (turns[0] && turns[0].text)
              ? <button type="button" data-testid="ask-unkeep" onClick={unkeep} style={{ background: "none", border: "none", padding: 0, color: T.ink3, fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>Stop keeping this thread on Home</button>
              : <button type="button" data-testid="ask-keep" onClick={keep} style={{ background: "none", border: "none", padding: 0, color: T.greenText, fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>Keep this thread on Home</button>}
          </div>}
        </div>
      )}
    </aside>,
    document.body
  );
}
