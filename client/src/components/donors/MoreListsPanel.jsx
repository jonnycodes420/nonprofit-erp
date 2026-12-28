// donors/MoreListsPanel.jsx · FIX-102 item 2. EVERY OTHER LIST, UNDER ONE BUTTON.
//
// Who to show, people to reach, her saved views, other ways to look, and arranging her tabs. Loaded when it is opened.
import { useState } from "react";
import { T } from "../shared";
import { EveryoneBreakdown } from "../EveryoneBreakdown";   // INTEGRITY-2
import { population } from "../../../../shared/populationWords.js";   // FIX-83
import { BUILT_IN, MAX_PINS } from "./listTabs";
import { HEAD, LINK, MenuItem, Segments } from "./MenuPanel";

const num = n => (n == null ? "" : Number(n).toLocaleString("en-US"));
const End = ({ children, ...rest }) => <span {...rest} style={{ fontSize: 15, fontWeight: 600, color: T.ink3 }}>{children}</span>;
const small = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 7, minWidth: 32, height: 32, padding: "0 8px", fontSize: 13, color: T.ink, cursor: "pointer", fontFamily: "inherit" };
const Part = ({ title, children }) => <section style={{ minWidth: 0 }}><div style={{ ...HEAD, marginBottom: 6 }}>{title}</div>{children}</section>;

function Arrange({ tabs, pins, save, views, err }) {
  const move = (i, d) => { const n = tabs.map(t => t.key), j = i + d; if (j < 0 || j >= n.length) return; [n[i], n[j]] = [n[j], n[i]]; save(n); };
  const add = [...Object.keys(BUILT_IN).map(k => ({ k, label: BUILT_IN[k] })), ...(views || []).filter(v => v.mine).map(v => ({ k: v.id, label: v.name, view: true }))].filter(x => !(pins || []).includes(x.k));
  const full = (pins || []).length >= MAX_PINS;
  return (
    <div data-testid="donor-tabs-arrange" style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
      {tabs.map((t, i) => (
        <div key={t.key} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 14, fontWeight: 600, color: T.ink }}>
          <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{t.label}</span>
          <button type="button" aria-label={`Move ${t.label} left`} disabled={i === 0} title={i === 0 ? "This tab is already first" : undefined} onClick={() => move(i, -1)} style={{ ...small, opacity: i === 0 ? 0.4 : 1 }}>◀</button>
          <button type="button" aria-label={`Move ${t.label} right`} disabled={i === tabs.length - 1} title={i === tabs.length - 1 ? "This tab is already last" : undefined} onClick={() => move(i, 1)} style={{ ...small, opacity: i === tabs.length - 1 ? 0.4 : 1 }}>▶</button>
          <button type="button" data-testid="donor-tab-unpin" aria-label={`Take ${t.label} off the tabs`} disabled={tabs.length < 2} title={tabs.length < 2 ? "Keep at least one tab" : undefined} onClick={() => save(tabs.map(x => x.key).filter(k => k !== t.key))} style={{ ...small, opacity: tabs.length < 2 ? 0.4 : 1 }}>×</button>
        </div>
      ))}
      {add.length > 0 && <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
        {add.map(x => <button key={x.k} type="button" data-testid={x.view ? "donor-tab-pin" : "donor-tab-add"} data-tab-key={x.k} disabled={full} title={full ? "Twelve tabs is the most" : undefined} aria-label={`Show ${x.label} as a tab`} onClick={() => save([...pins, x.k])} style={{ ...small, opacity: full ? 0.5 : 1, maxWidth: "100%", height: "auto", minHeight: 32, overflowWrap: "anywhere" }}>+ {x.label}</button>)}
      </div>}
      {full && add.length > 0 && <div style={{ fontSize: 13, color: T.ink3 }}>Twelve tabs is the most. Take one off to add another.</div>}
      {err && <div role="alert" style={{ fontSize: 13, color: T.ink }}>{err}</div>}
    </div>
  );
}

