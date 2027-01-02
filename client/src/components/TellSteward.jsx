// TellSteward.jsx · VOICE-1, AGENT-5. ATLAS, OVER THE PAGE YOU ARE ON.
//
// AGENT-5: this sheet is Atlas. Home's Ask box, the floating mic, the rail's
// Tell Steward and the profile all open it, over the page, never a
// navigation. Her words go to POST /atlas; while Atlas reads them she sees
// one spinner per thing she asked for (shared/atlas.js previewLines, drawn
// in the browser before the server answers). Then one of two screens: every
// question at once, one click each; or the checklist, each line a link, with
// Undo on what ran and one tap on what waits. Do all of this taps them all.
//
// VOICE-1, as it was:
// One sheet, opened from Home, from a donor profile (about that person by
// default) and from the main menu. Wherever the browser has its own speech
// recognition (phones, and since VOICE-2 Chrome, Edge and Safari on a
// computer) it listens (hold to talk, or tap to start and tap to stop) and
// shows the words as they come; where it has none (Firefox) it is a text box,
// and the keyboard's or computer's own dictation does the listening.
// VOICE-3: one place to talk to Steward. What happened is filed as before;
// something to do comes back as the Agent's plan, with Confirm; a question is
// answered by Ask, with its rows (routes/voice.js POST /voice/talk).
// Either way she can edit every word before Steward reads any of it. No audio
// is recorded here: the browser hands this page text, and only the text she
// sends leaves the page (routes/voice.js).
//
// The answer is one screen at two speeds: Done for you, with one Undo, and
// Waiting for your yes (the drafted email, every amount, a contact change, a
// personal detail).
import { useEffect, useRef, useState } from "react";
import { Modal, T } from "./shared";
import { apiFetch } from "../api";
import { track } from "../lib/analyticsDoor";   // ANALYTICS-1
import { errorMessage } from "../lib/domainError";
import { listenMode, errorStopsListening, NO_LISTEN_LINE, NO_LISTEN_PHONE_LINE, SAFARI_MIC_TIP, showMicTip } from "../../../shared/voiceTalk.js";
import { previewLines } from "../../../shared/atlas.js";
import { told } from "../lib/stewardTold";
import BudgetLine from "./atlas/BudgetLine";   // FIX-63 item 3
import { atlasStatus, atlasName, linkTarget, followLink, SUGGESTED_QUESTIONS } from "../lib/atlas";
import { Camera } from "lucide-react";
import { openCheckSnap } from "./CheckSnap";   // CHECK-2
import { MicGlyph } from "./TellStewardOpen";   // SWEEP-6
import AtlasAnswer from "./atlas/AtlasAnswer";
import GroupPlanCard from "./atlas/GroupPlanCard";   // ATLAS-7: one confirm for a group, then Do it
import FixCard from "./atlas/FixCard";   // ATLAS-14: every row it would write, then Approve
import { readScreen } from "../lib/atlasScreen";   // ATLAS-14: what the page behind shows
import { GiftConfirm } from "./atlas/GiftConfirm";   // ATLAS-15 item 2: Record asks first
import ProposalCard from "./atlas/ProposalCard";   // SENDS-1: nothing is written until Save   // ATLAS-3: a list is a list, a person is what we know
import { continueThread, askBody, newProgressKey } from "../lib/atlasThread";   // ATLAS-3: Tell me more keeps the thread
import { LIMITED_HEADER } from "../../../shared/atlasReading.js";   // ATLAS-11 item 5: one steady line in the header

