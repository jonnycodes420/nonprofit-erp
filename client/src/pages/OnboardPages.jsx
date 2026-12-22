// ONBOARD-1 · the two onboarding pages behind ONE lazy import, so the app's
// entry carries one loader for them, not two (perf-app's first-look budget).
import StartPage from "./StartPage";
import ClosePage from "./ClosePage";   // BILL-1
import ImportVerify from "./ImportVerify";
import TotalsCheck from "./TotalsCheck";   // ONBOARD-3
import PrintNotes from "./PrintNotes";   // ONBOARD-3 Part B
import { lazy, Suspense } from "react";
import { useStaffLook } from "../theme/theme";   // APPEAR-1
// ONBOARD-5: the ten-step setup is its own chunk, fetched only when she opens it.
const SetupPage = lazy(() => import("./setup/SetupPage"));

// The staff pages here wear her look; a start or close page and the printed notes never do.
const Looks = ({ children }) => { useStaffLook(); return children; };

export default function OnboardPages({ page }) {
  if (page === "setup") return <Suspense fallback={null}><Looks><SetupPage /></Looks></Suspense>;
  return page === "verify" ? <Looks><ImportVerify /></Looks> : page === "totals" ? <Looks><TotalsCheck /></Looks> : page === "notes" ? <PrintNotes /> : page === "close" ? <ClosePage /> : <StartPage />;
}
