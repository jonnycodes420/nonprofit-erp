// pages.js — SECURE-2 item 3. A screen that needs every row pages through.
// No list route answers a whole table at once (default 100, at most 500);
// this reads page after page until a short one, so the caller still gets the
// whole list, a page at a time.
//
// COMMS-SPEED-1: NOTHING OUTLIVES ITS PAGE. A screen that pages passes the
// signal of an AbortController it aborts when it unmounts. The page in flight
// is cancelled (the browser drops the request, and the server cancels a read
// whose request has closed, server/shared/requestLimits.js), and no further
// page is asked for. It used to read on: 21 pages, ~40 s, after you had left.
import { apiFetch } from "../api";

const stopped = () => Object.assign(new Error("Stopped: the page that asked for this was left."), { name: "AbortError" });

// FIX-66 item 6 (Jarvis, 17-18 Dec: "the Donors list showed Ledger Recheck One three times"). A list a person sees
// shows each record once. Pages read by offset shift when a row is added or deleted while the next page is on its way
// (a 30,000-person org reads 60 pages), so a row can come back on two pages; and a list that adds a row it was handed
// (a create, an Undo) may already hold it from a re-read. The first copy stands. Rows without an id are left as they are.
export function onceById(rows) {
  if (!Array.isArray(rows)) return rows;
  const seen = new Set();
  return rows.filter(r => { const id = r && r.id; if (id == null) return true; if (seen.has(id)) return false; seen.add(id); return true; });
}

export async function allPages(path, { pageSize = 500, pick = b => b, signal } = {}) {
  const out = [];
  for (let offset = 0; ; offset += pageSize) {
    if (signal && signal.aborted) throw stopped();
    const sep = path.includes("?") ? "&" : "?";
    const body = await apiFetch(`${path}${sep}limit=${pageSize}&offset=${offset}`, signal ? { signal } : undefined);
    const rows = pick(body);
    if (!Array.isArray(rows)) break;
    out.push(...rows);
    if (rows.length < pageSize) break;
  }
  return onceById(out);
}
