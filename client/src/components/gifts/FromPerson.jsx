// FromPerson.jsx · FLOWS-7 (W-1112-Volunteers-03X). WHO THE GIFT IS FROM.
//
// The top-level "Record a gift" From box offered only "+ New person" for a
// donor typed in full, so the path it offered made a duplicate and split his
// history. Its suggestions were a browser <datalist> over a plain substring
// search, which a reader (or a walk) may never see. Now the matches are on
// the page, from the Donors list's own person search (/donors/pick
// match=person: personMatch, names first, an archived record labelled), and
// "+ New person" sits below them. Choosing New for a name that is exactly
// someone's asks first: "There's already a Bertrand Saltonstall. Use that record?"
import { useEffect, useState } from "react";
import { T } from "../shared";
import { usePeoplePicker, personNamed } from "../../lib/people";

const SHOWN = 6;
const plain = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/\s+/g, " ");
// Is what she typed this person's name, or the start of each word of it? The search also finds people by part of a word, an
// employer, a household or a phone: "Ann Lee" finds Joann Leeds, and "Acme Foundation" finds whoever works there.
const sameName = (typed, d) => plain(typed) === plain(d.name);
const startsName = (typed, d) => {
  const left = plain(d.name).split(/[\s-]+/);
  return plain(typed).split(" ").every(w => { const i = left.findIndex(x => x.startsWith(w)); if (i >= 0) left.splice(i, 1); return i >= 0; });
};
const rowBtn = { display: "flex", justifyContent: "space-between", gap: 10, width: "100%", textAlign: "left", background: T.white, border: "none",
  borderTop: "1px solid " + T.hair, padding: "7px 10px", fontSize: 13, color: T.ink, cursor: "pointer", fontFamily: "inherit" };
const linkBtn = { background: "none", border: "none", padding: "6px 0 0", color: T.greenText, fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" };

// value: the typed text; chosen: the person picked ({ id, name }) or null; onMark: told who is marked and not picked, or null.
export default function FromPerson({ value, chosen, onType, onChoose, onMark, onNew, newPersonOk, inputStyle, testid, boxRef = null }) {
  const typed = String(value || "").trim();
  const picking = typed && !(chosen && chosen.name === value);
  const [rows, pending, failed] = usePeoplePicker(picking ? typed : "", { match: "person", limit: SHOWN, enabled: !!picking });
  const [already, setAlready] = useState(null);   // the person on file with exactly this name
  // FIX-192: the keyboard picks too. The arrows move the mark and Enter picks the marked person. With nobody marked, Enter
  // picks the only match when it is who she typed (sameName, or startsName for somebody already on the screen). Otherwise it
  // marks the first, so she sees who it would be before it is anybody. Pressed before the matches are in, it waits for the
  // answer to the words it was pressed on. A key held down counts once.
  const [marked, setMarked] = useState(null), [entered, setEntered] = useState(null);   // entered: the words Enter was pressed on
  const list = picking ? rows.slice(0, SHOWN) : [], at = list.findIndex(d => d.id === marked);
  useEffect(() => { setMarked(null); setEntered(null); }, [value]);
  const markedNow = list[at] || null;
  useEffect(() => { onMark && onMark(markedNow && { id: markedNow.id, name: markedNow.name }); }, [markedNow && markedNow.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const choose = d => { setAlready(null); onChoose({ id: d.id, name: d.name }); };
  const enter = seen => { if (list.length === 1 && (sameName(typed, list[0]) || (seen && startsName(typed, list[0])))) choose(list[0]); else if (list.length) setMarked(list[0].id); };
  useEffect(() => { if (entered && entered === typed && !pending) { setEntered(null); enter(false); } }, [entered, pending, typed]);   // eslint-disable-line react-hooks/exhaustive-deps
  const onKey = e => {
    if (!picking || e.nativeEvent.isComposing) return;
    if (e.key === "Enter") { e.preventDefault(); if (e.repeat) return; if (at >= 0) choose(list[at]); else if (pending) setEntered(typed); else enter(true); }
    else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && list.length) { e.preventDefault(); setMarked(list[e.key === "ArrowDown" ? (at + 1) % list.length : (at <= 0 ? list.length : at) - 1].id); }
  };
  const askNew = async () => {
    const same = await personNamed(typed).catch(() => null);
    if (same) { setAlready(same); return; }
    onNew(typed);
  };
  return (
    <>
      <input value={value} onChange={e => { setAlready(null); onType(e.target.value); }} placeholder="Search people on file, or type a new name"
        ref={boxRef} data-testid={testid + "-who"} style={inputStyle} autoComplete="off" role="combobox" aria-expanded={!!(picking && rows.length)} aria-controls={testid + "-matches"} onKeyDown={onKey}
        aria-activedescendant={list[at] ? `${testid}-match-${at}` : undefined} />
      {picking && rows.length > 0 && (
        <div id={testid + "-matches"} role="listbox" data-testid={testid + "-matches"} style={{ border: "1px solid " + T.bg3, borderRadius: 8, marginTop: 4, overflow: "hidden" }}>
          {list.map((d, i) => (
            <button type="button" role="option" id={`${testid}-match-${i}`} aria-selected={i === at} key={d.id} data-testid={testid + "-match"} data-person={d.id}
              onClick={() => choose(d)} style={{ ...rowBtn, borderTop: i ? rowBtn.borderTop : "none", ...(i === at ? { background: T.bg2, boxShadow: `inset 3px 0 0 ${T.mark}` } : {}) }}>
              <span style={{ fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{d.name}</span>
              <span style={{ color: T.ink3, fontSize: 12, flexShrink: 0 }}>{d.archived ? "Archived · " : ""}{d.email || [d.city, d.state].filter(Boolean).join(", ")}</span>
            </button>
          ))}
        </div>
      )}
      {picking && !pending && rows.length === 0 && <div role={failed ? "alert" : undefined} style={{ fontSize: 12, color: T.ink3, marginTop: 4 }}>{failed ? "The search did not answer. Type again to try once more." : <>Nobody on file matches “{typed}”.</>}</div>}
      {already ? (
        <div data-testid={testid + "-already"} role="alert" style={{ border: "1px solid " + T.gold300, background: T.gold50, borderRadius: 10, padding: 10, marginTop: 6, display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ fontSize: 13, color: T.ink }}>There's already a {already.name}. Use that record?</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" data-testid={testid + "-already-use"} onClick={() => { onChoose({ id: already.id, name: already.name }); setAlready(null); }}
              style={{ background: T.greenDk, color: T.onFill, border: "none", borderRadius: 8, padding: "7px 12px", fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>Use {already.name}</button>
            <button type="button" data-testid={testid + "-already-new"} onClick={() => { setAlready(null); onNew(typed); }}
              style={{ background: T.white, color: T.ink, border: "1px solid " + T.bg3, borderRadius: 8, padding: "7px 12px", fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>No, add a new person</button>
          </div>
        </div>
      ) : newPersonOk && picking && !pending && (
        <button type="button" data-testid={testid + "-new-person"} onClick={askNew} style={linkBtn}>+ New person: '{typed}'</button>
      )}
    </>
  );
}
