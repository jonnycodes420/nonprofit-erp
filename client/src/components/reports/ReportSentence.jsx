// client/src/components/reports/ReportSentence.jsx · REPORTS-7, REPORTS-9. A REPORT'S LIVE ANSWER, AND THE BOX SHE WRITES IN.
//
// useReportRun: the count, the dollars and the rows of a definition, from one read (GET /report-builder/run). It
// waits 400 ms after the last change, cancels the read before it, and says "Counting…" meanwhile; it never shows a
// number beside filters it was not counted for.
// WriteBox: the white field with Show me. StartBox: the dark box at the top of Reports, with Build with filters and
// the ready-made starts (shared/reportBuilder.js STARTERS).
import { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { useLiveRev } from "../../lib/liveRead";
import { T, alpha } from "../shared";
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

const WRITE_CSS = `
  .r9-write{display:flex;align-items:center;gap:12px;background:${T.white};border:1px solid ${T.bg3};border-radius:14px;padding:7px 7px 7px 18px;}
  .r9-write:focus-within{border-color:${T.mark};box-shadow:0 0 0 1px ${T.mark};}
  .r9-write input{flex:1;min-width:0;border:none;outline:none;background:transparent;color:${T.ink};font-family:var(--font-sans);font-size:16px;padding:9px 0;}
  .r9-write input:focus{box-shadow:none !important;outline:none !important;}
  .r9-write input::placeholder{color:${T.ink3};opacity:1;font-style:normal;}
  .r9-show{background:${T.greenDk};color:${T.onFill};border:none;border-radius:10px;padding:10px 18px;min-height:44px;font-family:var(--font-sans);font-size:15px;font-weight:600;cursor:pointer;white-space:nowrap;}
  .r9-start{background:${T.inkFill};border-radius:18px;padding:28px 30px 24px;margin-bottom:28px;}
  .r9-start .r9-write{padding:9px 9px 9px 22px;border:none;}
  .r9-start .r9-write input{font-size:18px;}
  .r9-pick{all:unset;box-sizing:border-box;cursor:pointer;font-family:var(--font-sans);font-size:15px;color:${T.inkInverse};border:1px solid ${alpha(T.inkInverse, "44")};border-radius:99px;padding:8px 14px;}
  .r9-pick:hover{border-color:${T.gold500};}
  .r9-pick:focus-visible{outline:2px solid ${T.gold500};outline-offset:2px;}
  .r9-pick-first{border-color:${T.gold500};color:${T.gold500};font-weight:600;}
  @media (max-width:600px){ .r9-start{padding:20px 16px;border-radius:16px;} .r9-start .r9-write{padding:6px 6px 6px 14px;gap:8px;} .r9-start .r9-write input{font-size:16px;} .r9-show{padding:10px 14px;} .r9-pick{min-height:44px;display:inline-flex;align-items:center;} }
  @media print{ .r9-write{display:none !important;} }
`;

// onShow(text). `busy`: the last sentence is being read.
export function WriteBox({ value, onChange, onShow, busy = false, placeholder = "People who gave over $1,000 this year", testid = "r9-write" }) {
  return <form className="r9-write" onSubmit={e => { e.preventDefault(); onShow(value.trim()); }}>
    <style>{WRITE_CSS}</style>
    <Glass />
    <input data-testid={testid} data-no-guard="" aria-label="What do you want to see?" autoComplete="off" maxLength={300} placeholder={placeholder} value={value} onChange={e => onChange(e.target.value)} />
    <button type="submit" className="r9-show" data-testid={testid + "-show"} aria-busy={busy ? "true" : undefined}>{busy ? "Reading…" : "Show me"}</button>
  </form>;
}

// THE TOP OF REPORTS. onBuild({ def } | { text } | {}) opens the builder with a ready-made start, her words, or nothing checked.
export function StartBox({ onBuild }) {
  const [text, setText] = useState("");
  const [starters, setStarters] = useState([]);
  useEffect(() => {
    // The box works without them: writing and Build with filters need no list.
    apiFetch("/report-builder/catalogue").then(c => setStarters((c.starters || []).slice(0, 4))).catch(() => {});
  }, []);
  return <section className="r9-start" data-testid="reports-build" aria-labelledby="r9-start-title">
    <h2 id="r9-start-title" style={{ fontFamily: "var(--font-serif)", fontWeight: 400, fontSize: 28, lineHeight: 1.2, color: T.inkInverse, margin: "0 0 16px" }}>What do you want to see?</h2>
    <WriteBox value={text} onChange={setText} onShow={t => onBuild(t ? { text: t } : {})} testid="r9-start-write" />
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 9, marginTop: 16, minHeight: 38 }}>
      <button type="button" className="r9-pick r9-pick-first" data-testid="r9-build-with-filters" onClick={() => onBuild({})}>Build with filters</button>
      {starters.length > 0 && <span style={{ fontSize: 15, color: alpha(T.inkInverse, "b3"), marginRight: 4 }}>Or pick one</span>}
      {starters.map(s => <button key={s.key} type="button" className="r9-pick" data-testid="r9-starter" data-starter={s.key} onClick={() => onBuild({ def: s.def })}>{s.label}</button>)}
    </div>
  </section>;
}
