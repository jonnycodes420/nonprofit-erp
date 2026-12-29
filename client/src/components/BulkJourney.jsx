// components/BulkJourney.jsx · DATES-1. "Add to a journey" on the Donors list's
// bulk bar: pick a journey, see who will start and who will not and why, then
// start. The server starts each person through the same path the profile's
// "Add to a journey" uses; one that takes more than a few seconds runs on the
// queue and this dialog follows its progress. One Undo for the batch, for 30 days.
// FIX-206: it may be closed while people are starting (the journey's page shows
// the add too), and it makes the add's id before it sends, so a press whose
// answer was lost is looked up, never guessed at.
import { useContext, useEffect, useRef, useState } from "react";
import { apiFetch } from "../api";
import { Figure, FigureContext } from "./Figure";
import { errorMessage } from "../lib/domainError";
import { Modal, T } from "./shared";
import { useLive } from "../lib/liveRead";   // FIX-71 item 2

const POLL_MS = 1500;
const btn = { background: T.greenDk, border: "none", borderRadius: 8, padding: "9px 16px", color: T.onFill, fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" };
const quiet = { background: "none", border: "none", padding: "9px 6px", color: T.ink3, fontSize: 13, cursor: "pointer", fontFamily: "inherit", textDecoration: "underline", textUnderlineOffset: 3 };
const fmt = n => Number(n || 0).toLocaleString("en-US");

function Lines({ lines, testid, title = "Who won't start, and why" }) {
  if (!lines || !lines.length) return null;
  return (
    <div data-testid={testid} style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 10 }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: T.ink3 }}>{title}</div>
      {lines.map(l => <div key={l.reason} data-testid={testid + "-line"} data-reason={l.reason} style={{ fontSize: 13, color: T.ink, lineHeight: 1.45 }}>{l.sentence}</div>)}
    </div>
  );
}

// The server's sentence, with the numbers that open their people (FIX-206).
export function AddSentence({ add }) {
  const ctx = useContext(FigureContext);
  if (!Array.isArray(add.parts)) return add.sentence;
  return (
    <FigureContext.Provider value={{ ...ctx, panelZ: Math.max(ctx.panelZ || 0, 1300) }}>
      {add.parts.map((p, i) => (typeof p === "string" ? <span key={i}>{p}</span>
        : <Figure key={i} variant="inline" why={false} value={p.value} unit={p.unit} source={p.source}
            label={p.source.key === "journey-add-started" ? "Started this journey" : "Not reached"} />))}
    </FigureContext.Provider>
  );
}
const newAddId = () => "jb_" + Array.from(crypto.getRandomValues(new Uint8Array(10)), b => b.toString(16).padStart(2, "0")).join("");
const wait = ms => new Promise(r => setTimeout(r, ms));
// No answer came back, or one from in front of Steward (a server that stopped mid-press): the add may be there or not.
const noAnswer = e => !e || !e.status || (e.status >= 500 && !e.sentence);
// The add by its id: itself, or null when it was never made. Throws when Steward still can't be reached.
async function findAdd(id) {
  for (let i = 0; ; i++) {
    try { return await apiFetch(`/journeys/batches/${encodeURIComponent(id)}`); }
    catch (e) {
      if (e && e.status === 404) return null;
      if (i >= 4) throw e;
      await wait(1500);
    }
  }
}

