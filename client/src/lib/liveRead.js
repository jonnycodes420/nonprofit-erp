// FRESH-2 · EVERY LIST AND COUNT RE-READS AFTER A SAVE, FROM ONE PLACE.
//
// Jarvis's mega sweep (25 Nov): counts lagged after a trash, a gift saved or
// deleted, a touch, a campaign deleted, a volunteer deleted... while Home's
// Thread and the profile's rail moved at once. The fresh data existed; the
// list and count surfaces each kept their own refetch-on-save code, and every
// one nobody had wired stayed stale.
//
// This is LIVE-2's channel (lib/changes.js), not a second one. A surface names
// itself and the topics it shows, and hands over its read:
//
//   const { data, error, loading, reload } = useLiveRead("comms.recent-sends", ["fund", "totals"],
//     () => apiFetch("/communications/hub"));
//
// It reads on mount (and when `deps` change), and again whenever a change that
// reaches those topics lands: a write from this browser (its X-Steward-Changed
// header), Atlas or Tell Steward (told()), or the worker's marks on the bell.
// Only the newest read's answer is kept, so a read that left before a write
// and lands after the next one never puts the old list back ("one step behind").
//
// A surface whose read is tangled into a bigger page uses useLive(name, topics, fn)
// instead: the same subscription, with the page's own reload as `fn`.
//
// The name and the topics are literals on purpose: tests/lib/surfaceCensus.js reads
// them from the source, checks each against lib/surfaces.js (what the surface
// shows, by table) and shared/changeTopics.cjs (what a write to that table
// announces), and fails when a surface stops listening for what it shows.
import { useCallback, useEffect, useRef, useState } from "react";
import { useChanged, useChangeRev } from "./changes";

export function useLive(name, topics, fn, { ids = null } = {}) {
  useChanged(topics, fn, ids);
}

// FIX-85 item 3: a thank-you draft is written by the worker a moment after its gift, and the worker's change reaches the
// page on the bell's next look (up to a minute). While `writing` is true the read is made again every three seconds, ten
// times at most, so "Draft on its way" becomes the draft while she looks at it.
export function useWhileWriting(writing, reload) {
  const left = useRef(10), latest = useRef(reload);
  latest.current = reload;
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!writing) { left.current = 10; return; }
    if (left.current <= 0) return;
    const t = setTimeout(() => { left.current -= 1; latest.current(); setTurn(n => n + 1); }, 3000);
    return () => clearTimeout(t);
  }, [writing, turn]);
}

// A number that moves after each change that reaches this surface; put it in a read's dependencies.
export function useLiveRev(name, topics, ids = null) {
  return useChangeRev(topics, ids);
}

// ── FRESH-6 · AN ANSWER BELONGS TO THE KEY THAT ASKED (docs/architecture/ARCHITECTURE.md, "A view shows its own key") ──
// Jarvis, 29 Nov: "switching reports shows the previous report's table under the new heading on first
// read" (7 of 9 switches). The read for the new report had not landed, and the screen kept the old
// report's answer, so the new heading sat over the old rows. The rule: a view may show its loading
// state, never another key's answer. Every answer is stored with the key that asked for it, and a view
// reads it only while that is still its key; between a key change and its answer it gets `undefined`
// (its loading state), even for the one render before an effect runs. An answer that lands after its
// key has moved on is dropped. A re-read of the SAME key (after a write) may keep the old answer on
// screen until the new one lands: that is the same question, a moment older.
//
// keyOf: a key is a string, or an array of strings and numbers (a read's deps), compared by value.
export const keyOf = k => (Array.isArray(k) ? JSON.stringify(k) : String(k));

// [data for this key or undefined, put(forKey, data), has(answered for this key)].
// put() stores data under forKey: pass the key the read was STARTED with, never the current one.
export function useAnswerFor(key) {
  const k = keyOf(key);
  const [st, setSt] = useState({ key: null, data: undefined });
  const put = useCallback((forKey, data) => setSt(s => {
    const fk = keyOf(forKey);
    const d = typeof data === "function" ? data(s.key === fk ? s.data : undefined) : data;
    return { key: fk, data: d };
  }), []);
  const mine = st.key === k;
  return [mine ? st.data : undefined, put, mine];
}

export function useLiveRead(name, topics, read, deps = [], { ids = null, keepWhileReading = true } = {}) {
  const key = keyOf(deps.map(d => (d && typeof d === "object" ? JSON.stringify(d) : d)));
  const [state, setState] = useState({ key: null, data: undefined, error: null, loading: true });
  const seq = useRef(0);
  const readRef = useRef(read);
  readRef.current = read;
  const reload = useCallback(() => {
    const n = ++seq.current;
    // A re-read of the same key may keep its answer while it reads; a new key never shows the old one.
    setState(s => (keepWhileReading && s.key === key && s.data !== undefined ? s : { key, data: undefined, error: null, loading: true }));
    return Promise.resolve().then(() => readRef.current()).then(
      data => { if (n === seq.current) setState({ key, data, error: null, loading: false }); return data; },
      error => { if (n === seq.current) setState(s => ({ key, data: s.key === key ? s.data : undefined, error, loading: false })); },
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => { reload(); return () => { seq.current++; }; }, [reload]);
  useChanged(topics, () => { reload(); }, ids);
  const setData = useCallback(fn => setState(s => ({ ...s, data: typeof fn === "function" ? fn(s.data) : fn })), []);
  // The render between a key change and the effect that reads it: this key has no answer yet.
  const mine = state.key === key;
  return { data: mine ? state.data : undefined, error: mine ? state.error : null, loading: mine ? state.loading : true, key, reload, setData };
}
