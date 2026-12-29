// page-layers/usePageUndo.js · FIX-69 item 1. UNDO AND REDO FOR A PAGE, AS THE EMAIL EDITOR HAS THEM.
//
// A page's draft is two things saved on their own debounce: its blocks
// (`widgets`) and its settings (`ds`, the words, look and theme). Every change
// either makes goes through `record()` first, which keeps the state before it;
// Undo puts that state back through the same savers a change uses, so an undo is
// saved like any edit and the preview redraws from it. Typing is one step: changes
// closer together than a pause count as the one change that started them.
//
// get():      { widgets, ds } as they are now
// apply(s):   put a { widgets, ds } back (and save it)
import { useRef, useState, useCallback, useEffect } from "react";

const PAUSE_MS = 800;   // a pause this long starts a new step
const MAX_STEPS = 100;

export function usePageUndo({ get, apply, enabled = true }) {
  const past = useRef([]);
  const future = useRef([]);
  const lastAt = useRef(0);
  const applying = useRef(false);
  const [, bump] = useState(0);
  const tick = () => bump(n => n + 1);

  const record = useCallback(() => {
    if (!enabled || applying.current) return;
    const now = Date.now();
    if (now - lastAt.current > PAUSE_MS || !past.current.length) {
      past.current.push(get());
      if (past.current.length > MAX_STEPS) past.current.shift();
      future.current = [];
      tick();
    }
    lastAt.current = now;
  }, [enabled, get]);

  const step = useCallback((from, to) => {
    if (!from.current.length) return;
    const back = from.current.pop();
    to.current.push(get());
    applying.current = true;
    try { apply(back); } finally { applying.current = false; }
    lastAt.current = 0;
    tick();
  }, [get, apply]);
  // FIX-165: something changed elsewhere (a fund set in Settings) is taken into every kept step, so Undo never puts it back.
  const rebase = useCallback(fn => { past.current = past.current.map(fn); future.current = future.current.map(fn); }, []);
  const undo = useCallback(() => step(past, future), [step]);
  const redo = useCallback(() => step(future, past), [step]);

  // Cmd or Ctrl + Z (and Shift for Redo), as in the email editor; a box being typed in keeps its own undo.
  useEffect(() => {
    if (!enabled) return undefined;
    const onKey = e => {
      if (!(e.metaKey || e.ctrlKey) || String(e.key).toLowerCase() !== "z") return;
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, undo, redo]);

  return { record, undo, redo, rebase, canUndo: past.current.length > 0, canRedo: future.current.length > 0 };
}
