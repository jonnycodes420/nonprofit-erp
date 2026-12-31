// client/src/lib/oneTapKept.js · FIX-247. A ONE-TAP GIFT WHOSE ANSWER HASN'T COME, KEPT WITH THE TAB.
//
// A refresh, Back, or a phone reloading the tab while she reads her email empties the page's memory. Without this she would get
// the ordinary form and not a word about her gift. It is written before the ask and cleared by a thank you or a refusal.
//
// sessionStorage and never localStorage: what is kept can still ask for this one payment, so it goes when the tab does.
// After a day it is dropped, so a tab left open on a phone doesn't keep her from giving next month.
const keyOf = path => `steward_one_tap:${path}`;
const DAY = 24 * 60 * 60 * 1000;
// Links that came to the page for something else. They are shown what they came for.
const ERRANDS = ["donated", "joined", "card_updated", "fundraiser_created", "reconnect"];

export const keepOneTap = (path, kept) => { try { sessionStorage.setItem(keyOf(path), JSON.stringify(kept)); } catch { /* storage blocked: the page still holds it until it is left */ } };
export const dropOneTap = path => { try { sessionStorage.removeItem(keyOf(path)); } catch { /* nothing kept */ } };

// { ex, amount, cover, openedAt, askedAt, over } or null. `over`: it can no longer be checked.
export function keptOneTap(path, params) {
  if (params && ERRANDS.some(e => params.has(e))) return null;
  try {
    const k = JSON.parse(sessionStorage.getItem(keyOf(path)) || "null"), now = Date.now();
    if (!k) return null;
    if (!k.ex || !(k.amount > 0) || !(now - k.askedAt < DAY)) { dropOneTap(path); return null; }
    return { ...k, over: !!k.over || !k.ex.noAnswer || now - k.openedAt > (k.ex.expiresInMinutes || 20) * 60000 };
  } catch { return null; }
}
