// donors/PinnedTabs.jsx · DATA-1 item 5. THE DONORS LIST OPENS ON PINNED VIEWS.
//
// Tabs across the top of the list: All, Mine, No owner and any saved view she
// pins, in her order (GET/PUT /donors/list-pins, per person). Each tab's count
// is the people its filters hold (GET /donors's total for them, listTotal), the
// Donors tab's own number, read again on every save and every return to the page. Under the tabs,
// quick filter chips for Owner, Giving this year, Last gift and Tags; each one
// is a condition in the list's one filter (`where`, or Owner), so the full
// builder ("More filters") shows and removes them like any other.
import { useEffect, useMemo, useState } from "react";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { FILTER_KEYS } from "../../lib/listFilters";
import { viewFilters, builtInFilters } from "../../../../shared/listQuery.js";
import { EMPTY_WHERE, whereParam } from "../DonorFilters";
import { shownTags } from "../../lib/internalLabels";
import { useLiveRev } from "../../lib/liveRead";

const BUILT_IN = { all: "All", mine: "Mine", no_owner: "No owner" };
const tab = on => ({ background: "none", border: "none", borderBottom: "2px solid " + (on ? T.greenLine : "transparent"), padding: "8px 2px", marginRight: 14,
  fontSize: 13.5, fontWeight: on ? 800 : 600, color: on ? T.ink : T.ink2, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" });
const small = { background: "none", border: "1px solid " + T.bg3, borderRadius: 6, padding: "0 5px", fontSize: 11, color: T.ink3, cursor: "pointer", fontFamily: "inherit", lineHeight: 1.6 };
const chipSel = on => ({ appearance: "none", WebkitAppearance: "none", background: on ? T.inkFill : T.white, color: on ? T.onFill : T.ink2,
  border: "1px solid " + (on ? T.ink : T.bg3), borderRadius: 99, padding: "5px 12px", fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", maxWidth: 220 });

const sameFilters = (a, b) => FILTER_KEYS.filter(k => k !== "savedView").every(k => String(a[k] || "") === String(b[k] || ""));

// The day a year before (or two) the org's today, for the Last gift chip.
const yearsBack = (today, n) => { const [y, m, d] = String(today).split("-").map(Number); const t = new Date(Date.UTC(y - n, m - 1, d)); if (t.getUTCMonth() !== m - 1) t.setUTCDate(0); return t.toISOString().slice(0, 10); };
const shift = (s, n) => { const t = new Date(s + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
// 12 months: on or after a year ago. 1 to 2 years: the year before that. Over 2 years: on or before two years ago. No day is in two.
const spanOf = today => ({ y1: yearsBack(today, 1), from12: shift(yearsBack(today, 2), 1), to12: shift(yearsBack(today, 1), -1), y2: yearsBack(today, 2) });

export function PinnedTabs({ userId, LF, setLF, views, activeViewId, viewEdited, onPickView, unitsOn, setup, reloadKey }) {
  const [pins, setPins] = useState(null);
  // HONEST-9 item 5 (fleet: "The 'Last gift' filter opens with all 5 options disabled and no explanation"): the chip waited
  // on /donors/list-pins, which also counts every tab, so on a large org it opened disabled. It starts on this device's
  // date and takes the org's own today when the read lands.
  const [today, setToday] = useState(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; });
  const [editing, setEditing] = useState(false);
  const [err, setErr] = useState(null);
  const liveRev = useLiveRev("donors.tab-counts", ["person", "gift"]);   // a save anywhere moves the counts
  // her tabs, the org's today and each tab's count, in one read (Donors' first reads carry it: lib/pageReads.js)
  const [served, setServed] = useState({});
  // HONEST-11 item 6 (fleet: "Pinned tab labels frozen at pin time ('All82' while Donors is 83)"): two things made the
  // tab and the Donors tab disagree. With "Show households together" on, the tabs counted giving units (82 rows) while
  // the Donors tab counts people (83). And the counts were read only after a save in this browser, so a change made
  // anywhere else (a teammate, an import, the worker) left them as they were. A tab now says the people it holds, the
  // same number as the Donors tab (GET /donors/list-pins, listTotal), and reads again whenever the page comes back
  // into view, as well as after a save.
  const [seen, setSeen] = useState(0);
  useEffect(() => {
    const again = () => { if (document.visibilityState !== "hidden") setSeen(n => n + 1); };
    window.addEventListener("focus", again); document.addEventListener("visibilitychange", again);
    return () => { window.removeEventListener("focus", again); document.removeEventListener("visibilitychange", again); };
  }, []);
  useEffect(() => { apiFetch("/donors/list-pins").then(r => { setPins(r.pins); if (r.today) setToday(r.today); setServed(r.counts || {}); }).catch(() => setPins(["all", "mine", "no_owner"])); }, [liveRev, reloadKey, seen]);
  const byId = useMemo(() => new Map((views || []).map(v => [v.id, v])), [views]);
  const tabs = (pins || []).map(k => BUILT_IN[k] ? { key: k, label: BUILT_IN[k], f: builtInFilters(k, userId) } : byId.get(k) ? { key: k, label: byId.get(k).name, f: viewFilters(byId.get(k)), view: byId.get(k) } : null).filter(Boolean);
  const shownCounts = served;
  const countTitle = unitsOn ? "People in this tab, the same count as the Donors tab. With households together, the list shows a household as one row." : "People in this tab, the same count as the Donors tab.";

  const save = next => { setPins(next); apiFetch("/donors/list-pins", { method: "PUT", body: JSON.stringify({ pins: next }) }).then(r => { setPins(r.pins); if (r.counts) setServed(r.counts); }).catch(e => setErr(e.sentence || "The tabs didn't save.")); };
  const move = (i, d) => { const n = pins.slice(); const j = i + d; if (j < 0 || j >= n.length) return; [n[i], n[j]] = [n[j], n[i]]; save(n); };
  const activeKey = (() => {
    if (activeViewId && !viewEdited && pins && pins.includes(activeViewId)) return activeViewId;
    const b = tabs.find(t => !t.view && sameFilters(LF, t.f));
    return b && !activeViewId ? b.key : null;
  })();
  const open = t => (t.view ? onPickView(t.view) : setLF(t.f));
  const pinnable = activeViewId && byId.get(activeViewId) && pins && !pins.includes(activeViewId);

  // ── the quick chips: each owns the list's conditions on its one field ──
  const where = (() => { try { const w = LF.where ? JSON.parse(LF.where) : null; return w && Array.isArray(w.conditions) ? w : EMPTY_WHERE; } catch { return EMPTY_WHERE; } })();
  const orJoin = where.join === "or" && where.conditions.length > 1;
  const condOf = field => where.conditions.find(c => c.field === field) || null;
  const setCond = (field, cond) => {
    const rest = where.conditions.filter(c => c.field !== field);
    setLF({ where: whereParam({ join: "and", conditions: cond ? [...rest, cond] : rest }), savedView: LF.savedView });
  };
  const field = k => ((setup && setup.fields) || []).find(f => f.key === k);
  const optionsOf = k => { const f = field(k); return (f && f.filter && f.filter.options) || []; };
  const tagChoices = optionsOf("tags").filter(o => shownTags([o.value]).length);
  const giving = (() => { const c = condOf("this_year"); return !c ? "" : c.op === "gte" ? "gave" : c.op === "lte" ? "not" : "other"; })();
  const lastGift = (() => {
    const c = condOf("last_gift_date");
    if (!c || !today) return c ? "other" : "";
    const S = spanOf(today);
    if (c.op === "after" && c.value === S.y1) return "12m";
    if (c.op === "between" && c.value && c.value.from === S.from12 && c.value.to === S.to12) return "1to2";
    if (c.op === "before" && c.value === S.y2) return "2y";
    if (c.op === "blank") return "never";
    return "other";
  })();
  const tagNow = (() => { const c = condOf("tags"); return c && c.op === "is" ? String(c.value) : ""; })();
  const ownerOpts = optionsOf("owner");

  return (
    <div data-testid="donor-pinned" style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 10 }}>
      <div role="tablist" aria-label="Pinned views" style={{ display: "flex", alignItems: "center", flexWrap: "wrap", borderBottom: "1px solid " + T.hair }}>
        {tabs.map((t, i) => (
          <span key={t.key} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <button type="button" role="tab" aria-selected={activeKey === t.key} data-testid={`donor-tab-${t.view ? "view" : t.key}`} data-tab={t.key} onClick={() => open(t)} style={tab(activeKey === t.key)}>
              {t.label} <span data-testid="donor-tab-count" title={countTitle} style={{ color: T.ink3, fontWeight: 600 }}>{shownCounts[t.key] == null ? "" : Number(shownCounts[t.key]).toLocaleString("en-US")}</span>
            </button>
            {editing && <span style={{ display: "inline-flex", gap: 3, marginRight: 10 }}>
              <button type="button" aria-label={`Move ${t.label} left`} disabled={i === 0} onClick={() => move(i, -1)} style={small}>◀</button>
              <button type="button" aria-label={`Move ${t.label} right`} disabled={i === tabs.length - 1} onClick={() => move(i, 1)} style={small}>▶</button>
              {tabs.length > 1 && <button type="button" data-testid="donor-tab-unpin" aria-label={`Take ${t.label} off the tabs`} onClick={() => save(pins.filter(k => k !== t.key))} style={small}>×</button>}
            </span>}
          </span>))}
        <span style={{ flex: 1 }} />
        {pinnable && <button type="button" data-testid="donor-tab-pin" onClick={() => save([...pins, activeViewId])} style={{ ...small, padding: "2px 8px", fontSize: 12, marginRight: 8 }}>Pin this view</button>}
        {pins && <button type="button" data-testid="donor-tabs-edit" onClick={() => setEditing(e => !e)} style={{ ...small, padding: "2px 8px", fontSize: 12 }}>{editing ? "Done" : "Arrange tabs"}</button>}
        {editing && Object.keys(BUILT_IN).filter(k => !(pins || []).includes(k)).map(k => <button key={k} type="button" onClick={() => save([...pins, k])} style={{ ...small, padding: "2px 8px", fontSize: 12, marginLeft: 6 }}>+ {BUILT_IN[k]}</button>)}
      </div>
      {err && <div role="alert" style={{ fontSize: 12.5, color: T.ink }}>{err}</div>}
      <div data-testid="donor-quick-chips" style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        <select aria-label="Owner" data-testid="chip-owner" value={LF.owner || ""} onChange={e => setLF({ owner: e.target.value })} style={chipSel(!!LF.owner)}>
          <option value="">Owner: anyone</option>
          {userId && <option value={userId}>Owner: me</option>}
          {ownerOpts.filter(o => o.value !== userId).map(o => <option key={o.value} value={o.value}>Owner: {o.label}</option>)}
        </select>
        <select aria-label="Giving this year" data-testid="chip-this-year" disabled={orJoin} title={orJoin ? "Your filters match any one condition; set them to match all to use this." : undefined} value={giving === "other" ? "" : giving}
          onChange={e => setCond("this_year", e.target.value === "gave" ? { field: "this_year", op: "gte", value: "0.01" } : e.target.value === "not" ? { field: "this_year", op: "lte", value: "0" } : null)} style={chipSel(!!giving)}>
          <option value="">Giving this year: any</option>
          <option value="gave">Gave this year</option>
          <option value="not">Not yet this year</option>
        </select>
        <select aria-label="Last gift" data-testid="chip-last-gift" disabled={orJoin} title={orJoin ? "Your filters match any one condition; set them to match all to use this." : undefined} value={lastGift === "other" ? "" : lastGift}
          onChange={e => { const v = e.target.value; const S = spanOf(today); setCond("last_gift_date",
            v === "12m" ? { field: "last_gift_date", op: "after", value: S.y1 }
            : v === "1to2" ? { field: "last_gift_date", op: "between", value: { from: S.from12, to: S.to12 } }
            : v === "2y" ? { field: "last_gift_date", op: "before", value: S.y2 }
            : v === "never" ? { field: "last_gift_date", op: "blank" } : null); }} style={chipSel(!!lastGift)}>
          <option value="">Last gift: any time</option>
          <option value="12m">Last gift in the last 12 months</option>
          <option value="1to2">Last gift 1 to 2 years ago</option>
          <option value="2y">Last gift over 2 years ago</option>
          <option value="never">No gift yet</option>
        </select>
        {/* TRUST-3 item 6 (fleet: "Tag filter has only 'Tag: any'"): with no tag on anyone there is nothing to pick, so it says so. */}
        {tagChoices.length || tagNow ? <select aria-label="Tag" data-testid="chip-tag" disabled={orJoin} value={tagNow} onChange={e => setCond("tags", e.target.value ? { field: "tags", op: "is", value: e.target.value } : null)} style={chipSel(!!tagNow)}>
          <option value="">Tag: any</option>
          {tagChoices.map(o => <option key={o.value} value={o.value}>Tag: {o.label}</option>)}
        </select> : <span data-testid="chip-tag-none" title="Add a tag on someone's profile and it becomes a choice here." style={{ fontSize: 12.5, color: T.ink3 }}>No tags yet</span>}
        {orJoin && <span style={{ fontSize: 12, color: T.ink3 }}>Your filters match any one condition; set them to match all to use these.</span>}
      </div>
    </div>
  );
}
