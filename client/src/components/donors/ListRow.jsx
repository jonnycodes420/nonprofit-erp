// donors/ListRow.jsx · FIX-102 item 2. ONE ROW PICKS THE LIST.
//
// Four separate controls chose who was listed: the view buttons, the pinned tabs, Everyone/Donors/Contacts and the
// saved views menu. Now one row reads: search, her tabs with their counts, More lists, then Filters and List options.
// From 1024 px up it never wraps: a tab that doesn't fit goes into More lists. Below that, one button with the open
// list's name and count opens the same choices as a sheet. FilterLine, under it, is there only while a filter is on.
import { useLayoutEffect, useRef, useState } from "react";
import { T } from "../shared";
import { SaveAsGroup } from "../groups/GroupPickers";
import { displayDate } from "../../../../shared/displayDate.js";
import AtlasListChip from "./AtlasListChip";
import { ViewActions } from "./ViewActions";
import { Chevron, LINK, Menu } from "./MenuPanel";

const GAP = 22;
const num = n => (n == null ? "" : Number(n).toLocaleString("en-US"));
const TAB = { background: "none", borderWidth: "0 0 2px", borderStyle: "solid", borderColor: "transparent", borderRadius: 0, height: 40, padding: "2px 1px 0", fontSize: 14.5, fontWeight: 600, color: T.ink, cursor: "pointer", fontFamily: "inherit",
  whiteSpace: "nowrap", display: "inline-flex", alignItems: "center", gap: 8, flexShrink: 0, boxSizing: "border-box", maxWidth: 230 };
const tabStyle = on => (on ? { ...TAB, borderColor: T.mark, fontWeight: 700 } : TAB);
const name = { overflow: "hidden", textOverflow: "ellipsis" };
const TabWords = ({ label, count, testid, population, title }) => <><span style={name}>{label}</span>{count != null && count !== "" && <span data-testid={testid} data-population={population} title={title} style={{ color: T.ink3, fontWeight: 600 }}>{typeof count === "number" ? num(count) : count}</span>}</>;
const COUNT_TITLE = "People in this tab, the same count as the list it opens.";

export function DonorSearch({ value, onChange, style }) {
  return (
    <span style={{ position: "relative", display: "block", ...style }}>
      <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" style={{ position: "absolute", left: 14, top: "50%", transform: "translateY(-50%)", color: T.ink2, pointerEvents: "none" }}><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M15.5 15.5L21 21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
      <input className="donors-search" value={value} onChange={e => onChange(e.target.value)} onKeyDown={e => { if (e.key === "Escape" && value) { e.preventDefault(); e.stopPropagation(); onChange(""); } }}
        placeholder="Search name, email, phone or household" aria-label="Search people by name, email, phone, household or linked organization" title="Finds a name, email, phone, household or linked organization. For words in notes or tags, use Filters, Any other detail, then Notes or tags."
        style={{ width: "100%", height: "100%", boxSizing: "border-box", background: T.white, border: "1px solid " + T.bg3, borderRadius: 10, padding: "0 12px 0 37px", color: T.ink, fontSize: 14, outline: "none", textOverflow: "ellipsis" }} />
    </span>
  );
}

