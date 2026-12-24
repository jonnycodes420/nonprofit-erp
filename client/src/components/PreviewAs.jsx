// client/src/components/PreviewAs.jsx · FIX-69 item 1. PREVIEW AS A PERSON, FOR EVERY EDITOR.
//
// The button and its menu: find one of her people (givers, then people who never
// gave), or herself. Moved out of EmailEditor.jsx so the page editor wears the same
// one: what the preview does with the person is the editor's (an email fills its
// fields; a page shows what that person is shown).
import { useState, useEffect, useRef, lazy, Suspense } from "react";
import { retryImport } from "../lib/lazyRetry";
import { railQuietBtn, builderQuiet } from "./StewardEditor";

const PreviewAsMenu = lazy(() => retryImport(() => import("./PreviewAsMenu")));

export default function PreviewAs({ as, onPick, bar = false }) {
  const [open, setOpen] = useState(false);
  // CAMPAIGN-2 item 6: the editors' menu closes on Escape and on a click outside it (BUILDER-1's
  // Fields tab replaced the "+ Field" menu Jarvis found open; this is the menu left in the top bar).
  const boxRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const esc = e => { if (e.key === "Escape") setOpen(false); };
    const away = e => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false); };
    window.addEventListener("keydown", esc); window.addEventListener("mousedown", away);
    return () => { window.removeEventListener("keydown", esc); window.removeEventListener("mousedown", away); };
  }, [open]);
  return (
    <div ref={boxRef} style={{ position: "relative" }}>
      <button type="button" data-testid="preview-as" onClick={() => setOpen(o => !o)} aria-expanded={open}
        style={bar ? builderQuiet(open) : { ...railQuietBtn, padding: "5px 10px" }}>Preview as {as && as.name ? as.name.split(/\s+/)[0] : "you"} {"▾"}</button>
      {open && (
        <Suspense fallback={null}><PreviewAsMenu onPick={p => { onPick(p); setOpen(false); }} /></Suspense>
      )}
    </div>
  );
}

