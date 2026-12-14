// components/BusyNotice.jsx · POOL-2 item 4. "STEWARD IS BUSY", NEVER AN EMPTY PAGE.
//
// App renders this above each page and keys it on the page. When one of the
// page's reads stays busy after its one retry (lib/busyPage.js), the notice
// shows with Try again. When Steward said busy in the page's first OPENING_MS,
// the page itself is hidden behind it, because what it drew is missing, not
// empty. A read that never reached Steward (a dropped connection, an edge 503
// without CORS headers) leaves the page showing with the notice above it: one
// failed read is often a part the page already survives (the profile's rail,
// tests/hotfix1-profile.test.js §10 and §11), and hiding it would make the blank
// page this notice exists to prevent. After the opening, the page always stays. Try again
// re-opens the page (onRetry: App re-mounts it) and asks every read afresh.
import { useEffect, useRef, useState } from "react";
import { BUSY_EVENT, SAID } from "../lib/busyPage";

export const OPENING_MS = 30000;

export default function BusyNotice({ onRetry, children }) {
  const opened = useRef(Date.now());
  const [busy, setBusy] = useState(null);   // { kind, hide }
  useEffect(() => {
    const on = (e) => {
      const kind = (e && e.detail && e.detail.kind) || "busy";
      setBusy(b => b || { kind, hide: kind === "busy" && Date.now() - opened.current < OPENING_MS });
    };
    window.addEventListener(BUSY_EVENT, on);
    return () => window.removeEventListener(BUSY_EVENT, on);
  }, []);
  const retry = () => { opened.current = Date.now(); setBusy(null); onRetry && onRetry(); };
  return (
    <>
      {busy && (
        <div role="alert" data-testid="busy-notice" data-kind={busy.kind}
          style={{ background: "#FFFFFF", border: "1px solid #C9A84C", borderLeft: "4px solid #C9A84C", borderRadius: 12, padding: "16px 18px", margin: "0 0 16px", display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
          <div style={{ flex: "1 1 280px" }}>
            <div style={{ fontWeight: 700, color: "#0F1A12", fontSize: 15 }}>{SAID[busy.kind] || SAID.busy}</div>
            <div style={{ color: "#0F1A12", opacity: 0.75, fontSize: 13.5, lineHeight: 1.55, marginTop: 4 }}>
              {busy.hide
                ? "This page didn't finish loading, so what it shows would be missing, not empty. Nothing you saved is lost."
                : "Part of this page didn't load just now, so something may be missing from it, not empty. Nothing you saved is lost."}
            </div>
          </div>
          <button type="button" data-testid="busy-try-again" onClick={retry}
            style={{ background: "#0D5C3A", color: "#FFFFFF", border: "none", borderRadius: 10, padding: "9px 18px", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>Try again</button>
        </div>
      )}
      <div style={busy && busy.hide ? { display: "none" } : undefined}>{children}</div>
    </>
  );
}
