// IMPORT-13 · FOUR CHOICES A MESSY MIGRATION ASKS, EACH ONCE FOR THE FILE.
// HONOR-1: and one per flag the file carries about people (deceased, do not contact, do not ask for money, do not mail,
// do not email), from a column or a note, ticked by default (shared/importPersonFlags.js).
// Dates Steward couldn't read, people with only an email, gifts changed since
// the last import, and notes that read like a flag. Each lists its rows; the
// default is outlined (it stands unless she chooses), a choice is filled.
// The questions come from shared/importGiftRules.js and server/imports/knownGifts.js.
import { useState } from "react";
import { T } from "../shared";

export const FILE_CHOICE_IDS = ["matchRows", "unreadableDates", "emailOnly", "changedGifts", "noteFlags", "numberFormat", "lostLines", "identicalRows", "headerLine", "grantSponsor", "emailGifts", "lateDays", "emailList"];   // FIX-76 item 3: identical rows, two gifts or one   // IMPORT-14: 1.234,56 or 1,234.56; SAFE-3: lines an unclosed quote swallowed
const usd = c => (c == null ? "" : (c < 0 ? "-$" : "$") + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const btn = (on, suggested) => ({ background: on ? T.greenDk : T.white, color: on ? T.onFill : T.ink, border: on ? "none" : suggested ? "1px dashed " + T.greenLine : "1px solid " + T.bg3,
  borderRadius: 9, padding: "6px 12px", fontWeight: 800, fontSize: 12.5, cursor: "pointer", fontFamily: "inherit" });
const rowWords = (q, r) => {
  const where = r.line != null ? `${r.sheet && r.sheet !== "Sheet1" ? `${r.sheet} ` : ""}row ${r.line}` : (r.sheet && r.sheet !== "Sheet1" ? r.sheet : "In the file");
  if (q.id === "unreadableDates") return `${where}: ${r.who || "someone"}, ${usd(r.cents)}, "${r.words}"`;
  if (q.id === "matchRows") return `${where}: ${r.who}, ${usd(r.cents)}, ${r.day}, "${r.words}"`;   // FIX-268
  if (q.id === "emailOnly") return `${where}: ${r.email}${r.cents != null ? `, ${usd(r.cents)}` : ""}`;
  if (q.id === "changedGifts") return `${where}: ${r.who}, ${r.sentence}`;
  if (q.id === "lostLines") return `Line ${r.line}: "${r.text}"`;   // SAFE-3 item 2
  if (q.id === "identicalRows") return `${r.sheet && r.sheet !== "Sheet1" ? `${r.sheet} ` : ""}rows ${r.lines.join(", ")}: ${r.who || "someone"}, ${usd(r.cents)}, ${r.date || "no date"}`;   // FIX-76 item 3
  if (q.id === "numberFormat") return `${r.header}: "${r.eu.join('", "')}" and "${r.us.join('", "')}"`;
  return `${where}: ${r.name}, "${r.note}"`;
};

// FIX-112: an answer she types (which organization sent these grants), taken when she says so
function TypedAnswer({ q, value, setAnswer, disabled }) {
  const [text, setText] = useState(value);
  const send = () => { if (text.trim()) setAnswer({ [q.id]: text.trim() }); };
  return (<>
    <input data-testid={`sheet-choice-${q.id}-input`} aria-label={q.label || q.text} value={text} disabled={disabled} autoComplete="off" onChange={e => setText(e.target.value)}
      onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); send(); } }}
      style={{ flex: "1 1 220px", minWidth: 0, font: "inherit", fontSize: 13, padding: "7px 10px", border: "1px solid " + T.bg3, borderRadius: 8, background: T.bgCard, color: T.ink }} />
    <button type="button" data-testid={`sheet-choice-${q.id}-save`} disabled={disabled || !text.trim()} title={text.trim() ? undefined : "Type the organization's name first"} onClick={send} style={btn(!!text.trim(), false)}>Use this name</button>
  </>);
}

// FIX-153: the cells of a do-not column Steward couldn't read. Nothing to press: she fixes the file, or leaves it.
export function UnreadMarks({ list }) {
  if (!list) return null;
  return (
    <div data-testid="sheet-unread-marks" style={{ background: T.white, border: "1px solid " + T.gold500, borderRadius: 10, padding: "12px 14px" }}>
      <div style={{ fontSize: 13, fontWeight: 800, color: T.ink, margin: "0 0 6px" }}>{list.text}</div>
      <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5 }}>{list.hint}</div>
      <details style={{ marginTop: 6, fontSize: 12, color: T.ink }}>
        <summary style={{ cursor: "pointer" }}>{list.count === 1 ? "See the row" : `See the ${list.count.toLocaleString("en-US")} rows`}</summary>
        {list.rows.map((r, i) => <div key={i} data-testid="sheet-unread-marks-row">{rowWords({}, { ...r, note: `${r.header}: ${r.value}` })}</div>)}
        {list.count > list.rows.length && <div>{`and ${(list.count - list.rows.length).toLocaleString("en-US")} more`}</div>}
      </details>
    </div>
  );
}

