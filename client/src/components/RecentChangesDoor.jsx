// RecentChangesDoor.jsx · FIX-45's way in to Recent changes, out of
// RecentChanges.jsx (FIX-61 item 2): the top bar and every Undo toast hold this,
// and the panel itself downloads when someone opens it.
import { lazy, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { retryImport } from "../lib/lazyRetry";

const RecentChangesPanel = lazy(() => retryImport(() => import("./RecentChanges")).then(m => ({ default: m.RecentChangesPanel })));

// From anywhere (the profile menu, the toast): one host on document.body.
let hostSet = null;
function RecentHost() {
  const [open, setOpen] = useState(0);
  useEffect(() => { hostSet = setOpen; return () => { hostSet = null; }; }, []);
  return open ? <Suspense fallback={null}><RecentChangesPanel key={open} onClose={() => setOpen(0)} /></Suspense> : null;
}
let mounted = false;
export function openRecentChanges() {
  if (typeof document === "undefined") return;
  if (!mounted) {
    mounted = true;
    const el = document.createElement("div");
    el.setAttribute("data-recent-host", "");
    document.body.appendChild(el);
    createRoot(el).render(<RecentHost />);
  }
  const go = () => (hostSet ? hostSet(Date.now()) : setTimeout(go, 20));
  go();
}
