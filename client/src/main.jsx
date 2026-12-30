import React, { useState, useEffect, createContext, useContext } from "react";
import * as Sentry from "@sentry/react";
import { redactEvent, redactBreadcrumb } from "./lib/redactEvent";
if (import.meta.env.VITE_SENTRY_DSN) {
  Sentry.init({
    dsn: import.meta.env.VITE_SENTRY_DSN,
    environment: import.meta.env.MODE,
    tracesSampleRate: 0.1,
    integrations: [Sentry.browserTracingIntegration()],
    sendDefaultPii: false,
    beforeSend: redactEvent,
    beforeSendTransaction: redactEvent,
    beforeBreadcrumb: redactBreadcrumb,
  });
}
import ReactDOM from "react-dom/client";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { apiFetch, API, handleAuthFailure, forgetReads, headStart } from "./api";
import { installSignedOutTab } from "./lib/signedOutTab";   // SAFE-3 item 4
import { clearSignedIn, markSignedIn, installBackAfterSignOut } from "./lib/signOutClear";   // SAFE-8 item 5
import { installOrgBinding, setPageOrg, subscribeOrgChanged, orgChanged, stayHere, pageOrgId, reportOrgChanged } from "./lib/orgBinding";
import { learnOrg, tabUser } from "./lib/tabSelf";   // FIX-286
import { installCommitGuard } from "./lib/commitGuard";
import { installCopyFallback } from "./lib/copyFallback";   // GUARD-1: a copy the browser refuses still copies
import { installNumberWheel } from "./lib/numberWheel";   // FIX-63: scrolling never changes a typed number
import { installFocusRing } from "./lib/focusRing";   // brass, and only for the keyboard
import { installChunkReload, reopenAfterUpdate, quietly, REOPENING_WORDS } from "./lib/chunkReload.js";   // FRESH-1 item 2
import { safeNext } from "./lib/safeNext.js";
import { sentHome } from "./lib/sentHome.js";   // FIX-68
import { start as startAnalytics, identifyFrom, forget as forgetAnalytics } from "./lib/analyticsDoor";   // ANALYTICS-1
import { SkeletonAppShell, SkeletonPublic } from "./components/SkeletonShell";   // main-fix: only the entry's skeletons, not every screen's
// The marketing site (LANDING-2) is route-split too since HARDEN-2: main.jsx
// holds only its paths (computed from marketing/routes.js at build time), and
// a marketing page waits for its chunk before the first render (see the
// bottom of this file and marketing/lazySite.jsx), so a prerendered page never
// flashes. Its stylesheets stay here, so that page is styled from the start.
// Everything else is route-split (React.lazy) so visiting "/" does not
// download the authenticated app bundle (the shell + Donors/Grants/Comms/etc.).
import MARKETING_PATHS from "virtual:marketing-paths";
import { MarketingRoute, loadMarketing } from "./marketing/lazySite";
import { startBootReads, startShellReads, startHomeReads } from "./lib/bootReads";
import { installPageReady } from "./lib/pageReady";
import { startPageReads } from "./lib/pageReads";
import "./marketing/site.css";
import "./marketing/content.css";
const LoginPage          = React.lazy(() => import("./pages/LoginPage"));
const WelcomePage        = React.lazy(() => import("./pages/WelcomePage"));
const SetupPage          = React.lazy(() => import("./pages/SetupPage"));   // ONBOARD-1
const InvitePage         = React.lazy(() => import("./pages/InvitePage"));
const OnboardPages       = React.lazy(() => import("./pages/OnboardPages"));   // ONBOARD-1: the start link and Verify
// SPLIT-6: when Home is the first screen, App is drawn once Home's own code is
// in too (App.jsx homeFirst), as it was while Home sat in App's chunk; so its
// first frame doesn't start the serif face early, on a slow line, ahead of Home.
const App                = React.lazy(() => import("./App").then(m => m.homeFirst().then(() => m)));
const Donate             = React.lazy(() => import("./pages/Donate"));
const VolunteerPage      = React.lazy(() => import("./pages/VolunteerPage")); // VOL-PAGE-1
// BUILD-102 Part 4 — the form inside an org's own website, addressed by form ID.
const EmbeddedForm       = React.lazy(() => import("./pages/EmbeddedForm"));
const EmbeddedMemberships = React.lazy(() => import("./pages/EmbeddedMemberships"));   // MEMBERS-3
const ManageFundraiser   = React.lazy(() => import("./pages/ManageFundraiser"));
const Portal             = React.lazy(() => import("./pages/Portal")); // BUILD-45 donor portal (public, white-label)
const PortalEditor       = React.lazy(() => import("./pages/PortalEditor")); // BUILD-54 §4 — staff-session edit mode, sample data only
// BUILD-46 — the cross-org donor dashboard (Steward's consumer surface) + the
// gated nonprofit network signup. Both flag-gated server-side; the pages
// render a quiet unavailable state when the flags are off.
const GivingDashboard    = React.lazy(() => import("./pages/GivingDashboard"));
const JoinNetwork        = React.lazy(() => import("./pages/JoinNetwork"));
const GivingOrgShell     = React.lazy(() => import("./pages/GivingDashboard").then(m => ({ default: m.GivingOrgShell })));
function GivingOrgWrap() { return <GivingOrgShell><Portal /></GivingOrgShell>; }
// LOST & FOUND — the free donor audit, and Steward's best salesperson. Its
// own route because it is a page an org reaches from anywhere, including
// from somebody else's newsletter with a ?ref= on the end.
const LostAndFound       = React.lazy(() => import("./pages/LostAndFound"));
const ReferralPage       = React.lazy(() => import("./pages/ReferralPage"));   // SALES-2: a partner's referral link
const QuotePage          = React.lazy(() => import("./pages/QuotePage"));      // SALES-3: a private quote
const ReviewPage         = React.lazy(() => import("./pages/ReviewPage"));     // BUILDER-3: an email shared for review
const AdminDashboard     = React.lazy(() => import("./pages/AdminDashboard"));
const OpsPage            = React.lazy(() => import("./pages/OpsPage"));   // DEVBOARD-1
// INT-OAUTH — where a provider puts the person down after consent. It is the
// app, not the API, because a redirect carries no session and a GET may not
// write; this page finishes the connection with an authenticated POST.
const OAuthCallback      = React.lazy(() => import("./pages/OAuthCallback"));
const ForgotPasswordPage = React.lazy(() => import("./pages/ForgotPasswordPage"));
const ResetPasswordPage  = React.lazy(() => import("./pages/ResetPasswordPage"));
const SignedUpPage       = React.lazy(() => import("./pages/SignedUpPage"));
const TermsPage          = React.lazy(() => import("./pages/TermsPage"));
const AgreementPage      = React.lazy(() => import("./pages/AgreementPage"));   // ORDER-5: the Customer Agreement, linked from the order
const NotFoundPage       = React.lazy(() => import("./pages/NotFoundPage"));   // HONEST-5 item 6
const PrivacyPage        = React.lazy(() => import("./pages/PrivacyPage"));
const PreviousPrivacy    = React.lazy(() => import("./pages/PreviousPolicies").then(m => ({ default: m.PreviousPrivacy })));   // FIX-177: in effect until the new one is
const PreviousTerms      = React.lazy(() => import("./pages/PreviousPolicies").then(m => ({ default: m.PreviousTerms })));
// PERF-3: Vercel's page-view and Speed Insights beacons add their scripts a few
// seconds after the page has loaded. Drawn with the app, their two requests
// queued with Home's own on a phone and held its network busy until 3.5 s.
// Speed Insights reads the page's timings from the browser's buffer, so a late
// start misses none of them. A chunk that will not load (offline, a deploy
// since) draws nothing: drawn outside the error boundary, its failure would
// otherwise take the whole screen with it.
const VercelBeacons      = React.lazy(() => quietly(() => import("./lib/vercelBeacons")).catch(() => ({ default: () => null })));
const BEACONS_AFTER_LOAD_MS = 3000;
function LaterBeacons() {
  const [on, setOn] = React.useState(false);
  React.useEffect(() => {
    let t;
    const go = () => { t = setTimeout(() => setOn(true), BEACONS_AFTER_LOAD_MS); };
    if (document.readyState === "complete") go(); else window.addEventListener("load", go, { once: true });
    return () => { clearTimeout(t); window.removeEventListener("load", go); };
  }, []);
  React.useEffect(() => { if (on) startAnalytics(); }, [on]);   // ANALYTICS-1: PostHog's chunk, after the page has settled
  return on && beaconsWanted() ? <React.Suspense fallback={null}><VercelBeacons /></React.Suspense> : null;   // main-fix: none on staging
}
import { inSupport, leaveSupport } from "./lib/supportSession";   // FIX-57
import { installStagingStrip, beaconsWanted } from "./lib/stagingStrip";   // STAGE-2; main-fix: no beacons on staging
import { installSafariTabIcon } from "./lib/safariTabIcon";   // LOGO-1: no white rim in Safari's Dark mode

