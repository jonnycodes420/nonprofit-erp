// settings/SettingsShell.jsx · SETTINGS-1. THE SECOND RAIL, the search and the phone's list. It draws the list in
// settingsTabs.js and nothing of its own: a setting added there is in all three. The page on the right is whatever
// Settings.jsx passes as children, which stays mounted under a search so a half-typed form is not lost.
import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ChevronDown, Search, X } from "lucide-react";
import { T, SectionTabs, activeMark } from "../shared";
import { RecordLink } from "../RecordLink";
import { countLabel } from "../../../../shared/countWords.js";
import { searchSettings } from "./settingsTabs";

const TOP = "calc(52px + var(--steward-strip-h, 0px))";
const SERIF = { fontFamily: "var(--font-serif)", fontWeight: 400, letterSpacing: "-0.02em", lineHeight: 1.2, color: T.ink, margin: 0 };
const plain = { background: "none", border: "none", padding: 0, fontFamily: "inherit", color: T.ink, cursor: "pointer" };

export const Dot = () => <span role="img" aria-label="Needs you" data-testid="settings-dot" style={{ width: 7, height: 7, borderRadius: 99, background: T.gold500, flexShrink: 0, display: "inline-block" }}/>;

function SearchBox({ q, setQ }) {
  return <div role="search" style={{ position: "relative" }}>
    <Search size={16} aria-hidden="true" style={{ position: "absolute", left: 13, top: 12, color: T.ink3 }}/>
    <input value={q} onChange={e => setQ(e.target.value)} data-testid="settings-search" aria-label="Search settings" placeholder="Search settings" autoComplete="off"
      onKeyDown={e => { if (e.key === "Escape" && q) { e.preventDefault(); e.stopPropagation(); setQ(""); } }}
      style={{ width: "100%", height: 40, boxSizing: "border-box", borderRadius: 10, border: "1px solid " + (q ? T.gold500 : T.bg3), background: T.white, color: T.ink, fontSize: 14.5, fontFamily: "inherit", padding: "0 36px", outlineColor: T.gold500 }}/>
    {q && <button type="button" aria-label="Clear the search" data-testid="settings-search-clear" onClick={() => setQ("")}
      style={{ ...plain, position: "absolute", right: 4, top: 4, width: 32, height: 32, display: "grid", placeItems: "center" }}><X size={15}/></button>}
  </div>;
}

function Results({ q, rows, values, hrefOf, onPick }) {
  const places = new Set(rows.map(r => r.where.join(">"))).size;
  return <div data-testid="settings-results">
    <h1 style={{ ...SERIF, fontSize: 30, overflowWrap: "anywhere" }}>Results for “{q.trim()}”</h1>
    {rows.length === 0
      ? <p role="status" style={{ fontSize: 15, color: T.ink3, margin: "10px 0 0", lineHeight: 1.55 }}>No setting matches that. Looking for a person or a gift? Use the search at the top.</p>
      : <>
        <p role="status" style={{ fontSize: 15, color: T.ink3, margin: "8px 0 20px" }}>{countLabel(rows.length, "setting")} in {countLabel(places, "place")}</p>
        {rows.map((r, i) => {
          const has = r.v && values[r.v];
          return <RecordLink key={r.section + (r.tab || "") + r.name + i} to={hrefOf(r.section, r.tab)} onOpen={() => onPick(r.section, r.tab)} data-testid="settings-result" data-section={r.section} data-subtab={r.tab || undefined}
            style={{ display: "flex", alignItems: "center", gap: "4px 16px", flexWrap: "wrap", borderTop: "1px solid " + T.bg3, padding: "14px 0", textDecoration: "none", color: T.ink }}>
            <span style={{ flex: "1 1 240px", minWidth: 0 }}>
              <span style={{ display: "block", fontSize: 15.5, fontWeight: 600 }}>{r.name}</span>
              {(has || r.line) && <span style={{ display: "block", fontSize: 14.5, color: T.ink3, marginTop: 2 }}>{[has && has + ".", r.line].filter(Boolean).join(" ")}</span>}
            </span>
            <span style={{ fontSize: 14, fontWeight: 600, color: T.brassText }}>{r.where.join(" › ")} ›</span>
          </RecordLink>;
        })}
      </>}
  </div>;
}

