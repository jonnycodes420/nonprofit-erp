// client/src/lib/modalGuard.js · SAFE-5 item 4. NO DIALOG TRAPS THE PERSON, AND NONE DROPS HER TYPING UNASKED.
//
// Fleet (5 to 6 Dec): "Fundraising > Campaigns > New campaign: with ANY unsaved change, Cancel, the Close button,
// Escape and a backdrop click all do nothing and no unsaved changes prompt appears." The dialog asked with the
// browser's window.confirm, which an automated or blocked browser answers "no" without showing anything, so every
// way out did nothing. Now the shared Modal asks for every dialog, in Steward's own dialog, the way the gift form's
// Back does (lib/dirtyGuard.js): when she has typed into it (dirtyGuard's typing, no code in the form) or the
// dialog says it is dirty (Modal's `dirty`), Escape, the backdrop, the ✕ and any button inside it reading Cancel
// or Close (or marked data-dismiss) ask "Leave without saving?". Leave closes it; Keep editing leaves it open.
// Only the topmost dialog answers Escape, so a question over a dialog closes the question, not both.
import { typedInto, askLeave, formSaved } from "./dirtyGuard";
import { watchForm } from "./formDraft";   // FIX-66 item 5: every dialog with a form keeps a local draft

const DISMISS_WORDS = /^(cancel|close)$/i;
// Choosing a file, or typing a name into a box that finds someone (Merge with…, a picker's search), is not work
// that Leave would lose, so it never asks.
const FIND_WORDS = /search|find|filter|look ?up/i;
const attr = (t, k) => (typeof t.getAttribute === "function" ? t.getAttribute(k) : null);
const lookingUp = t => t.type === "file" || attr(t, "role") === "combobox" ||
  FIND_WORDS.test([attr(t, "placeholder"), attr(t, "aria-label"), attr(t, "data-testid"), attr(t, "name")].join(" "));
const workTyped = box => [...(typedInto(box) || [])].some(t => !lookingUp(t));

export function makeModalGuard({ box, onClose, dirty }) {
  let asking = false, passing = false, left = false;
  const unsaved = () => !left && (!!dirty() || workTyped(box()));
  const leave = () => { left = true; formSaved(box()); };
  const stop = watchForm(box());
  const ask = then => {
    if (asking) return;
    asking = true;
    askLeave().then(ok => { asking = false; if (ok === true) { leave(); then(); } }, () => { asking = false; });
  };
  return {
    stop,
    isTop() {
      const all = typeof document === "undefined" ? [] : document.querySelectorAll(".modal-sheet-inner");
      return all.length === 0 || all[all.length - 1] === box();
    },
    // Escape, the backdrop and the ✕.
    requestClose() {
      if (!unsaved()) { onClose()?.(); return; }
      ask(() => onClose()?.());
    },
    // A Cancel or Close button the dialog drew itself: asked first, then pressed for her.
    onClickCapture(e) {
      if (passing) return;
      const b = e.target && e.target.closest ? e.target.closest("button,[role='button']") : null;
      const el = box();
      if (!b || !el || !el.contains(b)) return;
      const word = (b.getAttribute("aria-label") || b.textContent || "").trim();
      if (!(b.hasAttribute("data-dismiss") || DISMISS_WORDS.test(word))) return;
      if (!unsaved()) return;
      e.preventDefault(); e.stopPropagation();
      ask(() => { passing = true; try { b.click(); } finally { passing = false; } });
    },
  };
}
