import { useState, useEffect, useLayoutEffect, useRef, lazy, Suspense } from "react";
import { ShellLogo } from "./ShellLogo";   // LOGO-1
import { apiFetch } from "../api";
import { T, firstNameOf } from "./shared";
import { openRecentChanges } from "../lib/openRecentChanges";
import { AtlasBell } from "./AtlasBell";   // AGENT-5
import { orgsSeenCount } from "../lib/orgBinding"; // HARDEN-1
import { useMyOrgs } from "../lib/myOrgs";   // ACCESS-1
import { quietly } from "../lib/chunkReload.js";   // FIX-68: a background chunk never reopens the page
import { retryImport } from "../lib/lazyRetry";   // FIX-83: a dropped file is asked for again, never a crashed page
const OrgSwitcher = lazy(() => retryImport(() => import("./OrgSwitcher")));   // ACCESS-1: only when opened
const WhatsNewPanel = lazy(() => retryImport(() => import("./WhatsNewPanel")));   // PERF-5: the panel and every entry, only when opened


const LAST_SEEN_KEY = "npe_whats_new_seen";

// ── Global top bar (desktop shell only, BUILD-08; full-width BUILD-10) ──────
// Slim 52px bar spanning the FULL viewport width (fixed, top:0/left:0/right:0),
// above the sidebar (which starts at top:52). Ink background, hairline
// elevated-green bottom border. Left→right: the logo (over the 240px rail
// zone, links to Home), global search (⌘K, cap ~560px), help menu, user
// chip/sign-out. zIndex 250 sits above the z-200 full-screen takeovers so the
// bar stays visible over DonorProfile/GrantProfile. Hidden ≤768px by
// GlobalStyles; mobile keeps its own header.

// HARDEN-2: the Help panel (Support chat and every help article) loads when
// it is opened, not with the top bar on every first look.
const HelpPanel = lazy(() => retryImport(() => import("./HelpPanel")).then(m => ({ default: m.HelpPanel })));
// POLISH-1 — the key a visitor presses to open search, by THEIR platform:
// ⌘K on a Mac, iPhone or iPad, Ctrl K everywhere else. The listener accepts
// both on every platform; only the words on the screen differ.
export function isApplePlatform(nav = typeof navigator !== "undefined" ? navigator : null) {
  if (!nav) return false;
  const p = (nav.userAgentData && nav.userAgentData.platform) || nav.platform || nav.userAgent || "";
  return /mac|iphone|ipad|ipod/i.test(p);
}
export const searchShortcutLabel = (nav) => (isApplePlatform(nav) ? "⌘K" : "Ctrl K");
export const OPEN_EVENT = "steward:search-open";

// PHOTO-1: the search's code (components/GlobalSearch.jsx) is not in every first look: a phone's Home never shows the
// desktop bar, so a phone asks for it only when its header's search is opened. Until it is in, this is the same box, so
// nothing moves and nothing typed is lost: the search opens on what is in the box.
let searchFile = null;
const loadSearch = () => (searchFile = searchFile || retryImport(() => import("./GlobalSearch")).catch(e => { searchFile = null; throw e; }));
function SearchBox(props) {
  const { inputRef, style, autoFocus = false, placeholder = `Search people, gifts, notes, meetings… ${searchShortcutLabel()}` } = props;
  const [Search, setSearch] = useState(null);
  const [typed, setTyped] = useState("");
  const wantRef = useRef(false), asked = useRef(autoFocus);   // FIX-298: asked to open, by a press, a key or a letter; Tab alone is not
  const want = () => {
    if (wantRef.current) return;
    wantRef.current = true;
    loadSearch().then(m => setSearch(() => m.default)).catch(() => { wantRef.current = false; });
  };
  const open = () => { asked.current = true; want(); };
  useLayoutEffect(() => { const el = inputRef.current; if (Search || !el) return undefined; el.addEventListener(OPEN_EVENT, open); return () => el.removeEventListener(OPEN_EVENT, open); });
  // A desktop shows the bar, so its search is asked for as the bar is drawn and ⌘K opens it at once; a phone's header
  // opens it with the box focused (autoFocus). A phone's hidden bar never asks.
  useEffect(() => { if (autoFocus || (window.matchMedia && window.matchMedia("(min-width: 769px)").matches)) want(); }, [autoFocus]);
  if (Search) {
    const el = inputRef.current, focused = !!el && el === document.activeElement;
    return <Search {...props} initialQ={typed} autoFocus={autoFocus || focused} startOpen={asked.current}/>;
  }
  return <div style={style}>
    <span style={{position:"absolute",left:11,top:"50%",transform:"translateY(-50%)",color:"rgba(240,237,230,0.62)",fontSize:13,pointerEvents:"none"}}>⌕</span>
    <input ref={inputRef} className="topbar-search" data-testid="global-search" value={typed}
      onChange={e=>{setTyped(e.target.value);open();}} onFocus={want} onClick={open} onPointerEnter={want} aria-label="Search"
      onKeyDown={e=>{ if (e.key==="ArrowDown") { e.preventDefault(); open(); } }}
      aria-keyshortcuts={isApplePlatform() ? "Meta+K" : "Control+K"} autoFocus={autoFocus} placeholder={placeholder}
      style={{width:"100%",boxSizing:"border-box",background:T.bgElevated,border:"1px solid "+T.green650,borderRadius:10,padding:"7px 12px 7px 30px",color:T.inkInverse,fontSize:13,outline:"none",fontFamily:"inherit"}}/>
  </div>;
}