function Rail({ groups, item, q, setQ, labelOf, dot, hrefOf, onGo, onHome }) {
  const list = useRef(null);
  // The chosen row is in view when the page opens on a setting far down the list. Only the list moves.
  const id = item && item.id;
  useEffect(() => {
    const box = list.current, on = box && box.querySelector('[aria-current="page"]');
    if (!on) return;
    const a = on.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (a.top < b.top) box.scrollTop += a.top - b.top - 40; else if (a.bottom > b.bottom) box.scrollTop += a.bottom - b.bottom + 40;
  }, [id]);
  return <nav aria-label="Settings" className="settings-rail" data-testid="settings-rail"
    style={{ width: 272, flexShrink: 0, boxSizing: "border-box", position: "sticky", top: TOP, height: "calc(100vh - 52px - var(--steward-strip-h, 0px))", background: T.white, borderRight: "1px solid " + T.bg3, display: "flex", flexDirection: "column" }}>
    <div style={{ padding: "18px 16px 14px", borderBottom: "1px solid " + T.bg3, flexShrink: 0 }}>
      <RecordLink to="/dashboard" onOpen={onHome} data-testid="settings-back-home" style={{ display: "flex", alignItems: "center", gap: 8, padding: "2px 6px 12px", fontSize: 15, fontWeight: 700, color: T.ink, textDecoration: "none" }}>
        <ChevronLeft size={17} aria-hidden="true"/>Back to Home</RecordLink>
      <SearchBox q={q} setQ={setQ}/>
    </div>
    <div ref={list} className="settings-tabbar" data-testid="settings-rail-list" data-own-scroll="" style={{ flex: 1, minHeight: 0, overflowY: "auto", overscrollBehavior: "contain", padding: "6px 12px 24px" }}>
      {groups.map(g => <div key={g.id} role="group" aria-label={g.label} data-settings-group={g.id}>
        <div style={{ fontSize: 15.5, fontWeight: 700, color: T.ink, padding: "16px 12px 6px" }}>{g.label}</div>
        {g.items.map(t => {
          const on = !q.trim() && !!item && item.id === t.id;
          return <RecordLink key={t.id} to={hrefOf(t.id)} onOpen={() => onGo(t.id)} data-settings-id={t.id} aria-current={on ? "page" : undefined} className="settings-rail-row"
            style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, minHeight: 32, boxSizing: "border-box", padding: "5px 12px", borderRadius: 8, fontSize: 14.5, textDecoration: "none", color: T.ink, background: "transparent", ...activeMark(on, "left") }}>
            {labelOf(t)}{t.id === "brandkit" && dot && <Dot/>}
          </RecordLink>;
        })}
      </div>)}
      {groups.length === 0 && <p style={{ fontSize: 14, color: T.ink3, padding: "14px 12px" }}>Nothing here matches.</p>}
    </div>
  </nav>;
}

// The phone: the groups, each opening its settings under it. A group of one opens that setting.
function PhoneList({ groups, labelOf, dot, hrefOf, onGo, held, startOpen, onSignOut }) {
  const [open, setOpen] = useState(startOpen);
  const row = { display: "flex", alignItems: "center", gap: 10, width: "100%", boxSizing: "border-box", textAlign: "left", textDecoration: "none", color: T.ink, padding: "14px 18px", minHeight: 48 };
  return <div data-testid="settings-list" data-viewer-ok="1">
    <div style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 14, overflow: "hidden" }}>
      {groups.map((g, i) => {
        // "You" is one setting whose tabs are the things she looks for, so its tabs are the rows.
        const rows = g.items.flatMap(t => g.items.length === 1 && t.tabs ? t.tabs.map(p => ({ id: t.id, tab: p.id, name: p.row || p.label })) : [{ id: t.id, tab: null, name: labelOf(t) }]);
        const is = open === g.id, line = i ? { borderTop: "1px solid " + T.bg3 } : null;
        const words = <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: "block", fontSize: 15.5, fontWeight: 600 }}>{g.label}</span>
          <span style={{ display: "block", fontSize: 13.5, color: T.ink3, marginTop: 2 }}>{rows.map(r => r.name).join(" · ")}</span></span>;
        if (rows.length === 1) return <RecordLink key={g.id} to={hrefOf(rows[0].id)} onOpen={() => onGo(rows[0].id)} data-settings-id={rows[0].id} style={{ ...row, ...line }}>{words}<ChevronRight size={18} aria-hidden="true"/></RecordLink>;
        return <div key={g.id} style={line || undefined}>
          <button type="button" aria-expanded={is} data-settings-group={g.id} onClick={() => setOpen(is ? null : g.id)} style={{ ...plain, ...row }}>{words}
            {g.items.some(t => t.id === "brandkit") && dot && <Dot/>}{is ? <ChevronDown size={18} aria-hidden="true"/> : <ChevronRight size={18} aria-hidden="true"/>}</button>
          {is && <div style={{ background: T.bg, borderTop: "1px solid " + T.hair }}>
            {rows.map(r => <RecordLink key={r.id + (r.tab || "")} to={hrefOf(r.id, r.tab)} onOpen={() => onGo(r.id, r.tab)} data-settings-id={r.id} data-subtab={r.tab || undefined}
              style={{ ...row, padding: "11px 18px 11px 30px", fontSize: 15 }}><span style={{ flex: 1 }}>{r.name}</span>{r.id === "brandkit" && dot && <Dot/>}<ChevronRight size={16} aria-hidden="true" style={{ color: T.ink3 }}/></RecordLink>)}
          </div>}
        </div>;
      })}
    </div>
    {held && <p data-testid="settings-held" style={{ fontSize: 13.5, color: T.ink3, lineHeight: 1.55, margin: "14px 4px 0" }}>{held}</p>}
    <button type="button" data-testid="settings-list-signout" onClick={onSignOut} style={{ ...plain, fontSize: 15, fontWeight: 600, padding: "16px 4px" }}>Sign out</button>
  </div>;
}