// FIX-2 C — this surface's colours, named once (it keeps its own palette;
// see tests/fix2-c-hex.test.js for why a public surface does).
const MARKETING_ROUTES = MARKETING_PATHS.map(path => ({ path }));
const PAL = {
  cream: "#f0ede6",
  cream3: "#d4cfc6",
  emerald: "#0d5c3a",
  white: "#ffffff",
  cardEdge: "#e0dccf",
  terracotta: "#b8593f",
  bodyMuted: "#5b6b60",
  brass: "#c9a84c",
  ink: "#0f1a12",
};


// FIX-21 · NEVER A WHITE SCREEN. While a route's code loads, the signed-in
// app draws its own shape (top bar, rail, a page of quiet blocks) and a
// public page draws a card's shape, instead of a bare ground and a spinner.
// The location is read directly: this sits above the router's own context.
const APP_PATHS = /^\/(app|dashboard|donors)(\/|$)/;

// HARDEN-1: every write names the org this tab was rendered for, and a sign-in
// in another tab is heard here (lib/orgBinding.js). Before anything renders.
installOrgBinding(API);
installSignedOutTab(handleAuthFailure);   // SAFE-3 item 4: signing out in one tab signs out every tab
installBackAfterSignOut();   // SAFE-8 item 5: Back after sign-out shows the sign-in page, never the page that was up
installStagingStrip({ api: API });   // STAGE-2: the strip on staging only
installSafariTabIcon();
// HARDEN-1: only a click on a commit button commits (lib/commitGuard.js).
installCommitGuard();
installCopyFallback();
installNumberWheel();
installFocusRing();
installChunkReload(APP_PATHS);
function RouteFallback() {
  const path = typeof window !== "undefined" ? window.location.pathname : "/";
  return APP_PATHS.test(path) ? <SkeletonAppShell /> : <SkeletonPublic />;
}