export function BulkAddToJourney({ ids, disabled, onDone }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" data-testid="bulk-add-to-journey" onClick={() => setOpen(true)} disabled={disabled || !ids.length}
        style={{ background: "transparent", border: "1px solid " + T.gold500, borderRadius: 8, padding: "7px 12px", color: T.gold500, fontSize: 12, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap" }}>
        Add to a journey
      </button>
      {open && <BulkJourneyModal ids={ids} onClose={() => setOpen(false)} onDone={onDone} />}
    </>
  );
}

function BulkJourneyModal({ ids: idsAtOpen, onClose, onDone }) {
  // The people checked when it opened: the list reloading behind the dialog
  // must not change who the preview and the start are about.
  const [ids] = useState(() => idsAtOpen.slice());
  const [journeys, setJourneys] = useState(null);
  const [pick, setPick] = useState("");
  const [preview, setPreview] = useState(null);
  const [batch, setBatch] = useState(null);
  const [undone, setUndone] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const alive = useRef(true);
  const press = useRef({});   // the id of the add for the journey picked: pressing Start again is the same add
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    // FLOWS-1 item 1: each journey with, for these people, who can start it
    // and why not, so a row is either choosable or says why on itself.
    apiFetch("/journeys/batch-options", { method: "POST", body: JSON.stringify({ donorIds: ids }) })
      .then(r => { if (alive.current) setJourneys((r && r.journeys) || []); })
      .catch(e => { if (alive.current) { setJourneys([]); setErr((e && e.sentence) || errorMessage(e, "Steward could not load your journeys.")); } });
  }, [ids]);
  useEffect(() => {
    if (!pick) { setPreview(null); return; }
    setPreview(null); setErr("");
    apiFetch(`/journeys/${encodeURIComponent(pick)}/batch/preview`, { method: "POST", body: JSON.stringify({ donorIds: ids }) })
      .then(r => { if (alive.current) setPreview(r); })
      .catch(e => { if (alive.current) setErr((e && e.sentence) || errorMessage(e, "Steward could not work out who would start.")); });
  }, [pick, ids]);
  // A batch on the queue: follow it until it is done.
  useEffect(() => {
    if (!batch || batch.status !== "running") return undefined;
    const t = setTimeout(() => {
      apiFetch(`/journeys/batches/${encodeURIComponent(batch.batchId)}`)
        .then(r => { if (alive.current) { setBatch(r); if (r.status !== "running" && onDone) onDone(r); } })
        .catch(() => { if (alive.current) setBatch(b => ({ ...b })); });   // FIX-206: asked again; it carries on without this box
    }, POLL_MS);
    return () => clearTimeout(t);
  }, [batch, onDone]);

  const start = async () => {
    if (!pick || busy) return;
    setBusy(true); setErr("");
    if (press.current.journey !== pick) press.current = { journey: pick, id: newAddId() };
    const id = press.current.id;
    let r = null, say = "";
    try { r = await apiFetch(`/journeys/${encodeURIComponent(pick)}/batch`, { method: "POST", body: JSON.stringify({ donorIds: ids, batchId: id }) }); }
    catch (e) {
      if (!noAnswer(e)) say = e.sentence || errorMessage(e, "Nobody was started.");
      else {
        try { r = await findAdd(id); if (!r) say = "Steward lost the connection before it started anybody. Try again."; }
        catch { say = "Steward can't be reached, so it can't say yet whether anybody started. Press Start again when you're back online. Nobody starts twice."; }
      }
    }
    if (r && r.status !== "running" && onDone) onDone(r);   // TRUST-3 item 4: the batch goes with it, so a page that closes this dialog can say what happened
    if (!alive.current) return;
    if (r) setBatch(r);
    setErr(say); setBusy(false);
  };
  const undo = async () => {
    if (!batch || busy) return;
    setBusy(true); setErr("");
    try { const r = await apiFetch(`/journeys/batches/${encodeURIComponent(batch.batchId)}/undo`, { method: "POST", body: "{}" }); setUndone(r); if (onDone) onDone(); }
    catch (e) { setErr((e && e.sentence) || errorMessage(e, "That did not undo.")); }
    setBusy(false);
  };

  const running = batch && batch.status === "running";
  const pct = running && batch.asked ? Math.round((batch.done / batch.asked) * 100) : 0;
  const footer = (
    <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
      {!batch && <button type="button" onClick={onClose} style={quiet}>Cancel</button>}
      {!batch && <button type="button" data-testid="bulk-journey-start" onClick={start} disabled={!preview || !preview.willStart || busy}
        style={{ ...btn, opacity: !preview || !preview.willStart || busy ? 0.5 : 1 }}>
        {busy ? "Starting…" : preview ? `Start ${fmt(preview.willStart)} ${preview.willStart === 1 ? "person" : "people"}` : "Start"}
      </button>}
      {batch && !running && !undone && batch.canUndo && batch.started > 0 && <button type="button" data-testid="bulk-journey-undo" onClick={undo} disabled={busy} style={quiet}>{busy ? "Undoing…" : "Undo"}</button>}
      {batch && <button type="button" data-testid="bulk-journey-close" onClick={onClose} style={btn}>{running ? "Close" : "Done"}</button>}
    </div>
  );
  return (
    <Modal onClose={onClose} title="Add to a journey" subtitle={`${fmt(ids.length)} ${ids.length === 1 ? "person" : "people"} checked`} width={520} footer={footer} ariaLabel="Add to a journey">
      <div data-testid="bulk-journey" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {!batch && <>
          <div style={{ fontSize: 12, fontWeight: 700, color: T.ink3 }}>Which journey</div>
          {!journeys && <div style={{ fontSize: 13, color: T.ink3 }}>Loading your journeys…</div>}
          {journeys && journeys.length > 0 && <div role="radiogroup" aria-label="Which journey" data-testid="bulk-journey-rows" style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 280, overflowY: "auto" }}>
            {journeys.map(j => {
              const on = pick === j.id;
              return (
                <button key={j.id} type="button" role="radio" aria-checked={on} aria-disabled={!j.canPick}
                  data-testid="bulk-journey-row" data-journey={j.id} data-can-pick={j.canPick ? "1" : "0"}
                  onClick={() => { if (j.canPick) setPick(j.id); }}
                  style={{ textAlign: "left", background: on ? T.bg : T.white, border: "1px solid " + (on ? T.greenLine : T.bg3), borderRadius: 9,
                    padding: "9px 12px", cursor: j.canPick ? "pointer" : "default", fontFamily: "inherit", display: "flex", flexDirection: "column", gap: 2 }}>
                  <span style={{ fontSize: 13.5, fontWeight: 700, color: j.canPick ? T.ink : T.ink3 }}>{j.name}{j.stateNote && j.state !== "running" ? <span style={{ fontWeight: 400, color: T.ink3 }}> · {j.stateNote}</span> : null}</span>
                  <span data-testid="bulk-journey-row-why" style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.4 }}>{j.why}</span>
                </button>
              );
            })}
          </div>}
          {journeys && !journeys.length && <div style={{ fontSize: 13, color: T.ink3 }}>Make a journey first, in Journeys. Then come back and add these people to it.</div>}
          {pick && !preview && !err && <div style={{ fontSize: 13, color: T.ink3 }}>Working out who would start…</div>}
          {preview && <div data-testid="bulk-journey-preview" style={{ background: T.bg, border: "1px solid " + T.bg3, borderRadius: 10, padding: "12px 14px" }}>
            <div data-testid="bulk-journey-sentence" style={{ fontSize: 14, color: T.ink, lineHeight: 1.5, fontWeight: 600 }}>{preview.sentence}</div>
            {preview.breakdown && <div data-testid="bulk-journey-breakdown" style={{ fontSize: 13, color: T.ink, marginTop: 6 }}>{preview.breakdown}</div>}
            {preview.anchorNote && <div data-testid="bulk-journey-anchor" style={{ fontSize: 12.5, color: T.ink3, marginTop: 4 }}>{preview.anchorNote}</div>}
            {Array.isArray(preview.people) && preview.people.length > 1 && <div data-testid="bulk-journey-people" style={{ display: "flex", flexDirection: "column", gap: 2, marginTop: 8, maxHeight: 160, overflowY: "auto" }}>
              {preview.people.map(p => <div key={p.id} data-testid="bulk-journey-person" data-can-start={p.canStart ? "1" : "0"} style={{ fontSize: 12.5, color: p.canStart ? T.ink : T.ink3 }}>{p.name} · {p.sentence}</div>)}
            </div>}
            <Lines lines={preview.lines} testid="bulk-journey-skips" />
            {preview.runsAsJob && <div data-testid="bulk-journey-job-note" style={{ fontSize: 12.5, color: T.ink3, marginTop: 10 }}>That is a big list, so it runs in the background. You can watch it here, and you can close this and come back.</div>}
          </div>}
        </>}
        {running && <div data-testid="bulk-journey-progress">
          <div style={{ fontSize: 14, color: T.ink, marginBottom: 8 }}>{batch.sentence}</div>
          <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} style={{ height: 8, background: T.bg2, borderRadius: 99, overflow: "hidden" }}>
            <div style={{ width: pct + "%", height: "100%", background: T.greenDk, transition: "width .4s" }} />
          </div>
          <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 10 }}>You can close this. The journey's page in Journeys shows how far it has got.</div>
        </div>}
        {batch && !running && !undone && <div data-testid="bulk-journey-result">
          <div data-testid="bulk-journey-result-sentence" style={{ fontSize: 14, color: T.ink, fontWeight: 600, lineHeight: 1.5 }}><AddSentence add={batch} /></div>
          <Lines lines={batch.lines} testid="bulk-journey-result-skips" title="Who didn't start, and why" />
          {batch.canUndo && batch.started > 0 && <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 10 }}>Nothing was sent. You can undo this for 30 days, here or from the journey in Journeys.</div>}
        </div>}
        {undone && <div data-testid="bulk-journey-undone" style={{ fontSize: 14, color: T.ink, lineHeight: 1.5 }}>{undone.sentence}</div>}
        {err && <div role="alert" style={{ fontSize: 13, color: T.ink }}>{err}</div>}
      </div>
    </Modal>
  );
}