// `rest`: the tabs that don't fit in the row (on a phone, all of them, first).
export default function MoreListsPanel({ phone, rest, at, onTab, tabsApi, views, activeViewId, viewEdited, onView, people, roleCounts, onPeople, breakdown, open, onOpen, reengage, narrowed, showTeam, showMap }) {
  const [arranging, setArranging] = useState(false);
  const { tabs, pins, save, err } = tabsApi;
  const inRest = new Set(rest.map(t => t.key));
  const listed = (views || []).filter(v => phone || !inRest.has(v.id));
  const tabItem = (t, last) => <MenuItem key={t.key} label={t.label} last={last} data-tab={t.key} data-testid={`donor-tab-${t.view ? "view" : t.key}`} on={at === t.key} aria-pressed={at === t.key} onClick={() => onTab(t)} end={<End data-testid="donor-tab-count">{num(t.count)}</End>} />;
  const go = (key, label, hint, end, extra = {}) => <MenuItem key={key} label={label} hint={hint} end={end} on={open === key} aria-pressed={open === key} onClick={() => onOpen(key)} {...extra} />;
  const side = tabs.length <= 3 && tabs.every(t => (t.label + num(t.count)).length <= 14);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: phone ? 20 : 16 }}>
      {phone && rest.length > 0 && <Part title="Your tabs">
        {side ? <Segments label="Your tabs" role="tablist" height={42} value={at} onPick={k => onTab(tabs.find(t => t.key === k))}
          options={tabs.map(t => ({ value: t.key, label: <>{t.label} <span data-testid="donor-tab-count">{num(t.count)}</span></>, props: { "data-tab": t.key, "data-testid": `donor-tab-${t.view ? "view" : t.key}` } }))} />
          : rest.map((t, i) => tabItem(t, i === rest.length - 1))}
      </Part>}
      <Part title="Who to show">
        <div data-testid="dir-people-switch"><Segments label="Who to show" role="tablist" height={phone ? 42 : 34} value={people} onPick={onPeople}
          options={[["donors", "Donors"], ["contacts", "Contacts"], ["everyone", "Everyone"]].map(([k, l]) => ({ value: k, props: { "data-testid": `dir-people-${k}` },
            label: <>{l}{roleCounts && roleCounts[k] != null && <>{" "}<span data-testid={`dir-people-${k}-count`}>{num(roleCounts[k])}</span></>}</> }))} /></div>
        {breakdown && roleCounts && <div style={{ marginTop: 11 }}><EveryoneBreakdown count={roleCounts.everyone} /></div>}
      </Part>
      <div style={{ display: "grid", gridTemplateColumns: phone ? "minmax(0,1fr)" : "minmax(0,1fr) minmax(0,1fr)", gap: phone ? 20 : 30 }}>
        <Part title="People to reach">
          {go("calls", "Call List", null, null, { "data-testid": "call-list-open" })}
          {go("reengage", "Re-engage", "No gift in 12 months or more", reengage ? <End data-testid="reengage-count" data-population="reengage" title={(narrowed ? "In the list below, of everyone: " : "") + population("reengage").sentence}>{reengage}</End> : null, { "data-testid": "view-reengage" })}
          {go("nomeeting", "No meeting in 90 days", null, null, { "data-testid": "filter-no-meeting" })}
          {go("warm", "Warm but not asked this year", null, null, { "data-testid": "filter-warm-not-asked", last: true })}
        </Part>
        <div style={{ display: "flex", flexDirection: "column", gap: phone ? 20 : 12, minWidth: 0 }}>
          <Part title="Your saved views"><div data-testid="dir-views">
            {!phone && rest.map(t => tabItem(t, false))}
            {listed.map(v => { const on = v.id === activeViewId; return (
              <MenuItem key={v.id} label={<>{v.name}{on && viewEdited && <span data-testid="dir-view-edited" style={{ color: T.ink3, fontWeight: 400 }}> (edited)</span>}</>} hint={v.mine ? null : "Shared with you"} on={on} aria-pressed={on} data-testid="dir-view-open" data-view={v.id} onClick={() => onView(v)} />); })}
            {!listed.length && (phone || !rest.length) && <div style={{ fontSize: 14, color: T.ink2, lineHeight: 1.35, padding: "9px 0 10px", borderBottom: "1px solid " + T.hair }}>None yet. Set your filters, then Save this view.</div>}
          </div></Part>
          <Part title="Other ways to look">
            {showTeam && go("team", "Team", "Who looks after whom", null, { "data-testid": "view-team" })}
            {showMap && go("map", "Map", "Where your donors live", null, { "data-testid": "view-map" })}
            {go("health", "Data health", "Duplicates and addresses to tidy", null, { "data-testid": "view-health", last: true })}
          </Part>
        </div>
      </div>
      {pins && <div>
        <button type="button" data-testid="donor-tabs-edit" aria-expanded={arranging} onClick={() => setArranging(a => !a)} style={LINK}>{arranging ? "Done arranging" : "Arrange the tabs"}</button>
        {arranging && <Arrange tabs={tabs} pins={pins} save={save} views={views} err={err} />}
      </div>}
    </div>
  );
}
