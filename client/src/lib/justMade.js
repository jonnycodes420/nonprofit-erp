// FRESH-6 item 2 · A CREATE APPEARS AT ONCE, LIKE A DELETE ALREADY DOES.
//
// Jarvis, 29 Nov: "a created task and a saved note are absent from the immediate return view and
// appear on the next read." The create's answer already holds the row; the list waited for its own
// re-read (the write's change, then a second round trip) before showing it. A delete takes its row
// off at once (FRESH-5). Now a create hands its row, as the server answered it, to every view in this
// tab that lists that kind, the moment the answer lands; the view's re-read then replaces it with the
// same row. A refused write hands nothing over, so nothing is shown that was not saved.
//
//   justMade("task", row)                  after the POST answers
//   useJustMade("task", row => …)          in a view that lists tasks
import { useEffect, useRef } from "react";

const EVENT = "steward:just-made";

export function justMade(kind, row) {
  if (!row || typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { kind, row } }));
}

export function useJustMade(kind, fn) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const on = e => { if (e.detail && e.detail.kind === kind) ref.current(e.detail.row); };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, [kind]);
}

// A list with the new row in front, once (a re-read that already has it keeps its own copy).
export const withMade = (list, row) => [row, ...(Array.isArray(list) ? list : []).filter(r => r && r.id !== row.id)];

// api.js hands every write's answer here. A task created anywhere (the profile's Add a task, the Tasks
// page, Insights, a pledge reminder, Plan a follow-up, Home's five) is one POST /tasks answered with its row.
export function handOver(path, method, answer) {
  if (method !== "POST" || !answer || typeof answer !== "object" || !answer.id) return;
  if (/^\/tasks\/?(\?|$)/.test(path)) justMade("task", answer);
}
