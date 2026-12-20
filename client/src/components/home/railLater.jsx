// home/railLater.jsx · COMMS-4. What Home's rail opens on a click (the people behind a count, one person),
// downloaded on that click: Home's first look carried both and drew neither.
import { Suspense, lazy } from "react";
import { retryImport } from "../../lib/lazyRetry";

const RailView = lazy(() => retryImport(() => import("./railViews")).then(m => ({ default: ({ setRailView, ...p }) => {
  const railBack = m.railBack({ setRailView });
  return p.L ? m.railListView({ ...p, railBack, railRow: m.railRow() }) : m.railDonorView({ ...p, railBack });
} })));
export const railView = p => <Suspense fallback={null}><RailView {...p} /></Suspense>;