// FIX-144: the rows that mention a death and mark nobody. Nothing to press, and it never holds up the import.
export function DeathsHeld({ list }) {
  if (!list) return null;
  return (
    <div data-testid="sheet-deaths-held" style={{ background: T.white, border: "1px solid " + T.gold500, borderRadius: 10, padding: "12px 14px" }}>
      <div style={{ fontSize: 13, fontWeight: 800, color: T.ink, margin: "0 0 6px" }}>{list.text}</div>
      <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5 }}>{list.hint}</div>
      <details style={{ marginTop: 6, fontSize: 12, color: T.ink }}>
        <summary style={{ cursor: "pointer" }}>{list.count === 1 ? "See the row" : `See the ${list.count.toLocaleString("en-US")} rows`}</summary>
        {list.rows.map((r, i) => <div key={i} data-testid="sheet-deaths-held-row" style={{ marginTop: 4 }}>{rowWords({}, { ...r, note: r.words.join('", "') })}{r.why ? `. ${r.why}` : ""}</div>)}
        {list.count > list.rows.length && <div>{`and ${(list.count - list.rows.length).toLocaleString("en-US")} more`}</div>}
      </details>
    </div>
  );
}

// FIX-189: emails that are nobody in Steward yet. Nothing to press: it says what is remembered.
export function KeptAddresses({ list }) {
  if (!list) return null;
  return (
    <div data-testid="sheet-kept-addresses" style={{ background: T.white, border: "1px solid " + T.gold500, borderRadius: 10, padding: "12px 14px" }}>
      <div style={{ fontSize: 13, fontWeight: 800, color: T.ink, margin: "0 0 6px" }}>{list.text}</div>
      <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5 }}>{list.hint}</div>
      <details open style={{ marginTop: 6, fontSize: 12, color: T.ink }}>
        <summary style={{ cursor: "pointer" }}>{list.count === 1 ? "See the email" : `See the ${list.count.toLocaleString("en-US")} emails`}</summary>
        {list.rows.map((r, i) => <div key={i} style={{ overflowWrap: "anywhere" }}>{`row ${r.line}: ${r.email}`}</div>)}
        {list.count > list.rows.length && <div>{`and ${(list.count - list.rows.length).toLocaleString("en-US")} more`}</div>}
      </details>
    </div>
  );
}

export function FileChoices({ questions = [], answers = {}, setAnswer, disabled }) {
  // FIX-212: the last two are drawn by EmailAndLate.jsx
  const qs = questions.filter(q => (FILE_CHOICE_IDS.includes(q.id) && !["emailGifts", "lateDays"].includes(q.id)) || q.kind === "personFlag" || q.kind === "emailList");   // FIX-189: one for each list
  if (!qs.length) return null;
  return qs.map(q => {
    const chosen = answers[q.id];
    return (
      <div key={q.id} data-testid={`sheet-choice-${q.id}`} style={{ background: T.white, border: "1px solid " + T.gold500, borderRadius: 10, padding: "12px 14px" }}>
        <div style={{ fontSize: 13, fontWeight: 800, color: T.ink, margin: "0 0 6px" }}>{q.text}</div>
        {q.hint && <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5 }}>{q.hint}</div>}
        {q.rows && <details style={{ marginTop: 6, fontSize: 12, color: T.ink }}>
          <summary style={{ cursor: "pointer" }}>{q.id === "numberFormat" ? "See the amounts" : `See the ${q.count === 1 ? (q.id === "lostLines" ? "line" : "row") : `${q.count.toLocaleString("en-US")} ${q.id === "lostLines" ? "lines" : "rows"}`}`}</summary>
          {(q.rows || []).map((r, i) => <div key={i} data-testid={`sheet-choice-${q.id}-row`}>{rowWords(q, r)}</div>)}
          {q.count > (q.rows || []).length && <div>{`and ${(q.count - q.rows.length).toLocaleString("en-US")} more`}</div>}
        </details>}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8, alignItems: "center" }}>
          {q.kind === "text" && <TypedAnswer q={q} value={chosen || ""} setAnswer={setAnswer} disabled={disabled} />}
          {(q.options || []).map(o => (
            <button type="button" key={o.key} data-testid={`sheet-choice-${q.id}-${o.key}`} aria-pressed={chosen === o.key} disabled={disabled}
              data-suggested={!chosen && o.key === q.default ? "1" : undefined} style={btn(chosen === o.key, !chosen && o.key === q.default)}
              onClick={() => setAnswer({ [q.id]: o.key })}>{o.label}</button>))}
          {!chosen && q.default && <span style={{ fontSize: 12, color: T.ink3 }}>{`Steward suggests "${(q.options.find(o => o.key === q.default) || {}).label}"; it stands unless you choose.`}</span>}
        </div>
      </div>
    );
  });
}
