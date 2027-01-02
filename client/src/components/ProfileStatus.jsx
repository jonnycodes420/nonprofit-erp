// PARITY-1 Part 1 · the top of the donor profile.
//
// StatusTags     the giving level, lifecycle and Retained tags under the name.
//                Each opens the list of donors with that tag.
// ClosenessLine  "Warm: gave twice this year, came to the gala, ..." The word is
//                ENGAGE-1's band in words; each fact opens its rows.
// ProfileGlance  First gift, Largest gift and Average gift beside the four
//                tiles above it, then the highlights and the next action.
//
// Everything comes from GET /donors/:id/status (routes/profileStatus.js), and
// every number and tag carries the source its rows come from.
import { useContext, useEffect, useRef, useState } from "react";
import { apiFetch } from "../api";
import { useLiveRev } from "../lib/liveRead";   // FIX-66 item 6
import { T, Modal, fmtFull } from "./shared";
import { Figure, FigureContext } from "./Figure";
import MetricBreakdownPanel from "./MetricBreakdownPanel";
import { displayDate } from "../../../shared/displayDate";
import { birthdayLabel } from "../../../shared/birthday.js";
import { countLabel } from "../../../shared/countWords.js";

// FIX-27 Part 5: `stepKey` moves whenever a next step is saved, so the
// summary's Next line is read again with the rail and The Ask, no reload.
// JOBS-1: while what follows a change is still running on the queue
// (`updating`), the summary is read again a moment later, a few times, until
// it is current.
// FLOWS-1 item 6: an id the server says is gone (merged away or deleted) is
// never read again, by this profile or the next one opened on it. It kept
// polling every 2 s after a merge, and each read was a 404.
const GONE = new Map();   // donorId -> { gone, keptId, keptName }
// It says so with a window event, and useDonorGone below is how a screen hears it.
const GONE_EVENT = "steward:donor-gone";
const sayGone = (donorId, g) => { try { window.dispatchEvent(new CustomEvent(GONE_EVENT, { detail: { donorId, ...g } })); } catch { /* no window */ } };
// FIX-146: `hold`: this page's own Merge window is open, with its result and its Undo, so she isn't moved until she closes it.
// If they are still gone then, she is.
export function useDonorGone(donorId, onGone, hold = false) {
  const cb = useRef(onGone); cb.current = onGone;
  useEffect(() => {
    if (!donorId || hold) return undefined;
    const on = e => { if (e.detail && e.detail.donorId === donorId && cb.current) cb.current(e.detail); };
    window.addEventListener(GONE_EVENT, on);
    if (GONE.has(donorId) && cb.current) cb.current({ donorId, ...GONE.get(donorId) });
    return () => window.removeEventListener(GONE_EVENT, on);
  }, [donorId, hold]);
}
// FIX-146: her Undo put a merge back, so whoever it had merged away may be read again. A read that left before the Undo and
// comes back "gone" after it is old news (BACK counts them).
const BACK = new Map(), BACK_EVENT = "steward:donor-back";
export function donorBack(donorId) {
  GONE.delete(donorId); BACK.set(donorId, (BACK.get(donorId) || 0) + 1);
  try { window.dispatchEvent(new CustomEvent(BACK_EVENT, { detail: { donorId } })); } catch { /* no window */ }
}
// FIX-90: one read of a person's status is out at a time. What asks while it is out shares ONE read that leaves when it is
// back, so the answer is after every change that asked for it, and a record merged away is found gone once, not by two
// reads that left together. null = gone.
const asks = new Map();   // donorId -> { now, next }
function startStatus(id) {
  if (GONE.has(id)) { asks.delete(id); return Promise.resolve(null); }
  const a = { now: null, next: null }, backs = BACK.get(id);
  a.now = apiFetch(`/donors/${id}/status`).catch(e => {
    if (!e || e.status !== 404) throw e;
    if (BACK.get(id) !== backs) return null;
    const b = e.body || e;
    const g = { gone: b.gone || "deleted", keptId: b.keptId || null, keptName: b.keptName || null };
    GONE.set(id, g);
    sayGone(id, g);
    return null;
  }).finally(() => { if (asks.get(id) === a && !a.next) asks.delete(id); });
  asks.set(id, a);
  return a.now;
}
function askStatus(id) {
  const a = asks.get(id);
  if (!a) return startStatus(id);
  if (!a.next) a.next = a.now.catch(() => {}).then(() => startStatus(id));
  return a.next;
}
export function useDonorStatus(donorId, refreshKey, stepKey) {
  const [status, setStatus] = useState(null);
  const [back, setBack] = useState(0);   // FIX-146: read again once an Undo brings them back
  useEffect(() => {
    const on = e => { if (e.detail && e.detail.donorId === donorId) setBack(n => n + 1); };
    window.addEventListener(BACK_EVENT, on);
    return () => window.removeEventListener(BACK_EVENT, on);
  }, [donorId]);
  // FIX-66 item 6 (Jarvis, 17-18 Dec: after a gift was deleted the profile still said "thank them for the $18.18 gift"
  // and "New, gave once"): the status re-reads on any change to this person or a gift, whoever's write it was, not only
  // when the profile's own refresh moved. The worker's later step (the thank-you closed) arrives the same way.
  const rev = useLiveRev("profile.status", ["gift", "person", "totals", "draft", "task", "pledge"], donorId ? { person: donorId } : null);
  useEffect(() => {
    let live = true, timer = null, tries = 0;
    if (!donorId) return undefined;
    if (GONE.has(donorId)) { setStatus(null); return undefined; }
    const read = () => askStatus(donorId).then(s => {
      if (!live) return;
      setStatus(s || null);
      if (s && s.updating && tries++ < 15 && !GONE.has(donorId)) timer = setTimeout(read, 2000);
    }).catch(() => { if (live) setStatus(null); });
    read();
    return () => { live = false; clearTimeout(timer); };
  }, [donorId, refreshKey, stepKey, back]);
  // The live re-read is its own: it never cancels the profile's read above (both are after the write, so either answer
  // is fresh). Cancelling it made a gift's edit wait for two round trips before the status moved.
  const seenRev = useRef(rev), shownId = useRef(donorId);
  shownId.current = donorId;
  useEffect(() => {
    if (!donorId || rev === seenRev.current || GONE.has(donorId)) return;
    seenRev.current = rev;
    const id = donorId;
    askStatus(id).then(s => { if (shownId.current === id && !GONE.has(id)) setStatus(s || null); }).catch(() => {});
  }, [rev]);   // eslint-disable-line react-hooks/exhaustive-deps
  return status;
}