const SR = typeof window !== "undefined" ? (window.SpeechRecognition || window.webkitSpeechRecognition || null) : null;
// VOICE-4: ONE recognizer for the page. A new one per press (and per opening
// of this window) made Safari ask for the microphone every time.
let pageRecognizer = null;
const recognizer = () => { if (!pageRecognizer && SR) pageRecognizer = new SR(); return pageRecognizer; };
const MIC_ASKS_KEY = "steward_mic_asks";
const SLOW_MS = 15000;   // ATLAS-4: an answer still coming after this says so, and names its step
const micAsks = () => { try { return Number(sessionStorage.getItem(MIC_ASKS_KEY)) || 0; } catch { return 0; } };
// The browser is about to ask when the permission still reads "prompt".
async function countMicAsk() {
  try {
    if (!navigator.permissions || !navigator.permissions.query) return micAsks();
    const st = await navigator.permissions.query({ name: "microphone" });
    if (st.state !== "prompt") return micAsks();
    const n = micAsks() + 1;
    try { sessionStorage.setItem(MIC_ASKS_KEY, String(n)); } catch { /* storage blocked */ }
    return n;
  } catch { return micAsks(); }
}
const isPhone = () => typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(max-width: 768px)").matches;
const HOLD_MS = 350;
const btn = (primary) => ({ background: primary ? T.greenDk : T.white, color: primary ? T.onFill : T.ink, border: "1px solid " + (primary ? T.greenLine : T.bg3),
  borderRadius: 10, padding: "10px 16px", fontSize: 14, fontWeight: 700, cursor: "pointer", minHeight: 44 });
const said = e => (e && (e.sentence || (typeof e.error === "string" && e.error.length > 14 ? e.error : null))) || errorMessage(e, "That didn't go through. I did nothing.");

// The sentence is at the top and Undo all of it at the bottom: a long answer scrolls up to it.
const intoView = el => { if (el) el.scrollIntoView({ block: "nearest" }); };

export { openTellSteward, openAtlas, MicGlyph } from "./TellStewardOpen";


const STATE_MARK = { done: "✓", waiting: "●", refused: "–", failed: "!", undone: "↺", discarded: "–", running: "" };
const TAP_LABEL = { gift: "Record", pledge: "Record", receipt: "Send both", held_back: "Keep as a note" };
const ALL_KINDS = new Set(["gift", "pledge", "receipt"]);
const CONFIRMS = new Set(["gift", "pledge"]);   // ATLAS-21 item 1: money opens its confirm step; one click never records it
// ATLAS-5 (W-1108-Atlas-01X): the box starts empty. An example is placeholder
// text only, says it is one, and never sends (Send waits for her own words).
// While listening, the box says where her words will show, not an example
// under "What I heard".
function exampleFor(donor, speech) {
  if (speech) return "Your words show here as you talk.";
  const first = donor && donor.name ? String(donor.name).split(/\s+/)[0] : "";
  return first ? `For example: Lunch with ${first} went well. Remind me to call next Tuesday.` : "For example: Lunch with Sam went well. Remind me to call her next Tuesday.";
}

