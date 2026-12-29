// inputs/letterChoice.jsx · FIX-238. WHICH LETTER PRINTS.
//
// The box, Preview, the PDF and the Word file all read this one choice, and it is always sent by id, never as
// "nothing chosen": the server and the browser each guessed what that meant, and guessed differently, so the box
// named her letter while Steward's printed. It starts on the letter the server says prints (`startId`), and it
// never moves off a letter by itself while that letter exists.
import { useCallback, useRef, useState } from "react";
import { apiFetch } from "../../api";
import { useLive } from "../../lib/liveRead";
import { T } from "../shared";

const EMPTY = { list: [], startId: null, id: null, state: "loading" };
export const LETTER_GONE = "That letter was deleted. Choose another.";

export function useLetterChoice() {
  const [d, setD] = useState(EMPTY);
  const asked = useRef(0), usualNext = useRef(false), hereNext = useRef(false);
  // `to: "usual"` moves the box to the usual letter (she has just chosen one); `gone` empties it until she chooses.
  // `here`: she deleted a letter on this screen, which said what the usual one is now, so the box goes there.
  const reload = useCallback(({ to = null, gone = null, live = false, here = false } = {}) => {
    const mine = ++asked.current;
    if (to === "usual") usualNext.current = true;   // kept if a re-read for somebody else's change overtakes this one
    if (here) hereNext.current = true;   // the same: the live re-read of her own delete lands on a slower one
    return apiFetch("/acknowledgments/templates").then(r => {
      if (mine !== asked.current) return;
      const toUsual = usualNext.current; usualNext.current = false;
      const mineGone = hereNext.current; hereNext.current = false;
      const list = r.templates || [], has = id => list.some(t => t.id === id);
      // An answer without startId is an older server's, and its list can leave out the letter that would print.
      if (!r.startId || !has(r.startId)) return setD({ ...EMPTY, state: "failed" });
      setD(was => {
        const kept = toUsual ? r.startId : has(was.id) && was.id !== gone ? was.id : null;
        const waiting = !kept && (gone || was.state === "gone" || (live && was.id && !mineGone));   // deleted elsewhere: she chooses again, it never moves by itself
        return { list, startId: r.startId, id: kept || (waiting ? null : r.startId), state: waiting ? "gone" : "ready" };
      });
    }).catch(() => {
      if (mine !== asked.current) return;
      usualNext.current = false; hereNext.current = false;
      setD(was => was.state === "ready" ? was : { ...EMPTY, state: "failed" });   // a re-read that fails keeps the choice she made; the server refuses a deleted letter
    });
  }, []);
  // A letter added, renamed, deleted or made the usual one, in another tab too: the list is read again, the choice stays.
  useLive("letters.choice", ["org"], () => reload({ live: true }));
  const t = d.list.find(x => x.id === d.id) || null;
  return {
    list: d.list, id: t ? t.id : null, name: t ? t.name : "", state: d.state, reload,
    noneUsual: d.startId === "standard" && d.list.length > 1,
    pick: id => setD(x => ({ ...x, id, state: "ready" })),
    // The chosen letter was deleted meanwhile: say so, read the list again, print nothing.
    gone: e => {
      if (!e || e.status !== 404 || e.error !== "Template not found") return false;
      setD(x => x.id === d.id ? { ...x, id: null, state: "gone" } : x);   // she may have chosen another while it was asked for
      reload({ gone: d.id });
      return true;
    },
  };
}

const label = t => t.builtIn ? `${t.name} (Steward's letter)` : `${t.name}${t.from_word ? " (from Word)" : ""}`;

export function LetterBox({ letters, style, testId, onPick }) {
  return (
    <select value={letters.id || ""} onChange={e => { letters.pick(e.target.value); if (onPick) onPick(); }} style={{ ...style, maxWidth: "100%" }} aria-label="Letter template" data-testid={testId}>
      {!letters.id && <option value="" disabled>{letters.state === "loading" ? "Loading…" : letters.state === "failed" ? "No letters loaded" : "Choose a letter"}</option>}
      {letters.list.map(t => <option key={t.id} value={t.id}>{label(t)}</option>)}
    </select>
  );
}

// What stands under the box. `here` is true on the screen where the usual letter is chosen.
export function LetterChoiceLine({ letters, here = false }) {
  if (letters.state === "failed") return <div role="status" style={{ fontSize: 13, color: T.ink }} data-testid="letters-not-loaded">Your letters couldn't be loaded, so nothing can be printed yet. Reload the page.</div>;
  if (!letters.noneUsual || letters.id !== "standard") return null;
  return <div style={{ fontSize: 12, color: T.ink3 }} data-testid="letters-none-usual">None of your letters is set as the usual one, so this starts on Steward's. {here ? "Set yours below." : "Set yours in Communications, under Letters."}</div>;
}