const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

function AuthProvider({ children }) {
  const [auth, setAuth] = useState(() => {
    const token = localStorage.getItem("npe_token");
    const raw   = localStorage.getItem("npe_user");
    const org   = localStorage.getItem("npe_org");
    if (!token) return null;
    try { const a = { token, user: JSON.parse(raw), org: JSON.parse(org) }; setPageOrg(a.org, { user: a.user }); identifyFrom(a.user, a.org); return a; }
    catch { return null; }
  });
  const login = (data) => {
    markSignedIn();   // SAFE-8
    localStorage.setItem("npe_token", data.token);
    localStorage.setItem("npe_user", JSON.stringify(data.user));
    localStorage.setItem("npe_org",  JSON.stringify(data.org));
    setPageOrg(data.org, { announce: true, user: data.user });
    identifyFrom(data.user, data.org);
    setAuth(data);
  };
  const logout = () => {
    // FIX-57: signing out of a support session ends it and goes back to the
    // super-admin's own console.
    if (inSupport()) {
      apiFetch("/support-session/end", { method: "POST", body: "{}" }).catch(() => {})
        .finally(() => { if (!leaveSupport()) { localStorage.removeItem("npe_token"); localStorage.removeItem("npe_user"); localStorage.removeItem("npe_org"); window.location.href = "/login"; } });
      return;
    }
    // SEC-1 — end this session on the server too, so the token is dead and the
    // session leaves the list. Best effort: signing out never waits on it.
    const ended = localStorage.getItem("npe_token") ? apiFetch("/auth/logout", { method: "POST", body: "{}" }).catch(() => {}) : Promise.resolve();
    // FIX-119: this browser stops taking alerts. The server has stopped them already, whether or not this works.
    if ("serviceWorker" in navigator) navigator.serviceWorker.getRegistration().then(r => r && r.pushManager && r.pushManager.getSubscription()).then(s => s && s.unsubscribe()).catch(() => {});
    clearSignedIn({ forgetReads });   // SAFE-8 item 5: the token, the Ask rail's conversation, the mic's asks, every kept read
    setPageOrg(null, { user: null });
    forgetAnalytics();
    // FLOWS-1 item 6: sign-out landed on a solid blank page (the ink body with
    // nothing drawn on it). It now ends on a fresh load of the sign-in page,
    // carrying nothing of the signed-in app; the server's logout gets at most
    // a second and a half before it goes (the token is already gone here).
    Promise.race([ended, new Promise(r => setTimeout(r, 1500))]).finally(() => window.location.assign("/login"));
  };
  const refreshOrg = async () => {
    try {
      const { org } = await apiFetch("/me");
      // FIX-286: she isn't in this tab's organization any more. The tab says so; it never quietly becomes the other one.
      if (pageOrgId() && String(org.id) !== pageOrgId()) { reportOrgChanged(); return null; }
      learnOrg(org);   // kept for the browser's other tabs only when they are in it too
      setPageOrg(org);
      identifyFrom(auth.user, org);
      setAuth({ ...auth, org });
      return org;
    } catch { return null; }
  };
  return <AuthCtx.Provider value={{ auth, login, logout, refreshOrg }}>{children}</AuthCtx.Provider>;
}