export default function TellSteward({ donor, onClose, onNavigate, initialText = "", autoSend = false, requestId = null }) {
  const phone = isPhone();
  // VOICE-2 Part 1: detection, not the device. A browser that can listen does.
  const [speech, setSpeech] = useState(() => listenMode(typeof window !== "undefined" ? window : {}).mode === "speech" && !initialText);
  const [listening, setListening] = useState(false);
  const [text, setText] = useState(initialText || "");
  const [interim, setInterim] = useState("");
  const [busy, setBusy] = useState(false);
  const [gift, setGift] = useState(null);   // ATLAS-15: the gift suggestion being confirmed
  const [err, setErr] = useState("");
  const [request, setRequest] = useState(null);   // the server's request: questions, lines, spoke
  const [pending, setPending] = useState(null);   // the spinners, before the server answers
  const [answers, setAnswers] = useState({});
  const [source, setSource] = useState("typed");
  const [name, setName] = useState(atlasName());
  const [thread, setThread] = useState([]);       // ATLAS-3: the answers so far, oldest first
  const [offHeader, setOffHeader] = useState(null);   // ATLAS-13 item 5: staging says its AI is off, in its own words
  const [aiOff, setAiOff] = useState(false);      // ATLAS-11 item 5: /atlas/status says AI is off or unavailable
  const [followText, setFollowText] = useState(""); // ATLAS-11 item 3: the follow-up box under every answer
  const [progress, setProgress] = useState("");   // ATLAS-3: what Atlas is doing right now
  const [words, setWords] = useState("");         // SPEED-3: the words written so far (a draft as it streams)
  const poll = useRef(null);
  const [slow, setSlow] = useState(false);        // ATLAS-4: past SLOW_MS, "Still working: <step>"
  const slowAt = useRef(null);
  const rec = useRef(null);
  const wantOn = useRef(false);
  const downAt = useRef(0);
  const finalText = useRef(initialText ? initialText + " " : "");
  const [micTip, setMicTip] = useState(false);
  const sentAt = useRef(0);

  useEffect(() => {
    atlasStatus().then(s => { setName(s.name); setAiOff(s.ai === "off"); setOffHeader(s.offHeader || null); }).catch(() => {});
    if (autoSend && initialText) send(initialText);
    // ATLAS-11 item 4: reopening Atlas shows the conversation as it was (kept server-side, 7 days).
    else if (!requestId && !initialText) apiFetch("/atlas/conversation").then(r => {
      const rs = (r && r.requests) || [];
      if (!rs.length) return;
      setThread(cur => (cur.length ? cur : rs.slice(0, -1)));
      setRequest(cur => cur || rs[rs.length - 1]);
    }).catch(() => {});
    // ATLAS-5: the bell's Answer opens the request that is still asking.
    if (requestId) apiFetch(`/atlas/${encodeURIComponent(requestId)}`).then(r => { if (r && r.request) setRequest(r.request); }).catch(e => setErr(said(e)));
    return () => {
      wantOn.current = false;
      const r = rec.current;
      try { r && r.abort(); } catch { /* already stopped */ }
      // The recognizer outlives this window; its answers stop coming here.
      if (r) { r.onresult = null; r.onerror = null; r.onend = null; }
      if (poll.current) clearInterval(poll.current);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── LISTENING ─────────────────────────────────────────────────────────────
  function start() {
    if (!SR || listening) return;
    setErr("");
    const r = recognizer();
    countMicAsk().then(n => setMicTip(showMicTip({ ua: navigator.userAgent, asks: n }))).catch(() => {});
    r.lang = navigator.language || "en-US";
    r.continuous = true;
    r.interimResults = true;
    finalText.current = text ? text.trim() + " " : "";
    r.onresult = e => {
      let fin = "", mid = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) fin += t; else mid += t;
      }
      if (fin) { finalText.current = (finalText.current + fin).replace(/\s+/g, " "); setText(finalText.current.trimStart()); }
      setInterim(mid);
    };
    r.onerror = e => {
      if (errorStopsListening(e.error)) {
        wantOn.current = false; setSpeech(false);
        setErr(phone ? "This browser won't let me listen. Type it, or use your keyboard's microphone."
          : "This browser won't let me listen. Type it, or use your computer's dictation. (On a Mac, Safari listens when Dictation is on in System Settings.)");
      }
    };
    // iOS stops after a pause; keep listening until she says stop.
    r.onend = () => { setInterim(""); if (wantOn.current) { try { r.start(); } catch { setListening(false); } } else setListening(false); };
    rec.current = r;
    wantOn.current = true;
    try { r.start(); setListening(true); setSource("speech"); }
    catch (e) {
      if (e && e.name === "InvalidStateError") {
        try { r.abort(); } catch { /* already stopped */ }
        setTimeout(() => { try { r.start(); setListening(true); setSource("speech"); } catch { setSpeech(false); } }, 200);
      } else setSpeech(false);
    }
  }
  function stop() {
    wantOn.current = false;
    try { rec.current && rec.current.stop(); } catch { /* already stopped */ }
    setListening(false);
  }
  const startedNow = useRef(false);
  const onDown = e => { e.preventDefault(); downAt.current = Date.now(); startedNow.current = !listening; if (!listening) start(); };
  const onUp = () => { if (!startedNow.current || Date.now() - downAt.current > HOLD_MS) stop(); };
  const snapCheck = () => { if (listening) stop(); openCheckSnap({ donor: donor ? { id: donor.id, name: donor.name } : null, camera: true }); onClose(); };

  // ATLAS-3 · the status line: the server says which step it is on.
  function watch() {
    const key = newProgressKey();
    setProgress(""); setWords(""); setSlow(false);
    if (slowAt.current) clearTimeout(slowAt.current);
    slowAt.current = setTimeout(() => setSlow(true), SLOW_MS);   // ATLAS-4: past 15 s, say it is still working and on what
    if (poll.current) clearInterval(poll.current);
    poll.current = setInterval(() => {
      apiFetch(`/atlas/progress/${key}`).then(r => { if (r && r.progress && r.progress.line) setProgress(r.progress.line); if (r && r.progress && r.progress.words) setWords(r.progress.words); }).catch(() => {});
    }, 400);   // SPEED-3: 400 ms, so a draft's first words show inside 3 s
    return key;
  }
  function unwatch() { if (poll.current) clearInterval(poll.current); poll.current = null; setProgress(""); setWords(""); if (slowAt.current) clearTimeout(slowAt.current); slowAt.current = null; setSlow(false); }

  // ── ASKING ATLAS ──────────────────────────────────────────────────────────
  // The spinners go up before the request leaves, so the first thing she sees
  // comes in well under two seconds whatever the model takes.
  async function send(words0, threadNow = thread) {
    if (listening) stop();
    const words = String(words0 != null ? words0 : (text + (interim ? " " + interim : ""))).trim();
    if (words.length < 3) { setErr("Tell me what happened, what to do, or what you want to know."); return; }
    setText(words); setInterim(""); finalText.current = words;
    sentAt.current = performance.now();
    setPending({ text: words, lines: previewLines(words) });
    setRequest(null); setAnswers({}); setBusy(true); setErr("");
    try {
      const r = await apiFetch("/atlas", { method: "POST", body: JSON.stringify(askBody(words, { source, donorId: donor ? donor.id : undefined, thread: threadNow, progressKey: watch(), screen: readScreen() })) });
      setRequest(r.request);
      track("tell_steward_used", { input: source, on_profile: !!donor, follow_up: !!threadNow, outcome: (r.request && r.request.status) || "none" });   // ANALYTICS-1: never the words
      if (r.request && r.request.status === "done") told({ memoId: r.request.id });   // the page behind shows it at once
    } catch (e) { setErr(said(e)); }
    unwatch();
    setPending(null);
    setBusy(false);
  }
  async function answer(next) {
    setBusy(true); setErr("");
    setPending({ text: request.text, lines: previewLines(request.text) });
    try {
      const r = await apiFetch(`/atlas/${request.id}/answer`, { method: "POST", body: JSON.stringify({ answers: next, progressKey: watch() }) });
      setRequest(r.request);
      told({ memoId: r.request.id });
    } catch (e) { setErr(said(e)); if (e && e.request) setRequest(e.request); }
    unwatch();
    setPending(null);
    setBusy(false);
  }
  // One click each: with one question the click is the answer; with several,
  // the last one answered sends them all.
  function pick(q, id) {
    const next = { ...answers, [q.id]: id };
    setAnswers(next);
    if ((request.questions || []).every(x => next[x.id])) answer(next);
  }
  const [again, setAgain] = useState(false);   // the last Undo left something, so its button stays
  async function act(path, body) {
    setBusy(true); setErr("");
    try {
      const r = await apiFetch(path, { method: "POST", body: JSON.stringify(body || {}) });
      if (r.request) setRequest(r.request);
      setAgain(!!r.stayed); if (r.sentence && path.endsWith("/undo")) setErr(r.sentence);   // FIX-198: what Undo could not take back, and why; FIX-240: an email that had already gone
      told({ memoId: r.request && r.request.id });
    } catch (e) { setErr(said(e)); if (e && e.request) setRequest(e.request); }
    setBusy(false);
  }
  // SENDS-1: Save writes what the card lists, with her edits, once.
  // ATLAS-14: Approve, Undo or Discard one card; the page behind re-reads what it touched.
  const putFix = f => f && setRequest(cur => (cur ? { ...cur, fixes: (cur.fixes || []).map(x => (x.id === f.id ? f : x)) } : cur));
  async function fixAct(id, verb, confirmed = false) {
    setBusy(true); setErr("");
    const put = putFix;
    try { const r = await apiFetch(`/atlas/fixes/${encodeURIComponent(id)}/${verb}`, { method: "POST", body: JSON.stringify(confirmed ? { confirmed } : {}) }); put(r.fix); told({ memoId: request && request.id }); }
    catch (e) { put(e && e.fix); setErr(said(e)); }
    setBusy(false);
  }
  async function save(proposalId, items) {
    setBusy(true); setErr("");
    try {
      const r = await apiFetch(`/atlas/${request.id}/save`, { method: "POST", body: JSON.stringify({ proposalId, items }) });
      if (r.request) setRequest(r.request);
      told({ memoId: request.id });
    } catch (e) { setErr(said(e)); }
    setBusy(false);
  }
  const go = link => { const t = followLink(link); if (!t || !onNavigate) return; onClose(); onNavigate(t[0], t[1]); };
  // ATLAS-3: Tell me more keeps what was said; the next ask follows on from it.
  // ATLAS-10 item 1 (W-1124): Tell me more asks for more, as if she had said it; it never just closes the answer.
  const tellMore = () => { const th = continueThread(thread, request); setThread(th); setRequest(null); setText(""); setSource("typed"); send("Tell me more", th); };
  // ATLAS-11 item 3: a follow-up typed under any answer (or a "Did you mean" pressed) goes on from it.
  const followUp = words => { const w = String(words || "").trim(); if (w.length < 3 || busy) return; const th = continueThread(thread, request); setThread(th); setFollowText(""); setSource("typed"); send(w, th); };
  // ATLAS-11 item 4: Start over ends the conversation; the next ask begins a new one.
  const startOver = async () => {
    try { await apiFetch("/atlas/conversation/start-over", { method: "POST", body: "{}" }); } catch (e) { setErr(said(e)); return; }
    setThread([]); setRequest(null); setAnswers({}); setText(""); setFollowText(""); setErr("");
  };

  const asking = request && request.status === "needs_answers";
  const lines = (request && request.lines) || [];
  const taps = lines.filter(l => l.waits && ALL_KINDS.has(l.kind) && !CONFIRMS.has(l.kind));   // ATLAS-21: money waits for its own confirm, so Do all never counts it
  const sub = request || pending ? null : donor && donor.name ? `Tell me what happened with ${donor.name}, what to do, or what you want to know.` : "Tell me what happened, what to do, or what you want to know.";
  // ATLAS-11 item 5: AI off or unavailable (the switch, or this answer read without the model) is said once, in the header.
  const limited = aiOff || !!(request && request.ai === "off") || thread.some(r => r && r.ai === "off");

  return (
    <Modal onClose={onClose} title={name} subtitle={limited ? <span data-testid="atlas-limited">{offHeader || LIMITED_HEADER}</span> : sub} width={560} align={phone ? "top" : "center"} ariaLabel={name}>
      <div data-testid="tell-steward-sheet" data-atlas="panel" data-atlas-dialog="1" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {err && <div key={err} ref={intoView} role="alert" data-testid="tell-said" style={{ background: T.bg || "#F0EDE6", color: T.ink, borderRadius: 10, padding: "10px 12px", fontSize: 13.5, lineHeight: 1.45 }}>{err}</div>}
        {!pending && !lines.some(l => /^Steward's AI is unavailable/.test(l.line || "")) && <BudgetLine after={request && request.id} />}
        {micTip && !request && <div data-testid="tell-mic-tip" style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.45 }}>{SAFARI_MIC_TIP}</div>}

        {(thread.length > 0 || request) && !pending && <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: -6 }}>
          <button type="button" data-testid="atlas-start-over" disabled={busy} onClick={startOver}
            style={{ background: "none", border: "none", padding: "2px 0", font: "inherit", fontSize: 12.5, color: T.ink2, textDecoration: "underline", textDecorationColor: T.bg3, textUnderlineOffset: 3, cursor: "pointer" }}>Start over</button>
        </div>}
        {thread.length > 0 && <section data-testid="atlas-thread" aria-label="Earlier in this conversation" style={{ display: "flex", flexDirection: "column", gap: 10, borderBottom: "1px solid " + T.bg3, paddingBottom: 10 }}>
          {thread.map(r => <div key={r.id} data-testid="atlas-thread-item" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ fontSize: 13, color: T.ink2 }}>"{r.text}"</div>
            {(r.lines || []).map(l => <div key={l.id} style={{ fontSize: 13.5, color: T.ink, lineHeight: 1.45 }}>{l.line}<AtlasAnswer line={l} onGo={go} onAsk={followUp} busy={busy} /></div>)}
          </div>)}
        </section>}

        {(request || pending) && <div data-testid="atlas-said" style={{ fontSize: 13.5, color: T.ink2, background: T.bg, borderRadius: 10, padding: "10px 12px", lineHeight: 1.5 }}>"{(request && request.text) || pending.text}"</div>}

        {/* ATLAS-3: one line, the step Atlas is on now (GET /atlas/progress), not every guess at once. */}
        {pending && <ul data-testid="atlas-pending" aria-live="polite" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
          {[progress || (pending.lines.length > 1 ? "Reading what you asked" : pending.lines[0])].map(l => <li key={l} data-testid="atlas-status" style={{ display: "flex", gap: 10, alignItems: "center", fontSize: 14, color: T.ink }}>
            <span aria-hidden className="atlas-spin" style={{ width: 14, height: 14, borderRadius: "50%", border: "2px solid " + T.bg3, borderTopColor: T.greenLine, animation: "spin 0.8s linear infinite", flexShrink: 0 }} />
            {slow ? `Still working: ${l}` : l}</li>)}
          {/* SPEED-3: the words so far, as Atlas writes them; the finished request replaces them. */}
          {words && <li data-testid="atlas-words" style={{ fontSize: 13.5, color: T.ink2, whiteSpace: "pre-wrap", lineHeight: 1.5, maxHeight: 220, overflowY: "auto" }}>{words}</li>}
          <style>{"@keyframes spin{to{transform:rotate(360deg)}}"}</style>
        </ul>}

        {!request && !pending && <>
          {!speech && (
            <button type="button" data-testid="tell-snap-check" onClick={snapCheck}
              style={{ alignSelf: "flex-start", display: "inline-flex", alignItems: "center", gap: 8, background: T.white, border: "1px solid " + T.ink, borderRadius: 10, padding: "8px 14px", color: T.ink, fontSize: 13.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>
              <Camera size={18} /> Snap a check
            </button>
          )}
          {speech && (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
              <span style={{ width: 56 }} aria-hidden="true" />
              <button data-testid="tell-mic" aria-pressed={listening} aria-label={listening ? "Stop listening" : "Start listening"}
                onPointerDown={onDown} onPointerUp={onUp} onContextMenu={e => e.preventDefault()}
                style={{ width: 96, height: 96, borderRadius: "50%", border: "none", background: listening ? T.gold500 || "#C9A84C" : T.greenDk, color: T.onFill,
                  display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", touchAction: "none", boxShadow: listening ? "0 0 0 8px rgba(201,168,76,0.25)" : "none" }}>
                <MicGlyph size={38} />
              </button>
              <button type="button" data-testid="tell-snap-check" onClick={snapCheck} aria-label="Snap a check" title="Snap a check"
                style={{ width: 56, height: 56, borderRadius: "50%", border: "1px solid " + T.ink, background: T.white, color: T.ink, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>
                <Camera size={24} />
              </button>
              </div>
              <div style={{ fontSize: 13, color: T.ink3 }}>{listening ? `Listening. Release, or ${phone ? "tap" : "click"} Stop, when you're done.` : phone ? "Hold to talk, or tap and talk." : "Hold to talk, or click and talk."}</div>
              {listening && <button onClick={stop} style={btn(false)}>Stop</button>}
            </div>
          )}
          <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: T.ink2 }}>{speech ? "What I heard (change anything before you send)" : "Tell me what happened, what to do, or ask"}</span>
            <textarea data-testid="tell-text" value={text + (interim ? (text ? " " : "") + interim : "")} rows={phone ? 6 : 4}
              onChange={e => { setText(e.target.value); setInterim(""); finalText.current = e.target.value; }}
              onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
              placeholder={exampleFor(donor, speech)}
              style={{ width: "100%", boxSizing: "border-box", border: "1px solid " + T.bg3, borderRadius: 10, padding: "10px 12px", fontSize: 16, lineHeight: 1.45, fontFamily: "inherit", color: T.ink, resize: "vertical" }} />
            {!speech && <span data-testid="tell-no-listen" style={{ fontSize: 12, color: T.ink3 }}>{phone ? NO_LISTEN_PHONE_LINE : NO_LISTEN_LINE}</span>}
          </label>
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
            {!speech && SR && <button onClick={() => setSpeech(true)} style={btn(false)}>Talk instead</button>}
            <button data-testid="tell-send" disabled={busy || !(text + interim).trim()} onClick={() => send()} style={{ ...btn(true), flex: phone ? 1 : "0 0 auto" }}>Send</button>
          </div>
          {!listening && !(text + interim).trim() && <div data-testid="atlas-suggested" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <span style={{ fontSize: 12.5, color: T.ink3 }}>Try asking:</span>
            {SUGGESTED_QUESTIONS.map(q => <button key={q} type="button" data-testid="atlas-suggested-question" disabled={busy} onClick={() => send(q)}
              style={{ ...btn(false), minHeight: 32, padding: "4px 10px", fontSize: 12.5 }}>{q}</button>)}
          </div>}
          <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5 }}>I keep no recording, only these words. I send nothing without your yes, and money waits for your tap.</div>
        </>}

        {asking && <section data-testid="atlas-questions" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ fontSize: 14.5, color: T.ink, fontWeight: 700 }}>{request.spoke}</div>
          {request.questions.map((q, qi) => <div key={q.id} role="group" aria-label={q.sentence} data-testid="atlas-question">
            <div style={{ fontSize: 14, color: T.ink, marginBottom: 8 }}>{q.sentence}{q.nearMiss ? <span style={{ color: T.ink3 }}> I didn't find that exact name; these are close.</span> : null}</div>
            {q.options.map((o, i) => {
              const on = answers[q.id] === o.id;
              return <button key={o.id} type="button" data-testid="atlas-choice" autoFocus={qi === 0 && i === 0} disabled={busy} onClick={() => pick(q, o.id)} aria-pressed={on}
                style={{ ...btn(false), display: "block", width: "100%", textAlign: "left", marginBottom: 6, borderColor: on ? T.greenLine : T.bg3, boxShadow: on ? "inset 3px 0 0 " + T.greenLine : "none" }}>
                <div>{o.name}</div>{o.detail && <div style={{ fontSize: 12, fontWeight: 400, color: T.ink3, marginTop: 2 }}>{o.detail}</div>}
              </button>;
            })}
            {q.more > 0 && <div style={{ fontSize: 12, color: T.ink3 }}>{q.more} more have a name like that. Say the whole name to narrow it.</div>}
          </div>)}
          <div style={{ fontSize: 12, color: T.ink3 }}>Nothing is done until you answer. Then I do all of it.</div>
        </section>}

        {request && !asking && <section data-testid="atlas-reply" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {/* ATLAS-11 item 5: AI off is said once, in the header (LIMITED_HEADER), never over an answer. */}
          <div data-testid="atlas-spoke" style={{ fontSize: 15, fontWeight: 700, color: T.ink }}>{request.undoneAt ? "Undone." : request.spoke}</div>
          {taps.length > 1 && <div data-testid="atlas-do-all" style={{ border: "1px solid " + T.greenLine, borderRadius: 10, padding: "10px 12px", display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
            <div style={{ fontSize: 13.5, color: T.ink, lineHeight: 1.45, flex: "1 1 220px" }}>One tap does the {taps.length} things below that wait for you.</div>
            <button data-testid="atlas-do-all-button" disabled={busy} onClick={() => act(`/atlas/${request.id}/all`, { tokens: Object.fromEntries(taps.filter(l => l.token).map(l => [l.id, l.token])) })} style={btn(true)}>Do all of this</button>
          </div>}
          <GroupPlanCard request={request} busy={busy} onGo={go} onDo={() => act(`/atlas/${request.id}/group`)} onDiscard={id => act(`/atlas/actions/${id}/dismiss`)} />
          {(request.fixes || []).map(f => <FixCard key={f.id} fix={f} busy={busy} onApprove={id => fixAct(id, "approve")} onUndo={(id, yes) => fixAct(id, "undo", yes === true)} onKeep={id => putFix({ ...f, id, ask: null })} onDiscard={id => fixAct(id, "discard")} />)}
          <ProposalCard key={(request.proposal && request.proposal.id) || "none"} request={request} busy={busy} onSave={save} onDiscard={() => act(`/atlas/${request.id}/discard`)} />
          <ul data-testid="atlas-lines" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column" }}>
            {lines.map(l => <li key={l.id} data-testid="atlas-line" data-kind={l.kind} data-state={l.state}
              style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "8px 0", borderBottom: "1px solid " + T.hair, fontSize: 14, lineHeight: 1.45, color: T.ink }}>
              <span aria-hidden style={{ width: 16, flexShrink: 0, textAlign: "center", fontWeight: 800, color: l.state === "done" ? T.greenText : l.state === "waiting" ? T.brassText : T.ink3 }}>{STATE_MARK[l.state] || "·"}</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                {linkTarget(l.link) ? <button type="button" data-testid="atlas-line-link" onClick={() => go(l.link)}
                  style={{ background: "none", border: "none", padding: 0, textAlign: "left", font: "inherit", color: l.state === "undone" ? T.ink3 : T.ink, textDecoration: l.state === "undone" ? "line-through" : "underline", textDecorationColor: T.bg3, textUnderlineOffset: 3, cursor: "pointer" }}>{l.line}</button>
                  : <span style={{ color: l.state === "refused" ? T.ink2 : T.ink }}>{l.line}</span>}
                <AtlasAnswer line={l} onGo={go} onAsk={followUp} busy={busy} />
              </span>
              <span style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                {l.undoable && <button type="button" data-testid="atlas-undo" disabled={busy} onClick={() => act(`/atlas/actions/${l.id}/undo`)} style={{ ...btn(false), minHeight: 32, padding: "4px 10px", fontSize: 12.5 }}>Undo</button>}
                {l.waits && l.kind === "draft" && <button type="button" data-testid="atlas-review" onClick={() => go(l.link)} style={{ ...btn(true), minHeight: 32, padding: "4px 10px", fontSize: 12.5 }}>Review</button>}
                {l.waits && TAP_LABEL[l.kind] && <>
                  <button type="button" data-testid={`atlas-tap-${l.kind}`} disabled={busy} onClick={() => (CONFIRMS.has(l.kind) ? setGift(l) : act(`/atlas/actions/${l.id}/yes`, { cardToken: l.token }))} style={{ ...btn(true), minHeight: 32, padding: "4px 10px", fontSize: 12.5 }}>{TAP_LABEL[l.kind]}</button>
                  <button type="button" disabled={busy} onClick={() => act(`/atlas/actions/${l.id}/no`)} style={{ ...btn(false), minHeight: 32, padding: "4px 10px", fontSize: 12.5 }}>{l.kind === "held_back" ? "Discard" : "Not now"}</button>
                </>}
              </span>
            </li>)}
          </ul>
          {/* ATLAS-11 item 3: the follow-up box, under every answer, not only after Tell me more. */}
          <form data-testid="atlas-follow-up" onSubmit={e => { e.preventDefault(); followUp(followText); }} style={{ display: "flex", gap: 8, alignItems: "stretch" }}>
            <input data-testid="atlas-follow-up-text" aria-label="Ask a follow-up" value={followText} onChange={e => setFollowText(e.target.value)} placeholder="Ask a follow-up"
              style={{ flex: 1, minWidth: 0, border: "1px solid " + T.bg3, borderRadius: 10, padding: "8px 12px", fontSize: 15, fontFamily: "inherit", color: T.ink }} />
            <button type="submit" data-testid="atlas-follow-up-send" disabled={busy || followText.trim().length < 3} style={{ ...btn(true), minHeight: 40, padding: "8px 14px" }}>Ask</button>
          </form>
          <div style={{ display: "flex", gap: 10, justifyContent: "space-between", flexWrap: "wrap", borderTop: "1px solid " + T.bg3, paddingTop: 12 }}>
            {!request.undoneAt && (lines.some(l => l.undoable) || (err && again)) ? <button data-testid="tell-undo" disabled={busy} onClick={() => act(`/atlas/${request.id}/undo`)} style={btn(false)}>Undo all of it</button> : <span />}
            <div style={{ display: "flex", gap: 10 }}>
              <button data-testid="atlas-tell-more" disabled={busy} onClick={tellMore} style={btn(false)}>Tell me more</button>
              <button data-testid="tell-done" onClick={onClose} style={btn(true)}>Done</button>
            </div>
          </div>
        </section>}
      </div>
      {gift && <GiftConfirm actionId={gift.id} onClose={() => setGift(null)}
        onDone={() => { if (request) apiFetch(`/atlas/${encodeURIComponent(request.id)}`).then(r => { if (r && r.request) setRequest(r.request); }).catch(() => {}); told({ memoId: request && request.id }); }} />}
    </Modal>
  );
}