// The adds to one journey that are running, stopped, or can still be undone, for
// the journey's own page.
const onPage = b => b.status === "running" || (b.canUndo && (b.started > 0 || b.status === "stopped"));
export function JourneyBatches({ journeyId }) {
  const [rows, setRows] = useState([]);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState("");
  const load = () => apiFetch("/journeys/batches").then(r => setRows(((r && r.batches) || []).filter(b => b.journeyId === journeyId && onPage(b)))).catch(() => setRows([]));
  useEffect(() => { load(); }, [journeyId]);   // eslint-disable-line react-hooks/exhaustive-deps
  useLive("journeys.batches", ["task"], load);
  const moving = rows.some(b => b.status === "running" || b.status === "undoing");
  useEffect(() => {   // FIX-206: one that is going is followed, a little less often than in the box
    if (!moving) return undefined;
    const t = setTimeout(load, 2 * POLL_MS);
    return () => clearTimeout(t);
  }, [rows, moving]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!rows.length && !msg) return null;
  const undo = async b => {
    setBusy(b.batchId);
    try { const r = await apiFetch(`/journeys/batches/${encodeURIComponent(b.batchId)}/undo`, { method: "POST", body: "{}" }); setMsg(r.sentence || ""); }
    catch (e) { setMsg((e && e.sentence) || errorMessage(e, "That did not undo.")); }
    setBusy(""); load();
  };
  return (
    <div data-testid="journey-batches" style={{ fontSize: 12.5, color: T.ink2, display: "flex", flexDirection: "column", gap: 4, marginTop: 8 }}>
      {rows.map(b => <div key={b.batchId} data-testid="journey-batch" data-status={b.status}><AddSentence add={b} /> {b.from} {b.canUndo && <button type="button" onClick={() => undo(b)} disabled={busy} data-testid="journey-batch-undo" style={{ ...quiet, padding: 0, fontSize: 12.5 }}>{busy === b.batchId ? "Undoing…" : "Undo"}</button>}</div>)}
      {msg && <div data-testid="journey-batch-said">{msg}</div>}
    </div>
  );
}
