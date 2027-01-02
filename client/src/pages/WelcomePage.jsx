import { useState, useEffect, useMemo } from "react";
import { StewardLogo } from "../components/StewardLogo";   // LOGO-1
import { useNavigate } from "react-router-dom";
import { apiFetch } from "../api";
import { peopleCounts } from "../lib/people";
import { useAuth } from "../main";
import SpreadsheetImport from "../components/SpreadsheetImport";
import { GivingSourcesManager } from "../components/settings/GivingSourcesManager";   // SCREENS-1
// FIX-10 F — how many users a plan includes, from the one place that answers it.
import { USERS_SENTENCE, SEAT_REFUSED_SENTENCE } from "../../../shared/seats";
import { T } from "../components/shared";
import { errorMessage } from "../lib/domainError";
import { orgTodayPlus } from "../lib/orgToday";   // MOPUP-1: pre-filled dates are the org's day
import { countLabel } from "../../../shared/countWords.js";
import { demoInviteSentence, NOT_EMAILED } from "../../../shared/inviteWords.js";
import DateInput from "../components/inputs/LazyDateInput";   // POLISH-6: the one date box, loaded when first shown
import AmountInput from "../components/inputs/AmountInput";   // FIX-70 item 4: the one money box
import { useStaffLook } from "../theme/theme";   // APPEAR-1
import { amountsOk } from "../lib/amountInput";

// The onboarding flow is a KEYED sequence, not a fixed numeric ladder, so a
// Team org can slot in an extra "Invite your team" step while Core skips it
// (plan gating). The active flow is computed from `isTeam` in the component.
// A guided-tour step is intentionally NOT included — there is no tour component
// in this codebase (deleted in an earlier session; see PROGRESS.md's superseded
// "Guided tour" entry). If/when one is rebuilt it slots in before "launch".
// Honest per-step time estimates (BUILD-08 Phase D) — shown beside the label so
// nobody wonders how deep this rabbit hole goes.
const STEP_META = {
  // GTM-1b 3 — THE START PAGE. The first thing somebody sees after signing up
  // is not a form, it is a choice: bring your own file, or look around first.
  // Both are real doors. "Explore the demo" is not a lesser path — an ED who
  // has just put a card in and wants to see the thing working before she goes
  // and finds her spreadsheet is behaving sensibly, and the product should
  // agree with her.
  start:  { label: "Where would you like to start?", time: "" },
  basics: { label: "Org basics",               time: "~1 min" },
  invite: { label: "Invite your team",         time: "~1 min" }, // Team plan only
  import: { label: "Import your donors",       time: "~2 min" },
  // BUILD-92 B2 — right after the donor file, because the answer to "where do
  // gifts come in today?" is only interesting once there are donors for them
  // to land on. It never blocks: "I'll do this later" is always there.
  sources:{ label: "Where gifts come in",      time: "~1 min" },
  // THREAD-2b 2 — after the file and before the goal: a journey is about the
  // people who just arrived in the import, and asking before there is anybody
  // to look after is asking in the abstract.
  journey:{ label: "How do you look after a new donor?", time: "~2 min" },
  goal:   { label: "Set your first goal",      time: "~1 min" },
  metric: { label: "Your first impact metric", time: "~1 min" },
  launch: { label: "Launch",                   time: "~1 min" },
};

const FINISH_ITEMS = [
  "Standard chart of accounts (26 accounts)",
  "General Operating fund",
  "Workspace configured",
];
const FINISH_HINTS = ["Configuring accounts…", "Finalizing setup…", "Almost done…"];

function Spin() {
  return (
    <>
      <style>{`@keyframes ws{to{transform:rotate(360deg)}}@media (max-width:620px){.wp-start-doors{grid-template-columns:1fr!important}}`}</style>
      <span style={{
        display: "inline-block", width: 15, height: 15,
        border: "2px solid "+T.hair, borderTopColor: T.greenLine,
        borderRadius: "50%", animation: "ws 0.8s linear infinite", flexShrink: 0,
      }} />
    </>
  );
}

// The zones a US/Canada nonprofit actually sits in, plus whatever the
// browser reports (kept as its own option when it is not on this list — Intl
// is the authority on IANA names, never a hand-kept list, and the server
// validates against it too).
const TIMEZONE_CHOICES = [
  "America/New_York", "America/Chicago", "America/Denver", "America/Phoenix",
  "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu",
  "America/Halifax", "America/St_Johns", "America/Toronto", "America/Winnipeg",
  "America/Edmonton", "America/Vancouver", "America/Puerto_Rico",
];

function defaultOutcomeTemplate(orgName) {
  // Literal "${amount}" / "{n}" placeholders — NOT JS interpolation. The
  // impact-metrics backend parses these tokens itself (see
  // generateMilestoneDraft() / the Impact Summary PDF route in server.js).
  const name = orgName && orgName.trim() ? orgName.trim() : "our organization";
  return "Your ${amount} gift helps power " + name + "'s work in the community.";
}

function defaultPeriod() {
  return { periodStart: orgTodayPlus(0), periodEnd: orgTodayPlus(90) };
}

