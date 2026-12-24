// client/src/components/reports/ReportSentence.jsx · REPORTS-7, REPORTS-9. A REPORT'S LIVE ANSWER.
//
// useReportRun: the count, the dollars and the rows of a definition, from one read (GET /report-builder/run). It
// waits 400 ms after the last change, cancels the read before it, and says "Counting…" meanwhile; it never shows a
// number beside filters it was not counted for.
// The box she writes in is ReportWrite.jsx.
import { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { useLiveRev } from "../../lib/liveRead";
import { T } from "../shared";
import * as S from "../../lib/reportSentence";

const ANSWER_WAIT_MS = 400;

// { state: "counting" | "done" | "error" | "unfinished", out, retry }.
export function useReportRun(def, { cat }) {
  const key = JSON.stringify(def || null);
  const [ans, setAns] = useState({ key: null, state: "counting" });
  const [nonce, setNonce] = useState(0);
  // A gift, a person or a saved report changing anywhere counts it again.
  const rev = useLiveRev("reports.sentence-answer", ["person", "gift", "pledge", "report"]);
  const unfinished = cat && def ? S.unfinishedRule(cat, def) >= 0 : false;
  useEffect(() => {
    if (!def || !def.entity || unfinished) return undefined;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      // A GET (the run reads and writes nothing): a POST would tell every view on the page that something changed.
      apiFetch(`/report-builder/run?near=1&definition=${encodeURIComponent(JSON.stringify(def))}`, { signal: ctl.signal })
        .then(out => { if (!ctl.signal.aborted) setAns({ key, state: "done", out }); })
        .catch(e => { if (!ctl.signal.aborted) setAns({ key, state: "error", message: e && e.message }); });
    }, ANSWER_WAIT_MS);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [key, nonce, unfinished, rev]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (unfinished) return { state: "unfinished" };
  if (ans.key !== key) return { state: "counting" };
  return { ...ans, retry: () => { setAns({ key: null, state: "counting" }); setNonce(n => n + 1); } };
}

export const Glass = ({ size = 16, color = T.brassText }) => <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round" aria-hidden="true" style={{ flexShrink: 0 }}><circle cx="7" cy="7" r="5" /><path d="M11 11l3.2 3.2" /></svg>;
