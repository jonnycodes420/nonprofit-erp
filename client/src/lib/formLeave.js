// client/src/lib/formLeave.js · FORMS-1 item 1. A FORM THAT OPENS IN PLACE ASKS BEFORE IT DROPS HER TYPING.
//
// Fleet (10 to 14 Dec): "Typing into Add Gift or Add Pledge and pressing Cancel discards instantly with no
// warning and nothing saved." "Gift form refresh loses input silently." "Organization settings discards
// silently." Those forms are drawn in place on the page, not in the shared Modal, so no guard saw them:
// Cancel closed them at once, and a refresh or Back asked only when SAFE-EDIT-1's snapshot said the values
// had moved, and that snapshot took anything typed in the first 400 ms after opening as the form's own
// starting values (a walker that types at once was never asked).
//
// Now such a form marks its box with dirtyGuard's data-form-guard (guardProps below), so a keystroke in it is
// unsaved work by the same rule as the Your words form and every dialog: Back, a rail link and Settings'
// sections ask through leaveIfClean, and a refresh or closing the tab asks through the browser's own
// beforeunload. Its Cancel and Escape go through leave(), which asks "Leave without saving?" in Steward's own
// dialog when she has typed (or `dirty` says the form has changed), and closes it at once when she hasn't.
// Its own Save clears the typing (api.js hands the landed write to formSaved). A click outside one of these
// forms does not close it, so it loses nothing and asks nothing.
import { useCallback, useEffect, useRef } from "react";
import { typedInto, askLeave, formSaved } from "./dirtyGuard";
import { quietly } from "./chunkReload.js";   // FIX-68: a background chunk never reopens the page

export function useFormLeave(onClose, dirty = false) {
  const box = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;
  const changed = useRef(dirty);
  changed.current = !!dirty;
  const asking = useRef(false);
  // FIX-66 item 5: the form keeps a local draft, and gets it back when it opens again (lib/formDraft.js).
  useEffect(() => {
    let live = true, stop = null;
    quietly(() => import("./formDraft")).then(m => { if (live) stop = m.watchForm(box.current); }).catch(() => {});
    return () => { live = false; if (stop) stop(); };
  }, []);
  // Cancel and Escape: asks first when there is anything to lose.
  const leave = useCallback(() => {
    const el = box.current;
    const typed = typedInto(el);
    if (!(typed && typed.size) && !changed.current) { if (close.current) close.current(); return; }
    if (asking.current) return;
    asking.current = true;
    askLeave().then(ok => {
      asking.current = false;
      if (ok !== true) return;
      formSaved(el);   // she chose to leave: this form's typing no longer holds a refresh or a Back
      if (close.current) close.current();
    }, () => { asking.current = false; });
  }, []);
  const onKeyDown = useCallback(e => {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    e.preventDefault();
    e.stopPropagation();
    leave();
  }, [leave]);
  return { leave, guardProps: { ref: box, "data-form-guard": "", onKeyDown } };
}