// FIX-13 Part 6 — a signed-out visit to a deep link goes to sign-in and
// carries the page with it, so it lands back there afterwards.
function loginWithNext() {
  const here = window.location.pathname + window.location.search + window.location.hash;   // FIX-119: a gift's place on the page too
  return here && here !== "/" && here !== "/dashboard" ? "/login?next=" + encodeURIComponent(here) : "/login";
}

function RequireAuth({ children }) {
  const { auth } = useAuth();
  if (!auth) return <Navigate to={loginWithNext()} replace />;
  return children;
}

function RequireOnboarded({ children }) {
  const { auth } = useAuth();
  if (!auth) return <Navigate to={loginWithNext()} replace />;
  // ONBOARD-1: a new org's first stop is "Set up Steward for me".
  if (!auth.org?.onboarding_complete) return <Navigate to="/setup" replace />;
  return children;
}

function NotFound() {
  const { auth } = useAuth();
  return <NotFoundPage signedIn={!!auth} />;
}
function PublicOnly({ children }) {
  const { auth } = useAuth();
  if (auth) {
    if (auth.user?.isSuperAdmin) return <Navigate to="/admin" replace />;
    if (!auth.org?.onboarding_complete) return <Navigate to="/setup" replace />;
    // FIX-13 Part 6 — already signed in (another tab did it): go straight to
    // the page the sign-in was for.
    let next = null;
    try { next = safeNext(new URLSearchParams(window.location.search).get("next")); } catch { /* no query */ }
    return <Navigate to={next || "/dashboard"} replace />;
  }
  return children;
}

// FIX-22: the old Integrations addresses. Settings, Integrations became
// Connections (FIX-13, INT builds), and an old bookmark used to fall through to
// the home page. Signed in, it opens the Connections page in the app; signed
// out, the public Connections page.
function OldIntegrations() {
  const { auth } = useAuth();
  const hash = typeof window !== "undefined" ? window.location.hash : "";
  if (auth && auth.org?.onboarding_complete) return <Navigate to={"/app/settings?section=connections" + hash} replace />;
  return <Navigate to={"/connections" + hash} replace />;
}

// FIX-118 item 6: staff emails linked to /settings, which was no page. The ones already sent open what they meant.
function OldSettings() {
  const { search, hash } = window.location;
  return <Navigate to={"/app/settings" + search + hash} replace />;
}

function RequireSuperAdmin({ children }) {
  if (!tabUser().isSuperAdmin) { sentHome(window.location.pathname, "super-admins only"); return <Navigate to="/dashboard" replace />; }
  return children;
}