// FIX-26: on a phone, an icon in the header opens the same search across the
// top of the screen; picking a row, Cancel or Escape closes it.
export function MobileSearch({ onNavigate, places }) {
  const [on,setOn] = useState(false);
  const inputRef = useRef(null);
  return <>
    <button type="button" data-testid="mobile-search-open" aria-label="Search" title="Search" onClick={()=>setOn(true)}
      style={{width:36,height:36,borderRadius:10,background:"transparent",border:"1px solid "+T.green650,color:T.inkInverse,fontSize:17,lineHeight:1,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center"}}>⌕</button>
    {on && <div data-testid="mobile-search" role="search"
      onKeyDown={e=>{ if (e.key==="Escape") setOn(false); }}
      style={{position:"fixed",top:"var(--steward-strip-h, 0px)",left:0,right:0,zIndex:300,background:T.shell,borderBottom:"1px solid "+T.bgElevated,padding:"calc(8px + env(safe-area-inset-top,0px)) 12px 8px",display:"flex",gap:8,alignItems:"flex-start",boxSizing:"border-box"}}>
      <SearchBox {...places} onNavigate={onNavigate} inputRef={inputRef} autoFocus onPicked={()=>setOn(false)}
        placeholder="Search people, gifts, notes"
        style={{position:"relative",flex:1,minWidth:0}}/>
      <button type="button" onClick={()=>setOn(false)}
        style={{background:"transparent",border:"none",color:T.inkInverse,fontSize:13,fontWeight:600,padding:"8px 4px",cursor:"pointer",flexShrink:0}}>Cancel</button>
    </div>}
  </>;
}

export function TopBar({ auth, logout, onNavigate, screen, places }) {
  const [helpOpen,setHelpOpen] = useState(false);
  const [meOpen,setMeOpen] = useState(false);
  // TRUST-2 — What's new. A dot on the chip until the newest entry is opened.
  const [wnOpen,setWnOpen] = useState(false);
  const [wnHidden,setWnHidden] = useState(null);
  const [wnSeen,setWnSeen] = useState(()=>{ try { return localStorage.getItem(LAST_SEEN_KEY)||""; } catch { return ""; } });
  useEffect(()=>{ apiFetch("/changelog/hidden").then(d=>setWnHidden(new Set(d.hidden||[]))).catch(()=>setWnHidden(new Set())); },[]);
  // PERF-5: the entries are every docs/changelog file (one more each build), so
  // they and the panel load only when What's new is opened (WhatsNewPanel.jsx).
  // The dot reads the newest entry's id, fixed at build time
  // (client/scripts/changelogLatest.mjs); if a super-admin hid it, the panel
  // names the newest one it shows.
  const wnLatest = typeof __WN_LATEST__!=="undefined"?__WN_LATEST__:"";
  const wnNewest = wnLatest&&!(wnHidden&&wnHidden.has(wnLatest))?wnLatest:"";
  const wnUnseen = !!wnNewest && wnNewest !== wnSeen && wnHidden!==null;
  const markSeen = id => { if(!id) return; setWnSeen(id); try { localStorage.setItem(LAST_SEEN_KEY,id); } catch { /* private window */ } };
  const openWn = () => { setWnOpen(true); markSeen(wnNewest); };
  // SETTINGS-1: the Settings menu opens Help, What's new and the switcher here, where they live.
  useEffect(()=>{
    const hear = e => { if (e.detail==="help") setHelpOpen(true); else if (e.detail==="whatsnew") openWnRef.current(); else if (e.detail==="switch") setSwitchOpen(true); };
    window.addEventListener("steward:topbar",hear);
    return ()=>window.removeEventListener("steward:topbar",hear);
  },[]);
  const openWnRef = useRef(openWn); openWnRef.current = openWn;
  const meRef = useRef(null);
  const inputRef = useRef(null);

  // ⌘K / Ctrl+K from anywhere in the authenticated app (desktop — the bar
  // is display:none ≤768px, where focusing a hidden input is a no-op).
  // BUILD-10: the bar is now full-width at zIndex 250, above the z-200
  // full-screen takeovers (DonorProfile/GrantProfile), so it's always
  // visible and clickable — the old elementFromPoint occlusion guard is gone.
  useEffect(()=>{
    const onKey = e => {
      if ((e.metaKey||e.ctrlKey) && (e.key==="k"||e.key==="K")) {
        const el = inputRef.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) return; // hidden (mobile shell)
        e.preventDefault();
        el.focus(); el.select();
        el.dispatchEvent(new Event(OPEN_EVENT));
      }
    };
    window.addEventListener("keydown",onKey);
    return ()=>window.removeEventListener("keydown",onKey);
  },[]);

  // Close dropdowns on outside click
  useEffect(()=>{
    const onDown = e => {
      if (meRef.current && !meRef.current.contains(e.target)) setMeOpen(false);
    };
    document.addEventListener("mousedown",onDown);
    return ()=>document.removeEventListener("mousedown",onDown);
  },[]);


  // BUILD-88a A.4 — FIRST NAME EVERYWHERE. The bar showed the whole stored
  // name, so a seeded "Admin User" sat at the top of every screen in the
  // product. It is how a colleague is addressed, not how a row is keyed.
  const userName = firstNameOf(auth?.user?.name) || "You";
  // HARDEN-1 item 6: a super admin, or a browser that has been signed in to
  // more than one org, always sees which org this tab is in.
  // ACCESS-1: and anyone in more than one org, who can switch from the menu.
  const myOrgs = useMyOrgs(!!auth?.user && !auth?.user?.support);
  const manyOrgs = (myOrgs || []).length > 1;
  const [switchOpen, setSwitchOpen] = useState(false);
  // The viewer's button gate is loaded only for a viewer (lib/viewOnlyGate.js).
  const viewer = auth?.user?.role === "viewer";
  useEffect(() => { if (viewer) quietly(() => import("../lib/viewOnlyGate.js")).then(m => m.installViewOnlyGate()).catch(() => {}); }, [viewer]);
  const orgLabel = (auth?.user?.isSuperAdmin || manyOrgs || orgsSeenCount() > 1) ? (auth?.org?.name || "") : "";

  return <div className="app-topbar" style={{height:52,background:T.shell,borderBottom:"1px solid "+T.bgElevated,display:"flex",alignItems:"center",gap:14,padding:"0 20px 0 0",position:"fixed",top:"var(--steward-strip-h, 0px)",left:0,right:0,zIndex:250,boxSizing:"border-box"}}>

    {/* Steward's logo — over the 240px sidebar rail zone (20px inset matches the
        old sidebar wordmark), links to Home */}
    <button data-testid="topbar-wordmark" onClick={()=>onNavigate("dashboard")} title="Steward: Home"
      style={{width:240,flexShrink:0,textAlign:"left",padding:"0 20px",background:"transparent",border:"none",cursor:"pointer",boxSizing:"border-box"}}>
      <ShellLogo dark/>
    </button>

    {/* Global search */}
    <SearchBox {...places} onNavigate={onNavigate} inputRef={inputRef}
      style={{position:"relative",flex:"0 1 560px",minWidth:0}}/>

    <div style={{flex:1}}/>

    {/* GUARD-1: the pill is drawn like a button, so it is one: it opens the org switcher for
        somebody in more than one org, and the organization's settings otherwise. */}
    {orgLabel && <button type="button" data-testid="topbar-org" title={manyOrgs ? `You are in ${orgLabel}. Switch organization` : `You are in ${orgLabel}. Organization settings`}
      onClick={() => manyOrgs ? setSwitchOpen(true) : onNavigate("settings", { section: "org" })}
      style={{maxWidth:260,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",color:T.inkInverse,fontSize:13.5,fontWeight:700,
              padding:"4px 10px",border:"1px solid "+T.green650,borderRadius:8,background:"transparent",cursor:"pointer",fontFamily:"inherit"}}>{orgLabel}</button>}
    {viewer && <div data-testid="topbar-view-only" title="View-only access: you can see every page, and change nothing"
      style={{color:T.gold,fontSize:12,fontWeight:700,padding:"4px 9px",border:"1px solid "+T.gold,borderRadius:8,whiteSpace:"nowrap"}}>View only</div>}

    {/* HOME-6 — no Automatic email pill up here: the setting lives in Settings, Automatic email. */}

    {/* HELP-1 — the "?" opens the article for this screen, beside the page. */}
    {/* AGENT-5: the bell. Everything Atlas did and readied; its count is what waits. */}
    <AtlasBell onNavigate={onNavigate}/>
    <button data-testid="topbar-help" onClick={()=>setHelpOpen(true)} title="Help for this screen" aria-label="Help for this screen"
      style={{width:28,height:28,borderRadius:"50%",background:helpOpen?T.bgElevated:"transparent",border:"1px solid "+T.green650,color:"rgba(240,237,230,0.7)",fontSize:13,fontWeight:700,cursor:"pointer",lineHeight:1}}>?</button>
    {helpOpen && <Suspense fallback={null}><HelpPanel screen={screen} onClose={()=>setHelpOpen(false)}/></Suspense>}

    {/* User chip + sign out (moved from sidebar bottom).
        INT-BUILD-1 Part 0 — THE CHIP OPENS A MENU NOW. INT-4 said the inbox
        connect was "in the profile menu"; there was no profile menu, only a
        button straight to Account, which is half of why nobody found it. */}
    <div style={{display:"flex",alignItems:"center",gap:9}}>
      <div ref={meRef} style={{position:"relative"}}>
      <button data-testid="topbar-me" onClick={()=>setMeOpen(v=>!v)} title="Your account" aria-expanded={meOpen} aria-haspopup="menu"
        style={{display:"flex",alignItems:"center",gap:9,background:meOpen?T.bgElevated:"transparent",border:"none",padding:"3px 5px",borderRadius:8,cursor:"pointer"}}>
        <div style={{width:28,height:28,borderRadius:8,background:T.bg2,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>
          <span style={{fontSize:11,fontWeight:700,color:T.ink}}>{userName[0].toUpperCase()}</span>
        </div>
        <span style={{fontSize:12.5,fontWeight:600,color:T.inkInverse,maxWidth:150,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{userName}</span>
        {wnUnseen && <span data-testid="whats-new-dot" aria-label="Something new" style={{width:7,height:7,borderRadius:99,background:T.gold,flexShrink:0}}/>}
      </button>
      {meOpen && <div role="menu" style={{position:"absolute",top:"calc(100% + 8px)",right:0,background:T.inkFill,border:"1px solid "+T.green650,borderRadius:12,boxShadow:"0 12px 40px rgba(0,0,0,0.45)",padding:"6px 0",width:230,zIndex:130}}>
        {[["My profile","Your name, your title and how you sign",()=>onNavigate("settings",{section:"preferences",subtab:"profile"})],
          ["Your email","Your weekly and daily email: what's in them and when",()=>onNavigate("settings",{section:"preferences",subtab:"myemail"})],
          ["Notifications","Big gifts, refunds, declined cards, imports",()=>onNavigate("settings",{section:"preferences",subtab:"notifications"})],
          ...(manyOrgs?[["Switch organization",`You're in ${auth?.org?.name||"this organization"}`,()=>setSwitchOpen(true)]]:[]),
          ...(viewer?[]:[["Connect your inbox","Gmail or Outlook, so conversations log themselves",()=>onNavigate("settings",{section:"connections",focus:"inbox"})]]),
          ["Two-factor and sessions","A code at sign-in, and every browser you're signed in on",()=>onNavigate("settings",{section:"preferences",subtab:"signin"})],
          ["Recent changes","Your last 50 changes, each with Undo",openRecentChanges],
          ["What's new"+(wnUnseen?" ·":""),"What we shipped lately",openWn]]
          .map(([label,sub,go])=><button key={label} role="menuitem" data-viewer-ok="1" data-testid={label==="Connect your inbox"?"topbar-connect-inbox":label==="Recent changes"?"topbar-recent-changes":label==="Switch organization"?"topbar-switch-org":undefined}
            onClick={()=>{setMeOpen(false);go();}}
            style={{display:"block",width:"100%",textAlign:"left",background:"transparent",border:"none",padding:"8px 14px",cursor:"pointer",fontFamily:"inherit"}}>
            <div style={{fontSize:13,color:T.inkInverse,fontWeight:600}}>{label}</div>
            <div style={{fontSize:11,color:"rgba(240,237,230,0.7)"}}>{sub}</div>
          </button>)}
      </div>}
      </div>
      <button onClick={logout} style={{background:"transparent",border:"1px solid "+T.green650,borderRadius:8,padding:"5px 11px",color:"rgba(240,237,230,0.7)",fontSize:12,cursor:"pointer"}}>Sign out</button>
    </div>
    {switchOpen && <Suspense fallback={null}><OrgSwitcher orgs={myOrgs} currentId={auth?.org?.id} onClose={()=>setSwitchOpen(false)}/></Suspense>}
    {wnOpen && <Suspense fallback={null}><WhatsNewPanel hidden={wnHidden} onClose={()=>setWnOpen(false)} onSeen={markSeen}/></Suspense>}
  </div>;
}
