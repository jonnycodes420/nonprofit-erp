// components/JourneyFieldDate.jsx · FIX-116. A journey that starts from a date
// she keeps herself: its three settings, the card of people it will start for,
// the same people in the dialog that turns it on, and the list behind each count.
// Who, when and every word come from the server's one read (server/outreach/
// journeyFieldDate.js, shared/fieldDate.js); nothing here works out a date.
import { useState } from "react";
import { T, Modal } from "./shared";
import { apiFetch } from "../api";
import { DonorLink } from "./RecordLink";
import { useLiveRead } from "../lib/liveRead";
import { FIELD_DATE_LEAD_MAX, HOW_OFTEN, fieldDateSentence } from "../../../shared/fieldDate.js";

const LINK = { background: "none", border: "none", padding: 0, font: "inherit", fontWeight: 600, color: T.greenText, textDecoration: "underline", textUnderlineOffset: 3, cursor: "pointer" };
const BTN = { font: "inherit", fontSize: 13, fontWeight: 600, borderRadius: 9, padding: "8px 15px", cursor: "pointer", border: "1px solid " + T.bg3, background: T.white, color: T.ink };
const CARD = { border: "1px solid " + T.bg3, borderRadius: 14, padding: "14px 16px", background: T.white, color: T.ink };

export function FieldDateFields({ tf, setTf, data, tid, LBL, INP, onAddDate }) {
  const dates = data.dateFields || [];
  const gone = tf.fieldId && !dates.some(d => d.id === tf.fieldId);
  const was = gone && (data.journeys || []).find(j => (j.triggerFilters || {}).fieldId === tf.fieldId);
  if (!dates.length && !gone) {
    return (
      <div data-testid={tid + "-no-dates"} style={{ ...CARD, marginTop: 12 }}>
        <div style={{ fontSize: 14.5, fontWeight: 700 }}>You don't keep any dates of your own yet.</div>
        <div style={{ fontSize: 13, color: T.ink3, lineHeight: 1.55, marginTop: 3 }}>Add one, like Pledge visit or Wedding anniversary, and it appears on every profile.</div>
        {onAddDate && <button type="button" data-testid={tid + "-add-date"} onClick={onAddDate}
          style={{ ...BTN, marginTop: 12, background: T.greenDk, borderColor: T.greenDk, color: T.onFill, fontWeight: 700 }}>Add a date</button>}
      </div>
    );
  }
  const label = (dates.find(d => d.id === tf.fieldId) || {}).label || (was && was.fieldDate && was.fieldDate.label) || "";
  return (
    <>
      <div data-testid={tid + "-field-date"} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 12, marginTop: 12 }}>
        <label style={{ display: "block" }}>
          <span style={LBL}>Which date</span>
          <select data-testid={tid + "-field-date-which"} value={tf.fieldId || ""} style={INP} onChange={e => setTf("fieldId", e.target.value)}>
            <option value="">Pick a date</option>
            {dates.map(d => <option key={d.id} value={d.id}>{d.label}</option>)}
            {gone && <option value={tf.fieldId}>{label ? `${label} (archived)` : "An archived date"}</option>}
          </select>
        </label>
        <label style={{ display: "block" }}>
          <span style={LBL}>Start this many days before</span>
          <input data-testid={tid + "-field-date-lead"} type="number" inputMode="numeric" min="0" max={FIELD_DATE_LEAD_MAX} step="1" style={INP} placeholder="0, on the day"
            value={tf.daysBefore || ""} onChange={e => { const d = parseInt(e.target.value, 10); setTf("daysBefore", Number.isInteger(d) && d > 0 ? Math.min(FIELD_DATE_LEAD_MAX, d) : ""); }} />
        </label>
        <label style={{ display: "block" }}>
          <span style={LBL}>How often</span>
          <select data-testid={tid + "-field-date-often"} value={tf.every === "year" ? "year" : "once"} style={INP} onChange={e => setTf("every", e.target.value === "year" ? "year" : "")}>
            {HOW_OFTEN.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>
        </label>
      </div>
      <div data-testid={tid + "-field-date-sentence"} style={{ fontSize: 13.5, color: T.ink3, lineHeight: 1.55, marginTop: 10 }}>{fieldDateSentence(label, tf)}</div>
    </>
  );
}

function People({ rows }) {
  return rows.map((p, i) => (
    <div key={p.id} data-testid="jb-date-person" style={{ padding: "9px 0", borderTop: i ? "1px solid " + T.bg3 : "none" }}>
      <div style={{ display: "flex", gap: 12, justifyContent: "space-between", alignItems: "baseline" }}>
        <DonorLink id={p.id} style={{ color: T.greenText, fontWeight: 600, fontSize: 14, minWidth: 0, overflowWrap: "anywhere" }}>{p.name}</DonorLink>
        <span style={{ fontSize: 13.5, color: T.ink, textAlign: "right", overflowWrap: "anywhere", maxWidth: "50%" }}>{p.date}</span>
      </div>
      {p.line && <div style={{ fontSize: 12.5, marginTop: 1, color: p.startsToday ? T.brassText : T.ink3, fontWeight: p.startsToday ? 600 : 400 }}>{p.line}</div>}
    </div>
  ));
}