// `here`: the list More lists has open ({ label, count, testid }), or null on a tab. `at`: the open tab, or null.
export function ListRow({ phone, menu, setMenu, search, setSearch, tabs, at, here, words, onTab, filterCount, showListMenus, renderLists, renderFilters, renderOptions }) {
  const room = useRef(null), ruler = useRef(null);
  const [fits, setFits] = useState(tabs.length);
  const keys = tabs.map(t => t.key + t.label + t.count).join("|") + "|" + (here ? here.label + here.count : "");
  // How many tabs fit is measured on a copy of the row nobody sees: it is right again when the fonts arrive, a count
  // changes, a view is renamed or the window is resized.
  useLayoutEffect(() => {
    if (phone || !room.current || !ruler.current) return undefined;
    const fit = () => {
      if (!room.current || !ruler.current) return;
      const w = [...ruler.current.children].map(c => c.getBoundingClientRect().width);
      let used = w[w.length - 1], n = 0;
      const all = room.current.getBoundingClientRect().width;
      while (n < w.length - 1 && used + GAP + w[n] <= all) { used += GAP + w[n]; n++; }
      setFits(n);
    };
    fit();
    if (typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(fit); ro.observe(room.current); ro.observe(ruler.current);
    return () => ro.disconnect();
  }, [phone, keys]);
  const shown = tabs.slice(0, fits), rest = tabs.slice(fits);
  const restOpen = rest.find(t => t.key === at);
  const more = here || (restOpen ? { label: restOpen.label, count: restOpen.count } : null);

  const filters = showListMenus && <Menu id="filters" menu={menu} setMenu={setMenu} title="Filters" sheet={phone} width={500} buttonProps={{ "data-testid": "donors-filters-toggle" }}
    label={<>Filters{filterCount > 0 && <span data-testid="donors-filters-count" style={{ background: T.gold500, color: T.onBrass, borderRadius: 99, minWidth: 19, height: 19, padding: "0 5px", boxSizing: "border-box", fontSize: 12, fontWeight: 700, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>{filterCount}</span>}</>}>{renderFilters()}</Menu>;
  const options = showListMenus && <Menu id="options" menu={menu} setMenu={setMenu} title="List options" sheet={phone} width={350} buttonProps={{ "data-testid": "donors-options-toggle" }}
    label={<>{phone ? "Options" : "List options"}<Chevron up={menu === "options"} /></>}>{renderOptions()}</Menu>;

  if (phone) {
    const open = tabs.find(t => t.key === at);
    const now = more || (open ? { label: open.label, count: open.count } : words);
    return (
      <div data-testid="donors-list-row" style={{ display: "flex", flexDirection: "column", gap: 9, marginBottom: 4 }}>
        <DonorSearch value={search} onChange={setSearch} style={{ height: 44 }} />
        <div style={{ display: "flex", gap: 9 }}>
          <Menu id="lists" menu={menu} setMenu={setMenu} title="Lists" sheet wrapStyle={{ flex: "1 1 0" }} buttonProps={{ "data-testid": "more-lists-toggle" }} buttonStyle={{ height: 44, width: "100%", justifyContent: "space-between", flexShrink: 1, minWidth: 0 }}
            label={<><span style={{ display: "inline-flex", gap: 8, minWidth: 0 }}><TabWords label={now.label} count={now.count} testid={now.testid || "donor-tab-count"} population={now.population} title={now.title} /></span><Chevron up={menu === "lists"} /></>}>{renderLists({ rest: tabs, phone: true })}</Menu>
          {filters}{options}
        </div>
      </div>
    );
  }
  return (
    <div data-testid="donors-list-row" style={{ display: "flex", alignItems: "center", gap: 10, height: 40, marginBottom: 7 }}>
      <DonorSearch value={search} onChange={setSearch} style={{ width: "clamp(180px, 29%, 320px)", height: 40, flexShrink: 0 }} />
      <div ref={room} data-testid="donor-pinned" style={{ flex: "1 1 0", minWidth: 0, marginLeft: 13, display: "flex", alignItems: "center", gap: GAP, position: "relative" }}>
        <div role="tablist" aria-label="Your tabs" style={{ display: "contents" }}>
          {shown.map(t => <button key={t.key} type="button" role="tab" aria-selected={at === t.key} data-testid={`donor-tab-${t.view ? "view" : t.key}`} data-tab={t.key} title={t.view ? t.label : COUNT_TITLE} onClick={() => onTab(t)} style={tabStyle(at === t.key)}>
            <TabWords label={t.label} count={t.count} testid="donor-tab-count" /></button>)}
        </div>
        <Menu id="lists" menu={menu} setMenu={setMenu} title="More lists" align="left" shift={-12} width={598} buttonProps={{ "data-testid": "more-lists-toggle", ...(more ? { "data-open-list": more.label } : {}) }}
          wrapStyle={{ position: "static" }} buttonStyle={{ ...tabStyle(!!more), background: "none", border: undefined }}
          label={<><TabWords label={more ? more.label : "More lists"} count={more ? more.count : null} testid={(more && more.testid) || "more-lists-count"} population={more && more.population} title={more && more.title} /><Chevron up={menu === "lists"} /></>}>{renderLists({ rest, phone: false })}</Menu>
        <div ref={ruler} aria-hidden="true" style={{ position: "absolute", left: 0, top: 0, width: "max-content", height: 0, overflow: "hidden", visibility: "hidden", display: "flex", pointerEvents: "none" }}>
          {tabs.map(t => <span key={t.key} style={tabStyle(true)}><TabWords label={t.label} count={t.count} /></span>)}
          <span style={tabStyle(true)}><TabWords label={here ? here.label : "More lists"} count={here ? here.count : null} /><Chevron /></span>
        </div>
      </div>
      {filters}{options}
    </div>
  );
}

// Every filter that is on, each with a way off; the count; and what she can do with them.
export function FilterLine({ chips, atlas, onAtlasClear, count, onChip, onClear, rules, view }) {
  const chip = { display: "inline-flex", alignItems: "center", gap: 6, background: T.bg2, borderRadius: 99, padding: "0 4px 0 14px", minHeight: 29, fontSize: 13.5, fontWeight: 600, color: T.ink, maxWidth: "100%", boxSizing: "border-box" };
  return (
    <div data-testid="filter-line" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginBottom: 5 }}>
      {atlas && <AtlasListChip actionId={atlas} onClear={onAtlasClear} />}
      {chips.map(c => (
        <span key={c.key} style={{ display: "contents" }}>
          {c.join && <span style={{ fontSize: 12.5, color: T.ink3 }}>{c.join}</span>}
          <span data-testid="filter-chip" data-filter={c.key} style={chip}>
            <span data-testid={c.testid} style={{ overflowWrap: "anywhere" }}>{c.text}</span>
            <button type="button" aria-label={`Remove the filter ${c.text}`} data-testid="filter-chip-remove" onClick={() => onChip(c)} style={{ background: "none", border: "none", color: T.ink2, cursor: "pointer", fontSize: 15, lineHeight: 1, padding: "7px 8px", fontFamily: "inherit" }}>×</button>
          </span>
        </span>
      ))}
      <span data-testid="filter-count" aria-live="polite" style={{ fontSize: 14, color: T.ink, margin: "0 4px" }}>{count}</span>
      <button type="button" data-testid="dir-clear-filters" aria-label="Clear filters" onClick={onClear} style={LINK}>Clear</button>
      <span style={{ marginLeft: "auto", display: "inline-flex", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: "6px 20px" }}>
        <ViewActions {...view} at="line" />
        {rules && <SaveAsGroup name={`Donor list ${displayDate(new Date())}`} rules={rules} label="Save as a group" testid="directory-save-group" style={{ ...LINK, padding: 0, fontSize: 14 }} />}
      </span>
    </div>
  );
}
