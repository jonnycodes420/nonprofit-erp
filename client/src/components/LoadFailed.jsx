// components/LoadFailed.jsx · FIX-61. A PAGE WHOSE READ FAILED SAYS SO.
// It used to draw its empty state, so a pipeline that had not loaded read as a pipeline with nobody in it.
import { T } from "./shared";

export function LoadFailed({ what, onRetry }) {
  return (
    <div role="alert" data-testid="load-failed" style={{ background: T.white, border: `1px solid ${T.hair}`, borderRadius: 12, padding: "18px 20px", color: T.ink, fontSize: 14, lineHeight: 1.6 }}>
      {what} didn't load just now, so nothing here means empty. Nothing you saved is lost.{" "}
      <button type="button" data-testid="load-failed-retry" onClick={onRetry}
        style={{ marginLeft: 8, background: T.greenMid, color: T.onFill, border: "none", borderRadius: 8, padding: "7px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>Try again</button>
    </div>
  );
}

export { isAbort } from "../lib/leaving";
