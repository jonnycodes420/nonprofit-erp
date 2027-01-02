// communications/CommsHome.jsx · COMMS-4. COMMUNICATIONS: EVERY PAGE AND EMAIL, UNDER ONE RAIL ITEM.
//
//   Everything you've made   Everything.jsx    GET /public-pages + GET /communications/made
//   Templates                Money's TemplatesView.jsx (lib/commsParts.js)
//   Sending                  the old Communications (its campaigns, editor, audience and the rest), as its parts
//   Brand and photos         publicPages/BrandPhotos.jsx
//
// Which tab an address opens is lib/commsTabs.js, read here, by the address parser and by App, so an
// old bookmark, an Atlas link and a click land on the same place.
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useAuth } from "../../main";
import { apiFetch, getToken, prefetch } from "../../api";
import { useLiveRead } from "../../lib/liveRead";
import { retryImport } from "../../lib/lazyRetry";
import { urlParam } from "../../lib/appUrls";
import { COMMS_TABS, commsPlace, tabOfPanel } from "../../lib/commsTabs";
import { agentDraftsIn, loadTemplates } from "../../lib/commsParts";
import { T, SectionTabs } from "../shared";
import HubTitle from "../HubTitle";   // HUB-1
import { SkeletonPage } from "../Skeleton";
import { Failed, primaryBtn, useRead } from "../publicPages/ppParts";
import BrandPhotos from "../publicPages/BrandPhotos";
import { Communications } from "../Communications";
import Everything from "./Everything";

const TemplatesView = lazy(() => retryImport(loadTemplates));
const LINE = "Every page and email your donors, members and volunteers see, in one look.";

// What New makes, and where each one starts. An email starts with who gets it (Audience).
const MAKE = [
  { key: "giving", label: "Giving page", line: "Pick a look; start finished.", go: { subtab: "templates", kind: "giving" } },
  { key: "email", label: "Campaign email", line: "Choose who gets it, then write.", go: { subtab: "audience" } },
  { key: "membership", label: "Membership page", line: "Your levels, for sale.", go: { subtab: "templates", kind: "membership" } },
  { key: "volunteers", label: "Volunteer sign-up", line: "Shifts and roles to pick from.", go: { subtab: "templates", kind: "volunteers" } },
  { key: "events", label: "Event", line: "Its page, tickets and guests.", go: { subtab: "templates", kind: "events" } },
  { key: "p2p", label: "Peer to peer", line: "Supporters raise under your page.", go: { subtab: "templates", kind: "p2p" } },
];

