// client/src/lib/storedAsk.js · LOAD-2. READING A STORED REPORT OUTSIDE THE REPORTS SCREEN.
//
// The server answers some reports from its store and says when the answer is being brought up to date
// (`storedAnswer.stale`, server/reports/storedServe.js). The Reports screen asks again until the new one is in; so does
// anything else that reads one, through this. `put` gets each answer; `failed` only a first read that failed.
import { apiFetch } from "../api";

export function readStored(path, put, failed = () => {}, { tries = 5, everyMs = 3000 } = {}) {
  let live = true, timer = null;
  const ask = n => apiFetch(path).then(r => {
    if (!live) return;
    put(r);
    if (r && r.storedAnswer && r.storedAnswer.stale && n < tries) timer = setTimeout(() => ask(n + 1), everyMs);
  }).catch(e => { if (live && n === 0) failed(e); });
  ask(0);
  return () => { live = false; clearTimeout(timer); };
}
