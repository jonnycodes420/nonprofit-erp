// BUILD-54 §4 — EDIT MODE: the org edits the portal INSIDE the portal.
// The real page renderer runs in the org's own theme with an editing chrome
// layered over it (BUILD-34's Home-editor interaction machinery, ported).
//
// SAFETY RULES (non-negotiable, §4):
//   • Authenticated by the EXISTING staff session (apiFetch/npe_token) — no
//     new credential, no separate login. Every editor endpoint
//     (/portal-page*) is requireAuth + requireAdmin and org-scoped by the
//     token alone.
//   • Edit mode renders SAMPLE DONOR DATA ONLY — the clearly-labeled
//     fictional donor below. This file deliberately fetches NO donor data:
//     no portal session, no /me, no donor endpoints (pinned by
//     tests/portal-page.test.js's source check).
//   • Draft/publish: autosave writes the DRAFT; nothing donor-visible until
//     an explicit Publish; Revert restores the last published page.
//   • Device toggle: phone and desktop, PHONE DEFAULT (donors arrive from
//     email on a phone).
import { amountsOk, amountReads } from "../lib/amountInput";
import { useState, useEffect, useRef, useCallback, useMemo, lazy, Suspense, cloneElement } from "react";
import { WIDGETS, typesForSurface, defaultWidget } from "../../../shared/pageWidgets";
import { apiFetch } from "../api";
import { PageRenderer } from "../components/PortalWidgets";
import { resolvePairing, resolveCardStyle, TYPE_PAIRINGS, CARD_STYLES } from "../lib/portalTheme";
import { textToStory, storyToText } from "../lib/storyBlocks";
import { resolveAssetUrl } from "../lib/assetUrl";
import Uploader, { IMAGE_ACCEPT, IMAGE_ACCEPT_LABEL, IMAGE_MAX_BYTES } from "../components/Uploader";
import { PORTAL_HEADER_RATIO } from "../components/PortalBanner";
import { errorMessage } from "../lib/domainError";
import { NOT_LIVE_SENTENCE, ARCHIVED_SENTENCE } from "../lib/pagePublish";   // SAFE-2 item 1, FIX-121
import { askConfirm } from "../components/ConfirmDialog";
import LookRail from "./looks/LookRail";   // DONOR-1: the four looks
import { VolunteerProvider } from "../components/VolunteerBlocks";
import { safeBack } from "../lib/appUrls";
// GIVE-3 — the preview IS the giving page: the same component a donor opens,
// drawn from the draft's payload, so the two cannot drift apart again.
import Donate from "./Donate";
import { LAYOUTS, TRUST_KEYS, TRUST_LABELS, normalizeDesign, wayNeeds, layoutFor } from "../../../shared/givingPageDesign.js";
import { hintsLeft, FILL_IN_NOTE } from "../../../shared/placeholderCopy.js";
// EDITOR-1 — the one editor shell every donor-facing thing opens in.
import StewardEditor, { RailSection, DeviceFrame, RailPhoto, PhotoTools, useNarrow, stockPhotoForBlock, scrollWithinPane, PAGE_SHELL, EditorTabs } from "../components/StewardEditor";
import InlineText, { INLINE_CSS } from "../components/InlineText";
import { retryImport, later } from "../lib/lazyRetry";
const PageThemeRail = later(() => import("../components/PageThemeRail"));   // FIX-68 item 5: drawn only on a page with its own theme,
const HistoryPanel = later(() => import("../components/PageHistoryPanel"));   // and only while History is open
import { keepTyped } from "../lib/keepTyped";   // INPUT-1: an autosave never eats a space she is typing
import { LOOKS, NEW_LOOKS, renderLook } from "../../../shared/looks.js";   // DONOR-4: the four looks, and Classic drawn as the one form
import WidgetOptions, { blockNote, SAME_WORDS, PortalBannerCrop, E, btnQuiet, inp, lbl, useStaffLook } from "./PortalEditorBlockOptions";   // PAGES-1: split out (file size)   // PAGES-1: moved to its own module (file size)        // PAGES-1: the page's own theme
import { pageVarsFor, PAGE_BUTTON_CSS } from "../lib/pageVars";   // PAGES-1: the same theme CSS as the public page
import { draftForm } from "../lib/previewForm";   // GIFTS-3 item 4: the preview draws the draft's form
import { impactPlaceholder, repeatedImpact } from "../../../shared/impactLines.js";   // FLOWS-13 item 5: each amount its own line
import AMOUNT_READER from "../../../shared/numbers/amount.js";   // MONEY-1: the one amount reader
import PageLayersTab, { PageAddPane } from "../components/page-layers/PageLayersTab";   // DONOR-2: the page as layers
import LayerSettingsPane, { PageWordsField } from "../components/page-layers/LayerSettingsPane";
import { usePageLayers, layerAt, PICK_LAYER, withBlockIds, sameBlock, endOf, stepBlock } from "../components/page-layers/usePageLayers";
import { pageCheck } from "../components/page-layers/pageCheck";
import { paneNote } from "../components/email-builder/controls";
import { useSettingsSave } from "../components/page-layers/useSettingsSave";   // FIX-165: a save sends what she changed,
import { usePageVersion, STOPPED } from "../components/page-layers/usePageVersion";   // and the version it started from
import PageNotices from "../components/page-layers/PageNotices";
import { usePageUndo } from "../components/page-layers/usePageUndo";   // FIX-69 item 1: Undo and Redo, as the email editor has them
import { PageFields, PageFacts, PAGE_DARK_CSS, lookIsDark, darkSentence, asSentence, pageAddress } from "../components/page-layers/PageFacts";   // FIX-69 item 1
import PreviewAs from "../components/PreviewAs";   // FIX-69 item 1: the one Preview as
import { blockedSentence } from "../../../shared/pagePrePublish.js";
import { pageTestSend, pageThankYou } from "../components/page-layers/pageTest";
import { fundsToOffer } from "../lib/fundsToOffer";   // FIX-170
import { useLiveRead } from "../lib/liveRead";
import { ShiftsPane, DoorQr, VolunteerTabs, HoursPreview } from "../lib/pageEditorParts";
import BlockLookCanvas from "../components/page-layers/BlockLookCanvas";   // DONOR-2: a block page in its look   // DONOR-2 item 4: Programs' parts, through the wiring file
import AmountInput, { CentsInput } from "../components/inputs/AmountInput";   // FIX-70 item 4: the one money box
// FIX-68 item 5: the look's drawing starts with the editor, not once its first frame asks for it.
if (typeof window !== "undefined" && /[?&]page=/.test(window.location.search)) import("./looks/LookPage").catch(() => {});

// Part 3: Steward's photos, opened from the cover and from a photo block.
const LazyStockPicker = lazy(() => retryImport(() => import("../components/StockPhotoPicker")));

// ── The fictional donor (§4: never a real donor's data) ────────────────────
const SAMPLE_ME = {
  donorName: "Sam Sample",
  giving: { ytd: 450, lifetime: 2900 },
  // impact deliberately empty: the editor renders the org's REAL published
  // updates in the impact widget (org content, not donor data — BUILD-55);
  // the sample entry below appears only when the org has published nothing.
  impact: [],
};
const SAMPLE_IMPACT = [{
  id: "sample_imp", title: "Sample impact update",
  body: "Publish an impact update and it appears here, donors it matches see it on their own page.",
  photos: [], date: new Date().toISOString(),
}];

// BUILD-95 §5B — labels, hints and defaults come FROM the ONE registry
// (`shared/pageWidgets.js`). They used to be two more literals here, which is
// how the editor could offer a widget the server would refuse.
const WIDGET_META = Object.fromEntries(WIDGETS.map(w => [w.key, { label: w.label, hint: w.hint }]));
const cloneOpen = el => cloneElement(el, { defaultOpen: true });   // DONOR-2: a section shown in a pane is open
const LAYER_LABELS = Object.fromEntries(WIDGETS.map(w => [w.key, w.label]));   // DONOR-2: a block's name in Layers
const widgetTypesHere = surface => typesForSurface(surface);

// GIVE-EDIT-1 — the Details rail and the form preview.
const money0 = n => "$" + Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const FREQ_LABEL = { once: "One-time", monthly: "Monthly", annual: "Annual" };
const checkRow = { display: "flex", alignItems: "flex-start", gap: 8, fontSize: 12.5, color: E.body, cursor: "pointer", marginTop: 8, lineHeight: 1.5 };

function varsForPs(ps) {
  const pairing = resolvePairing(ps.type_pairing);
  const cs = resolveCardStyle(ps.card_style);
  return {
    "--pt-primary": ps.primary_color || E.preview, "--pt-primary-fg": E.onFill,
    "--pt-accent": ps.accent_color || E.gold, "--pt-accent-fg": E.onFill,
    "--pt-button": ps.button_color || ps.primary_color || E.preview, "--pt-button-fg": E.onFill,
    "--pt-bg": ps.background_tint || E.paper,
    "--pt-serif": pairing.serif, "--pt-sans": pairing.sans,
    "--pt-card-radius": cs.radius + "px",
    "--pt-card-border": cs.borderWidth ? `${cs.borderWidth}px solid ${E.hair}` : "none",
    "--pt-card-shadow": cs.shadow,
  };
}

// Sample My Giving — a clearly-labeled stand-in; NEVER the live component
// (the live one carries recurring mutations and expects a real session).
function SampleMyGiving() {
  return (
    <div style={{ background: E.white, border: "var(--pt-card-border,1px solid "+E.hair+")", borderRadius: "var(--pt-card-radius,14px)", padding: "20px 22px", marginBottom: 18 }}>
      <div style={{ fontFamily: "var(--pt-serif,Georgia,serif)", fontSize: 22, marginBottom: 12 }}>Your giving</div>
      <div style={{ display: "flex", gap: 28, flexWrap: "wrap" }}>
        <div><div style={lbl}>This year</div><div style={{ fontSize: 26, fontWeight: 700 }}>$450</div></div>
        <div><div style={lbl}>Lifetime</div><div style={{ fontSize: 26, fontWeight: 700 }}>$2,900</div></div>
      </div>
      <div style={{ fontSize: 12, color: E.muted, marginTop: 10 }}>
        Signed-in donors see their own history, recurring gifts, and receipts here, this is Sam Sample, a fictional donor.
      </div>
    </div>
  );
}

// GIVE-3 — the desktop preview is the page at a real desktop width (1280),
// scaled down to fit the pane, so the two-column layout shows as a donor's
// browser draws it rather than as a narrow pane would.
function ScaledDesktop({ children, width = 1280 }) {
  const outer = useRef(null);
  const inner = useRef(null);
  const [scale, setScale] = useState(1);
  const [h, setH] = useState(0);
  useEffect(() => {
    const el = outer.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const measure = () => { setScale(Math.min(1, el.clientWidth / width)); if (inner.current) setH(inner.current.offsetHeight); };
    const ro = new ResizeObserver(measure);
    ro.observe(el); if (inner.current) ro.observe(inner.current);
    measure();
    return () => ro.disconnect();
  }, [width]);
  return (
    <div ref={outer} data-testid="scaled-desktop" style={{ width: "100%", height: h ? h * scale : undefined, flexShrink: 0, overflow: "hidden" }}>
      <div ref={inner} style={{ width, transform: `scale(${scale})`, transformOrigin: "top left" }}>{children}</div>
    </div>
  );
}

// GIVE-3 — the draft's fields as she types them, laid over the server's
// payload for the draft. Once a save lands the server's payload already holds
// them, so the two agree and the preview is the page.
function overlayPreview(pv, ds, ps, widgets, orgForm = false, funds = []) {
  if (!pv || (!pv.givingPage && !orgForm)) return null;
  const gp = pv.givingPage ? { ...pv.givingPage } : null;
  if (gp && ds) {
    if (ds.title != null) gp.title = ds.title;
    if (ds.story != null) gp.story = ds.story;
    const img = ds.imageData || ds.imageUrl || "";
    gp.imageUrl = img;
    gp.cover = img ? { url: img, ...(ds.imageMeta || {}) } : null;
    gp.showGoal = ds.showGoal !== false;
    if (!gp.campaignId && ds.goalAmount !== undefined) {
      gp.goalAmount = ds.goalAmount;
      // FIX-70 item 6: raised and givers stay the server's one answer (pageProgress.js); only the goal being typed is laid over it.
      const goal = amountOf(String(ds.goalAmount ?? ""));
      if (gp.progress) gp.progress = { ...gp.progress, goal, pct: goal ? Math.min(100, Math.max(0, Math.round((gp.progress.raised / goal) * 1000) / 10)) : null };
    }
    gp.design = normalizeDesign(ds.design);
    gp.form = draftForm(pv.givingPage, ds, funds, (pv.org && pv.org.name) || "");   // GIFTS-3: the draft's form, as she sets it
  }
  // EDITOR-1: the blocks in the editor's order, as she arranges them: the
  // server's resolved block where it has one, her own (just added, not yet
  // saved) where it does not, so a block shows the moment it is added.
  if (gp && Array.isArray(widgets)) {
    const server = Array.isArray(gp.page) ? gp.page : [];
    // A block the server left out of the page (one with nothing to show) stays
    // out; only one added here and not saved yet ("new_…") is drawn from here.
    gp.page = widgets.map(mine => {
      if (mine && mine.hidden === true) return null;   // DONOR-2: hidden in Layers, left off the page
      const w = server.find(x => x && x.id === mine.id);
      if (!w) return String(mine.id || "").startsWith("new_") ? mine : null;
      if (w.type === "hero") return { ...w, heading: mine.heading, sub: mine.sub };
      if (w.type === "richtext") return { ...w, blocks: mine.blocks };
      if (w.type === "quote") return { ...w, text: mine.text, attribution: mine.attribution };
      return w;
    }).filter(Boolean);
  }
  const theme = { ...((pv.org && pv.org.theme) || {}) };
  if (ps) {
    if (ps.display_name) theme.displayName = ps.display_name;
    theme.logo = ps.logo_data || ps.logo_url || null;
    if (ps.primary_color) { theme.primary = ps.primary_color; theme.buttonColor = ps.button_color || ps.primary_color; }
    if (ps.background_tint !== undefined) theme.backgroundTint = ps.background_tint || null;
    if (ps.type_pairing) theme.typePairing = ps.type_pairing;
    if (ps.card_style) theme.cardStyle = ps.card_style;
    // POLISH-3: the header image, its focus and its zoom, the moment they change.
    // The stored path as the server sends it, so the preview's markup is the page's.
    theme.headerImage = ps.header_image_data || ps.header_image_url || null;
    theme.headerFocal = { x: Number(ps.header_focal_x ?? 0.5), y: Number(ps.header_focal_y ?? 0.5) };
    const crop = ps.header_crop;
    theme.headerCrop = !crop ? null : typeof crop === "object" ? crop : (() => { try { return JSON.parse(crop); } catch { return null; } })();
  }
  // The org form's drafted amounts, as she types them.
  if (orgForm && ds) {
    if (Array.isArray(ds.onetimeAmounts) && ds.onetimeAmounts.length) theme.onetimeAmounts = ds.onetimeAmounts.map(Number);
    if (Array.isArray(ds.monthlyAmounts) && ds.monthlyAmounts.length) theme.monthlyAmounts = ds.monthlyAmounts.map(Number);
  }
  return gp ? { ...pv, org: { ...pv.org, theme }, givingPage: gp } : { ...pv, org: { ...pv.org, theme } };
}