// The people behind "See all 41", "See who" and "Fix them".
function DatePeople({ path, onClose }) {
  const { data: list, error } = useLiveRead("journey.date-list", ["task", "person"], () => apiFetch(path), [path]);
  return (
    <Modal onClose={onClose} title={list ? list.title : "Reading the list…"}>
      <div data-testid="jb-date-list" style={{ fontSize: 13.5, color: T.ink }}>
        {error ? <div role="alert">{error.message || "Steward could not read the list. Try again in a minute."}</div>
          : list && list.people.length ? <People rows={list.people} /> : list ? "Nobody is on this list now." : null}
        {list && list.count > list.people.length && <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 8 }}>The first {list.people.length.toLocaleString("en-US")} of {list.count.toLocaleString("en-US")}.</div>}
      </div>
    </Modal>
  );
}
const pathOf = (id, tf, audience) => `/journeys/${encodeURIComponent(id)}/field-date?` + new URLSearchParams({
  ...(tf ? { filters: JSON.stringify(tf) } : {}), ...(audience ? { audience: JSON.stringify(audience) } : {}) });

// Under the live preview: who has the date coming up, on the settings as they stand on screen.
export function FieldDateCard({ journeyId, tf, audience }) {
  const [rows, setRows] = useState(null);
  const path = pathOf(journeyId, tf, audience);
  const { data: card, error } = useLiveRead("journey.date-people", ["task", "person"], () => apiFetch(path), [path]);
  if (error && !card) return <div data-testid="jb-date-card" role="alert" style={{ ...CARD, fontSize: 13, color: T.ink3 }}>Steward could not read who has this date. Try again in a minute.</div>;
  if (!card || card.needsField || card.archived) return null;   // an archived date is said once, under the journey's name
  return (
    <div data-testid="jb-date-card" style={CARD}>
      <div data-testid="jb-date-title" style={{ fontSize: 15.5, fontWeight: 700, lineHeight: 1.35, marginBottom: card.people.length ? 4 : 0 }}>{card.title}</div>
      {card.nobody && <div style={{ fontSize: 13, color: T.ink3, lineHeight: 1.55, marginTop: 3 }}>{card.nobody}</div>}
      <People rows={card.people} />
      {card.more && <button type="button" data-testid="jb-date-all" style={{ ...LINK, fontSize: 13, padding: "4px 0 8px" }} onClick={() => setRows("coming")}>{card.more}</button>}
      {card.leftOut.map((l, i) => (
        <div key={l.key} data-testid={"jb-date-out-" + l.key} style={{ fontSize: 13, color: T.ink3, lineHeight: 1.55, borderTop: "1px solid " + T.bg3, padding: "9px 0", marginTop: i || card.people.length ? 0 : 10 }}>
          {l.sentence}{l.key !== "unreadable" && <>{" "}<button type="button" style={LINK} onClick={() => setRows(l.key)}>{l.action}</button></>}
          {l.note && <div>{l.note}</div>}
          {l.key === "unreadable" && <div><button type="button" style={{ ...BTN, marginTop: 8 }} onClick={() => setRows(l.key)}>{l.action}</button></div>}
        </div>
      ))}
      {rows && <DatePeople path={path + "&rows=" + rows} onClose={() => setRows(null)} />}
    </div>
  );
}

// The middle of "Turn on": the same people, on the journey's saved settings.
export function TurnOnPeople({ journeyId, card }) {
  const [all, setAll] = useState(false);
  if (card.needsField || card.archived) return <p style={{ marginTop: 0 }}>{card.sentence || "Pick the date it starts from, and save, before you turn it on."}</p>;
  return (
    <>
      <p data-testid="jb-turn-on-starts" style={{ margin: "0 0 14px" }}>{card.dialog.sentence}</p>
      <div data-testid="jb-turn-on-people" style={{ background: T.bg, borderRadius: 12, padding: "12px 16px 6px", margin: "0 0 14px" }}>
        {card.people.length ? (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "baseline" }}>
              <span data-testid="jb-turn-on-count" style={{ fontWeight: 700 }}>{card.dialog.count}</span>
              <span style={{ fontSize: 12.5, color: T.ink3, textAlign: "right" }}>{card.label}</span>
            </div>
            <People rows={card.people} />
            {card.more && <button type="button" style={{ ...LINK, fontSize: 13, padding: "2px 0 8px" }} onClick={() => setAll(true)}>{card.more}</button>}
          </>
        ) : (
          <div style={{ paddingBottom: 6 }}><div style={{ fontWeight: 700 }}>{card.title}</div><div style={{ color: T.ink3 }}>{card.nobody}</div></div>
        )}
      </div>
      <p data-testid="jb-turn-on-nothing-sends" style={{ fontSize: 12.5, color: T.ink3, marginBottom: 0 }}>{card.dialog.note}</p>
      {all && <DatePeople path={pathOf(journeyId) + "rows=coming"} onClose={() => setAll(false)} />}
    </>
  );
}