// A word that opens rows: the tag pills and the facts in the closeness line.
function Opens({ source, title, explanation, children, style, testid, onSelectDonor: given }) {
  const [open, setOpen] = useState(false);
  const { openPerson } = useContext(FigureContext);
  const onSelectDonor = given || openPerson;
  return (
    <>
      <button type="button" data-testid={testid} data-source-key={source && source.key} onClick={() => setOpen(true)}
        title={explanation} style={{ background: "transparent", border: "none", padding: 0, cursor: "pointer", font: "inherit", color: "inherit", ...style }}>
        {children}
      </button>
      {open && <MetricBreakdownPanel open onClose={() => setOpen(false)} title={title} explanation={explanation} source={source}
        onSelectDonor={onSelectDonor ? row => { setOpen(false); onSelectDonor(row.donorId); } : undefined} />}
    </>
  );
}

const TAG_TONE = {
  level: { background: T.wash, color: T.ink, border: `1px solid ${T.bg3}` },
  lifecycle: { background: T.white, color: T.ink, border: `1px solid ${T.bg3}` },
  retained: { background: T.white, color: T.ink, border: `1px solid ${T.bg3}` },
};

// POLISH-3 · the tags as separate chips, so the header can put them on one
// line with the record's tags and groups and fold the extras into "+3".
export function statusTagItems(status, onOpenDonor) {
  if (!status || !status.tags || !status.tags.length) return [];
  return status.tags.map(t => (
    <Opens key={"st:" + t.key} source={t.source} title={`Donors tagged ${t.label}`} explanation={t.sentence} testid={`dp-tag-${t.key}`} onSelectDonor={onOpenDonor}
      style={{ fontSize: 10.5, fontWeight: 700, padding: "3px 10px", borderRadius: 99, whiteSpace: "nowrap",
        ...(t.key === "lapsed" ? { background: T.gold100, color: T.brassText, border: `1px solid ${T.gold300}` } : TAG_TONE[t.kind]) }}>
      {t.label}
    </Opens>
  ));
}

