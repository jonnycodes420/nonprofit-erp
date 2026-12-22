// client/src/lib/storedAsk.js · LOAD-2. READING A STORED REPORT OUTSIDE THE REPORTS SCREEN.
//
// The server answers some reports from its store and says when the answer is being brought up to date
// (`storedAnswer.stale`, server/reports/storedServe.js). The Reports screen asks again until the new one is in; so does
// anything else that reads one, through this. `put` gets each answer; `failed` only a first read that failed.
import { apiFetch } from "../api";

// FIX-82 item 4: "Updating figures" stayed on screen for good once five quick asks ran out, still promising the new
// ones "in a moment". Now it keeps asking, every 3 seconds five times and then every 15 seconds for five minutes (an
// import's own job keeps it going as long as the job runs), and when it stops the words say when the figures on
// screen were worked out instead (`storedAnswer.stopped`, staleSentence). The notice goes as soon as an answer is fresh.
export function nextAskMs(n, job) {
  if (job) return 15000;
  if (n < 5) return 3000;
  return n < 25 ? 15000 : null;
}
const timeOf = at => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export function staleSentence(sa) {
  if (!sa) return "";
  if (sa.job && !sa.stopped) return sa.sentence;
  return sa.stopped
    ? `These figures were worked out at ${timeOf(sa.computedAt)}. Something has changed since, and the update is taking longer than usual: open this again to see the new ones.`
    : `Updating: these figures are from ${timeOf(sa.computedAt)}, and something has changed since. The new ones appear here in a moment.`;
}
// The answer as shown once the asking has stopped: the same, marked stopped.
export const markStopped = r => (r && r.storedAnswer ? { ...r, storedAnswer: { ...r.storedAnswer, stopped: true } } : r);

export function readStored(path, put, failed = () => {}) {
  let live = true, timer = null;
  const ask = n => apiFetch(path).then(r => {
    if (!live) return;
    const stale = !!(r && r.storedAnswer && r.storedAnswer.stale), wait = stale ? nextAskMs(n, r.storedAnswer.job) : null;
    put(stale && wait == null ? markStopped(r) : r);
    if (wait != null) timer = setTimeout(() => ask(n + 1), wait);
  }).catch(e => { if (live && n === 0) failed(e); });
  ask(0);
  return () => { live = false; clearTimeout(timer); };
}