// item: the setting on screen (null on the phone's list) · refusal: the sentence for one this person can't open.
export function SettingsShell({ groups, item, tab, phone, isAdmin, labelOf, dot, values, hrefOf, onGo, onHome, onList, orgName, held, onSignOut, refusal, viewerOk, heading = null, children }) {
  const [q, setQ] = useState("");
  const typed = q.trim();
  const rows = typed ? searchSettings(groups, typed, isAdmin) : [];
  const hits = new Set(rows.map(r => r.section));
  const shown = typed ? groups.map(g => ({ ...g, items: g.items.filter(t => hits.has(t.id)) })).filter(g => g.items.length) : groups;
  const pick = (id, t) => { setQ(""); onGo(id, t); };
  const results = typed && <Results q={q} rows={rows} values={values} hrefOf={hrefOf} onPick={pick}/>;
  const last = useRef(null);   // the group she came from, open again when she goes back to the list
  if (item) last.current = (groups.find(g => g.items.some(t => t.id === item.id)) || {}).id || null;
  const tabs = item && item.tabs && !refusal ? item.tabs.map(t => ({ id: t.id, label: t.id === "signs" && dot ? <>{t.label}<Dot/></> : t.label })) : null;
  const page = item && <div hidden={!!typed} data-setting={item.id} data-setting-tab={tab || undefined} data-viewer-ok={viewerOk ? "1" : undefined}>
    <h1 data-testid="settings-title" style={{ ...SERIF, fontSize: 30, overflowWrap: "anywhere" }}>{heading ? heading.title : labelOf(item)}</h1>
    <p style={{ fontSize: 15, color: T.ink3, margin: "6px 0 20px", lineHeight: 1.5 }}>{heading ? heading.line : item.line}</p>
    {tabs && <SectionTabs className="settings-subtabs" dataKey="subtab" style={{ width: "100%", marginBottom: 22 }} tabs={tabs} active={tab} onSelect={t => onGo(item.id, t)}/>}
    {refusal
      ? <div data-testid="settings-refused" style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 16, padding: "24px 28px", fontSize: 14, color: T.ink, lineHeight: 1.55 }}>{refusal}</div>
      : <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>{children}</div>}
  </div>;

  if (phone) return <div data-testid="settings-phone">
    {!item && <>
      {!typed && <div><h1 style={{ ...SERIF, fontSize: 30 }}>Settings</h1>{orgName && <p style={{ fontSize: 14, color: T.ink3, margin: "4px 0 0" }}>{orgName}</p>}</div>}
      <div key="search" style={{ margin: typed ? "0 0 20px" : "16px 0 12px" }}><SearchBox q={q} setQ={setQ}/></div>
      {typed ? results : <PhoneList groups={groups} labelOf={labelOf} dot={dot} hrefOf={hrefOf} onGo={onGo} held={held} startOpen={last.current} onSignOut={onSignOut}/>}
    </>}
    {item && <button type="button" data-testid="settings-back-list" onClick={onList} style={{ ...plain, display: "flex", alignItems: "center", gap: 6, fontSize: 15, fontWeight: 700, minHeight: 40, marginBottom: 6 }}><ChevronLeft size={18} aria-hidden="true"/>Settings</button>}
    {page}
  </div>;

  return <div className="page-takeover settings-shell" data-testid="settings-shell" style={{ display: "flex", alignItems: "flex-start", background: T.ground }}>
    <Rail groups={shown} item={item} q={q} setQ={setQ} labelOf={labelOf} dot={dot} hrefOf={hrefOf} onGo={pick} onHome={onHome}/>
    <div style={{ flex: 1, minWidth: 0, boxSizing: "border-box", padding: "30px 44px 48px" }}>{results}{page}</div>
  </div>;
}