// Root-level crash insurance (BUILD-21 Part 2): the last line of defense for a
// render throw the App/per-tab boundaries don't cover (a public page, a lazy
// route). Uses Sentry.ErrorBoundary (already imported) so this stays in the lean
// eager entry chunk — importing components/shared here would pull that whole
// module out of route-split. Inline fallback, no external deps.
function RootErrorFallback({ error }) {
  // FRESH-1 item 2: a lazy route's chunk gone with a deploy reopens the page once.
  const [reopening] = useState(() => reopenAfterUpdate(error));
  if (reopening) return <div role="status" data-testid="steward-reopening-view" style={{ minHeight: "100vh", background: PAL.cream, display: "flex", alignItems: "center", justifyContent: "center", color: PAL.ink, fontFamily: "var(--font-sans)", fontSize: 16, fontWeight: 600 }}>{REOPENING_WORDS}</div>;
  return (
    <div style={{ minHeight: "100vh", background: PAL.cream, display: "flex", alignItems: "center", justifyContent: "center", padding: 24, fontFamily: "var(--font-sans)" }}>
      <div style={{ maxWidth: 420, textAlign: "center", background: PAL.white, border: "1px solid "+PAL.cardEdge, borderRadius: 16, padding: "30px 26px" }}>
        <div style={{ fontSize: 22, color: PAL.terracotta, fontFamily: "var(--font-serif)", marginBottom: 8 }}>Something went wrong</div>
        <div style={{ fontSize: 13.5, color: PAL.bodyMuted, lineHeight: 1.6, marginBottom: 18 }}>The app hit an unexpected error and it's been reported. Reloading usually clears it.</div>
        <button onClick={() => window.location.reload()} style={{ background: PAL.emerald, border: "none", borderRadius: 10, padding: "10px 20px", color: PAL.white, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>Reload</button>
      </div>
    </div>
  );
}

// HARDEN-1: the tab's org moved under it (a sign-in in another tab, or the
// server said so on a write). One sentence and one way on: Reload. Writes are
// refused in the browser until then (lib/orgBinding.js).
function OrgChangedBanner() {
  const [changed, setChanged] = useState(orgChanged());
  useEffect(() => subscribeOrgChanged(setChanged), []);
  if (!changed) return null;
  return (
    <div role="alert" data-testid="org-changed-banner"
      style={{ position: "fixed", top: 0, left: 0, right: 0, zIndex: 1000, background: PAL.brass, color: PAL.ink,
               display: "flex", alignItems: "center", justifyContent: "center", gap: 14, flexWrap: "wrap",
               padding: "10px 16px", fontFamily: "var(--font-sans)", fontSize: 14, fontWeight: 600 }}>
      <span>{changed.message}</span>
      <button type="button" onClick={() => window.location.reload()}
        style={{ background: PAL.emerald, color: PAL.white, border: "none", borderRadius: 8, padding: "7px 16px", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>{changed.canStay ? "Reload to follow" : "Reload"}</button>
      {changed.canStay && <button type="button" data-testid="org-changed-stay" onClick={stayHere}
        style={{ background: PAL.white, color: PAL.ink, border: "none", borderRadius: 8, padding: "7px 16px", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>Stay here</button>}
    </div>
  );
}

function Root() {
  return (
    <AuthProvider>
      <OrgChangedBanner />
      <BrowserRouter>
        <Sentry.ErrorBoundary fallback={({ error }) => <RootErrorFallback error={error} />}>
        <React.Suspense fallback={<RouteFallback />}>
        <Routes>
          {/* LANDING-2 — the marketing site, one route per row of
              marketing/routes.js. "/" keeps PublicOnly (a signed-in person
              lands in the app); the rest are public to everyone. Existing app
              routes are not in that table and are untouched below. */}
          {MARKETING_ROUTES.map(r => (
            <Route key={r.path} path={r.path}
              element={r.path === "/" ? <PublicOnly><MarketingRoute path={r.path} /></PublicOnly> : <MarketingRoute path={r.path} />} />
          ))}
          <Route path="/login"     element={<PublicOnly><LoginPage /></PublicOnly>} />
          {/* ONBOARD-4 item 1 — PUBLIC SIGNUP IS CLOSED (Jonathan, 23 Nov 2026).
              Nobody signs up cold: every org signs after a call, through the
              close link Jonathan sends. /signup (and the old /demo form) go to
              /book at the edge (vercel.json redirects, which keep ?partner=;
              scripts/ci/local-preview.js applies the same table), and POST
              /public/signup refuses. Nothing in the app links to them, so the
              router carries no route for them: Home's first look stays under
              its byte budget. The page that sold a band is gone. */}
          <Route path="/welcome"   element={<RequireAuth><WelcomePage /></RequireAuth>} />
          {/* ONBOARD-1 — "Set up Steward for me". A new org lands here after
              Checkout; the step-by-step /welcome is one link away. */}
          <Route path="/setup"     element={<RequireAuth><SetupPage /></RequireAuth>} />
          <Route path="/today"     element={<Navigate to="/dashboard" replace />} />
          {/* HONEST-5: /app went through "*" to "/"; with "*" a 404 now, it says where it goes itself. */}
          <Route path="/app"       element={<Navigate to="/dashboard" replace />} />
          <Route path="/home"      element={<Navigate to="/dashboard" replace />} />   {/* Home's own name, as /today */}
          <Route path="/threads"   element={<Navigate to="/dashboard" replace />} />   {/* FIX-84: the Thread lives on Home */}
          {/* NAV-1 §2 — the dashboards folded into Reports, so an old
              /dashboards bookmark lands on the board dashboard inside it.
              `?report=` is the one mechanism App.jsx already uses for a link
              into Reports (the weekly email's link), so this is a redirect and
              not a second way in. */}
          <Route path="/dashboards" element={<Navigate to="/dashboard?report=dash:board" replace />} />
          <Route path="/dashboard" element={<RequireOnboarded><App /></RequireOnboarded>} />
          {/* D-1 (BUILD-45): a real, linkable donor URL so the Home "Needs your
              attention" rows can be genuine <a href="/donors/:id"> anchors that
              survive cmd/middle-click + open-in-new-tab. Renders the same shell;
              App reads the :donorId on mount and opens that profile. */}
          <Route path="/donors/:donorId" element={<RequireOnboarded><App /></RequireOnboarded>} />
          {/* FIX-13 Part 6 — every tab has a URL now: /donors is the list (its
              filters in the query), /app/:tab every other tab. Same shell; App
              reads the URL (lib/appUrls.js) on load and on back/forward. */}
          <Route path="/donors" element={<RequireOnboarded><App /></RequireOnboarded>} />
          <Route path="/integrations" element={<OldIntegrations />} />
          <Route path="/integrations/*" element={<OldIntegrations />} />
          <Route path="/app/integrations" element={<OldIntegrations />} />
          <Route path="/settings" element={<OldSettings />} />
          <Route path="/app/:tab" element={<RequireOnboarded><App /></RequireOnboarded>} />
          {/* EVENTS-4 item 5: /app/events/<id> is the event (App's URL reader canonicalises it to ?event=). */}
          <Route path="/app/events/:eventId" element={<RequireOnboarded><App /></RequireOnboarded>} />
          <Route path="/app/review/:id" element={<RequireOnboarded><ReviewPage inside /></RequireOnboarded>} />
          <Route path="/invite/:token" element={<InvitePage />} />
          <Route path="/start/:token" element={<OnboardPages />} />
          <Route path="/close/:token" element={<OnboardPages page="close" />} />
          <Route path="/imports/:importId/verify" element={<RequireOnboarded><OnboardPages page="verify" /></RequireOnboarded>} />
          <Route path="/migrations/:migrationId" element={<RequireOnboarded><OnboardPages page="verify" /></RequireOnboarded>} />
          <Route path="/onboard/totals" element={<RequireOnboarded><OnboardPages page="totals" /></RequireOnboarded>} />
          <Route path="/onboard/setup" element={<RequireOnboarded><OnboardPages page="setup" /></RequireOnboarded>} />
          <Route path="/print/notes" element={<RequireOnboarded><OnboardPages page="notes" /></RequireOnboarded>} />
          {/* LANDING-3 part 1 — /pricing is a marketing route now and lives in
              MARKETING_ROUTES above, in the marketing shell with the prices on
              the first screen. The page keeps the signed-in checkout the app's
              own Pricing.jsx had, because UpgradeModal and
              Settings still send paying organisations here to change plan. */}
          <Route path="/lost-and-found" element={<LostAndFound />} />
          <Route path="/refer/:token" element={<ReferralPage />} />
          <Route path="/quote/:token" element={<QuotePage />} />
          <Route path="/review/:token" element={<ReviewPage />} />
          {/* BUILD-45 — donor portal (magic-link auth; org-themed; /verify
              consumes the fragment token). */}
          {/* BUILD-54 §4 — edit mode rides the EXISTING staff session (the
              RequireOnboarded guard + npe_token); every editor endpoint is
              requireAdmin + org-scoped server-side. */}
          <Route path="/portal-editor" element={<RequireOnboarded><PortalEditor /></RequireOnboarded>} />
          <Route path="/portal/:orgSlug" element={<Portal />} />
          <Route path="/portal/:orgSlug/verify" element={<Portal />} />
          {/* BUILD-46 — donor dashboard: home + emailed-token landings + the
              org drill-down (the UNFORKED BUILD-45 Portal under a consumer
              back bar — same :orgSlug param, same component). */}
          <Route path="/giving" element={<GivingDashboard />} />
          <Route path="/giving/verify" element={<GivingDashboard landing="verify" />} />
          <Route path="/giving/reset" element={<GivingDashboard landing="reset" />} />
          {/* BUILD-49 — the emailed one-time sign-in link (password-free alternate). */}
          <Route path="/giving/signin" element={<GivingDashboard landing="signin" />} />
          <Route path="/giving/confirm-email" element={<GivingDashboard landing="confirm-email" />} />
          <Route path="/giving/confirm-alias" element={<GivingDashboard landing="confirm-alias" />} />
          <Route path="/giving/orgs/:orgSlug" element={<GivingOrgWrap />} />
          <Route path="/join" element={<JoinNetwork />} />
          {/* BUILD-102 Part 4 — what embed.js points its iframe at. Public, and
              deliberately NOT under /give: an embed is addressed by form ID, so
              the org pastes one line and never has to know its own slugs. */}
          {/* MEMBERS-3 — embed.js's second mode: an org's membership levels on its own site. */}
          <Route path="/embed/memberships/:orgSlug" element={<EmbeddedMemberships />} />
          <Route path="/embed/:formId" element={<EmbeddedForm />} />
          {/* VOL-PAGE-1 — a volunteer page, built like a giving page. Not under
              /volunteer: those paths are the API's server-rendered pages. */}
          <Route path="/volunteer-page/:orgSlug/:pageSlug" element={<VolunteerPage />} />
          {/* PAGES-1 — a membership page, built from the same blocks in the same editor. */}
          <Route path="/membership-page/:orgSlug/:pageSlug" element={<VolunteerPage kind="membership" />} />
          <Route path="/give/:orgSlug" element={<Donate />} />
          <Route path="/give/:orgSlug/:pageSlug" element={<Donate />} />
          <Route path="/give/:orgSlug/:pageSlug/:fundraiserSlug" element={<Donate />} />
          <Route path="/fundraiser/manage/:token" element={<ManageFundraiser />} />
          <Route path="/admin"             element={<RequireSuperAdmin><AdminDashboard /></RequireSuperAdmin>} />
          <Route path="/ops"               element={<RequireSuperAdmin><OpsPage /></RequireSuperAdmin>} />
          <Route path="/oauth/:provider/callback" element={<OAuthCallback />} />
          <Route path="/forgot-password"  element={<ForgotPasswordPage />} />
          <Route path="/reset-password"   element={<ResetPasswordPage />} />
          {/* FIX-32: where Stripe Checkout lands. Not PublicOnly: it replaces any session already in this browser. */}
          <Route path="/signed-up"        element={<SignedUpPage />} />
          <Route path="/terms"            element={<TermsPage />} />
          <Route path="/terms/previous"   element={<PreviousTerms />} />
          <Route path="/privacy/previous" element={<PreviousPrivacy />} />
          <Route path="/agreement"        element={<AgreementPage />} />
          <Route path="/privacy"          element={<PrivacyPage />} />
          {/* HONEST-1: the draft is not the policy in effect; vercel.json redirects it at the edge too. */}
          <Route path="/legal/privacy"    element={<Navigate to="/privacy" replace />} />
          <Route path="/legal/terms"      element={<Navigate to="/terms" replace />} />   {/* HONEST-2 item 2 */}
          <Route path="/platform"         element={<Navigate to="/crm" replace />} />   {/* SEARCH-1: vercel.json too */}
          <Route path="/agent"            element={<Navigate to="/crm" replace />} />
          {/* HONEST-5 item 6: an unknown address is a real 404 with a way home, never a silent redirect. */}
          <Route path="*"                 element={<NotFound />} />
        </Routes>
        </React.Suspense>
        </Sentry.ErrorBoundary>
        <LaterBeacons />
      </BrowserRouter>
    </AuthProvider>
  );
}

// HARDEN-2: a marketing page's chunk is in hand before React draws over its
// prerendered HTML; anything else draws at once.
// SECURE-1 · CLICKJACKING. A signed-in screen is never drawn inside another
// site's frame, where a page could lay its own buttons over ours. The forms,
// giving and volunteer pages an org embeds stay embeddable; only the staff
// app and the sign-in screens refuse, and they say where to open Steward.
const STAFF_PATHS = /^\/(app|dashboard|dashboards|donors|integrations|admin|login|signup|welcome|setup|today|invite|portal-editor|lost-and-found|forgot-password|reset-password|oauth|start|imports)(\/|$)/;
const framedByAnotherSite = () => {
  if (window.top === window.self) return false;
  try { return window.top.location.origin !== window.location.origin; } catch { return true; }
};
const draw = () => ReactDOM.createRoot(document.getElementById("root")).render(
  STAFF_PATHS.test(window.location.pathname) && framedByAnotherSite()
    ? <p style={{ fontFamily: "system-ui, sans-serif", fontSize: 15, padding: 24, margin: 0, minHeight: "100vh", boxSizing: "border-box", background: "#F0EDE6", color: "#0F1A12" }}>
        Steward can't be shown inside another website. <a href={window.location.href} target="_top" rel="noopener" style={{ color: "#0D5C3A" }}>Open it in its own tab</a>.
      </p>
    : <React.StrictMode><Root /></React.StrictMode>
);
// LIST-3: /app is Home. It had no route of its own, so it went through "*"
// to "/" and then to /dashboard, mounting the shell twice, and Home's reads
// started late: on a phone the page jumped as it landed (CLS 0.31). With a
// session the address is /dashboard before anything draws.
if (/^\/app\/?$/.test(window.location.pathname) && localStorage.getItem("npe_token"))
  window.history.replaceState(window.history.state, "", "/dashboard" + window.location.search + window.location.hash);
const here = window.location.pathname.replace(/(.)\/+$/, "$1");
if (MARKETING_PATHS.includes(here)) loadMarketing().then(draw, draw);
else {
  // HARDEN-2: on the app with a session, its code and its boot reads start
  // now, side by side, instead of one after the other (lib/bootReads.js).
  // PERF-4: the page-ready mark (lib/pageReady.js), time only, to /ops;
  // SPEED-3: the giving page editor, opened on its own address, too.
  if ((APP_PATHS.test(here) || here === "/portal-editor") && localStorage.getItem("npe_token"))
    installPageReady(m => fetch(`${API}/perf/page-ready`, { method: "POST", keepalive: true,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("npe_token")}` },
      body: JSON.stringify(m) }).catch(() => {}));
  // FIX-68: the page editor asks for its page while its code downloads, not after.
  const pageId = here === "/portal-editor" && new URLSearchParams(window.location.search).get("page");
  if (pageId) { const at = `/giving-pages/${pageId}/page`; headStart([at, at + "/preview", "/portal-settings"]); import("./pages/PortalEditor").catch(() => {}); }
  // PAGES-1: a public volunteer or membership page carries the same mark, with no beacon.
  if (/^\/(volunteer-page|membership-page)\/[^/]+\/[^/]+$/.test(here)) installPageReady(null);
  if (APP_PATHS.test(here) && localStorage.getItem("npe_token")) {
    startBootReads(here === "/dashboard");
    startShellReads(here === "/dashboard");
    if (here === "/dashboard") startHomeReads();
    import("./App").catch(() => {});
    startPageReads(here, window.location.search);   // PERF-4: and its first reads, parked for it
  }
  draw();
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then(reg => console.log('[SW] registered', reg.scope))
      .catch(err => console.error('[SW] registration failed', err));
  });
}
 
