// client/src/lib/eventNotesKeep.js · FIX-168. WORDS TYPED IN AN EVENT'S NOTES ARE SAVED, OR KEPT UNTIL THEY ARE.
//
// The box used to do its own saving, so whatever wasn't saved when the screen went away went with it: the browser's Back
// sent nothing, and a save that failed on the way out had nowhere to say so. One box an event lives here instead, and it
// outlives the screen: one save at a time, in the order she typed. What isn't saved yet is also kept in this browser
// (under formDraft's prefix, so signing out clears it) and is put back, and sent, when the event is next opened.
import { anotherHere, tabOrg, tabUser } from "./tabSelf.js";   // FIX-286

const DAYS = 14;
const boxes = new Map();   // event id → its box, while it is on screen or a save is on its way

const read = k => { try { return JSON.parse(localStorage.getItem(k) || "null") || {}; } catch { return {}; } };
const keyOf = id => `steward:draft:event-notes:${tabOrg().id || ""}:${tabUser().id || ""}:${id}`;
const forget = id => { try { localStorage.removeItem(keyOf(id)); } catch { /* storage off */ } };
function keep(b) {
  if (b.now === b.known) return forget(b.id);
  if (anotherHere()) return;   // FIX-288
  try { localStorage.setItem(keyOf(b.id), JSON.stringify({ at: Date.now(), was: b.known, mine: b.now, sent: b.sent })); } catch { /* storage off or full: the box still has them */ }
}

// What the box opens with. Somebody else's newer note is never written over by words she typed before it: both are kept.
// `sent` is every text whose save may have landed without an answer; if that is what is saved, hers simply goes on from it.
export function putBack({ at, was, mine, sent = [] }, saved) {
  if (typeof mine !== "string" || Date.now() - at > DAYS * 864e5 || saved.includes(mine) && saved !== was) return saved;
  return saved === was || !saved || sent.includes(saved) ? mine : `${saved}\n\n${mine}`;
}

// send(text) → the saved event; say(id, e) says a save failed, say(id, null) that nothing is left unsaved.
export function notesBox(id, saved, { send, say }) {
  if (boxes.has(id)) return boxes.get(id);
  const b = { id, known: saved, now: putBack(read(keyOf(id)), saved), newer: null, sent: [], busy: false, again: false, screen: null };
  const show = v => { b.now = v; if (b.screen) b.screen.show(v); };

  b.type = v => { show(v); keep(b); };
  // The event was read again. A box she hasn't touched shows the newer note; one she has keeps her words.
  b.heard = v => { if (b.now === b.known) { b.known = v; show(v); } else b.newer = v; };
  b.save = async () => {
    if (b.busy) { b.again = true; return; }   // the one on its way sends the rest after it
    b.busy = true;
    try {
      do {
        b.again = false;
        const mine = b.now;
        if (mine === b.known) break;
        b.sent.push(mine); keep(b);
        const event = await send(mine);
        b.known = mine; b.newer = null; b.sent = []; keep(b);
        if (b.screen) b.screen.saved(event);
      } while (b.again);
      if (b.now === b.known) say(id, null);
    } catch (e) {
      if (e && (e.status === 403 || e.status === 404)) forget(id);   // somebody who can only look, or an event that is gone: never to be saved
      say(id, e);
    } finally { b.busy = false; }
    // She took her unsaved words out again: the box is back to what it opened with, so it shows what is saved now.
    if (b.now === b.known) { if (b.newer !== null) b.heard(b.newer); b.newer = null; forget(id); }
    if (!b.screen) boxes.delete(id);
  };
  b.open = screen => { b.screen = screen; boxes.set(id, b); if (b.now === b.known) forget(id); else b.save(); };
  b.close = () => { b.screen = null; b.save(); };
  return b;
}