function NewMenu({ isReadOnly, onNavigate }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  // FIX-298: the cursor goes to the first choice, the arrows move it, and Escape takes it back to New.
  const items = () => [...ref.current.querySelectorAll("[role=menuitem]")];
  useEffect(() => { if (open) items()[0]?.focus({ preventScroll: true }); }, [open]);
  const onKeyDown = e => {
    if (!open || !["ArrowDown", "ArrowUp"].includes(e.key)) return;
    e.preventDefault();
    const all = items(); all[(all.indexOf(document.activeElement) + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length].focus();
  };
  useEffect(() => {
    if (!open) return undefined;
    const away = e => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const esc = e => { if (e.key === "Escape") { setOpen(false); ref.current?.querySelector("[aria-haspopup]")?.focus(); } };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div ref={ref} onKeyDown={onKeyDown} onBlur={e => { if (e.relatedTarget && !ref.current.contains(e.relatedTarget)) setOpen(false); }} style={{ position: "relative", marginLeft: "auto" }}>
      <button type="button" data-testid="comms-new" aria-haspopup="menu" aria-expanded={open} disabled={isReadOnly} title={isReadOnly ? "Reactivate your subscription to make changes." : undefined}
        onClick={() => setOpen(v => !v)} style={{ ...primaryBtn, display: "inline-flex", alignItems: "center", gap: 8, opacity: isReadOnly ? 0.5 : 1 }}>
        <span aria-hidden="true" style={{ fontSize: 17, lineHeight: 1 }}>+</span>New
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M5 9l7 7 7-7" /></svg>
      </button>
      {open && (
        <div role="menu" data-testid="comms-new-menu" style={{ position: "absolute", right: 0, top: "100%", marginTop: 6, zIndex: 30, width: 260, background: T.white, border: "1px solid " + T.bg3, borderRadius: 12, boxShadow: T.shadowMd, padding: 6 }}>
          {MAKE.map(m => (
            <button key={m.key} type="button" role="menuitem" data-new={m.key} onClick={() => { setOpen(false); onNavigate("communications", m.go); }}
              style={{ display: "block", width: "100%", textAlign: "left", background: "none", border: "none", borderRadius: 8, padding: "8px 10px", cursor: "pointer", fontFamily: "inherit", color: T.ink }}>
              <span style={{ display: "block", fontSize: 13.5, fontWeight: 700 }}>{m.label}</span>
              <span style={{ display: "block", fontSize: 12, color: T.ink3, marginTop: 1 }}>{m.line}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// How many drafts wait on her: the same three lists Drafts to review shows.
// FIX-74 item 1: the last count is kept for this session, because Drafts to review sits ABOVE the
// campaign emails on Sending: drawn before the count was known, Sending opened on Campaign emails
// and then jumped down when the drafts arrived. The tab now waits for the count the first time,
// and starts from the last one after that (a move between tabs draws the screen afresh).
let lastDrafts = null;
const readDrafts = () => (prefetch(["/agent/waiting", "/thank-yous", "/milestone-drafts"]), Promise.all([   // one request (routes/homeBundle.js)
  apiFetch("/agent/waiting").then(w => agentDraftsIn(w).length).catch(() => 0),
  apiFetch("/thank-yous").then(r => ((r && r.drafts) || []).length).catch(() => 0),
  apiFetch("/milestone-drafts").then(r => (Array.isArray(r) ? r.length : 0)).catch(() => 0),
]).then(a => (lastDrafts = { tok: getToken(), n: a.reduce((x, y) => x + y, 0) }).n));
const keptDrafts = () => (lastDrafts && lastDrafts.tok === getToken() ? lastDrafts.n : null);

function TemplatesTab({ brand, isReadOnly, onNavigate }) {
  const [state, reload] = useRead("/public-pages/templates", ["org"]);
  if (state.loading) return <SkeletonPage tiles={4} rows={0} label="Loading templates" />;
  if (state.err) return <Failed err={state.err} retry={reload} />;
  return <Suspense fallback={<SkeletonPage tiles={4} rows={0} label="Loading templates" />}>
    <TemplatesView data={state.data} brand={brand} isReadOnly={isReadOnly} onNavigate={onNavigate} editingPageId={urlParam("communications", "page")} startSection={urlParam("communications", "kind")} />
  </Suspense>;
}

export default function CommsHome({ data, isReadOnly, initialNav, highlightDraftId, onInitialNavConsumed, onNavigate }) {
  const { auth } = useAuth();
  const orgName = (auth && auth.org && auth.org.name) || "";
  const isAdmin = !!(auth && auth.user && auth.user.role === "admin");
  // Read once, as the screen opens: App draws it afresh for every move (navNonce).
  const [place] = useState(() => commsPlace(initialNav || urlParam("communications", "subtab"), {
    templateId: urlParam("communications", "template"), startKey: urlParam("communications", "start"),
    audienceId: urlParam("communications", "audience"), campaignId: urlParam("communications", "campaign"), highlightDraftId }));
  const [tab, setTab] = useState(place.tab);
  const [full, setFull] = useState(false);   // an editor is open: it has the screen to itself
  const [brand, reloadBrand, setBrand] = useRead("/public-pages/brand", ["org"]);
  const drafts = useLiveRead("comms.draft-count", ["draft"], readDrafts);
  const [kept] = useState(keptDrafts);
  const draftCount = drafts.data !== undefined ? (drafts.data || 0) : (kept || 0);
  const draftsKnown = drafts.data !== undefined || kept !== null || !!drafts.error;
  useEffect(() => { if (onInitialNavConsumed) onInitialNavConsumed(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const brandData = brand.data || { colours: {} };
  const old = place.panel || place.tab === "sending";

  const body = old && !draftsKnown ? <SkeletonPage tiles={0} rows={5} label="Loading what you send" />
    : old
    ? <Communications data={data} isReadOnly={isReadOnly} initialNav={place.panel || "campaigns"} section={place.section} highlightDraftId={highlightDraftId} draftCount={draftCount}
        onNavigate={onNavigate} onNav={nav => setTab(tabOfPanel(nav))} onFull={setFull} />
    : place.tab === "templates" ? <TemplatesTab brand={brandData} isReadOnly={isReadOnly} onNavigate={onNavigate} />
    : place.tab === "brand" ? (brand.loading ? <SkeletonPage tiles={0} rows={6} label="Loading your brand" />
        : brand.err ? <Failed err={brand.err} retry={reloadBrand} />
        : <BrandPhotos data={brand.data} setData={d => setBrand({ loading: false, data: d, err: "" })} reload={reloadBrand} orgName={orgName} isAdmin={isAdmin} isReadOnly={isReadOnly} onNavigate={onNavigate} />)
    : <Everything brand={brandData} orgName={orgName} isReadOnly={isReadOnly} isAdmin={isAdmin} onNavigate={onNavigate} startKind={urlParam("communications", "kind") || place.kind} />;

  return (
    <div data-testid="comms-home" data-tab={tab}>
      <style>{`.comms-tabs{display:flex;align-items:flex-end;gap:12px;margin:-8px calc(-1 * var(--page-r,32px)) 18px -32px;padding:0 var(--page-r,32px) 0 32px;border-bottom:1px solid ${T.bg3};}
        .comms-tabs .comm-tabbar button{font-family:inherit}.comms-tabs .short{display:none}
        @media (max-width:768px){.comms-tabs{margin:-8px -16px 14px;padding:0 10px}.comms-tabs .long{display:none}.comms-tabs .short{display:inline}.comms-tabs .comm-tabbar button{padding:10px 9px}}`}</style>
      {!full && <>
        <HubTitle title="Communications" line={LINE} phoneLine="Every page and email your donors see." actions={<NewMenu isReadOnly={isReadOnly} onNavigate={onNavigate} />} />
        <div className="comms-tabs">
          <SectionTabs className="comm-tabbar" dataKey="comms-tab" style={{ borderBottom: "none", marginBottom: 0 }} active={tab}
            onSelect={id => onNavigate("communications", { subtab: id })}
            tabs={COMMS_TABS.map(t => ({ id: t.id, label: <><span className="long">{t.label}</span><span className="short">{t.short}</span></>, badge: t.id === "sending" && draftCount ? draftCount : undefined }))} />
        </div>
      </>}
      {body}
    </div>
  );
}
