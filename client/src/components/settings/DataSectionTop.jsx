// components/settings/DataSectionTop.jsx · the top of Settings → Your Data.
// Moved out of Settings.jsx (FLOWS-4, which was at its 1,500-line edge) with
// the line FLOWS-4 adds: where deleted people are restored from.
import { T, SectionLabel } from "../shared";
import { lazy, Suspense } from "react";
import { TrashLink } from "./TrashLink";
import { retryImport } from "../../lib/lazyRetry";   // FIX-83: a dropped file is asked for again, never a crashed page

// FIX-77 item 6: how many people were erased, and the way to their records (ERASE-3). Loaded when Your Data opens.
const DataErased = lazy(() => retryImport(() => import("./ErasedRecords")).then(m => ({ default: m.DataErased })));

export function DataSectionTop({ isAdmin, onNavigate }) {
  return <>
    {/* FLOWS-4 (W-1107-Finance-35): Your Data said deleted records restore "from there" and showed no way there. */}
    <TrashLink isAdmin={isAdmin} onNavigate={onNavigate} lead="Deleted people are kept for 30 days and restored from "
      style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 16, padding: "14px 28px", marginBottom: 14 }} />
    <Suspense fallback={null}><DataErased onNavigate={onNavigate} /></Suspense>
    {/* FIX-82: Your Data never said how to ask for erasure (the line above shows only once someone has been erased). */}
    <div data-testid="data-erasure-how" style={{ fontSize: 13, color: T.ink3, lineHeight: 1.6, margin: "0 0 14px", padding: "0 4px" }}>
      Erasure: to erase one person for good, open their record, choose More, then Erase this person. To have everything your organization keeps in Steward erased, an owner writes to <a href="mailto:jonathan@stewardapp.dev?subject=Erase%20our%20data" style={{ color: T.greenText, fontWeight: 700 }}>jonathan@stewardapp.dev</a>.
    </div>
    {/* CLEAN-1 4d: said plainly, where an admin looks for what Steward does with addresses. */}
    <div data-testid="settings-ncoa-line" style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 16, padding: "18px 28px", marginBottom: 14 }}>
      <SectionLabel>Change of address (NCOA)</SectionLabel>
      <div style={{ fontSize: 13, color: T.ink3, lineHeight: 1.6, maxWidth: 620 }}>
        Steward doesn't run the change-of-address check itself yet. Donors, Data health prepares an address update file that works with any USPS-licensed NCOA provider, and reads the file they send back so you can approve each move.
      </div>
    </div>
  </>;
}
