// donors/listLook.js · FIX-102. HOW THE LIST LOOKS AND THE FILE SHE TAKES FROM IT, held above the list, because List
// options (in the row) sets them and the list (DonorDirectory.jsx) draws them.
import { useEffect, useState } from "react";
import { downloadFile } from "../../lib/downloadFile";   // HOUSE-2: it always says what happened

export function useListLook() {
  // Persisted across the session, not just this mount: a tight list stays tight when she comes back to it.
  const [density, setDensity] = useState(() => localStorage.getItem("steward_dir_density") || "comfortable");
  useEffect(() => { localStorage.setItem("steward_dir_density", density); }, [density]);
  const [selectMode, setSelectMode] = useState(false);   // BUILD-41: mobile rows show checkboxes only in explicit Select mode
  const [editingCols, setEditingCols] = useState(false);
  return { density, setDensity, selectMode, setSelectMode, editingCols, setEditingCols };
}

// Everyone the list's filters match, every page of them (GET /donors/export/csv).
export function useListExport({ params, households, screening, empty }) {
  const [purpose, setPurpose] = useState("");   // HOUSEHOLD-1 item 4: "", email, call, mail
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    const qs = new URLSearchParams();
    Object.entries(params || {}).forEach(([k, v]) => { if (v) qs.set(k, v); });
    // PROSPECT-1: never in the default file; an admin adds it on purpose.
    if (screening) qs.set("includeScreening", "1");
    // HOUSEHOLD-1 item 4: both people of a household, and what the file is for (each person's own preferences hold).
    if (households) qs.set("households", "1");
    if (purpose === "mail") qs.set("collapse", "household");
    if (purpose) qs.set("purpose", purpose);
    // FRESH-1 item 5: the file is named by the server (the org's today), and the page says what it did.
    await downloadFile(`/donors/export/csv?${qs.toString()}`, `donors-${new Date().toISOString().split("T")[0]}.csv`, { named: true,
      words: (fileName, res) => {
        const n = Number(res.headers.get("X-Steward-Export-Count"));
        // HONEST-7 item 3: the server's one sentence for the file's rows (people on two records, household members brought in).
        const said = (() => { try { return decodeURIComponent(res.headers.get("X-Steward-Export-Sentence") || ""); } catch { return ""; } })();
        return said ? `Exported ${fileName}. ${said}` : Number.isFinite(n) && res.headers.get("X-Steward-Export-Count") != null ? `Exported ${n.toLocaleString("en-US")} ${n === 1 ? "person" : "people"} in ${fileName}.` : `Exported ${fileName}.`;
      } });
    setBusy(false);
  }
  return { purpose, setPurpose, busy, empty, run };
}
