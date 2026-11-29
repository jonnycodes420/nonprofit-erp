// JourneyReady.jsx · JOURNEYS-5. Three journeys ready to use, beside "Create a
// journey", and the confirm before a journey is turned on.
//
// The three are presets marked `lifecycle` (shared/journeyShape.js). Pressing
// one makes it OFF, with every step editable, through the builder's own
// pressPreset. Turning any journey on first opens a dialog that reads GET /journeys/:id/turn-on,
// which says who is in it, what starts it, and on which day each step lands
// in whose queue. Nothing is turned on until "Turn it on" in the dialog.
import { useState } from "react";
import { T, Modal } from "./shared";
import { apiFetch } from "../api";
import { DonorLink } from "./RecordLink";
import { useLiveRead } from "../lib/liveRead";

const BTN = { font: "inherit", fontSize: 13, fontWeight: 600, borderRadius: 9, padding: "9px 15px", cursor: "pointer", border: "1px solid " + T.bg3, background: "transparent", color: T.ink };
const BTN_GO = { ...BTN, background: T.greenDk, borderColor: T.greenDk, color: T.white, fontWeight: 700 };

export function ReadyJourneys({ presets = [], onPick }) {
  const ready = presets.filter(p => p.lifecycle);
  if (!ready.length) return null;
  return (
    <div data-testid="jb-ready" style={{ marginBottom: 18 }}>
      <div style={{ fontSize: 10.5, fontWeight: 700, color: T.ink3, marginBottom: 8 }}>Ready to use</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 240px), 1fr))", gap: 10 }}>
        {ready.map(p => (
          <button key={p.key} type="button" onClick={() => onPick(p)} data-testid={"jb-ready-" + p.key}
            style={{ background: T.white, border: "1.5px solid " + T.bg3, borderRadius: 12, padding: "12px 15px", minWidth: 0,
                     cursor: "pointer", fontFamily: "inherit", textAlign: "left" }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: T.ink }}>{p.name}</div>
            <div style={{ fontSize: 12, color: T.ink3, marginTop: 3, lineHeight: 1.45 }}>{p.blurb}</div>
            <div style={{ fontSize: 11.5, color: T.greenDk, fontWeight: 700, marginTop: 6 }}>{p.touches}</div>
          </button>
        ))}
      </div>
      <div style={{ fontSize: 12, color: T.ink3, marginTop: 8, lineHeight: 1.5 }}>
        Each one arrives off. Every email in it is a draft from your own saved copy in Emails, which you can change first, and every other step is a task on the Thread.
      </div>
    </div>
  );
}

// The confirm. It reads GET /journeys/:id/turn-on, and reads it again when a
// step or a plan is saved while it is open, so "who is in it" stays true.
export function TurnOnDialog({ id, busy, onConfirm, onClose }) {
  const [showAll, setShowAll] = useState(false);
  const { data: plan, error } = useLiveRead("journey.turn-on", ["task", "person"],
    () => apiFetch(`/journeys/${encodeURIComponent(id)}/turn-on`), [id]);
  if (!plan) {
    return (
      <Modal onClose={onClose} title="Turn on this journey">
        <div data-testid="jb-turn-on-reading" role="status" style={{ fontSize: 13.5, color: T.ink }}>
          {error ? (error.message || "Steward could not read what it would do. Try again in a minute.") : "Reading what it would do…"}
        </div>
      </Modal>
    );
  }
  const people = plan.inIt?.people || [];
  return (
    <Modal onClose={onClose} title={`Turn on "${plan.journey?.name || "this journey"}"`}>
      <div data-testid="jb-turn-on" style={{ fontSize: 13.5, color: T.ink, lineHeight: 1.6 }}>
        <p style={{ marginTop: 0 }} data-testid="jb-turn-on-starts">{plan.starts}</p>
        <p data-testid="jb-turn-on-in-it" style={{ fontWeight: 600 }}>{plan.inIt?.sentence}</p>
        {people.length > 0 && (
          <div style={{ maxHeight: 160, overflowY: "auto", marginBottom: 10 }}>
            {(showAll ? people : people.slice(0, 5)).map(p => (
              <div key={p.id} style={{ fontSize: 12.5, padding: "4px 0", borderBottom: "1px solid " + T.bg3 }}>
                <DonorLink id={p.id} style={{ color: T.ink, fontWeight: 600 }}>{p.name}</DonorLink>
                <span style={{ color: T.ink3 }}> · {p.next}</span>
              </div>
            ))}
            {people.length > 5 && !showAll && (
              <button type="button" onClick={() => setShowAll(true)} style={{ ...BTN, border: "none", padding: "4px 0", color: T.greenDk }}>Show all {people.length}</button>
            )}
          </div>
        )}
        <p style={{ marginBottom: 6 }}>{plan.exampleSentence}</p>
        <ol data-testid="jb-turn-on-steps" style={{ margin: "0 0 10px", paddingLeft: 20 }}>
          {(plan.steps || []).map(s => (
            <li key={s.seq} data-kind={s.kind} style={{ fontSize: 12.5, marginBottom: 6 }}>{s.sentence}</li>
          ))}
        </ol>
        {plan.nothingSends && <p data-testid="jb-turn-on-nothing-sends" style={{ fontSize: 12.5, color: T.ink3 }}>{plan.nothingSends}</p>}
      </div>
      <div style={{ display: "flex", gap: 10, marginTop: 14, flexWrap: "wrap" }}>
        <button type="button" data-testid="jb-turn-on-confirm" style={BTN_GO} disabled={busy} onClick={onConfirm}>
          {busy ? "Turning it on…" : "Turn it on"}
        </button>
        <button type="button" style={BTN} onClick={onClose}>Not yet</button>
      </div>
    </Modal>
  );
}
