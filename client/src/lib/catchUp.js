// LAG-1 · AFTER A WRITE, THE SCREEN FOLLOWS THE WORKER UNTIL IT IS DONE.
//
// A write the server confirmed is announced at once (api.js, lib/changes.js).
// What the worker does after it (the deck and its tab counts, Drift, scores,
// groups by rule, the stored Insights) lands a second or three later, and
// STALE-1 heard of it only on the bell's 60-second poll: the 30 to 60 seconds
// the 8 Nov fleet measured on production.
//
// Now each write starts a short follow: GET /changes/marks (routes/catchUp.js)
// a moment after the write and then every half second while the server says
// work for this org is pending, for at most 90 seconds. Each table that moved
// is announced (lib/changes.js noteServerChanges), so the views showing it
// re-read the moment the worker's row lands. While work is pending,
// workerPending() is true (onPending tells a listener); a figure the worker
// owns says "Updating…" from its own stale answer rather than show the old
// number as current.
//
// FIX-90 item 1 · WHAT THE WRITE'S OWN RE-READ ALREADY SHOWS, AND WHAT IT CAN'T. The screens re-read 120 to 250 ms after a
// write. The marks used to be read first at 300 ms, and whatever had moved by then (and, in changes.js, for the next second
// and a half) was taken as the write's own and announced to nobody. On a server whose worker takes that long, its rows
// landed after the screens had read and were marked as heard: Data health's counts, a merge undone, a next step, Last
// contact stood still until a reload. So the marks are read the moment the write lands, before any screen reads: only what
// they hold then is covered by the re-read, and every row after it is announced. A first read that leaves late (this file
// still loading) covers nothing.
import { beginFollow, endFollow, noteServerChanges, rereadLeavesAt, setFollowing } from "./changes";

const FIRST_MS = 300, BUSY_MS = 500, QUIET_MS = 900, LONGEST_MS = 90000;
let timer = null, until = 0, quiet = 0, fetcher = null;
let pending = false;
const subs = new Set();
const setPending = v => { if (v === pending) return; pending = v; for (const s of subs) { try { s(v); } catch { /* one view never stops another */ } } };

async function marks(covered) {
  let r = null;
  try { r = await fetcher("/changes/marks"); } catch { r = null; }
  if (r) noteServerChanges(r, covered, true);   // FIX-87: `true`, it follows this tab's own write
  return !!(r && r.pending > 0);
}

async function tick() {
  timer = null;
  const busy = await marks(null);
  setPending(busy);
  quiet = busy ? 0 : quiet + 1;
  if (Date.now() < until && quiet < 2) { if (!timer) timer = setTimeout(tick, busy ? BUSY_MS : QUIET_MS); }
  else { setPending(false); setFollowing(false); }
}

// api.js calls this after each write lands, with its own fetch (no import
// cycle) and the kinds the write already announced.
export function followWorker(fetch, kinds) {
  fetcher = fetch;
  until = Date.now() + LONGEST_MS;
  quiet = 0;
  setPending(true);
  setFollowing(true);
  beginFollow();
  marks(Date.now() < rereadLeavesAt() ? new Set(kinds || []) : null).finally(() => {
    endFollow();
    if (!timer) timer = setTimeout(tick, FIRST_MS);
  });
}

export function workerPending() { return pending; }
export function onPending(fn) { subs.add(fn); return () => subs.delete(fn); }