export function StatusTags({ status, onOpenDonor }) {
  if (!status || !status.tags || !status.tags.length) return null;
  return (
    <div data-testid="dp-status-tags" style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 5 }}>
      {status.tags.map(t => (
        <Opens key={t.key} source={t.source} title={`Donors tagged ${t.label}`} explanation={t.sentence} testid={`dp-tag-${t.key}`} onSelectDonor={onOpenDonor}
          style={{ fontSize: 10.5, fontWeight: 700, padding: "3px 10px", borderRadius: 99,
            ...(t.key === "lapsed" ? { background: T.gold100, color: T.brassText, border: `1px solid ${T.gold300}` } : TAG_TONE[t.kind]) }}>
          {t.label}
        </Opens>
      ))}
    </div>
  );
}

// FIX-33 · "2 rows from your import couldn't be read. See them". Admins only
// (the server sends `importRefusals` to an admin and to nobody else); the link
// opens the rows themselves, with the line number and why each was refused.
const REASON_WORDS = {
  unparseable_amount: "the amount could not be read",
  unparseable_date: "the date could not be read",
  future_date: "the date is in the future",
  no_amount: "no amount",
  zero_amount: "the amount is zero",
  match_unpaid: "it is a match the company hasn't paid",
};
export function ImportRefusalsLine({ status }) {
  const r = status && status.importRefusals;
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState(null);
  if (!r) return null;
  const show = () => {
    setOpen(true);
    if (!rows) apiFetch(r.rowsPath).then(setRows).catch(() => setRows({ rows: [], unavailable: "The rows could not be loaded just now." }));
  };
  return (
    <div data-testid="dp-import-refusals" style={{ fontSize: 12, color: T.ink3, marginTop: 3, lineHeight: 1.45 }}>
      {r.line}{" "}
      <button type="button" data-testid="dp-import-refusals-open" onClick={show}
        style={{ background: "transparent", border: "none", padding: 0, cursor: "pointer", font: "inherit", color: T.greenText, fontWeight: 700, textDecoration: "underline" }}>
        See them
      </button>
      {open && (
        <Modal onClose={() => setOpen(false)} width={620} title="Rows that couldn't be read" subtitle={r.line}>
          {!rows && <div style={{ fontSize: 13, color: T.ink3 }}>Loading the rows.</div>}
          {rows && rows.unavailable && <div style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5 }}>{rows.unavailable}</div>}
          {rows && !rows.unavailable && !rows.rows.length && <div style={{ fontSize: 13, color: T.ink2 }}>None of the kept rows carry this person's name.</div>}
          {rows && rows.rows && rows.rows.length > 0 && (
            <div data-testid="dp-import-refusals-rows" style={{ display: "grid", gap: 8, maxHeight: 420, overflowY: "auto" }}>
              {rows.rows.map((x, i) => (
                <div key={i} style={{ border: `1px solid ${T.bg3}`, borderRadius: 8, padding: "8px 10px", fontSize: 12.5, lineHeight: 1.5 }}>
                  <div style={{ fontWeight: 700, color: T.ink }}>Line {x.line ?? "?"}: {REASON_WORDS[x.reason] || (x.reason || "could not be read").replace(/_/g, " ")}</div>
                  <div style={{ color: T.ink3 }}>{x.importName}</div>
                  <div style={{ color: T.ink2, wordBreak: "break-word" }}>
                    {Object.entries(x.raw || {}).filter(([, v]) => String(v ?? "").trim() !== "").map(([k, v]) => `${k.trim()}: ${v}`).join(" · ")}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}

export function ClosenessLine({ status, onOpenDonor }) {
  const c = status && status.closeness;
  // FIX-33: a booked meeting shows even when there is no closeness word yet.
  if (!c) return status && status.meetingSet
    ? <div data-testid="dp-meeting-set" style={{ fontSize: 12.5, color: T.greenText, fontWeight: 700, marginTop: 5 }}>{status.meetingSet.sentence}.</div>
    : null;
  return (
    <div data-testid="dp-closeness" style={{ fontSize: 12.5, color: T.ink3, marginTop: 5, lineHeight: 1.5 }}>
      {/* FIX-88: with no fact beside it, the word says what it measures */}
      {!c.facts.length && "Engagement: "}
      {status.updating
        ? <span data-testid="dp-closeness-updating" title="Steward is recomputing this after the latest change." style={{ fontWeight: 700, color: T.ink3 }}>Updating…</span>
        : <span title={c.sentence} style={{ fontWeight: 700, color: c.key === "cooling" ? T.brassText : T.ink }}>{c.label}</span>}
      {c.facts.length ? (status.updating ? " · " : ": ") : ""}
      {c.facts.map((f, i) => (
        <span key={i}>
          {i ? ", " : ""}
          {/* POLISH-5: the sentence's period rides with its last fact, so it never wraps onto a line alone */}
          <span data-testid={i === c.facts.length - 1 ? "dp-closeness-last" : undefined} style={i === c.facts.length - 1 ? { whiteSpace: "nowrap" } : undefined}>
            <Opens source={f.source} title={f.text.charAt(0).toUpperCase() + f.text.slice(1)} explanation={c.sentence} testid={`dp-closeness-fact-${i}`} onSelectDonor={onOpenDonor}
              style={{ textDecoration: "underline dotted", textUnderlineOffset: 3, color: T.ink2, whiteSpace: "normal" }}>{f.text}</Opens>{i === c.facts.length - 1 ? "." : ""}
          </span>
        </span>
      ))}
      {status.meetingSet && <span data-testid="dp-meeting-set" style={{ fontWeight: 700, color: T.greenText }}> {status.meetingSet.sentence}.</span>}
    </div>
  );
}

function Tile({ label, figure, kind = "money", sub }) {
  return (
    <div style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 12, padding: "12px 14px", minWidth: 0 }}>
      <div style={{ fontSize: 9, fontWeight: 700, color: T.ink3, marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 800, fontFamily: "var(--font-serif)", lineHeight: 1.1, color: T.ink }}>
        {figure.value === null || figure.value === undefined
          ? <span data-blank="" style={{ fontSize: 12.5, fontWeight: 400, color: T.ink3, fontFamily: "var(--font-sans)" }}>No gifts yet</span>
          : <Figure value={figure.value} kind={kind} label={figure.label || label} definition={figure.sentence} source={figure.source}
              figureKey={"profile.glance." + label.toLowerCase().replace(/\s+/g, "-")} variant="inline" />}
      </div>
      {sub && <div style={{ fontSize: 11, color: T.ink3, marginTop: 3 }}>{sub}</div>}
    </div>
  );
}

// POLISH-1 · the average says what it is the average OF, and in words what
// came off it or is not in it, so Lifetime, the count and the average foot.
function averageSub(a) {
  if (!a || !a.count) return null;
  const bits = [`of ${countLabel(a.count, "gift")}`];
  if (a.refunds > 0) bits.push(`after ${a.refundWords || `${fmtFull(a.refundCents / 100)} returned`}`);   // DEFINE-1: refunds.js words, money returned on gifts refunded
  if (a.importedCents > 0) bits.push(`not counting ${fmtFull(a.importedCents / 100)} given before Steward`);
  return bits.join(", ");
}

const monthOf = d => (d ? displayDate(d).replace(/ \d{1,2},/, "") : null);

export function ProfileGlance({ status, onOpenDonor, birthday }) {
  const [why, setWhy] = useState(false);
  if (!status) return null;
  // FIX-22: the birthday was stored and shown nowhere a person looks first.
  const bday = birthday ? birthdayLabel(birthday.month, birthday.day, birthday.year) : "";
  const g = status.glance || {};
  return (
    <div data-testid="dp-glance" style={{ padding: "8px 20px 4px 24px", flexShrink: 0 }}>
      {g.first && (
        <div className="donor-stat-grid" style={{ display: "grid", gridTemplateColumns: "repeat(3,minmax(0,1fr))", gap: 10 }}>
          <Tile label="First gift" figure={g.first} sub={g.first.value != null ? monthOf(g.first.date) : null} />
          <Tile label="Largest gift" figure={g.largest} sub={g.largest && g.largest.value != null ? monthOf(g.largest.date) : null} />
          <Tile label="Average gift" figure={g.average} sub={averageSub(g.average)} />
        </div>
      )}
      {bday && (
        <div data-testid="dp-glance-birthday" style={{ marginTop: 8, fontSize: 13, color: T.ink2 }}>
          Birthday: {bday}
        </div>
      )}
      {/* PARITY-3 — the volunteer line, opening the shifts it adds up. */}
      {status.volunteer && (
        <div data-testid="dp-glance-volunteer" style={{ marginTop: 8, fontSize: 13, color: T.ink2 }}>
          <Opens source={status.volunteer.source} title={status.volunteer.sentence} explanation={status.volunteer.sentence} testid="dp-glance-volunteer-open" onSelectDonor={onOpenDonor}
            style={{ textAlign: "left", textDecoration: "underline dotted", textUnderlineOffset: 3 }}>{status.volunteer.line}</Opens>
        </div>
      )}
      {status.highlights && status.highlights.length > 0 && (
        <div data-testid="dp-highlights" style={{ marginTop: 10, background: T.white, border: "1px solid " + T.bg3, borderRadius: 12, padding: "10px 14px" }}>
          <div style={{ fontSize: 9, fontWeight: 700, color: T.ink3, marginBottom: 6 }}>Highlights</div>
          <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gap: 4 }}>
            {status.highlights.map(h => (
              <li key={h.key} style={{ fontSize: 13, color: T.ink2, lineHeight: 1.45 }}>
                <Opens source={h.source} title={h.text} explanation="The gifts this fact is drawn from." testid={`dp-highlight-${h.key}`} onSelectDonor={onOpenDonor}
                  style={{ textAlign: "left", textDecoration: "underline dotted", textUnderlineOffset: 3 }}>{h.text}</Opens>
              </li>
            ))}
          </ul>
        </div>
      )}
      {status.next && (
        <div data-testid="dp-next-line" style={{ marginTop: 10, fontSize: 13.5, color: T.ink, lineHeight: 1.5 }}>
          <span style={{ fontWeight: 600 }}>{status.next.text}</span>{" "}
          <button type="button" data-testid="dp-next-why" onClick={() => setWhy(w => !w)} aria-expanded={why}
            style={{ background: "transparent", border: "none", padding: 0, color: T.greenText, fontWeight: 700, fontSize: 12.5, cursor: "pointer", fontFamily: "inherit" }}>
            Why?
          </button>
          {why && (
            <div data-testid="dp-next-why-text" style={{ fontSize: 12.5, color: T.ink3, marginTop: 4 }}>
              {status.next.why}{status.next.ask && !status.next.ask.noAsk ? ` ${status.next.ask.sentence}` : ""}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// PROFILE-1 (header) · the glance's pieces, each where the new profile reads
// it: the highlights on the Overview, and the next line with its Why? inside
// the ask card. The tiles went to the header (ProfileHeaderFigures.jsx), the
// birthday to the line under the name, the volunteer line to the rail.
export function Highlights({ status, onOpenDonor }) {
  if (!status || !status.highlights || !status.highlights.length) return null;
  return (
    <div data-testid="dp-highlights" style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 12, padding: "12px 16px" }}>
      <div style={{ fontSize: 10, fontWeight: 800, color: T.ink3, marginBottom: 6 }}>Highlights</div>
      <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gap: 4 }}>
        {status.highlights.map(h => (
          <li key={h.key} style={{ fontSize: 13, color: T.ink2, lineHeight: 1.45 }}>
            <Opens source={h.source} title={h.text} explanation="The gifts this fact is drawn from." testid={`dp-highlight-${h.key}`} onSelectDonor={onOpenDonor}
              style={{ textAlign: "left", textDecoration: "underline dotted", textUnderlineOffset: 3 }}>{h.text}</Opens>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function NextLine({ status }) {
  const [why, setWhy] = useState(false);
  if (!status || !status.next) return null;
  return (
    <div data-testid="dp-next-line" style={{ fontSize: 13, color: T.ink, lineHeight: 1.5 }}>
      <span style={{ fontWeight: 600 }}>{status.next.text}</span>{" "}
      <button type="button" data-testid="dp-next-why" onClick={() => setWhy(w => !w)} aria-expanded={why}
        style={{ background: "transparent", border: "none", padding: 0, color: T.greenText, fontWeight: 700, fontSize: 12.5, cursor: "pointer", fontFamily: "inherit" }}>
        Why?
      </button>
      {why && (
        <div data-testid="dp-next-why-text" style={{ fontSize: 12.5, color: T.ink3, marginTop: 4 }}>
          {status.next.why}{status.next.ask && !status.next.ask.noAsk ? ` ${status.next.ask.sentence}` : ""}
        </div>
      )}
    </div>
  );
}

export function VolunteerLine({ status, onOpenDonor, color }) {
  if (!status || !status.volunteer) return null;
  return (
    <Opens source={status.volunteer.source} title={status.volunteer.sentence} explanation={status.volunteer.sentence} testid="dp-glance-volunteer-open" onSelectDonor={onOpenDonor}
      style={{ textAlign: "left", textDecoration: "underline dotted", textUnderlineOffset: 3, color }}>{status.volunteer.line}</Opens>
  );
}
