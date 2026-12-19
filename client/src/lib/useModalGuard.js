// client/src/lib/useModalGuard.js · SAFE-5 item 4. The shared Modal's way into lib/modalGuard.js.
//
// The guard (unsaved typing asks "Leave without saving?" before Escape, the backdrop, the ✕ or a Cancel closes a
// dialog) loads when the first dialog opens, not with Home's first look, which has a download budget
// (perf-app FIRST_KB). Until it arrives nobody has typed yet, so a way out simply closes; Escape is still answered
// only by the topmost dialog, so a dialog over a dialog closes alone.
import { useEffect, useRef } from "react";
import { quietly } from "./chunkReload.js";   // FIX-68: a background chunk never reopens the page

let guardModule = null;
const loadModalGuard = () => (guardModule = guardModule || quietly(() => import("./modalGuard")));

const isTopDialog = el => {
  const all = typeof document === "undefined" ? [] : document.querySelectorAll(".modal-sheet-inner");
  return all.length === 0 || all[all.length - 1] === el;
};

// Returns a ref whose .current is the guard (isTop, requestClose, onClickCapture), plain until the module arrives.
export function useModalGuard({ dialogRef, onCloseRef, dirtyRef }) {
  const loaded = useRef(null);
  const plain = useRef({ isTop: () => isTopDialog(dialogRef.current), requestClose: () => onCloseRef.current?.(), onClickCapture() {} });
  const handle = useRef({ get current() { return loaded.current || plain.current; } });
  useEffect(() => {
    let live = true;
    loadModalGuard().then(m => {
      if (live) loaded.current = m.makeModalGuard({ box: () => dialogRef.current, onClose: () => onCloseRef.current, dirty: () => dirtyRef.current });
    }).catch(() => { guardModule = null; });   // FIX-68: gone with a Ship: the dialog still opens and closes, unguarded
    return () => { live = false; loaded.current?.stop?.(); };   // FIX-66 item 5: the dialog's draft watch (lib/modalGuard.js)
  }, []);
  return handle.current;
}
