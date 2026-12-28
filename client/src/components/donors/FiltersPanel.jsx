// donors/FiltersPanel.jsx · FIX-102 item 3. ONE FILTERS PANEL, EACH FILTER ONCE.
//
// Owner was drawn twice (a chip and a menu), "Tag: any" and "Any tag" looked the same and weren't, and More filters
// added a third set below. Every one is here now, each once. A change applies at once; the button says how many people
// that leaves and closes the panel. Loaded when it is opened.
import { useState } from "react";
import { STAGES, T } from "../shared";
import { DESIGNATION_OPTS } from "../donorShared";
import { FilterBuilder } from "../DonorFilters";
import { shownTags } from "../../lib/internalLabels";
import { BTN, Chevron, HEAD, PickBox } from "./MenuPanel";
import { LAST_GIFT, NO_OWNER, STATUS_GROUPS, THIS_YEAR, lastGiftCond, quickOf, thisYearCond, whereParam } from "./filterChips";

const OWN = "own";   // a condition she built on this detail that isn't one of the quick choices
const ANY_WORDS = "Your filters match any one condition; set them to match all to use these.";

export default function FiltersPanel({ LF, setLF, where, setup, team, userId, today, anyFilter, onClearAll, showWords, onClose }) {
  const [building, setBuilding] = useState(false);
  const reset = () => { setBuilding(false); onClose(); };
  const conds = where.conditions;
  const orJoin = where.join === "or" && conds.length > 1;
  const condOf = field => conds.find(c => c.field === field) || null;
  const setCond = (field, cond) => {
    const rest = conds.filter(c => c.field !== field);
    setLF({ where: whereParam({ join: "and", conditions: cond ? [...rest, cond] : rest }), savedView: LF.savedView });
  };
  const field = k => ((setup && setup.fields) || []).find(f => f.key === k);
  const tagChoices = ((field("tags") && field("tags").filter && field("tags").filter.options) || []).filter(o => shownTags([o.value]).length);
  const now = k => { const c = condOf(k); return c ? quickOf(c, today) || OWN : ""; };
  const off = { disabled: orJoin, title: orJoin ? ANY_WORDS : undefined };
  const builtOption = v => v === OWN && <option value={OWN}>Your own choice</option>;
  const owners = team.filter(u => u.id !== userId), me = team.find(u => u.id === userId);
  const lastGift = now("last_gift_date"), giving = now("this_year"), tagNow = now("tags");

  if (building) return <FilterBuilder setup={setup} where={where} setWhere={w => setLF({ where: whereParam(w) })} onBack={() => setBuilding(false)} />;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "14px 16px" }}>
        <PickBox label="Owner" data-testid="chip-owner" on={!!LF.owner} value={LF.owner || ""} onChange={e => setLF({ owner: e.target.value })}>
          <option value="">Anyone</option>
          {userId && <option value={userId}>{me ? `${me.name} (me)` : "Me"}</option>}
          {owners.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
          <option value={NO_OWNER}>No owner</option>
          {LF.owner && LF.owner !== NO_OWNER && LF.owner !== userId && !owners.some(u => u.id === LF.owner) && <option value={LF.owner}>Someone no longer on your team</option>}
        </PickBox>
        <PickBox label="Last gift" data-testid="chip-last-gift" on={!!lastGift} {...off} value={lastGift} onChange={e => e.target.value !== OWN && setCond("last_gift_date", lastGiftCond(e.target.value, today))}>
          <option value="">Any time</option>
          {LAST_GIFT.map(([k, l]) => <option key={k} value={k}>{l}</option>)}{builtOption(lastGift)}
        </PickBox>
        <PickBox label="Giving this year" data-testid="chip-this-year" on={!!giving} {...off} value={giving} onChange={e => e.target.value !== OWN && setCond("this_year", thisYearCond(e.target.value))}>
          <option value="">Any</option>
          {THIS_YEAR.map(([k, l]) => <option key={k} value={k}>{l}</option>)}{builtOption(giving)}
        </PickBox>
        <PickBox label="Stage" data-testid="dir-stage-filter" on={!!LF.stage} value={LF.stage} onChange={e => setLF({ stage: e.target.value })}>
          <option value="">Any</option>
          {STAGES.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
        </PickBox>
        {/* TRUST-3 item 6 (fleet: "Tag filter has only 'Tag: any'"): with no tag on anyone there is nothing to pick, so it says so. */}
        {tagChoices.length || tagNow ? <PickBox label="Tag" data-testid="chip-tag" on={!!tagNow} {...off} value={tagNow} onChange={e => e.target.value !== OWN && setCond("tags", e.target.value ? { field: "tags", op: "is", value: e.target.value } : null)}>
          <option value="">Any</option>
          {tagChoices.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}{builtOption(tagNow)}
        </PickBox> : <div style={{ display: "flex", flexDirection: "column", gap: 5 }}><span style={HEAD}>Tag</span><span data-testid="chip-tag-none" style={{ fontSize: 13, color: T.ink3, lineHeight: 1.35 }}>No tags yet. Add one on someone's profile and it becomes a choice here.</span></div>}
        <PickBox label="Giving level or status" data-testid="dir-status-filter" on={!!LF.status} value={LF.status} onChange={e => setLF({ status: e.target.value })}>
          <option value="">Any</option>
          {STATUS_GROUPS.map(([g, list]) => <optgroup key={g} label={g}>{list.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</optgroup>)}
        </PickBox>
        <PickBox label="Planned giving" data-testid="dir-designation-filter" on={!!LF.designation} value={LF.designation} onChange={e => setLF({ designation: e.target.value })}>
          <option value="">Any</option>
          {DESIGNATION_OPTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </PickBox>
        <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0 }}>
          <span style={HEAD}>Any other detail</span>
          <button type="button" data-testid="dir-add-filter" aria-label="Any other detail: choose one" onClick={() => setBuilding(true)}
            style={{ ...BTN, height: 38, background: T.white, borderRadius: 9, padding: "0 12px", fontWeight: 400, justifyContent: "space-between" }}>Choose one<Chevron /></button>
        </div>
      </div>
      {conds.length > 1 && <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <button type="button" data-testid="filter-join" title="All of these, or any one of them" onClick={() => setLF({ where: whereParam({ join: where.join === "or" ? "and" : "or", conditions: conds }) })} style={{ ...BTN, height: 34 }}>{where.join === "or" ? "Matching any" : "Matching all"}</button>
        {orJoin && <span data-testid="filter-any-note" style={{ fontSize: 13, color: T.ink2, flex: "1 1 200px" }}>{ANY_WORDS}</span>}
      </div>}
      <div style={{ borderTop: "1px solid " + T.hair, paddingTop: 15, display: "flex", justifyContent: "flex-end", gap: 10 }}>
        <button type="button" data-testid="filters-clear" disabled={!anyFilter} title={anyFilter ? undefined : "No filter is on"} onClick={() => { reset(); if (onClearAll) onClearAll(); }}   /* TRUST-3 item 6: the panel closes with the filters */
          style={{ ...BTN, opacity: anyFilter ? 1 : 0.5 }}>Clear</button>
        <button type="button" data-testid="filters-show" aria-live="polite" onClick={onClose} style={{ ...BTN, background: T.greenDk, border: "none", color: T.onFill }}>{showWords}</button>
      </div>
    </div>
  );
}
