// donors/listTabs.js · DATA-1 item 5. HER TABS: All, Mine, No owner and any saved view she pins, in her order.
//
// GET/PUT /donors/list-pins, per person. Each tab's count is the people its filters hold (GET /donors's total for them,
// listTotal), the Donors list's own number, read again on every save and every return to the page. Drawn by
// donors/ListRow.jsx, arranged in donors/MoreListsPanel.jsx.
import { useEffect, useMemo, useState } from "react";
import { apiFetch } from "../../api";
import { FILTER_KEYS } from "../../lib/listFilters";
import { viewFilters, builtInFilters } from "../../../../shared/listQuery.js";
import { useLiveRev } from "../../lib/liveRead";

export const BUILT_IN = { all: "All", mine: "Mine", no_owner: "No owner" };
export const MAX_PINS = 12;   // server/donors/listPins.js

// Who to show (Donors, Contacts, Everyone) is chosen apart from the tab, so "Mine" with "Contacts" is still Mine; All is the donors.
const sameFilters = (a, b) => FILTER_KEYS.filter(k => k !== "savedView" && k !== "people").every(k => String(a[k] || "") === String(b[k] || ""));

export function useListTabs({ userId, LF, views, activeViewId, viewEdited, reloadKey, on = true }) {
  const [pins, setPins] = useState(null);
  // HONEST-9 item 5 (fleet: "The 'Last gift' filter opens with all 5 options disabled and no explanation"): it starts on
  // this device's date and takes the org's own today when the read lands.
  const [today, setToday] = useState(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; });
  const [err, setErr] = useState("");
  const liveRev = useLiveRev("donors.tab-counts", ["person", "gift"]);   // a save anywhere moves the counts
  const [served, setServed] = useState({});
  // HONEST-11 item 6 (fleet: "Pinned tab labels frozen at pin time ('All82' while Donors is 83)"): the counts are read
  // again whenever the page comes back into view, as well as after a save, so a teammate's change or an import shows.
  const [seen, setSeen] = useState(0);
  useEffect(() => {
    const again = () => { if (document.visibilityState !== "hidden") setSeen(n => n + 1); };
    window.addEventListener("focus", again); document.addEventListener("visibilitychange", again);
    return () => { window.removeEventListener("focus", again); document.removeEventListener("visibilitychange", again); };
  }, []);
  useEffect(() => { if (!on) return; apiFetch("/donors/list-pins").then(r => { setPins(r.pins); if (r.today) setToday(r.today); setServed(r.counts || {}); }).catch(() => setPins(p => p || ["all", "mine", "no_owner"])); }, [liveRev, reloadKey, seen, on]);
  const byId = useMemo(() => new Map((views || []).map(v => [v.id, v])), [views]);
  const tabs = (pins || []).map(k => BUILT_IN[k] ? { key: k, label: BUILT_IN[k], f: builtInFilters(k, userId) } : byId.get(k) ? { key: k, label: byId.get(k).name, f: viewFilters(byId.get(k)), view: byId.get(k) } : null)
    .filter(Boolean).map(t => ({ ...t, count: served[t.key] == null ? null : Number(served[t.key]) }));
  const save = next => { setErr(""); setPins(next); apiFetch("/donors/list-pins", { method: "PUT", body: JSON.stringify({ pins: next }) }).then(r => { setPins(r.pins); if (r.counts) setServed(r.counts); }).catch(e => setErr(e.sentence || "The tabs didn't save.")); };
  const activeKey = (() => {
    if (activeViewId) return !viewEdited && pins && pins.includes(activeViewId) ? activeViewId : null;
    const b = tabs.find(t => !t.view && sameFilters(LF, t.f) && (t.key !== "all" || !LF.people || LF.people === "donors"));
    return b ? b.key : null;
  })();
  return { tabs, pins, save, today, err, activeKey };
}