function readImageFile(file, cb) {
  if (!file || !/^image\//.test(file.type) || file.size > IMAGE_MAX_BYTES) return;
  const r = new FileReader();
  r.onload = () => cb(r.result);
  r.readAsDataURL(file);
}

export default function PortalEditor() {
  useStaffLook();
  const [widgets, setWidgets] = useState(null);      // null = loading
  const [meta, setMeta] = useState(null);            // starters, publishedAt…
  const [ps, setPs] = useState(null);                // theme row (org's own)
  const [funds, setFunds] = useState([]);
  const [camps, setCamps] = useState([]);
  const [impactUpdates, setImpactUpdates] = useState([]); // the org's REAL published updates (BUILD-55)
  const [volData, setVolData] = useState(null);       // VOL-PAGE-1: the programme's live roles, shifts and numbers
  const [memData, setMemData] = useState(null);       // PAGES-1: a membership page's levels and member count
  // GIVE-EDIT-1 — `?form=org` edits the org's own donation form in this same
  // editor; `?page=gp_…` a giving or volunteer page; nothing, the portal.
  const editorParams = new URLSearchParams(window.location.search);
  // FIX-39: "Edit in editor" says where it came from; Back goes there.
  // FIX-39: a `back` is the screen in the app that opened the editor. It is
  // only ever a path on THIS site: safeBack refuses anything else, and the
  // link is built on our own origin, so the URL cannot send anyone elsewhere.
  const backPath = safeBack(editorParams.get("back"));
  const hasBack = !!backPath;
  const backHref = hasBack ? window.location.origin + backPath : "/dashboard";
  const givingPageId = editorParams.get("page") || "";
  const isOrgForm = !givingPageId && editorParams.get("form") === "org";
  const isPageEditor = !!givingPageId || isOrgForm;
  // EDITOR-1: one preview at a time. A giving page opens at desktop width on a
  // wide screen; the portal and every page on a phone open on the phone.
  const narrowAtOpen = typeof window !== "undefined" && window.innerWidth < 900;
  const [device, setDevice] = useState(isPageEditor && !narrowAtOpen ? "desktop" : "phone");     // §4: phone DEFAULT for the portal
  // Which rail section a click in the preview asked for, and a bump to open it.
  const [focusAsk, setFocusAsk] = useState({ id: "", n: 0 });
  const askSection = useCallback(id => setFocusAsk(f => ({ id, n: f.n + 1 })), []);
  const [stockOpen, setStockOpen] = useState(null);   // { onPick } while Steward's photo library is open
  const [addAfter, setAddAfter] = useState(null);     // the block a "+" was pressed under
  const narrow = useNarrow();
  const [ds, setDs] = useState(null);                 // GIVE-EDIT-1: the draft settings
  const [dsErrors, setDsErrors] = useState([]);
  const [dsSave, setDsSave] = useState("idle");
  const [historyOpen, setHistoryOpen] = useState(false);
  // BUILD-95 §5B — which surface this editor is arranging. ONE editor; the
  // surface decides which widgets the palette offers and nothing else.
  // BUILD-95 §5B — ONE editor, two surfaces. `?page=gp_…` arranges a giving
  // page; no parameter arranges the org's portal page. The route SHAPES are
  // identical (GET base · PUT base/draft · POST base/publish · base/revert),
  // so the surface is a base path and a filter, not a second editor.
  // VOL-PAGE-1: a giving_pages row may be a volunteer page; the server says
  // which surface it is, and with it which widgets the palette may offer.
  const surface = isOrgForm ? "orgform" : givingPageId ? (meta?.surface || "give") : "portal";
  const isVolunteer = surface === "volunteer";
  const isMembership = surface === "membership";       // PAGES-1
  const isBlockPage = isVolunteer || isMembership;     // a page drawn only from blocks
  const apiBase = isOrgForm ? "/org-form/page" : givingPageId ? `/giving-pages/${givingPageId}/page` : "/portal-page";
  const [formPosition, setFormPosition] = useState("top");
  const [selected, setSelected] = useState(null);
  const [saveState, setSaveState] = useState("idle"); // idle|dirty|saving|saved|error
  const [publishing, setPublishing] = useState(false);
  const [err, setErr] = useState("");
  const [designNote, setDesignNote] = useState("");   // server's adjusted-color message
  const [dragId, setDragId] = useState(null);
  const editSeq = useRef(0);
  const saveTimer = useRef(null);
  const psSeq = useRef(0);        // Design-mode race guard (mirrors editSeq)
  const psSaveTimer = useRef(null);
  const psRef = useRef(null);     // latest ps, updated synchronously on edit
  const dsSeq = useRef(0);        // GIVE-EDIT-1: settings race guard (mirrors editSeq)
  const dsTimer = useRef(null);
  const dsRef = useRef(null), newerRef = useRef(null), showDs = useCallback(s => { dsRef.current = s; setDs(s); }, []);
  const V = usePageVersion({ base: apiBase, newer: newerRef }), { save: saveV } = V;
  const dsSaver = useSettingsSave({ version: V, ds: dsRef, show: showDs }), sendSettings = dsSaver.send;

  // A page as the server has it, onto the screen, and its version with it.
  const showPage = d => {
    const s0 = d.draftSettings || d.settings || null;
    setMeta(d); setWidgets(withBlockIds(d.draft)); if (d.formPosition) setFormPosition(d.formPosition);
    showDs(s0); dsSaver.knownIs(s0); V.opened(d);
  };
  const applyPs = useCallback((next) => { psRef.current = next; setPs(next); }, []);
  // GIVE-3 — the giving page's own payload for the draft, from the same builder
  // as the public page; re-read after every save so the server's word (smart
  // amounts, adjusted colours, the goal bar) is what the preview draws.
  const [pv, setPv] = useState(null);
  // DONOR-4 item 5: Preview may show the page in any of the four looks (?look=bold),
  // read-only: nothing is saved, and Back to editing returns to the page's own look.
  const [previewLook, setPreviewLook] = useState(() => (NEW_LOOKS.includes(editorParams.get("look")) ? editorParams.get("look") : ""));
  // POLISH-3: the org's own Donation form previews through its own payload too.
  const loadPreview = useCallback(() => {
    const asLook = previewLook ? `?look=${encodeURIComponent(previewLook)}` : "";
    if (isOrgForm) { apiFetch("/org-form/page/preview" + asLook).then(d => { if (d && d.org) setPv(d); }).catch(() => {}); return; }
    if (!givingPageId) return;
    apiFetch(`/giving-pages/${givingPageId}/page/preview${asLook}`).then(d => { if (d && d.givingPage) setPv(d); }).catch(() => {});
  }, [givingPageId, isOrgForm, previewLook]);
  const lookAskedOnce = useRef(false);
  useEffect(() => { if (lookAskedOnce.current) loadPreview(); lookAskedOnce.current = true; }, [previewLook]);   // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    apiFetch(apiBase).then(d => {
      showPage(d);
      // A volunteer page keeps the phone first.
      if (d.surface === "volunteer" || d.surface === "membership") setDevice("phone");
      // The preview draws the real programme (org content, never a person's data).
      if (d.surface === "volunteer" && givingPageId) {
        apiFetch(`/giving-pages/${givingPageId}/volunteer-data`).then(setVolData).catch(() => setVolData({}));
      }
    }).catch(e => setErr(errorMessage(e)));
    apiFetch("/portal-settings").then(d => { psRef.current = d; setPs(d); }).catch(() => {});
    loadPreview();
    apiFetch("/finance/funds").then(f => setFunds(Array.isArray(f) ? f : [])).catch(() => {});
    apiFetch("/fundraising/campaigns").then(c => setCamps(Array.isArray(c) ? c : [])).catch(() => {});
    // Org content, not donor data: published impact updates render for real in
    // the impact widget so the org sees what donors see (BUILD-55 fix 12).
    apiFetch("/impact-updates").then(rows => {
      const pub = (Array.isArray(rows) ? rows : []).filter(u => u.status === "published")
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 6)
        .map(u => ({ id: u.id, title: u.title, body: u.body, photos: Array.isArray(u.photos) ? u.photos : [], date: u.created_at }));
      setImpactUpdates(pub);
    }).catch(() => {});
  }, []);

  // PAGES-1: a membership page's preview draws the levels its form sells and
  // the member count its goal bar shows, as the public page reads them.
  useEffect(() => {
    if (!isMembership || !ps || !ps.org_slug || !givingPageId) return;
    Promise.all([
      apiFetch(`/org/${encodeURIComponent(ps.org_slug)}/memberships/public`).catch(() => ({})),
      apiFetch(`/giving-pages/${givingPageId}/membership-data`).catch(() => ({})),
    ]).then(([pub, md]) => setMemData({ levels: Array.isArray(pub && pub.levels) ? pub.levels : [], members: (md && md.members) || null, mostChosenId: (md && md.mostChosenId) || null }));
  }, [isMembership, ps && ps.org_slug, givingPageId]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ── Design mode: appearance/content settings, saved via PUT /portal-settings
  // with the same debounced-autosave chrome as the widget draft. Images ride
  // logoData/headerImageData as data URIs when replaced, echo the stored URL
  // otherwise, "" to clear. enabled/network_listed/directory fields are
  // deliberately NOT here — status/listing stays CRM-side (DonorPortalHub).
  const designPayload = (p) => ({
    displayName: p.display_name || "",
    contactEmail: p.contact_email || "",
    footerText: p.footer_text || "",
    minRecurringCents: Number(p.min_recurring_cents) || 500,
    primaryColor: p.primary_color || "",
    accentColor: p.accent_color || "",
    backgroundTint: p.background_tint || "",
    buttonColor: p.button_color || "",
    typePairing: p.type_pairing || "",
    cardStyle: p.card_style || "",
    poweredBy: p.powered_by === true,
    logoData: p.logo_data || p.logo_url || "",
    headerImageData: p.header_image_data || p.header_image_url || "",
    headerFocalX: Number(p.header_focal_x ?? 0.5),
    headerFocalY: Number(p.header_focal_y ?? 0.5),
    // BUILD-61 — the non-destructive crop rect (object or JSON string or null).
    headerCrop: p.header_crop == null ? null : (typeof p.header_crop === "string" ? p.header_crop : p.header_crop),
  });
  const scheduleDesignSave = useCallback((next) => {
    setSaveState("dirty");
    if (psSaveTimer.current) clearTimeout(psSaveTimer.current);
    const seq = ++psSeq.current;
    psSaveTimer.current = setTimeout(async () => {
      setSaveState("saving"); setErr("");
      try {
        const r = await apiFetch("/portal-settings", { method: "PUT", body: JSON.stringify(designPayload(next)) });
        // Adopt the server's canonical row (normalized colors, data URIs →
        // asset URLs) ONLY if nothing changed while the request was in flight.
        if (seq === psSeq.current) {
          const { adjusted, message, ...saved } = r;
          const row = keepTyped(next, saved);   // INPUT-1
          psRef.current = row; setPs(row);
          setDesignNote(adjusted ? (message || "Adjusted slightly for legibility.") : "");
          setSaveState("saved");
          loadPreview();
        }
      } catch (e) { setErr(errorMessage(e, "Could not save the design.")); setSaveState("error"); }
    }, 1200);
  }, [loadPreview]);
  const setDesign = (k, v) => {
    const next = { ...(psRef.current || {}), [k]: v };
    applyPs(next);
    scheduleDesignSave(next);
  };

  // `pos` rides the same debounce as the widgets: the form's side of the page
  // is part of the layout, not a second thing to save.
  const scheduleSave = useCallback((next, pos) => {
    setSaveState("dirty");
    if (saveTimer.current) clearTimeout(saveTimer.current);
    const seq = ++editSeq.current;
    saveTimer.current = setTimeout(async () => {
      setSaveState("saving"); setErr("");
      try {
        const r = await saveV("/draft", "PUT", () => ({ body: { widgets: next, formPosition: pos ?? formPosition } }));
        // Adopt the server's canonical draft (data-URI images became asset
        // paths) ONLY if nothing changed while the request was in flight.
        if (seq === editSeq.current) { saveTimer.current = null; setWidgets(keepTyped(next, r.draft)); const follow = sameBlock(next, r.draft); setSelected(follow); L.setSel(follow); setSaveState("saved"); loadPreview(); }   // INPUT-1
      } catch (e) { if (e !== STOPPED) setErr(errorMessage(e, "Could not save the draft.")); setSaveState("error"); }
    }, 1200);
  }, [saveV, formPosition, loadPreview]);

  // GIVE-EDIT-1 — the Details rail's draft, saved like the widgets: debounced,
  // and the server's answer adopted only if nothing changed in flight.
  const saveSettingsNow = useCallback(async publishing => {
    const seq = ++dsSeq.current;
    setDsSave("saving");
    try {
      const r = await sendSettings(publishing);
      if (seq === dsSeq.current) {
        if (r && r.draftSettings && !dsTimer.current) showDs(keepTyped(dsRef.current, r.draftSettings));   // INPUT-1
        setMeta(m => m ? { ...m, draftSettings: r?.draftSettings || m.draftSettings } : m);
        setDsErrors([]); setDsSave("saved");
        loadPreview();
      }
      return true;
    } catch (e) {
      if (seq === dsSeq.current) {
        const errs = Array.isArray(e?.body?.errors) ? e.body.errors : Array.isArray(e?.data?.errors) ? e.data.errors : Array.isArray(e?.errors) ? e.errors : [];
        setDsErrors(e === STOPPED ? [] : errs.length ? errs : [{ field: "", message: errorMessage(e, "Could not save the draft.") }]);
        setDsSave("error");
      }
      return false;
    }
  }, [sendSettings, showDs, loadPreview]);
  const scheduleSettingsSave = useCallback(() => {
    setDsSave("dirty");
    if (dsTimer.current) clearTimeout(dsTimer.current);
    dsTimer.current = setTimeout(() => { dsTimer.current = null; saveSettingsNow(); }, 900);
  }, [saveSettingsNow]);
  // FIX-69 item 1: every change to the blocks or the settings is one step Undo can take back.
  const widgetsNow = useRef(widgets), posNow = useRef(formPosition);
  widgetsNow.current = widgets; posNow.current = formPosition;
  const undoGet = useCallback(() => ({ widgets: widgetsNow.current, ds: dsRef.current }), []);
  const undoApply = useCallback(st => {
    if (Array.isArray(st.widgets)) { setWidgets(st.widgets); scheduleSave(st.widgets); }
    if (st.ds) { showDs(st.ds); scheduleSettingsSave(); }
  }, [scheduleSave, scheduleSettingsSave, showDs]);
  const pageUndo = usePageUndo({ get: undoGet, apply: undoApply, enabled: !!givingPageId });
  const setSetting = (k, v) => {
    pageUndo.record();
    const next = { ...(dsRef.current || {}), [k]: v };
    if (v === undefined) delete next[k];
    showDs(next); scheduleSettingsSave();
  };
  // FIX-41: the cover is two settings saved together (its path and its words/focus).
  const setSettings = (patch) => {
    pageUndo.record();
    const next = { ...(dsRef.current || {}), ...patch };
    showDs(next); scheduleSettingsSave();
  };
  const setFormSetting = (patch) => {
    pageUndo.record();
    const cur = dsRef.current || {};
    const next = { ...cur, form: { ...(cur.form || {}), ...patch }, formSet: true };   // GIFTS-3: she set the form
    showDs(next); scheduleSettingsSave();
  };
  // FIX-165: the page read again. What she changed and isn't saved yet stays hers, unless `replace`; if it is newer than hers too, her next save asks.
  const dropWaiting = () => { clearTimeout(saveTimer.current); saveTimer.current = null; clearTimeout(dsTimer.current); dsTimer.current = null; editSeq.current++; dsSeq.current++; };
  const reloadMeta = replace => V.read((d, same) => {
    if (replace) dropWaiting(); else if (V.isHeld() || saveTimer.current || dsSaver.changed()) { if (same) setMeta(d); return; }
    showPage(d); setDsErrors([]); }).then(loadPreview);
  const allSaved = () => { setSaveState("saved"); setDsSave("idle"); setErr(""); };
  const onRestored = async () => { dropWaiting(); await reloadMeta(true); allSaved(); };
  // The newer page, as if just opened. Her cursor comes out of the box first (the question gives it back), or her old words go in it.
  newerRef.current = async () => {
    await new Promise(go => setTimeout(go, 60));
    if (document.activeElement) document.activeElement.blur();
    dropWaiting(); setSelected(null); L.select(null);
    try { await reloadMeta(true); pageUndo.clear(); allSaved(); } catch (e) { setErr(errorMessage(e)); }
  };

  const update = (next) => { pageUndo.record(); setWidgets(next); scheduleSave(next); };
  const updateWidget = (id, patch) => update(widgets.map(w => w.id === id ? { ...w, ...patch } : w));
  const removeWidget = (id) => { update(widgets.filter(w => w.id !== id)); if (selected === id) setSelected(null); };
  const move = (id, dir) => {
    const next = stepBlock(surface, widgets, id, dir);
    if (next) update(next);
  };
  // EDITOR-1: a block lands where its "+" was pressed (else at the end), and
  // a duplicate lands under the one it copies.
  const addWidget = async (type, afterId = null) => {
    const w = { ...defaultWidget(type), id: "new_" + Math.random().toString(36).slice(2, 10) };
    // Part 3: a new photo block starts with one of Steward's photos, never an empty box.
    if ((type === "hero" || type === "image") && !w.image) { const p = await stockPhotoForBlock(); if (p) { w.image = p.src; w.alt = p.alt; } }
    const at = afterId ? widgets.findIndex(x => x.id === afterId) + 1 : endOf(widgets);
    const next = widgets.slice(); next.splice(at > 0 || !afterId ? at : endOf(widgets), 0, w);
    update(next);
    setSelected(w.id); setAddAfter(null); if (layersOn) L.select("w:" + w.id);   // FIX-299: its settings open
    askSection("block");
  };
  const duplicateWidget = (id) => {
    const i = widgets.findIndex(w => w.id === id);
    if (i < 0) return;
    const copy = { ...JSON.parse(JSON.stringify(widgets[i])), id: "new_" + Math.random().toString(36).slice(2, 10) };
    const next = widgets.slice(); next.splice(i + 1, 0, copy);
    update(next); setSelected(copy.id);
  };
  // ── DONOR-2 · LAYERS ─────────────────────────────────────────────────────
  // A giving, volunteer or membership page opens as layers: the tree on the
  // left (Layers · Add), the page in the middle, and only the selected layer's
  // settings on the right, ending with Before you publish.
  const layersOn = isPageEditor && !isOrgForm;
  const [leftTab, setLeftTab] = useState("layers");
  const [pageDark, setPageDark] = useState(false);   // FIX-69: the canvas and the Dark mode button read this one value
  const [pageAs, setPageAs] = useState(null);         // FIX-69: Preview as a person
  const [previewOnly, setPreviewOnly] = useState(() => editorParams.get("preview") === "1" || !!previewLook);   // Preview: the page alone, no editing marks (DONOR-4: a card's "View as a donor" on a draft opens here)
  const [testNote, setTestNote] = useState("");
  const scrolledTo = useRef(null);   // the layer the page last scrolled to, so typing never scrolls it
  // DONOR-2 item 4: Sign-up page · Hours page. Volunteers' "Hours page" links here with &tab=hours.
  const [volTab, setVolTab] = useState(() => (new URLSearchParams(window.location.search).get("tab") === "hours" ? "hours" : "signup"));
  const volThanks = useLiveRead("editor.vol-thanks", ["draft", "org"],
    () => (layersOn && surface === "volunteer" && givingPageId ? pageThankYou(givingPageId).catch(() => null) : Promise.resolve(null)),
    [layersOn, surface, givingPageId]).data || null;
  useEffect(() => { if (layersOn && surface === "volunteer") setLeftTab("shifts"); }, [layersOn, surface]);   // a volunteer page opens on its shifts
  const reloadVol = () => apiFetch(`/giving-pages/${givingPageId}/volunteer-data`).then(setVolData).catch(() => {});
  const L = usePageLayers({ surface, design: ds && ds.design, widgets: widgets || [], labels: LAYER_LABELS,
    setWidgets: next => update(next),
    setDesign: next => setSetting("design", next) });
  // Drag reorder — BUILD-34's midpoint rule.
  const onDragOverWidget = (e, overId) => {
    e.preventDefault();
    if (!dragId || dragId === overId) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const before = e.clientY < rect.top + rect.height / 2;
    const from = widgets.findIndex(w => w.id === dragId);
    let to = widgets.findIndex(w => w.id === overId) + (before ? 0 : 1);
    if (from < 0 || to < 0) return;
    if (from < to) to--;
    if (from === to) return;
    const next = widgets.slice();
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setWidgets(next);   // save on drop
  };

  const publish = async () => {
    if (publishing || !amountsOk()) return;   // FIX-70 item 4
    if (V.isHeld()) { V.ask(true); return; }   // FIX-165
    if (meta && meta.status === "archived") { setErr(ARCHIVED_SENTENCE); return; }   // FIX-121: the server says the same
    // FLOWS-8 (W-1112-Fundraising-35): publishing a page that can't take gifts says so first.
    const noGifts = meta && meta.takesGifts === false;
    const goesLive = surface === "give" && meta && meta.status === "draft";   // SAFE-2 item 1: a Draft giving page goes live on Publish, so it waits for Stripe; no "Publish anyway". (A membership page can be a Draft too, FIX-121.)
    if (goesLive && noGifts) { setErr(NOT_LIVE_SENTENCE); return; }
    // FLOWS-13 item 5: the same impact line on several amounts is named before the page goes out.
    const rep = !isVolunteer && dsRef.current ? repeatedImpact(normalizeDesign(dsRef.current.design).impact, (dsRef.current.form || {}).amountsCents) : null;
    const repLine = rep ? `\n\n${rep.sentence}` : "";
    if (!(await askConfirm({ title: noGifts ? "This page can't take gifts yet" : rep ? "The same line is on several amounts" : "Publish this page?",
      body: isVolunteer ? "Anyone with the link will see it immediately." : noGifts ? `${meta.notTakingWhy} Publish it anyway, so it is ready the moment Stripe is connected?${repLine}` : `Donors will see it immediately.${repLine}`,
      yes: noGifts || rep ? "Publish anyway" : "Publish" }))) return;
    setPublishing(true); setErr("");
    try {
      // DONOR-2: Publish waits for every printed line to be true (the server asks the same
      // check), and the page's layers are written with it, so the live page is what she arranged.
      if (layersOn && check && check.blocked) throw new Error(blockedSentence(check));
      let layersToSave = false;
      if (layersOn && dsRef.current && !(dsRef.current.design && dsRef.current.design.layers)) {
        const next = { ...dsRef.current, design: { ...(dsRef.current.design || {}), layers: L.layers } };
        dsRef.current = next; setDs(next); layersToSave = true;
      }
      // GIVE-EDIT-1 — a pending Details edit is saved first, so Publish publishes what is on screen.
      if (dsTimer.current || layersToSave || dsSaver.saving() || V.isLost("/settings")) { if (dsTimer.current) clearTimeout(dsTimer.current); dsTimer.current = null; if (!(await saveSettingsNow(true))) throw V.isHeld() ? STOPPED : new Error("Fix the notes in Details, then publish."); }
      if (!isOrgForm && (widgets.length || Array.isArray(meta?.draft))) {
        clearTimeout(saveTimer.current); const seq = ++editSeq.current;
        const r = await saveV("/draft", "PUT", () => ({ body: { widgets: widgetsNow.current, formPosition: posNow.current } }), true);
        if (seq === editSeq.current) { saveTimer.current = null; setWidgets(r.draft); }
      }
      await V.act("/publish", {}, true);
      await reloadMeta();
      if (!saveTimer.current) setSaveState("saved"); if (!dsSaver.changed()) setDsSave("idle");
    } catch (e) { if (e === STOPPED) V.ask(true); else setErr(errorMessage(e, "Publish failed.")); }
    setPublishing(false);
  };
  const revert = async () => {
    if (!(await askConfirm({ title: "Discard the draft?", body: "The page goes back to the last published version.", yes: "Discard draft", danger: true }))) return;
    try {
      dropWaiting();
      await V.act("/revert"); await reloadMeta(true);
      setSelected(null); allSaved();
    } catch (e) { if (e !== STOPPED) setErr(errorMessage(e, "Revert failed.")); }
  };
  const applyStarter = async (key) => {
    try {
      if (dsTimer.current && !(await saveSettingsNow())) return;   // a starting point replaces the blocks, not the words in Details
      dropWaiting();
      const r = await V.act("/starter", { key });
      setWidgets(r.draft); if (r.draftSettings) { showDs(r.draftSettings); dsSaver.knownIs(r.draftSettings); }
      allSaved(); loadPreview();
    } catch (e) { if (e !== STOPPED) setErr(errorMessage(e, "Could not apply the starter.")); }
  };

  // What the preview draws this instant: the server's payload with the fields
  // being typed laid over it, so a keystroke shows before its save lands.
  const livePayload = useMemo(() => overlayPreview(pv, ds, ps, widgets, isOrgForm, funds), [pv, ds, ps, widgets, isOrgForm, funds]);
  // A click on a part of the preview opens the rail section that sets it.
  // The headline and the story are typed where they show, so they ask nothing.
  const pickField = useCallback((field) => {
    if (layersOn) { if (PICK_LAYER[field]) L.select(PICK_LAYER[field]); return; }   // DONOR-2: a click selects its layer
    const to = { header: "design", photo: "cover", amounts: "gift", goal: "goal", trust: "trust", ways: "ways", blocks: "blocks" }[field];
    if (to) askSection(to);
  }, [askSection, layersOn, L.select]);   // eslint-disable-line react-hooks/exhaustive-deps
  // DONOR-2: Before you publish, from the draft as it stands (shared/pagePrePublish.js).
  const check = useMemo(() => (layersOn ? pageCheck(surface, { payload: livePayload, ds, layers: L.layers, volData, memData }) : null),
    [layersOn, surface, livePayload, ds, L.layers, volData, memData]);
  // The selected layer, outlined and named on the page.
  useEffect(() => {
    if (!layersOn) return undefined;
    const root = document.querySelector("[data-testid='editor-canvas']");
    if (!root) return undefined;
    root.querySelectorAll("[data-layer-sel]").forEach(el => { el.removeAttribute("data-layer-sel"); el.removeAttribute("data-layer-name"); });
    if (!L.sel || previewOnly) return undefined;
    const el = root.querySelector(`[data-layer="${CSS.escape(L.sel)}"]`) || root.querySelector(`[data-layer="${CSS.escape(String(L.sel).split(".")[0])}"]`);
    if (el) {
      el.setAttribute("data-layer-sel", ""); el.setAttribute("data-layer-name", (L.node && L.node.name) || "");
      if (scrolledTo.current !== L.sel) { scrolledTo.current = L.sel; scrollWithinPane(el, "center"); }
    }
    return undefined;
  });

  if (err && widgets === null) {
    return <div style={{ padding: 40, fontFamily: "system-ui" }}>
      <p>{err}</p>
      <a href={backHref} style={{ color: E.greenText }}>{hasBack ? "← Back" : "← Back to Steward"}</a>
    </div>;
  }
  if (widgets === null || !ps) return <div style={{ padding: 40, fontFamily: "system-ui", color: E.muted }}>Loading the editor…</div>;

  const themeVars = varsForPs(ps);
  const selectedWidget = widgets.find(w => w.id === selected) || null;
  const publicPreviewCtx = {
    giveSlug: ps.org_slug, me: SAMPLE_ME,
    renderMyGiving: () => <SampleMyGiving />,
  };
  // Resolve display-only data the server resolves for the live page.
  const resolvedWidgets = widgets.map(w => {
    // Funds render in the WIDGET's order (fundIds is the manual sort — the
    // org decides what leads), never the fund list's own order (BUILD-55).
    if (w.type === "funds") return { ...w, funds: (w.fundIds || []).map(id => funds.find(f => f.id === id)).filter(Boolean).map(f => ({ id: f.id, name: f.name, description: f.description || null })) };
    if (w.type === "campaign") {
      const c = camps.find(x => x.id === w.campaignId);
      return { ...w, campaign: c ? {
        id: c.id, name: c.donorFacingName || c.name, description: c.donorDescription || null,
        story: c.donorStory || null, heroImage: c.heroImageUrl || null,
        goal: c.goalProgressPublic ? { amount: c.goalAmount, raised: c.raised, percent: c.goalAmount > 0 ? Math.min(100, Math.round((c.raised / c.goalAmount) * 100)) : null } : null,
      } : null };
    }
    if (w.type === "impact") return { ...w, updates: impactUpdates.length ? impactUpdates : SAMPLE_IMPACT };
    return w;
  });

  // ── EDITOR-1 · THE PREVIEW IS WHERE IT IS EDITED ─────────────────────────
  // One shell (StewardEditor): the settings in the left rail, the page in the
  // middle at one width at a time, History on the right when it is open. A
  // block shows its handles when the pointer is on it (move up, move down,
  // duplicate, remove, and a "+" under it to add one there); a text block is
  // typed in where it shows once it is picked; the headline and the story of
  // a giving page are typed in the page; the photo is clicked for its focus.
  const typeLabel = isVolunteer ? "Volunteer page" : isMembership ? "Membership page" : surface === "give" ? "Giving page" : surface === "orgform" ? "Donation form" : "Portal";
  const libraryTypes = (Array.isArray(meta?.widgetTypes) && givingPageId ? meta.widgetTypes : widgetTypesHere(surface)).filter(t => WIDGET_META[t]);
  const blockMenu = (afterId) => (
    <div className="se-menu" data-editor-only="" data-testid="editor-block-menu" onClick={e => e.stopPropagation()}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "2px 4px 6px" }}>
        <span style={{ fontSize: 12, fontWeight: 700, color: E.body }}>Add a block here</span>
        <button type="button" onClick={() => setAddAfter(null)} aria-label="Close" style={{ background: "none", border: "none", cursor: "pointer", color: E.muted, fontSize: 13 }}>✕</button>
      </div>
      {libraryTypes.map(t => (
        <button key={t} type="button" data-testid={"add-block-" + t} onClick={() => addWidget(t, afterId)}
          style={{ display: "block", width: "100%", textAlign: "left", background: E.white, border: "1px solid " + E.editLine, borderRadius: 8, padding: "7px 10px", marginBottom: 4, cursor: "pointer", fontFamily: "inherit" }}>
          <span style={{ fontSize: 12.5, fontWeight: 700, color: E.body }}>{WIDGET_META[t].label}</span>
          <span style={{ display: "block", fontSize: 11.5, color: E.muted }}>{WIDGET_META[t].hint}</span>
        </button>
      ))}
    </div>
  );
  const inPlace = (w) => {
    if (w.type === "richtext") return (
      <div style={{ fontFamily: "var(--pt-sans, inherit)", fontSize: 16, lineHeight: 1.6, color: E.body, padding: "6px 4px" }}>
        <InlineText as="div" multiline field="richtext" testid="inline-richtext" value={storyToText(w.blocks)} label="The block's words"
          placeholder={w.hint || "Write something in your own words."} onChange={t => updateWidget(w.id, { blocks: textToStory(t), hint: "" })} />
        <div style={{ fontSize: 11.5, color: E.muted, marginTop: 6 }}>{w.storyTwice ? SAME_WORDS : 'A blank line starts a new paragraph, "## " a heading, "- " a list.'}</div>
      </div>
    );
    if (w.type === "quote") return (
      <div style={{ padding: "8px 4px", fontFamily: "var(--pt-serif, Georgia, serif)", fontSize: 19, lineHeight: 1.5, color: E.body }}>
        <InlineText as="div" multiline field="quote" testid="inline-quote" value={w.text || ""} label="The quote" placeholder="The words" onChange={t => updateWidget(w.id, { text: t })} />
        <InlineText as="div" field="attribution" value={w.attribution || ""} label="Who said it" placeholder="Who said it"
          style={{ fontFamily: "var(--pt-sans, inherit)", fontSize: 13, color: E.muted, marginTop: 6 }} onChange={t => updateWidget(w.id, { attribution: t })} />
      </div>
    );
    return null;
  };
  const decorateWidget = (w, node) => {
    const on = selected === w.id;
    const typed = on ? inPlace({ ...(widgets.find(x => x.id === w.id) || w), storyTwice: w.storyTwice }) : null;   // FIX-299: her saved words, not the ones left once the story's are out
    return (
      <div className={"se-block" + (on ? " se-on" : "")} data-testid="editor-block" data-block-type={w.type} tabIndex={0} data-editor-wrap="" data-layer={"w:" + w.id}
        draggable={!typed}
        onDragStart={() => setDragId(w.id)}
        onDragEnd={() => { setDragId(null); scheduleSave(widgets); }}
        onDragOver={e => onDragOverWidget(e, w.id)}
        onClick={() => { if (!on) { setSelected(w.id); askSection("block"); } }}
        onKeyDown={e => { if (e.key === "Enter" && e.target === e.currentTarget) { setSelected(w.id); askSection("block"); } }}
        onDrop={["hero", "image"].includes(w.type) ? (e) => {
          // §4 — in-place image drop: a photo dropped ON the hero IS the hero.
          e.preventDefault(); e.stopPropagation();
          readImageFile(e.dataTransfer?.files?.[0], dataUrl => updateWidget(w.id, { image: dataUrl }));
        } : undefined}>
        <div className="se-handles" data-editor-only="" onClick={e => e.stopPropagation()}>
          <span className="se-tag">{WIDGET_META[w.type]?.label}</span>
          <button type="button" aria-label="Move up" onClick={() => move(w.id, -1)}>↑</button>
          <button type="button" aria-label="Move down" onClick={() => move(w.id, +1)}>↓</button>
          <button type="button" aria-label="Duplicate block" data-testid="block-duplicate" onClick={() => duplicateWidget(w.id)}>Duplicate</button>
          <button type="button" aria-label="Remove widget" data-testid="block-remove" onClick={() => removeWidget(w.id)}>✕</button>
        </div>
        {typed || <div data-editor-node="" data-note={blockNote(w)} style={{ pointerEvents: "none" }}>{node}</div>}
        <button type="button" className="se-add" data-editor-only="" aria-label="Add a block here" data-testid="block-add-here" onClick={e => { e.stopPropagation(); setAddAfter(a => a === w.id ? null : w.id); }}>+</button>
        {addAfter === w.id && blockMenu(w.id)}
      </div>
    );
  };
  const blockCss = `
.se-block{position:relative;border-radius:8px;outline:1px dashed transparent;outline-offset:3px;cursor:grab;margin-bottom:6px}
.se-block:hover,.se-block:focus-visible{outline-color:${E.gold}}
.se-block.se-on{outline:2px solid ${E.gold};cursor:default}
.se-handles{position:absolute;top:-13px;right:6px;z-index:6;display:flex;gap:4px;opacity:0;transition:opacity .12s}
.se-block:hover>.se-handles,.se-block.se-on>.se-handles,.se-block:focus-within>.se-handles{opacity:1}
.se-handles button,.se-tag{background:${E.inkFill};color:${E.onFill};border:none;border-radius:6px;height:22px;min-width:24px;font-size:11px;font-weight:700;cursor:pointer;padding:0 7px;font-family:var(--font-sans);line-height:22px}
.se-tag{cursor:default}
.se-block>[data-editor-node]:empty{min-height:44px;border:1px dashed ${E.bg3};border-radius:8px}
.se-block>[data-editor-node]:empty::after{content:attr(data-note);display:block;padding:12px 14px;font-size:13px;color:${E.muted};font-family:var(--font-sans)}
.se-add{position:absolute;left:50%;bottom:-14px;transform:translateX(-50%);z-index:6;width:26px;height:26px;border-radius:50%;border:none;background:${E.green};color:${E.onFill};font-size:17px;line-height:26px;cursor:pointer;opacity:0;padding:0}
.se-block:hover>.se-add,.se-block:focus-within>.se-add{opacity:1}
.se-menu{position:absolute;left:50%;transform:translateX(-50%);top:calc(100% + 16px);z-index:9;background:${E.white};border:1px solid ${E.bg3};border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,.18);padding:8px;width:260px;max-height:320px;overflow:auto;cursor:default}
.se-photo-tools{opacity:.0;transition:opacity .12s}
[data-edit="photo"]:hover .se-photo-tools,.se-photo-tools:focus-within{opacity:1}
${INLINE_CSS}`;

  const pageHeader = (
    <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "6px 0 18px" }}>
      {(ps.logo_data || ps.logo_url) && (
        <img src={ps.logo_data || resolveAssetUrl(ps.logo_url)} alt="" style={{ height: 34, maxWidth: 150, objectFit: "contain" }} />
      )}
      <div style={{ fontFamily: "var(--pt-serif,Georgia,serif)", fontSize: 22 }}>{surface !== "portal" ? (meta?.pageTitle || (isVolunteer ? "Your volunteer page" : "Your giving page")) : (ps.display_name || "Your portal")}</div>
    </div>
  );
  const starterList = (meta?.starters || []).length > 0 && (
    <div data-testid="editor-starters">
      <div style={{ fontSize: 12, color: E.muted, lineHeight: 1.5, marginBottom: 8 }}>Pick a starting point. Everything stays editable, and nothing is visible to {isVolunteer ? "anyone" : "donors"} until you publish.</div>
      {(meta?.starters || []).map(s => (
        <button key={s.key} type="button" onClick={() => applyStarter(s.key)}
          style={{ display: "block", width: "100%", textAlign: "left", background: E.white, border: "1px solid " + E.hair, borderRadius: 10, padding: "10px 12px", marginBottom: 6, fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>
          {s.label}
        </button>
      ))}
    </div>
  );
  // A page with no blocks yet: one "+" opens the same menu every block's "+" does.
  const addBlockRow = (
    <div data-editor-only="" style={{ position: "relative", margin: "14px 0 6px", textAlign: "center" }}>
      <button type="button" data-testid="editor-add-block" onClick={() => setAddAfter(a => a === "__end" ? null : "__end")}
        style={{ background: "transparent", border: "1px dashed " + E.bg3, borderRadius: 10, padding: "9px 16px", fontSize: 13, fontWeight: 600, color: E.body, cursor: "pointer", fontFamily: "inherit", width: "100%" }}>
        + Add a block
      </button>
      {addAfter === "__end" && blockMenu(null)}
    </div>
  );
  // PAGES-1: what a page's own blocks read (the brand for its header and
  // footer, its records for the goal bar and the levels), as the public page.
  const brandForBlocks = { displayName: ps.display_name || "", logo: ps.logo_data || ps.logo_url || null, footerText: ps.footer_text || "",
    contactEmail: ps.contact_email || "", einLine: ps.ein_line || "", primary: ps.primary_color || "", buttonColor: ps.button_color || "" };
  const blockCtx = { ...publicPreviewCtx, volData: volData || {}, pageData: isMembership ? (memData || {}) : (volData || {}), surface, editing: true,
    theme: brandForBlocks, orgSlug: ps.org_slug, orgName: ps.display_name || "" };
  const pageBody = surface === "orgform" ? null : (
    <>
      {isBlockPage ? (
        <VolunteerProvider data={isVolunteer ? (volData || {}) : {}} orgSlug={ps.org_slug} pageSlug={meta?.pageSlug} preview
          hasGroup={widgets.some(w => w.type === "groupsignup")}>
          <PageRenderer page={{ widgets: resolvedWidgets.filter(w => !w.hidden), giveSlug: ps.org_slug }} ctx={blockCtx} decorate={previewOnly ? undefined : decorateWidget} />
        </VolunteerProvider>
      ) : (
        <PageRenderer page={{ widgets: resolvedWidgets, giveSlug: ps.org_slug }} ctx={publicPreviewCtx} decorate={decorateWidget} />
      )}
      {!layersOn && addBlockRow}
    </>
  );

  // The giving page's photo, worked on where it shows.
  // PAGES-1: the rail names the photo the page actually shows. A page with no
  // cover of its own leads with its Hero block's photo (Donate.jsx draws
  // `cover || hero.image`), so the rail shows that one, and Replace and Remove
  // act on it there, instead of saying "No photo" over a photo.
  const heroPhotoW = (widgets || []).find(w => w && w.type === "hero" && w.image) || null;
  const coverFromHero = !(ds && ds.imageUrl) && !!heroPhotoW && (surface === "give" || isBlockPage);
  const cover = ds && ds.imageUrl ? { url: ds.imageUrl, ...(ds.imageMeta || {}) }
    : coverFromHero ? { url: heroPhotoW.image, alt: heroPhotoW.alt || "", fx: heroPhotoW.fx ?? 0.5, fy: heroPhotoW.fy ?? 0.5 } : null;
  const setCover = p => {
    if (coverFromHero) { updateWidget(heroPhotoW.id, p ? { image: p.url, alt: p.alt || "" } : { image: null }); return; }
    setSettings(p ? { imageUrl: p.url, imageMeta: { alt: p.alt || "", fx: p.fx ?? 0.5, fy: p.fy ?? 0.5, ...(p.stock ? { stock: true } : {}) } }
      : { imageUrl: "", imageMeta: { alt: "", fx: 0.5, fy: 0.5 } });
  };
  const choosePhoto = (onPick) => { if (LazyStockPicker) setStockOpen({ onPick }); else askSection("cover"); };
  const photoTools = (has) => (
    <PhotoTools has={has && !!cover} focus={cover ? { fx: Number(cover.fx ?? 0.5), fy: Number(cover.fy ?? 0.5) } : null}
      onFocus={(fx, fy) => (coverFromHero ? updateWidget(heroPhotoW.id, { fx, fy }) : setSettings({ imageMeta: { ...(ds.imageMeta || {}), fx, fy } }))}
      onReplace={() => choosePhoto(setCover)} onRemove={() => setCover(null)} />
  );
  const heroWidget = widgets.find(w => w.type === "hero") || null;
  const onPreviewText = (field, t) => {
    if (field === "headline") { if (heroWidget) updateWidget(heroWidget.id, { heading: t }); else setSetting("title", t); }
    if (field === "story") setSetting("story", t);
    // DONOR-1: a look's own words, typed where they show, onto the draft design.
    if (field.startsWith("look.")) {
      const d = (dsRef.current && dsRef.current.design) || {};
      setSetting("design", { ...d, lookWords: { ...(d.lookWords || {}), [field.slice(5)]: t } });
    }
  };

  // GIVE-3 — a giving page's preview is the page: Donate.jsx from the draft's payload.
  const useRealPage = (surface === "give" || surface === "orgform") && !!livePayload;
  // WALKB-1 · A HINT IS THE EDITOR'S. Whatever is still Steward's prompt is named
  // here, and the public page leaves it out until she writes over it.
  // The story field shows only on a page with no text block, so only then is its hint on the page.
  const pageThemeNow = (ds && ds.design && ds.design.theme) || {};
  const setPageTheme = t => setSetting("design", { ...((dsRef.current && dsRef.current.design) || {}), theme: t });
  const hintsOnPage = surface === "give" ? hintsLeft({ story: (widgets || []).some(w => w && w.type === "richtext") ? "" : ds?.story, widgets }) : [];
  const realPage = useRealPage ? (
    <div data-testid="real-preview">
      {hintsOnPage.length > 0 && (
        <div data-testid="fill-in-note" style={{ background: E.cream, borderLeft: "4px solid " + E.gold, color: E.ink, padding: "10px 14px", margin: "0 0 10px", fontSize: 13.5, lineHeight: 1.5, borderRadius: 6 }}>
          <strong>{FILL_IN_NOTE}</strong>
          {hintsOnPage.map((h, i) => <div key={i} style={{ marginTop: 4, color: E.muted }}>{h}</div>)}
        </div>
      )}
      <Donate preview={{ payload: livePayload, orgSlug: ps.org_slug, pageSlug: meta?.pageSlug, onPick: previewOnly ? undefined : pickField,
        ...(surface === "give" && !previewOnly ? { onText: onPreviewText, photoTools, decorate: decorateWidget, afterBlocks: layersOn ? null : addBlockRow } : {}) }} />
    </div>
  ) : null;
  // DONOR-2: a volunteer or membership page in a look is drawn as its public page draws it (BlockLookCanvas).
  // DONOR-4: a page still on Classic is drawn in the one form's look, as its public page is.
  const blockLook = isBlockPage && layersOn && !!ds ? (
    <BlockLookCanvas pageId={givingPageId} kind={surface} asLook={previewOnly ? previewLook : ""} draftKey={JSON.stringify([ds.design, widgets, dsSave, saveState])} volData={volData} memData={memData}
      orgSlug={ps.org_slug} pageSlug={meta?.pageSlug} widgets={widgets || []}
      blocks={resolvedWidgets.filter(w => !w.hidden)} blockCtx={{ ...blockCtx, editing: !previewOnly }} decorate={previewOnly ? undefined : decorateWidget} />) : null;   // a click selects its layer through the canvas's own layerAt
  const canvasInner = useRealPage || blockLook
    ? (device === "desktop" && !narrow ? <ScaledDesktop>{realPage || blockLook}</ScaledDesktop> : (realPage || blockLook))
    : (
      <div className={(device === "desktop" ? "pe-desktop " : "") + (isBlockPage ? "pg-themed" + (pageThemeNow.button === "outline" ? " pg-btn-outline" : "") + (pageThemeNow.sections === "dark" ? " pg-dark" : "") : "")}
        data-testid={isBlockPage ? "block-page-preview" : undefined}
        style={{ ...themeVars, ...(isBlockPage ? pageVarsFor({ primary: ps.primary_color, buttonColor: ps.button_color }, pageThemeNow) : {}), background: "var(--pt-bg," + E.paper + ")", flex: 1 }}>
        {isBlockPage && <style>{PAGE_BUTTON_CSS}</style>}
        <div className={device === "desktop" ? "pe-wrap" : ""} style={{ color: isBlockPage && pageThemeNow.sections === "dark" ? "#FFFFFF" : E.body, fontFamily: "var(--pt-sans)", padding: device === "desktop" ? undefined : "18px 20px 60px" }}>
          {!(isBlockPage && widgets.some(w => w.type === "pageheader")) && pageHeader}
          {pageBody}
        </div>
      </div>
    );

  // ── The rail ──────────────────────────────────────────────────────────────
  const at = id => (focusAsk.id === id ? focusAsk.n : 0);
  const sections = [];
  if (selectedWidget) sections.push(
    <RailSection key={"block-" + selectedWidget.id} id="block" testid="rail-block" title={"This block: " + (WIDGET_META[selectedWidget.type]?.label || "Block")} focus={at("block")}>
      <WidgetOptions w={selectedWidget} funds={funds} camps={camps} volData={volData} leads={surface === "give" && selectedWidget === heroWidget}
        onChange={patch => updateWidget(selectedWidget.id, patch)}
        onClose={() => setSelected(null)} />
    </RailSection>
  );
  if (surface === "give" && ds) sections.push(...giftSections({ progress: pv && pv.givingPage && pv.givingPage.progress, ds, onSet: setSetting, onSetForm: setFormSetting, errors: dsErrors, saveState: dsSave, at,
    funds: Array.isArray(meta?.funds) && meta.funds.length ? meta.funds : funds, camps: Array.isArray(meta?.campaigns) && meta.campaigns.length ? meta.campaigns : camps,
    facts: (livePayload && livePayload.org && livePayload.org.facts) || {}, formPosition,
    onFormPosition: v => { setFormPosition(v); scheduleSave(widgets, v); },
    coverSection: (
      <RailSection key="cover" id="cover" testid="rail-cover" title="Cover photo" focus={at("cover")}>
        <RailPhoto value={cover} name={ds.title || meta?.pageTitle || ""} testid="editor-cover-photo" onChange={setCover}
          emptyNote="No photo yet. Donors see your logo here if you have one, and nothing if you don't."
          onLibrary={LazyStockPicker ? () => choosePhoto(setCover) : undefined} />
        {cover && livePayload && livePayload.givingPage && layoutFor(livePayload.givingPage.design, livePayload.givingPage) === "simple" && <div data-testid="cover-hidden-note" style={{ fontSize: 12, color: E.muted, marginTop: 6 }}>The Simple layout shows no photo. Pick Story or Campaign in Layout to show it.</div>}
        {coverFromHero && <div data-testid="cover-from-hero" style={{ fontSize: 12, color: E.muted, marginTop: 6 }}>This is the Hero block's photo, which leads the page while the page has no cover of its own.</div>}
      </RailSection>
    ) }));
  if (surface === "orgform" && ds) sections.push(
    <RailSection key="details" id="details" title="Details" focus={at("details")}><OrgFormRail ds={ds} onSet={setSetting} errors={dsErrors} saveState={dsSave} /></RailSection>
  );
  if (isBlockPage && ds) sections.push(
    <RailSection key="cover" id="cover" testid="rail-cover" title="Cover photo" focus={at("cover")}>
      <RailPhoto value={cover} name={ds.title || meta?.pageTitle || ""} testid="editor-cover-photo" onChange={setCover}
        onLibrary={LazyStockPicker ? () => choosePhoto(setCover) : undefined} />
    </RailSection>
  );
  if (isBlockPage && layersOn && ds) sections.push(
    <RailSection key="look" id="look" testid="rail-look-section" title="Look" focus={at("look")} defaultOpen={false}>
      <LookRail design={ds.design || {}} keeps={isVolunteer ? "words, shifts and photos" : "words, levels and photos"} who="People" setDesign={patch => setSetting("design", { ...((dsRef.current && dsRef.current.design) || {}), ...patch })} />
    </RailSection>
  );
  if ((surface === "give" || isBlockPage) && ds) sections.push(
    <RailSection key="pagetheme" id="pagetheme" testid="rail-page-theme" title="Page theme" focus={at("pagetheme")} defaultOpen={false}>
      <PageThemeRail brand={{ primary: ps.primary_color, button: ps.button_color }} theme={pageThemeNow} onChange={setPageTheme} />
    </RailSection>
  );
  if (surface !== "orgform") sections.push(
    <RailSection key="blocks" id="blocks" title="Blocks" focus={at("blocks")} defaultOpen={widgets.length === 0}
      hint={widgets.length ? "Point at a block in the preview for its handles. The + under a block adds one there." : null}>
      {widgets.length === 0 && starterList}
      <div style={{ fontSize: 11, fontWeight: 700, color: E.muted, textTransform: "uppercase", letterSpacing: "0.06em", margin: "10px 0 6px" }}>Add a block at the end</div>
      {libraryTypes.map(type => (
        <button key={type} type="button" onClick={() => addWidget(type)}
          style={{ display: "block", width: "100%", textAlign: "left", background: E.white, border: "1px solid " + E.editLine, borderRadius: 10, padding: "8px 12px", marginBottom: 6, cursor: "pointer", fontFamily: "inherit" }}>
          <div style={{ fontSize: 13, fontWeight: 700 }}>{WIDGET_META[type].label}</div>
          <div style={{ fontSize: 11.5, color: E.muted }}>{WIDGET_META[type].hint}</div>
        </button>
      ))}
    </RailSection>
  );
  sections.push(
    <RailSection key="design" id="design" title="Design" focus={at("design")} defaultOpen={surface === "portal"}
      hint="Your brand: the same logo, colors and type on every page and email. Changes autosave and show in the preview.">
      <DesignRail ps={ps} onSet={setDesign} note={designNote} />
    </RailSection>
  );

  const stockPicker = stockOpen && LazyStockPicker && (
    <Suspense fallback={null}><LazyStockPicker onClose={() => setStockOpen(null)} onPick={p => { const f = stockOpen.onPick; setStockOpen(null); f(p); }} /></Suspense>
  );
  const status = V.held ? "Not saved" : saveState === "saving" || dsSave === "saving" ? "Saving draft…" : saveState === "dirty" || dsSave === "dirty" ? "Unsaved edits…"
    : saveState === "error" || dsSave === "error" ? "Save failed" : meta?.publishedAt || meta?.pageState?.status === "live" ? "Draft autosaves · publish when ready" : "Draft autosaves";
  if (layersOn) {
    // ── DONOR-2 · THE THREE-PART EDITOR ────────────────────────────────────
    const railBy = Object.fromEntries(sections.filter(Boolean).map(el => [el.key, el]));
    const d0 = (ds && ds.design) || {};
    const lw = k => (d0.lookWords || {})[k] || "";
    const lookWord = (k, label, multiline = false, ask = null) => (
      <PageWordsField key={k} label={label} value={lw(k)} multiline={multiline} ask={ask} testid={"layer-word-" + k} onChange={v => onPreviewText("look." + k, v)} />);
    const headlineNow = heroWidget ? (heroWidget.heading || "") : ((ds && ds.title) || "");
    const pick = key => {
      if (key === "headline") return <>
        <PageWordsField label="Headline" value={headlineNow} ask="page" testid="layer-headline" onChange={t => onPreviewText("headline", t)} />
        {L.look && <div style={{ ...paneNote, marginTop: -4, marginBottom: 10 }}>The second half is set in your accent's italic, as the look draws it.</div>}
      </>;
      if (key === "details") return <>
        <PageWordsField label={L.look ? "Two sentences under it" : "The story"} value={(ds && ds.story) || ""} multiline ask="lede" testid="layer-lede" onChange={t => onPreviewText("story", t)} />
        {railBy.details}
      </>;
      if (key === "cta") return L.look ? lookWord("cta", "Button words") : null;
      if (key === "gift") return [L.look ? lookWord("formTitle", "A line above the form (optional)") : null, railBy.gift].filter(Boolean);   // a list, so the pane opens The gift
      if (key === "story") return L.look ? <>{lookWord("portraitEyebrow", "Small line above")}{lookWord("portraitTitle", "Who a gift reaches")}{lookWord("portraitText", "A sentence or two about them", true)}</> : null;
      if (key === "quote") return L.look ? <>{lookWord("quote", "The words", true)}{lookWord("quoteWho", "Who said it")}</> : null;
      if (key === "impact") return <>{railBy.gift}{L.look ? lookWord("tilesIntro", "A sentence beside them", true) : null}</>;
      if (key === "lookphotos") return railBy.look || null;
      if (key === "block") return selectedWidget ? railBy["block-" + selectedWidget.id] || null : null;
      if (key === "brand") return null;
      return railBy[key] || null;
    };
    const selectLayer = id => {
      L.select(id);
      if (id && id.startsWith("w:")) { setSelected(id.slice(2)); } else setSelected(null);
    };
    const volPath = isVolunteer && ps && ps.org_slug && meta?.pageSlug ? `/volunteer-page/${ps.org_slug}/${meta.pageSlug}` : null;
    // FIX-69 item 1: the facts panel opens the pane; Look, theme and Brand sit under Styles on the left while it is open (one control, one place).
    const lookKeyNow = renderLook(d0.look);
    const gpNow = livePayload && livePayload.givingPage;
    const truthNow = gpNow && gpNow.look ? gpNow.look.truth : null;
    const fundNow = ds && ds.fundId ? (funds.find(f => f.id === ds.fundId) || {}).name : "";
    const facts = <PageFacts key="facts" surface={surface} lookKey={lookKeyNow} meta={meta} truth={truthNow} fundName={fundNow} funds={funds}
      address={pageAddress(surface, ps && ps.org_slug, meta && meta.pageSlug)} memData={memData} volData={volData} />;
    const stylesOn = leftTab === "styles";
    const pageSettings = [facts, volPath ? <div key="door" style={{ marginBottom: 12 }}><DoorQr path={volPath} filenameBase={"volunteer-page-" + meta.pageSlug} /></div> : null, stylesOn ? null : railBy.look, stylesOn ? null : railBy.pagetheme, surface === "give" && !L.look ? railBy.layout : null,
      railBy.after, isBlockPage ? railBy.cover : null, stylesOn ? null : railBy.design].filter(Boolean);
    const stylesPane = <div data-testid="page-styles" style={{ padding: "4px 2px" }}>{[railBy.look, railBy.pagetheme, railBy.design].filter(Boolean).map(cloneOpen)}</div>;
    // Add: a block of her own (FIX-299: on every look), or a look's own section she hid.
    const addPane = <PageAddPane surface={surface} look={L.look} tree={L.tree} blocks={railBy.blocks ? cloneOpen(railBy.blocks) : null} onShow={id => { L.hide(id, false); setLeftTab("layers"); selectLayer(id); }} />;
    const left = (
      <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
        <EditorTabs testid="page-left-tabs" on={leftTab} onPick={setLeftTab} before={isVolunteer ? [{ id: "shifts", label: "Shifts" }] : []} />
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", overscrollBehavior: "contain" }}>
          {leftTab === "shifts" && isVolunteer ? <div style={{ padding: "12px 14px 24px" }}><ShiftsPane pageId={givingPageId} shifts={(volData && volData.shifts) || []} opportunities={(volData && volData.opportunities) || []} onChanged={reloadVol} /></div>
            : leftTab === "layers" ? <PageLayersTab tree={L.tree} selected={L.sel} onSelect={selectLayer} onMove={L.move} onHide={L.hide} />
            : leftTab === "fields" ? <PageFields surface={surface} truth={truthNow} memData={memData} volData={volData} as={pageAs} />
            : stylesOn ? stylesPane : addPane}
        </div>
      </div>
    );
    const right = historyOpen
      ? <div style={{ padding: "16px 16px 40px", overflowY: "auto", height: "100%" }}><HistoryPanel apiBase={apiBase} send={V.act} onClose={() => setHistoryOpen(false)} onRestored={onRestored} /></div>
      : <LayerSettingsPane node={L.node} pick={pick} page={pageSettings} check={check} onHide={id => L.hide(id, true)} onClear={() => selectLayer(null)} onBrand={() => { if (V.held) loadPreview(); else reloadMeta().catch(() => {}); }} />;
    const blocked = !!(check && check.blocked);
    const lookKey = lookKeyNow;   // DONOR-4: Classic is drawn in the one form's look
    const lookLabel = LOOKS[lookKey].label;
    const stateWord = meta?.pageState?.statusWords || "Draft";   // FIX-150: the server's word, the same as the list's
    return (
      <div data-page-root="giving-page-editor" style={PAGE_SHELL}>
        <style>{blockCss}</style>
        <style>{`[data-layer-sel]{outline:2px solid ${E.green} !important;outline-offset:3px;position:relative}
[data-layer-sel]::before{content:attr(data-layer-name);position:absolute;top:-22px;left:0;z-index:20;background:${E.green};color:${E.onFill};font:700 11px/20px var(--font-sans);padding:0 8px;border-radius:5px;white-space:nowrap;pointer-events:none}
.pe-desktop .pt-widgets{display:block}
${PAGE_DARK_CSS}`}</style>
        <StewardEditor layout="builder" kind={surface} testid="portal-editor"
          back={{ href: backHref, label: hasBack ? "Back" : "Steward" }}
          name={meta?.pageTitle || typeLabel} badge={typeLabel + " · " + stateWord}
          device={device} onDevice={setDevice} status={/autosaves/.test(status) ? "Draft saved" : status}
          dark={{ on: pageDark, onToggle: () => setPageDark(v => !v) }}
          undo={{ canUndo: pageUndo.canUndo, canRedo: pageUndo.canRedo, onUndo: pageUndo.undo, onRedo: pageUndo.redo }}
          tools={<PreviewAs bar as={pageAs} onPick={setPageAs} />}
          actions={[
            (surface === "give" || isBlockPage) && { id: "look", testid: "editor-look", label: "Look: " + lookLabel, onClick: () => { selectLayer(null); if (stylesOn) setLeftTab("layers"); setHistoryOpen(false); setPreviewOnly(false); setPreviewLook(""); askSection("look"); } },
            surface === "give" && { id: "test", testid: "editor-send-test", label: "Send me a test", onClick: async () => {
              setTestNote("Sending…");
              try { const r = await pageTestSend(givingPageId, blocked ? blockedSentence(check) : null); setTestNote(r.sentence); } catch (e) { setTestNote(errorMessage(e, "The test could not be sent.")); }
            } },
            { id: "preview", testid: "editor-preview", label: previewOnly ? "Back to editing" : "Preview", active: previewOnly, onClick: () => { if (previewOnly) setPreviewLook(""); setPreviewOnly(p => !p); selectLayer(null); } },
            { id: "history", label: "History", active: historyOpen, more: true, onClick: () => setHistoryOpen(o => !o) },
            // FIX-150: only where there is a copy to go back to. A live page made from its card has a date and no published
            // blocks, so Revert is not offered there over blocks she has not published.
            (meta?.published || meta?.draftSettings || (meta?.publishedAt && !meta?.draft?.length)) && { id: "revert", label: "Revert to published", more: true, onClick: revert },
          ].filter(Boolean)}
          primary={{ label: publishing ? "Publishing…" : "Publish", onClick: publish, disabled: publishing || blocked, testid: "editor-publish",
            reason: blocked ? blockedSentence(check) : null }}
          notice={<PageNotices err={err} held={V.held} onNewer={() => newerRef.current()} meta={meta}>
            {previewOnly && (surface === "give" || isBlockPage) ? <div data-testid="preview-looks" style={{ background: E.cream, color: E.ink, fontSize: 13, padding: "8px 16px", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <span>See it as a donor would, in</span>
                {NEW_LOOKS.map(k => <button key={k} type="button" data-testid={"preview-look-" + k} aria-pressed={(previewLook || lookKey) === k} onClick={() => setPreviewLook(k === lookKey ? "" : k)}
                  style={{ border: "1px solid " + ((previewLook || lookKey) === k ? E.greenLine : E.bg3), background: (previewLook || lookKey) === k ? E.green : E.white, color: (previewLook || lookKey) === k ? E.onFill : E.ink, borderRadius: 999, padding: "4px 12px", fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>{LOOKS[k].label}</button>)}
                <span style={{ color: E.muted }}>{previewLook && previewLook !== lookKey ? "Only a preview: your page keeps its own look." : ""}</span></div>
              : null}
            {pageDark || pageAs ? <div data-testid="editor-preview-note" style={{ background: E.cream, color: E.ink, fontSize: 13, padding: "8px 16px" }}>
                {[pageDark ? darkSentence(lookKey) : "", asSentence(pageAs)].filter(Boolean).join(" ")}</div>
              : null}
            {testNote ? <div data-testid="editor-test-note" style={{ background: E.cream, color: E.ink, fontSize: 13, padding: "8px 16px" }}>{testNote}</div>
              : null}
          </PageNotices>}
          left={previewOnly ? null : left} leftTitle="Layers"
          right={previewOnly ? null : right} rightTitle="Settings"
          onCanvasClick={() => selectLayer(null)}>
          <div data-shell-pin="" style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
          {isVolunteer && <VolunteerTabs tab={volTab} onTab={setVolTab} thankYou={volThanks} />}
          {isVolunteer && volTab === "hours" ? <div style={{ flex: 1, minWidth: 0, minHeight: 0, overflow: "auto", overscrollBehavior: "contain", display: "flex" }}><HoursPreview /></div> : (
          <div style={{ flex: 1, minWidth: 0, minHeight: 0, overflow: "hidden", display: "flex" }}
            onClickCapture={e => {
              if (previewOnly) return; const id = layerAt(e.target); if (!id) return;
              // FLOWS-9 again (DONOR-4): selecting a layer re-renders the page in this capture phase, so a box's
              // first click was undone. A control does its own work first; the section is selected after it.
              if (e.target.closest && e.target.closest("input, label, select, textarea, button")) { setTimeout(() => selectLayer(id), 0); return; }
              selectLayer(id);
            }}>
            <DeviceFrame device={device} narrow={narrow}
              label={device === "phone" ? (isVolunteer ? "Phone · 390px, how people arriving from a flyer or a text see it" : "Phone · 390px, how donors arriving from email see it") : null}>
              <div data-testid="page-dark-frame" data-theme="light" data-page-dark={pageDark && !lookIsDark(lookKey) ? "1" : "0"}>{canvasInner}</div>
            </DeviceFrame>
          </div>)}
          </div>
        </StewardEditor>
        {stockPicker}
      </div>
    );
  }

  return (
    <div data-page-root="giving-page-editor" style={PAGE_SHELL}>{/* SPEED-3: the page-ready mark times the editor from here (lib/pageReady.js) */}
      <style>{`
        .pe-wrap { max-width: 860px; margin: 0 auto; padding: 18px 20px 64px; }
        @media (min-width: 1280px) {
          .pe-wrap { max-width: 1140px; }
          .pe-desktop .pt-widgets { display: grid; grid-template-columns: 1fr 1fr; gap: 0 18px; align-items: start; }
          .pe-desktop .pt-widgets > * { min-width: 0; }
        }
        @media (min-width: 1720px) { .pe-wrap { max-width: 1360px; } }
      `}</style>
      <style>{blockCss}</style>
      <StewardEditor kind={surface} testid="portal-editor"
        back={{ href: backHref, label: hasBack ? "Back" : "Steward" }}
        name={surface === "portal" ? "Portal editor" : (meta?.pageTitle || typeLabel)}
        badge={surface === "portal" ? "SAMPLE DONOR DATA" : typeLabel + (meta?.status === "archived" ? " · Archived" : "")}
        device={device} onDevice={setDevice} status={status}
        actions={[
          isPageEditor && { id: "history", label: "History", active: historyOpen, onClick: () => { setHistoryOpen(o => !o); } },
          (meta?.publishedAt || meta?.draftSettings) && { id: "revert", label: "Revert to published", onClick: revert },
        ]}
        primary={{ label: publishing ? "Publishing…" : "Publish", onClick: publish, disabled: publishing, testid: "editor-publish" }}
        notice={<PageNotices err={err} held={V.held} onNewer={() => newerRef.current()} meta={meta} />}
        left={<div data-testid={surface === "give" || surface === "orgform" ? "details-rail" : "editor-rail"}>{sections}</div>}
        right={historyOpen && isPageEditor ? <div style={{ padding: "16px 16px 40px" }}><HistoryPanel apiBase={apiBase} send={V.act} onClose={() => setHistoryOpen(false)} onRestored={onRestored} /></div> : null}
        rightTitle="History">
        <DeviceFrame device={device} narrow={narrow}
          label={device === "phone" ? (isVolunteer ? "Phone · 390px, how people arriving from a flyer or a text see it" : "Phone · 390px, how donors arriving from email see it") : null}>
          <div data-theme="light">{canvasInner}</div></DeviceFrame>
      </StewardEditor>
      {stockPicker}
    </div>
  );
}

// ── Design mode rail — the portal's appearance + page details, moved here
// from the old Settings PortalManager form (edit what you see, where you see
// it). Saves ride the debounced PUT /portal-settings autosave in the parent.
// Status/listing fields (enabled, network_listed, directory card) are NOT
// here — they live on the CRM's Donor Portal tab.
function DesignRail({ ps, onSet, note }) {
  const group = (label) => (
    <div style={{ fontSize: 12, fontWeight: 700, color: E.body, textTransform: "uppercase", letterSpacing: "0.08em", margin: "18px 0 2px", borderTop: "1px solid "+E.editLine, paddingTop: 14 }}>{label}</div>
  );
  const colorField = (label, key, fallback, { clearable = false, hint = null, placeholder = "" } = {}) => (
    <>
      <div style={lbl}>{label}</div>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input type="color" value={ps[key] || fallback} onChange={e => onSet(key, e.target.value)}
          style={{ width: 34, height: 34, border: "1px solid " + E.bg3, borderRadius: 8, background: "none", padding: 2, cursor: "pointer" }} />
        <input style={{ ...inp, width: 104, fontFamily: "monospace" }} value={ps[key] || ""} placeholder={placeholder || fallback}
          onChange={e => onSet(key, e.target.value)} />
        {clearable && ps[key] && (
          <button onClick={() => onSet(key, "")} style={{ background: "none", border: "none", color: E.muted, fontSize: 12, cursor: "pointer" }}>Clear</button>
        )}
      </div>
      {hint && <div style={{ fontSize: 11, color: E.muted, marginTop: 4, lineHeight: 1.4 }}>{hint}</div>}
    </>
  );
  const logoSrc = ps.logo_data || resolveAssetUrl(ps.logo_url);
  const headerSrc = ps.header_image_data || resolveAssetUrl(ps.header_image_url);
  return (
    <>
      {note && <div style={{ fontSize: 12, color: E.greenText, fontWeight: 600, marginTop: 8, lineHeight: 1.4 }}>{note}</div>}

      {group("Identity")}
      <div style={lbl}>Display name</div>
      <input style={inp} value={ps.display_name || ""} placeholder="Your organization's public name"
        onChange={e => onSet("display_name", e.target.value)} />
      <div style={lbl}>Logo</div>
      <Uploader accept={IMAGE_ACCEPT} acceptLabel={IMAGE_ACCEPT_LABEL} maxBytes={IMAGE_MAX_BYTES} compact
        shape="square" preview={logoSrc || null}
        label={logoSrc ? "Replace logo" : "Drag your logo here, or browse"}
        onFile={({ dataUrl }) => onSet("logo_data", dataUrl)}
        onRemove={() => { onSet("logo_data", ""); onSet("logo_url", null); }} />
      <div style={lbl}>Header image (optional)</div>
      {/* The banner-shaped filled state IS the crop preview — what the org
          sees here is the exact wide crop donors get. */}
      <div data-field="header-image" />
      <Uploader accept={IMAGE_ACCEPT} acceptLabel={IMAGE_ACCEPT_LABEL} maxBytes={IMAGE_MAX_BYTES} compact
        shape="banner" preview={headerSrc || null}
        label={headerSrc ? "Replace image" : "Drag a header image here, or browse"}
        hint={IMAGE_ACCEPT_LABEL + " · landscape, around 1200×300 works best"}
        validate={({ file, dataUrl }) => file.type === "image/svg+xml" ? null : new Promise(resolve => {
          // Mirror of the server banner rule (landscape, >=600px wide) so a
          // portrait drop is explained BEFORE the round trip. UI courtesy
          // only — the server re-validates identically.
          const img = new Image();
          img.onload = () => resolve(img.height >= img.width ? "Header images render as a wide banner, use a landscape image (at least 1200×300 works well)." : (img.width < 600 ? "Header images need to be at least 600px wide." : null));
          img.onerror = () => resolve("That file doesn't parse as an image.");
          img.src = dataUrl;
        })}
        onFile={({ dataUrl }) => { onSet("header_image_data", dataUrl); onSet("header_focal_x", 0.5); onSet("header_focal_y", 0.5); onSet("header_crop", null); }}
        onRemove={() => { onSet("header_image_data", ""); onSet("header_image_url", null); onSet("header_crop", null); }} />
      {/* BUILD-61 — the CROP control: a fixed-ratio viewport IS the banner
          render (same ratio, object-fit math, scrim), with drag-to-move +
          zoom. Non-destructive: it emits a normalized rect against the
          original; Reset returns to the focal fallback. Preview == render by
          reuse (pinned by tests/portal-crop.test.js). */}
      {headerSrc && (
        <div style={{ marginTop: 8 }}>
          <PortalBannerCrop
            url={headerSrc}
            crop={(() => { const c = ps.header_crop; if (!c) return null; if (typeof c === "object") return c; try { return JSON.parse(c); } catch { return null; } })()}
            focal={{ x: ps.header_focal_x, y: ps.header_focal_y }}
            bandColor={ps.primary_color || E.preview}
            ratio={PORTAL_HEADER_RATIO}
            onChange={(c) => onSet("header_crop", c)}
          />
        </div>
      )}

      {group("Colors")}
      {colorField("Primary color", "primary_color", E.preview)}
      {colorField("Accent color", "accent_color", E.gold)}
      {colorField("Background tint (optional)", "background_tint", E.paper, { clearable: true, hint: "A soft page wash. Dark colors are lightened so text stays readable." })}
      {colorField("Button & link color (optional)", "button_color", ps.primary_color || E.preview, { clearable: true, hint: "Left empty, buttons use your primary color.", placeholder: "primary" })}

      {group("Type & cards")}
      <div style={lbl}>Type pairing</div>
      <select style={inp} value={ps.type_pairing || "dm"} onChange={e => onSet("type_pairing", e.target.value)}>
        {Object.entries(TYPE_PAIRINGS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
      </select>
      <div style={{ fontSize: 11, color: E.muted, marginTop: 4, lineHeight: 1.4 }}>A curated set, every pairing is pre-licensed and self-hosted, so your page stays fast.</div>
      <div style={lbl}>Card style</div>
      <select style={inp} value={ps.card_style || "rounded"} onChange={e => onSet("card_style", e.target.value)}>
        {Object.entries(CARD_STYLES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
      </select>

      {group("Page details")}
      <div style={lbl}>Contact email (shown to donors)</div>
      <input style={inp} value={ps.contact_email || ""} placeholder="hello@yourorg.org" onChange={e => onSet("contact_email", e.target.value)} />
      <div style={lbl}>Footer text</div>
      <input style={inp} value={ps.footer_text || ""} placeholder="Your mission line or mailing address" onChange={e => onSet("footer_text", e.target.value)} />
      {/* MONEY-4: the EIN lives in one place, Settings → Tax Receipts; the footer, receipts and statements all read it. */}
      <div style={lbl}>EIN</div>
      <div data-testid="pe-ein-source" style={{ fontSize: 12.5, color: E.muted, lineHeight: 1.5, marginBottom: 8 }}>{ps.ein_line ? `${ps.ein_line}, from Settings → Tax Receipts. Change it there; the footer, receipts and statements all read it.` : "Add your EIN in Settings → Tax Receipts. The footer, receipts and statements all read it from there."}</div>
      <div style={lbl}>Minimum recurring amount ($)</div>
      <CentsInput style={inp} cents={Number(ps.min_recurring_cents) || 500} refill onCents={c => { if (c > 0) onSet("min_recurring_cents", c); }} />

      {group("Footer")}
      <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 12.5, color: E.body, cursor: "pointer", marginTop: 8, lineHeight: 1.5 }}>
        <input type="checkbox" checked={ps.powered_by === true} onChange={e => onSet("powered_by", e.target.checked)} style={{ marginTop: 2 }} />
        Show a small "Powered by Steward" line in the footer (off by default, the portal is yours)
      </label>
    </>
  );
}


// ── GIVE-EDIT-1 · The page's details, its form, its history ──────────────
// One editor still: the Details rail edits the page's DRAFT settings (the
// headline, the story, the photo, the form's amounts and frequency, where the
// gift goes, the goal bar and the thank-you), saved through
// PUT <base>/settings. Nothing reaches a donor until Publish, and every
// publish is a version that can be put back in one click.

function railGroup(label) {
  return <div style={{ fontSize: 12, fontWeight: 700, color: E.body, textTransform: "uppercase", letterSpacing: "0.08em", margin: "18px 0 2px", borderTop: "1px solid " + E.editLine, paddingTop: 14 }}>{label}</div>;
}
function FieldError({ errors, prefix }) {
  const hit = (errors || []).filter(e => String(e.field || "").startsWith(prefix));
  if (!hit.length) return null;
  return <div data-testid="field-error" style={{ fontSize: 12, color: E.terra, marginTop: 4, lineHeight: 1.4 }}>{hit.map(e => e.message).join(" ")}</div>;
}

// A list of amounts in whole or decimal dollars. The text is local while she
// types, so "2" on the way to "25" never becomes a refused $2 or a lost field.
// POLISH-15 item 2 (W-1127-Fundraising-02): the boxes read in the order the
// donor sees, smallest first. They are put in order when she leaves a box,
// never while she types in one (a "1" on the way to "100" stays where it is),
// and what is saved is that order too.
// MONEY-1: the one reader. "whole" is the page's whole-dollar setting for its suggested amounts.
const amountOf = (t, whole) => { const c = AMOUNT_READER.centsOf(t); return c != null && c > 0 ? (whole ? Math.round(c / 100) : c / 100) : null; };
function AmountList({ valueDollars, onChange, min = 0, max = 8, whole = false, testid }) {
  const [text, setText] = useState(() => (valueDollars || []).map(String));
  const key = (valueDollars || []).join(",");
  const lastSent = useRef(key);
  const boxRef = useRef(null);
  const typingIn = () => !!(boxRef.current && boxRef.current.contains(document.activeElement) && document.activeElement.tagName === "INPUT");
  useEffect(() => { if (key !== lastSent.current && !typingIn()) { setText((valueDollars || []).map(String)); lastSent.current = key; } }, [key]);   // eslint-disable-line react-hooks/exhaustive-deps
  const push = (next) => {
    setText(next);
    if (!next.every(amountReads)) return;   // FIX-70 item 4: the draft keeps the amounts it has until every box reads
    const nums = next.map(t => amountOf(t, whole)).filter(n => n != null).sort((x, y) => x - y);
    lastSent.current = nums.join(",");
    onChange(nums);
  };
  // Leaving a box: the list reads in order, blanks kept at the end.
  const tidy = () => setTimeout(() => {
    if (typingIn()) return;
    setText(cur => {
      const filled = cur.filter(t => amountOf(t, whole) != null).sort((x, y) => amountOf(x, whole) - amountOf(y, whole));
      const next = [...filled, ...cur.filter(t => amountOf(t, whole) == null)];
      return next.join("\u0000") === cur.join("\u0000") ? cur : next;
    });
  }, 0);
  return (
    <div data-testid={testid} ref={boxRef}>
      {text.map((t, i) => (
        <div key={i} style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 6 }}>
          <span style={{ fontSize: 13, color: E.muted }}>$</span>
          <AmountInput style={{ ...inp, width: 110 }} value={t} aria-label={`Amount ${i + 1}`}
            onChange={e => push(text.map((x, j) => j === i ? e.target.value : x))} onBlur={tidy} />
          {text.length > min && <button type="button" onClick={() => push(text.filter((_, j) => j !== i))} style={{ background: "none", border: "none", color: E.muted, fontSize: 12, cursor: "pointer" }}>Remove</button>}
        </div>
      ))}
      {text.length < max && <button type="button" onClick={() => push([...text, ""])} style={{ ...btnQuiet, color: E.ink, borderColor: E.bg3, padding: "5px 12px", fontSize: 12 }}>Add an amount</button>}
    </div>
  );
}

// EDITOR-1 — the giving page's settings as the rail's folding sections. The
// headline and the story are typed in the preview, so they are not here; the
// cover photo is its own section (passed in), and a click on a part of the
// preview opens the section that sets it (`at`).
// The draft's own words over the normalized ones, field by field (INPUT-1).
function typedDesign(raw, norm) {
  const r = raw && typeof raw === "object" ? raw : {};
  const str = (v, d) => (typeof v === "string" ? v : d);
  const impact = { ...norm.impact };
  if (r.impact && typeof r.impact === "object") for (const k of Object.keys(r.impact)) impact[k] = str(r.impact[k], impact[k]);
  const lookWords = { ...(norm.lookWords || {}) };   // DONOR-1: her look words as typed
  if (r.lookWords && typeof r.lookWords === "object") for (const k of Object.keys(r.lookWords)) lookWords[k] = str(r.lookWords[k], lookWords[k]);
  return { ...norm, impact, lookWords, privacyUrl: str(r.privacyUrl, norm.privacyUrl), phone: str(r.phone, norm.phone) };
}
function giftSections({ progress, ds, onSet, onSetForm, errors, funds, camps, saveState, facts = {}, at, formPosition, onFormPosition, coverSection }) {
  const f = ds.form || {};
  // GIVE-3 — the page's design, one field at a time onto the draft.
  // INPUT-1 item 2: the boxes show what she TYPED. normalizeDesign squeezes and trims every line,
  // and a box fed that on each render could not hold a space at the end of a word: typing
  // "Every gift helps" into an amount's line saved "Everygifthelps" (Jarvis, 25 Nov). The
  // normalized copy fills what she has not typed; the server tidies the ends when it saves.
  const design = typedDesign(ds.design, normalizeDesign(ds.design));
  const setDesign = patch => onSet("design", { ...design, ...patch });
  const needs = wayNeeds(facts, design);
  const des = f.designation || { mode: "none", fundId: null, fundIds: [] };
  const choosing = des.mode === "choice";
  const freq = f.defaultFrequency || "once";
  const setFreq = v => onSetForm({ defaultFrequency: v, ...(v === "monthly" ? { offerMonthly: true } : {}), ...(v === "annual" ? { offerAnnual: true } : {}) });
  const setFund = fundId => {
    onSet("fundId", fundId || null);
    if (!choosing) onSetForm({ designation: fundId ? { mode: "fixed", fundId, fundIds: [] } : { mode: "none", fundId: null, fundIds: [] } });
  };
  const setChoosing = on => onSetForm({ designation: on ? { mode: "choice", fundId: null, fundIds: fundsToOffer(funds).map(x => x.id) }
    : ds.fundId ? { mode: "fixed", fundId: ds.fundId, fundIds: [] } : { mode: "none", fundId: null, fundIds: [] } });
  return [
    <RailSection key="details" id="details" title="Details" focus={at("details")}>
      <div style={{ fontSize: 12, color: E.muted, lineHeight: 1.5 }}>
        Type the headline and the story in the page. Every change saves as a draft; donors keep seeing the live page until you press Publish, and the link never changes.
      </div>
      <div style={{ fontSize: 12, color: E.muted, marginTop: 6 }}>{saveState === "saving" ? "Saving draft…" : saveState === "error" ? "Not saved yet. Check the notes below." : saveState === "saved" ? "Draft saved" : ""}</div>
      {errors && errors.length > 0 && (
        <div data-testid="details-errors" style={{ background: E.terra100, color: E.terra, fontSize: 12.5, borderRadius: 8, padding: "8px 10px", marginTop: 8, lineHeight: 1.5 }}>
          {errors.map((e, i) => <div key={i}>{e.message}</div>)}
        </div>
      )}
      <FieldError errors={errors} prefix="title" />
      <FieldError errors={errors} prefix="story" />
      <FieldError errors={errors} prefix="image" />
    </RailSection>,
    <RailSection key="layout" id="layout" title="Layout" focus={at("layout")}>
      <div data-field="layout" role="radiogroup" aria-label="Page layout" style={{ display: "grid", gap: 6 }}>
        {LAYOUTS.map(l => (
          <label key={l.key} data-testid={"details-layout-" + l.key} style={{ ...checkRow, marginTop: 0, border: "1px solid " + (design.layout === l.key ? E.greenLine : E.bg3), borderRadius: 8, padding: "7px 10px", background: design.layout === l.key ? E.white : "transparent" }}>
            <input type="radio" name="page-layout" checked={design.layout === l.key} onChange={() => setDesign({ layout: l.key })} style={{ marginTop: 2 }} />
            <span><strong>{l.label}</strong><span style={{ display: "block", fontSize: 11.5, color: E.muted }}>{l.hint}</span></span>
          </label>
        ))}
      </div>
      {!design.layout && <div style={{ fontSize: 11.5, color: E.muted, marginTop: 4 }}>Not picked yet: the page chooses for you from what it has.</div>}
      {design.look && design.look !== "classic" && <div data-testid="layout-classic-only" style={{ fontSize: 11.5, color: E.muted, marginTop: 4 }}>The layout is for the Classic look. This page wears another look, which sets its own; pick Classic under Look to use these.</div>}
      <FieldError errors={errors} prefix="design.layout" />
      <div style={lbl}>The donation form</div>
      <select style={inp} value={formPosition} aria-label="Where the donation form sits" onChange={e => onFormPosition(e.target.value)}>
        <option value="top">leads the page</option>
        <option value="bottom">follows the story</option>
      </select>
    </RailSection>,
    <RailSection key="look" id="look" testid="rail-look-section" title="Look" focus={at("look")} defaultOpen={false}>
      <LookRail design={design} setDesign={setDesign} />
      <FieldError errors={errors} prefix="design.look" />
    </RailSection>,
    coverSection,
    <RailSection key="gift" id="gift" title="The gift" focus={at("gift")} defaultOpen={false}>
      <div style={{ ...lbl, marginTop: 0 }} data-field="amounts">Suggested amounts</div>
      <AmountList testid="details-amounts" valueDollars={(f.amountsCents || []).map(c => c / 100)} max={8}
        onChange={nums => onSetForm({ amountsCents: nums.map(n => Math.round(n * 100)) })} />
      {/* FLOWS-9 (W-1113-Fundraising-36): the switch that lets the live page replace these, shown and named. */}
      <label style={checkRow}>
        <input data-testid="details-smart-amounts" type="checkbox" checked={f.smartAmounts === true} onChange={e => onSetForm({ smartAmounts: e.target.checked })} style={{ marginTop: 2 }} />
        <span>Suggest amounts from your giving
          <span style={{ display: "block", fontSize: 11, color: E.muted }}>On: the live page offers amounts built from your organization's gifts, and from a donor's last gift when they open their own link. Off: everyone sees the amounts above.</span></span>
      </label>
      <FieldError errors={errors} prefix="form.amountsCents" />
      <FieldError errors={errors} prefix="amountsCents" />
      {(f.amountsCents || []).length > 0 && (
        <>
          <div style={lbl}>What each amount does (optional)</div>
          <div style={{ fontSize: 11.5, color: E.muted, lineHeight: 1.45, marginBottom: 4 }}>One line, shown when a donor picks that amount. Only say what is true.</div>
          {(f.amountsCents || []).map(c => (
            <div key={c} style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 6 }}>
              <span style={{ width: 54, fontSize: 12.5, fontWeight: 700 }}>{money0(c / 100)}</span>
              <input data-testid={"details-impact-" + c} style={inp} maxLength={140} value={design.impact[String(c)] || ""}
                placeholder={impactPlaceholder(c)}
                onChange={e => setDesign({ impact: { ...design.impact, [String(c)]: e.target.value } })} />
            </div>
          ))}
          {(() => { const rep = repeatedImpact(design.impact, f.amountsCents); return rep ? <div data-testid="details-impact-repeated" role="alert" style={{ fontSize: 12, color: E.ink, background: E.cream, borderLeft: "3px solid " + E.gold, borderRadius: 6, padding: "6px 8px", lineHeight: 1.45 }}>{rep.sentence}</div> : null; })()}
          <FieldError errors={errors} prefix="design.impact" />
        </>
      )}
      <div style={lbl}>Opens on</div>
      <div role="radiogroup" aria-label="Which frequency is chosen first" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {["once", "monthly", "annual"].map(v => (
          <label key={v} style={{ ...checkRow, marginTop: 0, border: "1px solid " + (freq === v ? E.greenLine : E.bg3), borderRadius: 8, padding: "5px 10px", background: freq === v ? E.white : "transparent" }}>
            <input type="radio" name="opens-on" checked={freq === v} onChange={() => setFreq(v)} /> {FREQ_LABEL[v]}
          </label>
        ))}
      </div>
      <label style={checkRow}><input type="checkbox" checked={f.offerMonthly !== false} disabled={freq === "monthly"} onChange={e => onSetForm({ offerMonthly: e.target.checked })} style={{ marginTop: 2 }} />Offer monthly giving</label>
      <label style={checkRow}><input type="checkbox" checked={f.offerAnnual === true} disabled={freq === "annual"} onChange={e => onSetForm({ offerAnnual: e.target.checked })} style={{ marginTop: 2 }} />Offer a yearly gift</label>
      <FieldError errors={errors} prefix="form.offer" />
      <FieldError errors={errors} prefix="form.defaultFrequency" />
      <label style={checkRow}>
        <input data-testid="details-cover-fee" type="checkbox" checked={f.showCoverFee !== false} onChange={e => onSetForm({ showCoverFee: e.target.checked })} style={{ marginTop: 2 }} />
        <span>Show the box that lets donors cover the fee
          <span style={{ display: "block", fontSize: 11, color: E.muted }}>Your organization's own fee setting in Settings still decides whether it can show at all.</span></span>
      </label>
    </RailSection>,
    <RailSection key="where" id="where" title="Where the gift goes" focus={at("where")} defaultOpen={false}>
      <div style={{ ...lbl, marginTop: 0 }}>Fund</div>
      <select style={inp} value={ds.fundId || ""} onChange={e => setFund(e.target.value)} disabled={choosing}>
        <option value="">Unrestricted (no fund)</option>
        {fundsToOffer(funds, ds.fundId).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
      <label style={checkRow}><input data-testid="details-donor-chooses" type="checkbox" checked={choosing} onChange={e => setChoosing(e.target.checked)} style={{ marginTop: 2 }} />Let the donor choose the fund</label>
      <FieldError errors={errors} prefix="form.designation" />
      <FieldError errors={errors} prefix="fund" />
      <div style={lbl}>Counts toward a campaign</div>
      <select style={inp} value={ds.campaignId || ""} onChange={e => onSet("campaignId", e.target.value || null)}>
        <option value="">No campaign</option>
        {camps.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <FieldError errors={errors} prefix="campaign" />
    </RailSection>,
    <RailSection key="goal" id="goal" title="Goal" focus={at("goal")} defaultOpen={false}>
      <div data-field="goal" />
      <label style={{ ...checkRow, marginTop: 0 }}><input data-testid="details-show-goal" type="checkbox" checked={ds.showGoal !== false} onChange={e => onSet("showGoal", e.target.checked)} style={{ marginTop: 2 }} />Show the goal and progress bar</label>
      {ds.showGoal !== false && !ds.campaignId && (
        <>
          <div style={lbl}>Goal ($)</div>
          <AmountInput style={inp} hold value={ds.goalAmount == null ? "" : ds.goalAmount}
            onChange={e => { const v = e.target.value; onSet("goalAmount", v === "" ? null : Number(v)); }} />
        </>
      )}
      {ds.showGoal !== false && ds.campaignId && <div style={{ fontSize: 11.5, color: E.muted, marginTop: 6 }}>The bar shows the campaign's own goal and what it has raised.</div>}
      {/* FIX-70 item 6: the goal, raised and givers the public page and Fundraising show, from the same computation. */}
      {progress && <div data-testid="details-progress" style={{ fontSize: 12, color: E.ink, marginTop: 8, lineHeight: 1.5 }}>{progress.words}{!progress.goal && ds.showGoal !== false ? " With no goal, the page shows no goal bar." : ""}</div>}
      <FieldError errors={errors} prefix="goal" />
    </RailSection>,
    <RailSection key="trust" id="trust" title="Trust panel" focus={at("trust")} defaultOpen={false}>
      <div data-field="trust" style={{ fontSize: 11.5, color: E.muted, lineHeight: 1.45 }}>Under the form. Each line shows only what your records hold; untick any to hide it.</div>
      {TRUST_KEYS.map(k => (
        <label key={k} style={checkRow}>
          <input data-testid={"details-trust-" + k} type="checkbox" checked={!design.hide.includes(k)} style={{ marginTop: 2 }}
            onChange={e => setDesign({ hide: e.target.checked ? design.hide.filter(x => x !== k) : [...design.hide, k] })} />
          <span>{TRUST_LABELS[k]}
            {k === "stripe" && !facts.stripe && <span style={{ display: "block", fontSize: 11, color: E.muted }}>Shows once your Stripe account is connected.</span>}
            {k === "legal" && !facts.legalName && !facts.ein && <span style={{ display: "block", fontSize: 11, color: E.muted }}>Add your legal name and EIN in Settings first.</span>}
            {k === "tax" && !facts.ein && <span style={{ display: "block", fontSize: 11, color: E.muted }}>Shows once your EIN is in Settings.</span>}
            {k === "contact" && !facts.contactEmail && !design.phone && <span style={{ display: "block", fontSize: 11, color: E.muted }}>Add a contact email in Design, or a phone below.</span>}
          </span>
        </label>
      ))}
      <div style={lbl}>Your privacy page (optional)</div>
      <input data-testid="details-privacy" style={inp} value={design.privacyUrl} placeholder="https://yourorg.org/privacy (empty: Steward's)" onChange={e => setDesign({ privacyUrl: e.target.value })} />
      <FieldError errors={errors} prefix="design.privacyUrl" />
      <div style={lbl}>Phone (optional)</div>
      <input data-testid="details-phone" style={inp} value={design.phone} placeholder="(978) 555-0100" onChange={e => setDesign({ phone: e.target.value })} />
      <FieldError errors={errors} prefix="design.phone" />
    </RailSection>,
    <RailSection key="ways" id="ways" title="Other ways to give" focus={at("ways")} defaultOpen={false}>
      <div data-field="ways" style={{ fontSize: 11.5, color: E.muted, lineHeight: 1.45 }}>One line each, under the trust panel.</div>
      {[["check", "Mail a check"], ["phone", "By phone"], ["daf", "Donor-advised fund"], ["stock", "Stock"]].map(([k, label]) => (
        <label key={k} style={checkRow}>
          <input data-testid={"details-way-" + k} type="checkbox" checked={design.ways[k]} style={{ marginTop: 2 }}
            onChange={e => setDesign({ ways: { ...design.ways, [k]: e.target.checked } })} />
          <span>{label}{design.ways[k] && needs[k] && <span style={{ display: "block", fontSize: 11, color: E.muted }}>{needs[k]}</span>}</span>
        </label>
      ))}
      <div data-testid="details-connections" style={{ fontSize: 11.5, color: E.muted, lineHeight: 1.45, marginTop: 10 }}>
        Take gifts on Zeffy, Givebutter or PayPal too? Keep them there: Steward reads those gifts in (Donorbox from its export file). <a href="/app/settings?section=connections" style={{ color: E.greenText }}>Connections</a>
      </div>
    </RailSection>,
    <RailSection key="after" id="after" title="After they give" focus={at("after")} defaultOpen={false}>
      <div style={{ ...lbl, marginTop: 0 }}>Thank-you message</div>
      <textarea data-testid="details-thanks" style={{ ...inp, minHeight: 90, resize: "vertical", lineHeight: 1.5 }} value={(f.thankYou && f.thankYou.message) || ""}
        placeholder="Leave it empty and donors read a short thank-you in your name."
        onChange={e => onSetForm({ thankYou: { ...(f.thankYou || {}), message: e.target.value } })} />
      <FieldError errors={errors} prefix="form.thankYou" />
    </RailSection>,
  ];
}

function OrgFormRail({ ds, onSet, errors, saveState }) {
  return (
    <div data-testid="details-rail">
      <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 2 }}>Your donation form</div>
      <div style={{ fontSize: 12, color: E.muted, lineHeight: 1.5 }}>
        The amounts donors see on your main giving page. Changes save as a draft until you publish, and the link never changes. Your name and colors come from the Design tab.
      </div>
      <div style={{ fontSize: 12, color: E.muted, marginTop: 6 }}>{saveState === "saving" ? "Saving draft…" : saveState === "saved" ? "Draft saved" : ""}</div>
      {errors && errors.length > 0 && (
        <div data-testid="details-errors" style={{ background: E.terra100, color: E.terra, fontSize: 12.5, borderRadius: 8, padding: "8px 10px", marginTop: 8 }}>{errors.map((e, i) => <div key={i}>{e.message}</div>)}</div>
      )}
      {railGroup("One-time amounts")}
      <AmountList testid="orgform-onetime" valueDollars={ds.onetimeAmounts || []} min={3} max={6} whole onChange={v => onSet("onetimeAmounts", v)} />
      {railGroup("Monthly amounts")}
      <AmountList testid="orgform-monthly" valueDollars={ds.monthlyAmounts || []} min={3} max={6} whole onChange={v => onSet("monthlyAmounts", v)} />
      <div style={{ fontSize: 11.5, color: E.muted, marginTop: 10, lineHeight: 1.45 }}>Three to six whole-dollar amounts for each.</div>
    </div>
  );
}
