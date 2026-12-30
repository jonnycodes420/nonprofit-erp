// stayIn.jsx · FIX-298. TAB STAYS IN THE WINDOW THAT IS OPEN.
//
// Tab from the last control goes to the first, Shift+Tab from the first to the last. Two empty stops, one before the
// window and one after it, turn the cursor round, so whatever the browser would step on (a frame, a scrolling box)
// is the browser's business. Tab pressed with the cursor still on the page behind comes in too. Lists and calendars a
// window draws in itself are inside the two stops; a menu, list or window opened over it keeps its own cursor.
// Escape is not handled here: a window is always left the way it was.
import { createContext, useContext, useEffect, useRef } from "react";

const STOPS = "a[href],button,input,select,textarea,summary,iframe,[contenteditable=true],[tabindex]";
const OWN = "[role=dialog],[role=menu],[role=listbox],[data-stay-in]";
const HIDE = { position: "fixed", width: 1, height: 1, opacity: 0, outline: "none", pointerEvents: "none" };

function stopsIn(box) {
  return [...box.querySelectorAll(STOPS)].filter(e => e.tabIndex >= 0 && !e.disabled && !e.hasAttribute("data-stay-in") && e.getClientRects().length
    && getComputedStyle(e).visibility !== "hidden"
    && !(e.type === "radio" && !e.checked && e.name && box.querySelector(`input[type=radio][name="${CSS.escape(e.name)}"]:checked`)));
}
const goTo = (box, last) => { if (!box) return; const all = stopsIn(box); ((last ? all[all.length - 1] : all[0]) || box).focus(); };

// Tab from the page behind: called by the window's own key listener, for the top window only.
export function tabComesIn(e, box) {
  const at = document.activeElement;
  if (e.key !== "Tab" || !box || box.contains(at) || (at && at !== document.body && at.closest(OWN))) return;
  e.preventDefault(); goTo(box, e.shiftKey);
}

export const StayIn = ({ box, children }) => <>
  <span tabIndex={0} data-stay-in="" style={HIDE} onFocus={() => goTo(box.current, true)} />
  {children}
  <span tabIndex={0} data-stay-in="" style={HIDE} onFocus={() => goTo(box.current, false)} />
</>;

// For a window that does not use the shared Modal: the cursor goes in when it opens and back where it was when it closes.
export function useStayIn() {
  const box = useRef(null), from = useRef(null);
  if (from.current === null && typeof document !== "undefined") from.current = document.activeElement;
  useEffect(() => {
    if (box.current && !box.current.contains(document.activeElement)) box.current.focus({ preventScroll: true });
    const key = e => tabComesIn(e, box.current);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      const at = document.activeElement, back = from.current;
      if ((!at || at === document.body) && back && back !== document.body && document.contains(back)) back.focus({ preventScroll: true });
    };
  }, []);
  return box;
}

// True inside the signed-in app, whose page is already the `main`: an editor drawn in it is not a second one.
export const InMain = createContext(false);
export function CanvasBox(props) { const Box = useContext(InMain) ? "div" : "main"; return <Box {...props} />; }