export default function WelcomePage() {
  useStaffLook();
  const { auth, refreshOrg } = useAuth();
  const navigate = useNavigate();

  const [stepKey, setStepKey] = useState("start");
  const [phase, setPhase] = useState("form"); // launch step only: "finishing" | "ready"
  const [error, setError] = useState("");

  // Plan gating: Team orgs get the "Invite your team" step; Core skips it. Tier
  // is probed on mount (the same `/portfolio/officers` source the app uses); a
  // fresh trial reads as Team (full-feature trial), so a Team evaluator sees it.
  const [isTeam, setIsTeam] = useState(false);
  const flow = useMemo(
    () => ["start", "basics", ...(isTeam ? ["invite"] : []), "import", "sources", "journey", "goal", "metric", "launch"],
    [isTeam]
  );
  const stepIdx = Math.max(0, flow.indexOf(stepKey));
  const go = (key) => { setError(""); setStepKey(key); };
  const goNext = () => { const i = flow.indexOf(stepKey); go(flow[Math.min(i + 1, flow.length - 1)]); };

  // Step: Invite your team (Team only)
  const [officerEmails, setOfficerEmails] = useState([""]);
  const [invSending, setInvSending] = useState(false);
  const [invited, setInvited] = useState(null);   // [{email, ok, error}] once sent
  const [seatMsg, setSeatMsg] = useState("");

  // Step 1 — org basics
  const [orgName, setOrgName] = useState(auth?.org?.name || "");
  const [mission, setMission] = useState(auth?.org?.mission || "");
  // BUILD-84 — the org's timezone, set HERE rather than left as Steward's
  // America/New_York default. Every date boundary in the product is computed
  // in it (BUILD-72 Part 4), and a step reminder set for 2:00 fires in it — so
  // it may not stay a guess. Prefilled from the browser, shown, and confirmed
  // by continuing; that stamp is what unlocks timed reminders for the org.
  const [timezone, setTimezone] = useState(() => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "America/New_York"; }
    catch { return "America/New_York"; }
  });
  const [savingBasics, setSavingBasics] = useState(false);

  // Step 2 — import
  const [showImportModal, setShowImportModal] = useState(false);
  // SCALE-2: how many people are on file, a server count (/donors/counts),
  // not the length of every donor downloaded.
  const [donorTotal, setDonorTotal] = useState(0);
  const [importSkipped, setImportSkipped] = useState(false);
  const [loadingDonors, setLoadingDonors] = useState(false);
  // FIX-32 · sample donors are not an import. The count comes from the same
  // route the in-app banner and the clear act on.
  const [sampleStatus, setSampleStatus] = useState(null);
  const [confirmClearSample, setConfirmClearSample] = useState(false);
  const [clearingSample, setClearingSample] = useState(false);
  const loadSampleStatus = () => apiFetch("/org/sample-data-status").then(setSampleStatus).catch(() => setSampleStatus(null));
  const sampleCount = (sampleStatus && sampleStatus.hasSampleData && sampleStatus.sampleDonorCount) || 0;
  const realDonorCount = Math.max(0, donorTotal - sampleCount);

  // ── THREAD-2b 2 · the journey step's state ─────────────────────────────
  const [jPresets, setJPresets] = useState([]);
  const [jLoading, setJLoading] = useState(true);
  const [jPicked, setJPicked] = useState(null);
  const [jPreview, setJPreview] = useState(null);
  const [jSaving, setJSaving] = useState(false);
  const [jErr, setJErr] = useState("");
  // FIX-10 Part C — said out loud when the pick opened a journey that already
  // existed, so nobody wonders why the wizard did not seem to do anything.
  const [jExisting, setJExisting] = useState("");
  useEffect(() => {
    let live = true;
    apiFetch("/journeys")
      .then(d => { if (live) { setJPresets(d.presets || []); setJLoading(false); } })
      .catch(() => { if (live) setJLoading(false); });
    return () => { live = false; };
  }, []);
  // Picking one CREATES it (turned off) so the preview can be a real preview
  // of a real row, and so "adjust it later" has something to adjust. Turning
  // it ON is the separate, deliberate act below.
  async function pickJourney(p) {
    setJErr(""); setJPicked(p); setJPreview(null); setJExisting("");
    try {
      // FIX-10 Part C — the server returns the journey this preset ALREADY made
      // if there is one, rather than a second copy of it. Walking onboarding
      // twice used to leave two identical journeys behind, because __id lives
      // in memory and a reload loses it.
      const made = p.__id ? { id: p.__id } : await apiFetch("/journeys", { method: "POST", body: JSON.stringify({ presetKey: p.key }) });
      p.__id = made.id;
      if (made.existing) setJExisting(made.sentence || "You already set this one up. Opening it.");
      setJPreview(await apiFetch(`/journeys/${made.id}/preview`));
    } catch (e) { setJErr(e?.message || "Could not set that one up."); }
  }
  async function turnJourneyOn() {
    if (!jPicked?.__id) return;
    setJSaving(true); setJErr("");
    try {
      await apiFetch(`/journeys/${jPicked.__id}`, { method: "PATCH", body: JSON.stringify({ enabled: true }) });
      try { localStorage.removeItem("npe_journey_skipped"); } catch { /* private window */ }
      goNext();
    } catch (e) { setJErr(e?.message || "Could not turn it on."); }
    setJSaving(false);
  }
  // Skipping is remembered so Home can show ONE calm card until it is done or
  // dismissed. localStorage because it is a per-viewer nudge, not a fact about
  // the organisation — and a nudge that survives a reinstall is a nag.
  function markJourneySkipped() {
    try { localStorage.setItem("npe_journey_skipped", "1"); } catch { /* private window */ }
  }

  // Step 3 — goal
  const [goalForm, setGoalForm] = useState({ label: "", goalAmount: "", goalType: "total_raised", ...defaultPeriod() });
  const [goalPrefilled, setGoalPrefilled] = useState(false);
  const [savingGoal, setSavingGoal] = useState(false);

  // Step 4 — impact metric(s)
  const [metric1, setMetric1] = useState({ name: "Everyday Impact", dollarThreshold: "100", outcomeTemplate: defaultOutcomeTemplate(auth?.org?.name) });
  const [showMetric2, setShowMetric2] = useState(false);
  const [metric2, setMetric2] = useState({ name: "", dollarThreshold: "", outcomeTemplate: "" });
  const [savingMetrics, setSavingMetrics] = useState(false);

  // Step 5 — finishing animation + ready screen
  const [setupItems, setSetupItems] = useState([]);
  const [loadingSample, setLoadingSample] = useState(false);

  // Mount-only guard: if someone lands on /welcome while already onboarded,
  // send them to their dashboard. Deliberately NOT watching `auth` reactively
  // (the original version did, via `[auth]`) — refreshOrg() inside
  // runFinish() below updates the auth context with onboarding_complete:1
  // partway through step 5, and a reactive effect fired on that update
  // immediately, hijacking the navigation before the "ready" screen (and
  // its conditional "Load sample data" button) ever rendered. Confirmed
  // live: this same latent bug existed in the original 3-step flow too, but
  // was invisible there because both of its step-2 buttons led to
  // /dashboard anyway — it only became a visible, real bug once "ready" had
  // a meaningful conditional choice on it.
  useEffect(() => {
    if (auth?.org?.onboarding_complete) navigate("/dashboard", { replace: true });
    // Load any donors that already exist (someone returning mid-flow, or an
    // import from another tab) so the import step shows the imported state
    // instead of re-asking for a list that's already in.
    peopleCounts().then(c => setDonorTotal(c?.total || 0)).catch(() => {});
    loadSampleStatus();
    // Plan tier → whether the Team "Invite your team" step is in the flow.
    apiFetch("/portfolio/officers").then(r => setIsTeam(r?.tier === "team")).catch(() => {});

  }, []);

  // A suggested goal, computed from whatever just got imported — donors who
  // read as lapsed (real win-back opportunity) take priority over a flat
  // "match what you've raised" suggestion, matching the existing product's
  // "lapsed_recovery" vs "total_raised" goal types.
  const [importHealth, setImportHealth] = useState(null);
  useEffect(() => {
    apiFetch("/org/import-health").then(setImportHealth).catch(() => setImportHealth(null));
  }, []);
  const suggestion = useMemo(() => {
    if (!donorTotal) return null;
    // BUILD-80 Part 9 — no goal is auto-set from an unbalanced import. "Win
    // back $604,337 in lapsed giving" was once computed from a file where
    // half the gifts were refused and one was a hundred times too large.
    // ── BUILD-83 Part 3.2 — NO GOAL UNTIL SHE SETS ONE. ────────────────────
    // This is the second code path that set a goal nobody chose (BUILD-80 shut
    // the first). It pre-filled the AMOUNT from the file — "Win back
    // $29,955,207 in lapsed giving · 0% · 89 days left" was Home's headline on
    // a fresh org, computed by summing the lifetime giving of everyone the
    // import had just labelled lapsed. A goal is a commitment a human makes.
    // The step still SUGGESTS a shape (what kind of goal, and why) and leaves
    // the number empty; nothing is created until she types one.
    void importHealth; void donorTotal;
    return null;
  }, [donorTotal, importHealth]);

  useEffect(() => {
    if (stepKey === "goal" && suggestion && !goalPrefilled) {
      setGoalForm(f => ({ ...f, label: suggestion.label, goalAmount: String(suggestion.amount), goalType: suggestion.goalType }));
      setGoalPrefilled(true);
    }
  }, [stepKey, suggestion, goalPrefilled]);

  // ── Step 1: org basics ──
  async function submitBasics() {
    if (!orgName.trim()) { setError("Organization name is required."); return; }
    setSavingBasics(true); setError("");
    try {
      await apiFetch(`/orgs/${auth.org.id}`, { method: "PATCH", body: JSON.stringify({ name: orgName.trim(), mission: mission.trim(), timezone }) });
      await refreshOrg();
      setMetric1(m => ({ ...m, outcomeTemplate: defaultOutcomeTemplate(orgName) }));
      goNext();
    } catch (e) { setError(errorMessage(e, "Could not save, please try again.")); }
    setSavingBasics(false);
  }

  // ── Step: Invite your team (Team only) ──
  // Reuses the SAME Settings › Team invite path (POST /auth/invite), so there's
  // one invite mechanism, not a fork. Officers are invited as "staff"; each gets
  // an org seat + a portfolio when they accept. Seat-limited (Team = up to 10);
  // fully skippable ("invite later from Settings › Team").
  async function sendInvites() {
    const emails = officerEmails.map(e => e.trim()).filter(Boolean);
    if (!emails.length) { goNext(); return; }
    setInvSending(true); setError(""); setSeatMsg("");
    const results = [];
    for (const email of emails) {
      try {
        const r = await apiFetch("/auth/invite", { method: "POST", body: JSON.stringify({ email, role: "staff" }) });
        results.push({ email, ok: true, emailSent: r.emailSent, emailReason: r.emailReason });
      } catch (e) {
        // FIX-10 F — never "Team includes up to 10 users". There is no such cap.
        if (e.error === "seat_limit") { setSeatMsg(SEAT_REFUSED_SENTENCE); results.push({ email, ok: false, error: "seat limit" }); }
        else results.push({ email, ok: false, error: errorMessage(e, "couldn't send") });
      }
    }
    setInvited(results);
    setInvSending(false);
  }

  // ── Step 2: import (or skip) ──
  // On a successful import we deliberately STAY on step 2 rather than
  // auto-advancing (which the flow used to do — meaning the success state
  // was never actually seen): the gold "safely home" moment renders and the
  // user clicks Continue themselves. One beat of celebration, then onward.
  async function afterImportDone() {
    setShowImportModal(false);
    setLoadingDonors(true);
    try {
      const c = await peopleCounts();
      setDonorTotal(c?.total || 0);
    } catch { setDonorTotal(0); }
    await loadSampleStatus();
    setLoadingDonors(false);
  }
  // A real file replaces the sample, and she says so first: the clear runs
  // only after the confirm, and the import opens only after the clear.
  async function clearSampleThenImport() {
    setClearingSample(true); setError("");
    try {
      await apiFetch("/org/clear-sample-data", { method: "POST" });
      const c = await peopleCounts();
      setDonorTotal(c?.total || 0);
      await loadSampleStatus();
      setConfirmClearSample(false);
      setShowImportModal(true);
    } catch (e) { setError(errorMessage(e, "The sample data could not be cleared. Please try again.")); }
    setClearingSample(false);
  }
  function skipImport() {
    setImportSkipped(true);
    goNext();
  }

  // ── Step 3: goal ──
  async function submitGoal() {
    if (!amountsOk(goalForm.goalAmount)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    if (!goalForm.label.trim() || !goalForm.goalAmount) { setError("Give your goal a label and a target amount."); return; }
    setSavingGoal(true); setError("");
    try {
      await apiFetch("/goals", { method: "POST", body: JSON.stringify(goalForm) });
      goNext();
    } catch (e) { setError(errorMessage(e, "Could not save, please try again.")); }
    setSavingGoal(false);
  }

  // ── Step 4: impact metric(s) ──
  async function submitMetrics() {
    if (!amountsOk(metric1.dollarThreshold, showMetric2 ? metric2.dollarThreshold : "")) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    if (!metric1.name.trim() || !metric1.dollarThreshold || !metric1.outcomeTemplate.trim()) {
      setError("Fill in your first impact metric to continue."); return;
    }
    setSavingMetrics(true); setError("");
    try {
      await apiFetch("/impact-metrics", { method: "POST", body: JSON.stringify(metric1) });
      if (showMetric2 && metric2.name.trim() && metric2.dollarThreshold && metric2.outcomeTemplate.trim()) {
        await apiFetch("/impact-metrics", { method: "POST", body: JSON.stringify(metric2) });
      }
      go("launch");
      runFinish();
    } catch (e) { setError(errorMessage(e, "Could not save, please try again.")); }
    setSavingMetrics(false);
  }

  // ── Step 5: finish (structural seed) then ready screen ──
  async function runFinish() {
    setPhase("finishing"); setSetupItems([]);
    const apiCall = apiFetch("/onboarding/complete", { method: "POST", body: JSON.stringify({}) }).then(refreshOrg);
    for (let i = 0; i < FINISH_ITEMS.length - 1; i++) {
      await new Promise(r => setTimeout(r, 420));
      setSetupItems(prev => [...prev, FINISH_ITEMS[i]]);
    }
    await apiCall;
    setSetupItems([...FINISH_ITEMS]);
    await new Promise(r => setTimeout(r, 350));
    setPhase("ready");
  }

  // FIX-32 · the demo door. The server finishes onboarding when it loads the
  // sample (an org that is not onboarded is bounced from /dashboard back to
  // /welcome), and the auth context has to hear about it BEFORE the navigate,
  // or RequireOnboarded reads the old flag and sends her straight back here.
  // A failure is said, never swallowed into a navigation that cannot land.
  async function handleLoadSample() {
    setLoadingSample(true); setError("");
    try {
      await apiFetch("/org/load-sample-data", { method: "POST" });
      await refreshOrg();
      navigate("/dashboard", { replace: true });
    } catch (e) {
      setError(errorMessage(e, "The sample data could not be loaded. Please try again."));
      setLoadingSample(false);
    }
  }

  // Steward brand system (BUILD-12 tokens) — cream / forest green / gold, no
  // gradients, no off-palette blue. `greenDk` keeps its name (points at the
  // brand green) to limit churn across the existing green accent/toggle refs.
  const ink = T.ink;
  const ink3 = T.ink3;
  const greenDk = T.greenText;   // green links, toggles, secondary accents
  const green = T.greenText;        // ✓ marks / positive
  const gold = T.gold500;

  const card = { background: T.white, borderRadius: 20, padding: "36px 36px 32px", boxShadow: T.shadowMd };
  const inp = { width: "100%", boxSizing: "border-box", border: `1px solid ${T.bg3}`, borderRadius: 10, padding: "11px 14px", fontSize: 14, color: ink, background: T.bg, outline: "none", fontFamily: "inherit" };
  const label = { fontSize: 12, fontWeight: 700, color: ink3, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 6 };
  // Primary CTA — solid gold with ink text on every step (matches the landing's
  // "Start free"). No gradient, ever.
  const primaryBtn = (disabled) => ({
    width: "100%", background: disabled ? T.bg3 : gold, border: "none", borderRadius: 12,
    padding: "14px 16px", color: disabled ? T.ink3 : ink, fontSize: 15, fontWeight: 700,
    cursor: disabled ? "not-allowed" : "pointer", fontFamily: "inherit", transition: "all 0.15s",
  });
  // Errors ride terracotta (the locked attention color) — never red/pink.
  const errBox = { background: T.wash, border: `1px solid ${T.terracotta}`, borderRadius: 8, padding: "10px 14px", fontSize: 13, color: T.terraText, marginBottom: 16 };

  return (
    <div style={{
      minHeight: "100vh", background: T.bg,
      display: "flex", alignItems: "center", justifyContent: "center",
      fontFamily: "var(--font-sans)", padding: "32px 16px",
    }}>
      <div style={{ width: "100%", maxWidth: 500 }}>

        <div style={{ textAlign: "center", marginBottom: 24 }}>
          <StewardLogo on="theme" height={30} />
        </div>

        {/* Progress: Step X of 5 */}
        {stepKey !== "start" && !(stepKey === "launch" && phase === "ready") && (
          <div style={{ textAlign: "center", marginBottom: 16 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: ink3, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 8 }}>
              Step {stepIdx + 1} of {flow.length} · {STEP_META[stepKey].label}
              <span style={{ color: T.brassText, marginLeft: 8, letterSpacing: "0.04em" }}>{STEP_META[stepKey].time}</span>
            </div>
            <div style={{ maxWidth: 220, margin: "0 auto", background: T.bg2, borderRadius: 99, height: 5, overflow: "hidden" }}>
              <div style={{ height: "100%", width: `${Math.round(((stepIdx + 1) / flow.length) * 100)}%`, background: greenDk, borderRadius: 99, transition: "width 0.35s ease" }} />
            </div>
          </div>
        )}

        {/* Step — Org basics */}
        {/* ── GTM-1b 3 · THE START PAGE ─────────────────────────────────
            Two doors, side by side and the same size, because they are both
            real answers. The demo door loads sample data into THIS org and
            goes straight to Home — it is a working product with rows in it,
            not a video. Onboarding is still there afterwards; nothing about
            this choice is final. */}
        {stepKey === "start" && (
          <div style={card}>
            <div style={{ textAlign: "center", marginBottom: 26 }}>
              <h1 style={{ fontFamily: "var(--font-serif)", fontSize: 30, fontWeight: 400, color: ink, margin: "0 0 10px", letterSpacing: "-0.01em" }}>
                Welcome to Steward.
              </h1>
              <p style={{ fontSize: 14.5, color: ink3, margin: 0, lineHeight: 1.6 }}>
                Steward is where every donor, every conversation and every promise is kept, so nobody who believed in you is forgotten. Two ways in. You can change your mind at any point, and neither one locks anything.
              </p>
            </div>

            <div className="wp-start-doors" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
              <button data-testid="start-import" onClick={() => go("basics")}
                style={{ textAlign: "left", background: T.white, border: `1.5px solid ${greenDk}`, borderRadius: 14,
                         padding: "20px 18px", cursor: "pointer", fontFamily: "inherit", display: "flex",
                         flexDirection: "column", gap: 8 }}>
                <span style={{ fontSize: 16, fontWeight: 700, color: ink }}>Import your file</span>
                <span style={{ fontSize: 13, color: ink3, lineHeight: 1.55 }}>
                  A spreadsheet from your current system, or anything with names and gifts in it.
                  Steward reads the columns and shows you what it found before it writes a thing.
                </span>
                <span style={{ fontSize: 13, fontWeight: 700, color: greenDk, marginTop: "auto" }}>Set up my organization →</span>
              </button>

              <button data-testid="start-demo" onClick={handleLoadSample} disabled={loadingSample}
                style={{ textAlign: "left", background: T.white, border: `1.5px solid ${T.bg3}`, borderRadius: 14,
                         padding: "20px 18px", cursor: loadingSample ? "not-allowed" : "pointer", opacity: loadingSample ? 0.7 : 1,
                         fontFamily: "inherit", display: "flex", flexDirection: "column", gap: 8 }}>
                <span style={{ fontSize: 16, fontWeight: 700, color: ink }}>Explore the demo</span>
                <span style={{ fontSize: 13, color: ink3, lineHeight: 1.55 }}>
                  Sample donors, gifts and conversations loaded into your own workspace, so every
                  screen has something real on it. Clear it whenever you like from Settings.
                </span>
                <span style={{ fontSize: 13, fontWeight: 700, color: greenDk, marginTop: "auto" }}>
                  {loadingSample ? "Loading…" : "Show me around →"}
                </span>
              </button>
            </div>

            {error && <div style={{ ...errBox, marginTop: 14 }}>{error}</div>}

            <div style={{ textAlign: "center", marginTop: 18, fontSize: 12.5, color: ink3 }}>
              Your plan's first charge is thirty days after you signed, and cancelling takes two clicks.
            </div>
          </div>
        )}

        {stepKey === "basics" && (
          <div style={card}>
            <h1 style={{ fontFamily: "var(--font-serif)", fontSize: 26, fontWeight: 400, color: ink, margin: "0 0 6px", letterSpacing: "-0.01em" }}>
              Tell us about your organization
            </h1>
            <p style={{ fontSize: 14, color: ink3, margin: "0 0 24px" }}>Just the basics. It takes a minute.</p>

            <div style={{ marginBottom: 16 }}>
              <div style={label}>Organization name</div>
              <input value={orgName} onChange={e => setOrgName(e.target.value)} style={inp} placeholder="e.g. Creo Arts"/>
            </div>
            <div style={{ marginBottom: 20 }}>
              <div style={label}>Mission or tagline</div>
              <textarea value={mission} onChange={e => setMission(e.target.value)} rows={3} style={{ ...inp, resize: "vertical", lineHeight: 1.5 }}
                placeholder="e.g. Transformative arts education for underserved youth"/>
              <div style={{ fontSize: 11, color: ink3, marginTop: 5 }}>Used to personalize your AI-drafted communications and reports.</div>
            </div>
            <div style={{ marginBottom: 20 }}>
              <div style={label}>Time zone</div>
              <select value={timezone} onChange={e => setTimezone(e.target.value)} style={inp}>
                {TIMEZONE_CHOICES.map(tz => <option key={tz} value={tz}>{tz.replace(/_/g, " ")}</option>)}
                {!TIMEZONE_CHOICES.includes(timezone) && <option value={timezone}>{timezone.replace(/_/g, " ")}</option>}
              </select>
              <div style={{ fontSize: 11, color: ink3, marginTop: 5 }}>Every date in Steward, “this week”, “overdue”, a reminder set for 2:00, is read in this zone.</div>
            </div>

            {error && <div style={errBox}>{error}</div>}

            <button onClick={submitBasics} disabled={savingBasics || !orgName.trim()} style={primaryBtn(savingBasics || !orgName.trim())}>
              {savingBasics ? "Saving…" : "Continue →"}
            </button>
          </div>
        )}

        {/* Step — Invite your team (Team plan only) */}
        {stepKey === "invite" && (
          <div style={card}>
            <h1 style={{ fontFamily: "var(--font-serif)", fontSize: 26, fontWeight: 400, color: ink, margin: "0 0 6px", letterSpacing: "-0.01em" }}>
              Invite your team
            </h1>
            <p style={{ fontSize: 14, color: ink3, margin: "0 0 20px", lineHeight: 1.6 }}>
              Add the gift officers who'll each work their own portfolio. They get an invite by email, and when they accept they join {orgName.trim() || "your organization"} with their own portfolio. {USERS_SENTENCE} You can always do this later from Settings › Team.
            </p>

            {invited ? (
              <>
                <div style={{ marginBottom: 20 }}>
                  {invited.map((r, i) => (
                    <div key={i} style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 10, padding: "9px 0", borderBottom: i < invited.length - 1 ? `1px solid ${T.hair}` : "none" }}>
                      <span style={{ color: !r.ok ? T.terraText : r.emailSent ? green : ink3, fontWeight: 800, fontSize: 14 }}>{!r.ok ? "✕" : r.emailSent ? "✓" : "–"}</span>
                      <span style={{ fontSize: 14, color: ink, flex: "1 1 170px", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.email}</span>
                      <span style={{ fontSize: 12, color: r.ok ? ink3 : T.terraText }}>{!r.ok ? r.error : r.emailSent ? "invite sent" : r.emailReason === "demo_org" ? "not emailed" : NOT_EMAILED}</span>
                    </div>
                  ))}
                </div>
                {invited.some(r => r.emailReason === "demo_org") && <p role="status" style={{ fontSize: 13, color: ink3, margin: "0 0 16px", lineHeight: 1.6 }}>
                  {demoInviteSentence(invited.filter(r => r.emailReason === "demo_org").map(r => r.email))}</p>}
                {seatMsg && <div style={errBox}>{seatMsg}</div>}
                <button onClick={goNext} style={primaryBtn(false)}>Continue →</button>
              </>
            ) : (
              <>
                {officerEmails.map((em, i) => (
                  <div key={i} style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                    <input value={em} onChange={e => setOfficerEmails(list => list.map((v, j) => j === i ? e.target.value : v))}
                      style={{ ...inp, flex: 1 }} placeholder="officer@email.org" type="email" />
                    {officerEmails.length > 1 && (
                      <button onClick={() => setOfficerEmails(list => list.filter((_, j) => j !== i))}
                        style={{ background: "none", border: `1px solid ${T.bg3}`, borderRadius: 10, color: ink3, fontSize: 16, cursor: "pointer", padding: "0 12px", lineHeight: 1 }}>×</button>
                    )}
                  </div>
                ))}
                <button onClick={() => setOfficerEmails(list => [...list, ""])}
                  style={{ background: "none", border: "none", color: greenDk, fontSize: 13, fontWeight: 700, cursor: "pointer", padding: 0, marginBottom: 20 }}>
                  + Add another officer
                </button>

                {seatMsg && <div style={errBox}>{seatMsg}</div>}
                {error && <div style={errBox}>{error}</div>}

                <button onClick={sendInvites} disabled={invSending} style={primaryBtn(invSending)}>
                  {invSending ? "Sending invites…" : officerEmails.some(e => e.trim()) ? "Send invites →" : "Continue →"}
                </button>
                <div style={{ textAlign: "center", marginTop: 12 }}>
                  <button onClick={goNext} disabled={invSending}
                    style={{ background: "none", border: "none", color: ink3, fontSize: 13, fontWeight: 600, cursor: "pointer", textDecoration: "underline" }}>
                    I'll invite them later from Settings › Team
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* Step — Import donors */}
        {stepKey === "import" && (
          <div style={card}>
            <h1 style={{ fontFamily: "var(--font-serif)", fontSize: 26, fontWeight: 400, color: ink, margin: "0 0 6px", letterSpacing: "-0.01em" }}>
              Import your donors
            </h1>
            <p style={{ fontSize: 14, color: ink3, margin: "0 0 22px", lineHeight: 1.6 }}>
              Your donors are the people who already believe in you, so this is where Steward starts. Home, Drift
              and the dashboards only have something to say once they are here. Bring a spreadsheet from your current
              system, a bank or CRM export, or even a rough list. Steward maps the columns it recognizes (name,
              email, fund, payment method, gift date and amount) and asks you about the ones it does not.
            </p>

            {realDonorCount === 0 && sampleCount > 0 ? (
              /* FIX-32 · sample donors are not an import. The step stays open,
                 says what is loaded, and offers the real file, which replaces
                 the sample only after she confirms it. */
              <div data-testid="import-sample-loaded" style={{ background: T.bg, border: `1px solid ${T.bg3}`, borderRadius: 12, padding: "16px 18px", marginBottom: 16 }}>
                <div style={{ fontSize: 14, color: ink, fontWeight: 700, marginBottom: 4 }}>
                  Sample data is loaded: {countLabel(sampleCount, "sample donor")}.
                </div>
                <div style={{ fontSize: 13, color: ink3, lineHeight: 1.55, marginBottom: 12 }}>
                  They are there to show you around, and none of them is yours. Your own file is still to come.
                </div>
                {!confirmClearSample ? (
                  <button data-testid="import-real-file" onClick={() => setConfirmClearSample(true)} style={primaryBtn(false)}>
                    Import your real file →
                  </button>
                ) : (
                  <div data-testid="confirm-clear-sample">
                    <div style={{ fontSize: 13, color: ink, lineHeight: 1.55, marginBottom: 10 }}>
                      Importing your file clears the {sampleCount.toLocaleString()} sample donors and everything attached to them first. Your file is not touched.
                    </div>
                    <button data-testid="confirm-clear-sample-yes" onClick={clearSampleThenImport} disabled={clearingSample} style={primaryBtn(clearingSample)}>
                      {clearingSample ? "Clearing the sample…" : "Clear the sample and import"}
                    </button>
                    <div style={{ textAlign: "center", marginTop: 10 }}>
                      <button onClick={() => setConfirmClearSample(false)} disabled={clearingSample}
                        style={{ background: "none", border: "none", color: ink3, fontSize: 13, fontWeight: 600, cursor: "pointer", textDecoration: "underline" }}>
                        Keep the sample for now
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : realDonorCount > 0 ? (
              /* The import celebration — the product's one-gold-moment
                 pattern (see .gold-moment in shared.jsx GlobalStyles):
                 soft rise, one sheen on the accent bar, nothing louder. */
              <div className="gold-moment" style={{ position: "relative", background: T.gold100, border: `1px solid ${T.gold500}`, borderRadius: 12, padding: "18px 18px 18px 22px", marginBottom: 20, textAlign: "center", overflow: "hidden" }}>
                {/* WelcomePage renders outside the app shell (no GlobalStyles), so the gold-moment animation is declared locally */}
                <style>{`@keyframes goldRise{from{opacity:0;transform:translateY(8px) scale(0.985)}to{opacity:1;transform:translateY(0) scale(1)}}@keyframes goldSheen{0%{background-position:-200% 0}100%{background-position:200% 0}}.gold-moment{animation:goldRise 0.5s cubic-bezier(0.2,0.8,0.3,1) both}.gold-moment .gold-moment-bar{background:linear-gradient(100deg,${T.gold500} 40%,${T.gold300} 50%,${T.gold500} 60%);background-size:200% 100%;animation:goldSheen 1.8s ease-out 0.4s 1}@media (prefers-reduced-motion: reduce){.gold-moment,.gold-moment .gold-moment-bar{animation:none}}`}</style>
                <div className="gold-moment-bar" style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 4, background: T.gold500 }} />
                <div style={{ fontFamily: "var(--font-serif)", fontSize: 18, color: ink, marginBottom: 3 }}>
                  {countLabel(realDonorCount, "donor")}, safely home.
                </div>
                <div style={{ fontSize: 12.5, color: ink3 }}>That was the hard part. You can import more anytime from Donors → Import.</div>
              </div>
            ) : (
              <button onClick={() => setShowImportModal(true)} style={{ ...primaryBtn(false), marginBottom: 12 }}>
                Import a CSV or Excel file →
              </button>
            )}

            {error && <div style={{ ...errBox, marginBottom: 12 }}>{error}</div>}

            {realDonorCount > 0 ? (
              <button onClick={goNext} style={primaryBtn(false)}>Continue →</button>
            ) : (
              <div style={{ textAlign: "center" }}>
                <button onClick={skipImport} disabled={loadingDonors} style={{ background: "none", border: "none", color: ink3, fontSize: 13, fontWeight: 600, cursor: "pointer", textDecoration: "underline" }}>
                  {loadingDonors ? "One moment…" : "I don't have a list ready yet, I'll do this later"}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Step — Where gifts come in (BUILD-92 B2). The SAME component as
            Settings › Where giving comes in: one page, two places, so what she
            is shown in the onboarding hour is exactly what she finds later. */}
        {stepKey === "sources" && (
          <div style={{ ...card, maxWidth: 860 }}>
            <h1 style={{ fontFamily: "var(--font-serif)", fontSize: 26, fontWeight: 400, color: ink, margin: "0 0 6px", letterSpacing: "-0.01em" }}>
              Where do gifts come in today?
            </h1>
            <p style={{ fontSize: 14, color: ink3, margin: "0 0 18px", lineHeight: 1.6 }}>
              Keep every one of them. Steward reads the gifts onto your donor records and never holds or moves
              a dollar. Nothing here has to be done today.
            </p>
            <GivingSourcesManager compact isAdmin isReadOnly={false}/>
            <div style={{ marginTop: 22 }}>
              <button onClick={goNext} style={primaryBtn(false)}>Continue →</button>
              <div style={{ textAlign: "center", marginTop: 12 }}>
                <button data-testid="ob-sources-later" onClick={goNext}
                  style={{ background: "none", border: "none", color: ink3, fontSize: 13, fontWeight: 600, cursor: "pointer", textDecoration: "underline" }}>
                  I&apos;ll do this later
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Step — Set first goal */}
        {/* ── THREAD-2b 2 · HOW DO YOU LOOK AFTER A NEW DONOR? ────────
            Pick one, see it on one of YOUR donors with real dates, done.
            Under three minutes because there is one decision in it, and
            skippable because an org that does not know its answer yet should
            not be blocked from using the product while it works that out.
            Skipping leaves one calm Home card, not a nag. */}
        {stepKey === "journey" && (
          <div style={card}>
            <div style={{ marginBottom: 18 }}>
              <h1 style={{ fontFamily: "var(--font-serif)", fontSize: 27, fontWeight: 400, color: ink, margin: "0 0 8px", letterSpacing: "-0.01em" }}>
                How do you look after a new donor?
              </h1>
              <p style={{ fontSize: 14, color: ink3, margin: 0, lineHeight: 1.6 }}>
                Pick the closest one. You can change every step of it afterwards, and
                <strong style={{ color: ink }}> nothing is ever sent without you</strong> each step
                becomes a reminder on your Thread on the day it is due.
              </p>
            </div>

            {jLoading && <div style={{ fontSize: 13, color: ink3 }}>Loading…</div>}
            {!jLoading && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 16 }}>
                {(jPresets || []).map(p => (
                  <button key={p.key} onClick={() => pickJourney(p)} data-testid={"wp-journey-" + p.key}
                    style={{ textAlign: "left", background: T.white, cursor: "pointer", fontFamily: "inherit",
                             border: `1.5px solid ${jPicked?.key === p.key ? greenDk : T.bg3}`,
                             boxShadow: jPicked?.key === p.key ? `inset 0 0 0 1px ${greenDk}` : "none",
                             borderRadius: 12, padding: "13px 15px", display: "flex", gap: 12,
                             justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}>
                    <span style={{ minWidth: 0 }}>
                      <span style={{ display: "block", fontSize: 14.5, fontWeight: 700, color: ink }}>{p.name}</span>
                      <span style={{ display: "block", fontSize: 12.5, color: ink3, marginTop: 2 }}>{p.blurb}</span>
                    </span>
                    <span style={{ fontSize: 12, fontWeight: 700, color: greenDk, whiteSpace: "nowrap" }}>{p.touches}</span>
                  </button>
                ))}
              </div>
            )}

            {/* SEEN ON ONE OF THEIR OWN DONORS, with real dates. */}
            {jPreview && (
              <div style={{ background: T.inkFill, borderRadius: 12, padding: "15px 16px", marginBottom: 16 }}>
                <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", color: T.sage400, marginBottom: 9 }}>
                  On one of your donors
                </div>
                {jPreview.donor ? (
                  <>
                    <div style={{ fontSize: 13.5, fontWeight: 700, color: T.inkInverse }}>
                      {jPreview.donor.name} · {jPreview.donor.basis}
                    </div>
                    <div style={{ display: "flex", gap: 5, marginTop: 10, flexWrap: "wrap" }}>
                      {(jPreview.steps || []).map((st, i) => (
                        <span key={i} title={`${st.label} · ${st.dueDate}`}
                          style={{ width: 22, height: 4, borderRadius: 99, background: i === 0 ? T.gold500 : T.green650 }} />
                      ))}
                    </div>
                    <div style={{ fontSize: 12, color: T.sage400, marginTop: 9, lineHeight: 1.5 }}>
                      Next: {(jPreview.steps || [])[0]?.label || "Not set"}
                      {(jPreview.steps || [])[0]?.dueDate ? `, ${new Date((jPreview.steps || [])[0].dueDate + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" })}` : ""}.
                    </div>
                  </>
                ) : (
                  <div style={{ fontSize: 12.5, color: T.sage400, lineHeight: 1.55 }}>
                    You have not imported anyone yet, so there is nobody to show it on. The journey is
                    still set up and waiting, it starts the first time somebody gives.
                  </div>
                )}
              </div>
            )}

            {jExisting && !jErr && (
              <div style={{ fontSize: 12.5, color: ink3, lineHeight: 1.55, marginBottom: 12 }}>{jExisting}</div>
            )}
            {jErr && <div style={errBox}>{jErr}</div>}

            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <button onClick={turnJourneyOn} disabled={!jPicked || jSaving} style={primaryBtn(!jPicked || jSaving)}>
                {jSaving ? "Setting it up…" : "Use this one →"}
              </button>
              <button onClick={() => { markJourneySkipped(); goNext(); }} data-testid="wp-journey-skip"
                style={{ background: "none", border: "none", color: ink3, fontSize: 13, cursor: "pointer", fontFamily: "inherit", marginLeft: "auto" }}>
                I'll do this later
              </button>
            </div>
            <p style={{ fontSize: 12, color: ink3, marginTop: 12, lineHeight: 1.55 }}>
              You can build your own, and change any of these, at Settings → Journeys.
            </p>
          </div>
        )}

        {stepKey === "goal" && (
          <div style={card}>
            <h1 style={{ fontFamily: "var(--font-serif)", fontSize: 26, fontWeight: 400, color: ink, margin: "0 0 6px", letterSpacing: "-0.01em" }}>
              Set your first goal
            </h1>
            <p style={{ fontSize: 14, color: ink3, margin: "0 0 22px", lineHeight: 1.6 }}>
              {suggestion
                ? "Based on the donors you just imported, here's a real starting point, edit anything you'd like."
                : "One goal to start tracking against. You can add more anytime from your home screen."}
            </p>

            <div style={{ marginBottom: 14 }}>
              <div style={label}>Label</div>
              <input value={goalForm.label} onChange={e => setGoalForm(f => ({ ...f, label: e.target.value }))} style={inp} placeholder="e.g. Raise $25,000 this quarter"/>
            </div>
            <div style={{ marginBottom: 14 }}>
              <div style={label}>Target amount ($)</div>
              <AmountInput value={goalForm.goalAmount} onChange={e => setGoalForm(f => ({ ...f, goalAmount: e.target.value }))} style={inp} placeholder="25000"/>
            </div>
            <div style={{ marginBottom: 14 }}>
              <div style={label}>Goal type</div>
              <div style={{ display: "flex", gap: 8 }}>
                {[["total_raised", "Total raised"], ["lapsed_recovery", "Lapsed recovery"]].map(([v, l]) => (
                  <button key={v} onClick={() => setGoalForm(f => ({ ...f, goalType: v }))}
                    style={{ flex: 1, background: goalForm.goalType === v ? T.bg2 : T.bg, border: `1px solid ${goalForm.goalType === v ? greenDk : T.bg3}`, borderRadius: 8, padding: "9px", color: goalForm.goalType === v ? T.ink : ink3, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
                    {l}
                  </button>
                ))}
              </div>
            </div>
            <div style={{ display: "flex", gap: 10, marginBottom: 20 }}>
              <div style={{ flex: 1 }}>
                <div style={label}>Period start</div>
                <DateInput value={goalForm.periodStart} onChange={e => setGoalForm(f => ({ ...f, periodStart: e.target.value }))} style={inp}/>
              </div>
              <div style={{ flex: 1 }}>
                <div style={label}>Period end</div>
                <DateInput value={goalForm.periodEnd} onChange={e => setGoalForm(f => ({ ...f, periodEnd: e.target.value }))} style={inp}/>
              </div>
            </div>

            {error && <div style={errBox}>{error}</div>}

            <button onClick={submitGoal} disabled={savingGoal || !goalForm.label.trim() || !goalForm.goalAmount} style={primaryBtn(savingGoal || !goalForm.label.trim() || !goalForm.goalAmount)}>
              {savingGoal ? "Saving…" : "Continue →"}
            </button>
          </div>
        )}

        {/* Step — First impact metric */}
        {stepKey === "metric" && (
          <div style={card}>
            <h1 style={{ fontFamily: "var(--font-serif)", fontSize: 26, fontWeight: 400, color: ink, margin: "0 0 6px", letterSpacing: "-0.01em" }}>
              Define your first impact metric
            </h1>
            <p style={{ fontSize: 14, color: ink3, margin: "0 0 20px", lineHeight: 1.6 }}>
              This is what turns a donor's gift into a concrete outcome in milestone thank-yous. We've started you
              off with a template, edit it to fit your program.
            </p>

            <div style={{ marginBottom: 14 }}>
              <div style={label}>Metric name</div>
              <input value={metric1.name} onChange={e => setMetric1(m => ({ ...m, name: e.target.value }))} style={inp}/>
            </div>
            <div style={{ marginBottom: 14 }}>
              <div style={label}>Cumulative giving threshold ($)</div>
              <AmountInput value={metric1.dollarThreshold} onChange={e => setMetric1(m => ({ ...m, dollarThreshold: e.target.value }))} style={inp}/>
            </div>
            <div style={{ marginBottom: 8 }}>
              <div style={label}>Outcome template</div>
              <textarea value={metric1.outcomeTemplate} onChange={e => setMetric1(m => ({ ...m, outcomeTemplate: e.target.value }))} rows={3} style={{ ...inp, resize: "vertical", lineHeight: 1.5 }}/>
              <div style={{ fontSize: 11, color: ink3, marginTop: 5 }}>
                Use <code>{"${amount}"}</code> for the donor's cumulative giving and <code>{"{n}"}</code> for how many times this threshold has been covered.
              </div>
            </div>

            {!showMetric2 ? (
              <button onClick={() => { setShowMetric2(true); setMetric2({ name: "", dollarThreshold: "", outcomeTemplate: "" }); }}
                style={{ background: "none", border: "none", color: greenDk, fontSize: 13, fontWeight: 700, cursor: "pointer", padding: 0, marginBottom: 20 }}>
                + Add another metric (optional)
              </button>
            ) : (
              <div style={{ background: T.bg, border: `1px solid ${T.bg3}`, borderRadius: 12, padding: 16, marginBottom: 20 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: ink, textTransform: "uppercase", letterSpacing: "0.06em" }}>Second metric (optional)</div>
                  <button onClick={() => setShowMetric2(false)} style={{ background: "none", border: "none", color: ink3, fontSize: 16, cursor: "pointer", lineHeight: 1 }}>×</button>
                </div>
                <input value={metric2.name} onChange={e => setMetric2(m => ({ ...m, name: e.target.value }))} placeholder="e.g. Full-Year Scholarship" style={{ ...inp, marginBottom: 8 }}/>
                <AmountInput value={metric2.dollarThreshold} onChange={e => setMetric2(m => ({ ...m, dollarThreshold: e.target.value }))} placeholder="e.g. 2500" style={{ ...inp, marginBottom: 8 }}/>
                <textarea value={metric2.outcomeTemplate} onChange={e => setMetric2(m => ({ ...m, outcomeTemplate: e.target.value }))} rows={2} placeholder="e.g. Your ${amount} has covered {n} full-year scholarships" style={{ ...inp, resize: "vertical", lineHeight: 1.5 }}/>
              </div>
            )}

            {error && <div style={errBox}>{error}</div>}

            <button onClick={submitMetrics} disabled={savingMetrics || !metric1.name.trim() || !metric1.dollarThreshold || !metric1.outcomeTemplate.trim()}
              style={primaryBtn(savingMetrics || !metric1.name.trim() || !metric1.dollarThreshold || !metric1.outcomeTemplate.trim())}>
              {savingMetrics ? "Saving…" : "Continue →"}
            </button>
          </div>
        )}

        {/* Step — Finishing animation, then ready */}
        {stepKey === "launch" && phase === "finishing" && (
          <div style={card}>
            <h1 style={{ fontFamily: "var(--font-serif)", fontSize: 24, fontWeight: 400, color: ink, margin: "0 0 6px", letterSpacing: "-0.01em", textAlign: "center" }}>
              Finishing setup…
            </h1>
            <p style={{ fontSize: 13, color: ink3, margin: "0 0 28px", textAlign: "center" }}>Just a moment.</p>
            <div style={{ display: "flex", flexDirection: "column", gap: 0 }}>
              {setupItems.map((item, i) => (
                <div key={i} style={{ display: "flex", gap: 12, alignItems: "center", padding: "11px 0", borderBottom: i < setupItems.length - 1 ? "1px solid "+T.hair : "none" }}>
                  <span style={{ color: green, fontWeight: 800, fontSize: 14, flexShrink: 0 }}>✓</span>
                  <span style={{ fontSize: 14, color: ink }}>{item}</span>
                </div>
              ))}
              {setupItems.length < FINISH_ITEMS.length && (
                <div style={{ display: "flex", gap: 12, alignItems: "center", padding: "11px 0" }}>
                  <Spin/>
                  <span style={{ fontSize: 14, color: ink3 }}>{FINISH_HINTS[setupItems.length] || "Working…"}</span>
                </div>
              )}
            </div>
          </div>
        )}

        {stepKey === "launch" && phase === "ready" && (
          <div style={card}>
            <div style={{ textAlign: "center", marginBottom: 30 }}>
              <div style={{ width: 56, height: 56, background: T.wash, border: `2px solid ${green}`, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 18px", fontSize: 22, color: green }}>✓</div>
              <h1 style={{ fontFamily: "var(--font-serif)", fontSize: 30, fontWeight: 400, color: ink, margin: "0 0 8px", letterSpacing: "-0.01em" }}>You're ready.</h1>
              <p style={{ fontSize: 14, fontStyle: "italic", color: T.brassText, margin: 0 }}>Every great organization starts here.</p>
              <div style={{ fontSize: 13, color: ink3, marginTop: 14, lineHeight: 1.7 }}>
                {realDonorCount > 0
                  ? <>{countLabel(realDonorCount, "donor")} imported · 1 goal set · {showMetric2 ? "2 impact metrics" : "1 impact metric"} configured</>
                  : <>1 goal set · {showMetric2 ? "2 impact metrics" : "1 impact metric"} configured</>}
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {importSkipped && donorTotal === 0 && (
                <button onClick={handleLoadSample} disabled={loadingSample} style={{ width: "100%", background: "transparent", border: `1.5px solid ${greenDk}`, borderRadius: 12, padding: "13px 16px", color: greenDk, fontSize: 14, fontWeight: 700, cursor: loadingSample ? "not-allowed" : "pointer", opacity: loadingSample ? 0.7 : 1, fontFamily: "inherit" }}>
                  {loadingSample ? "Loading sample data…" : "Load sample data & explore →"}
                </button>
              )}
              <button onClick={() => navigate("/dashboard", { replace: true })} style={primaryBtn(false)}>
                Go to my home screen →
              </button>
            </div>
          </div>
        )}

      </div>

      {/* HARDEN-1: onboarding opens the one reader, "Import a spreadsheet",
          which writes every gift through recordGift (real gifts-table rows). */}
      {showImportModal && <SpreadsheetImport onClose={() => setShowImportModal(false)} onImported={afterImportDone}/>}
    </div>
  );
}
