import { useState, useEffect, useMemo, lazy, Suspense } from "react";
// GIVE-2 §5 — the one place the gross-up arithmetic lives, shared with the
// server (`routes/give.js` reads the same module for the charge).
import * as RATES from "../../../shared/processingRates.js";
import { emailStepSentence, receiptPromised, thanksFallbackSentence } from "../../../shared/giftStartWords.js";   // MONEY-3 item 4
import { useParams } from "react-router-dom";
import { useFeeBox } from "../lib/feeBox";   // HOTFIX-FEE
import { API } from "../lib/apiBase";   // SPLIT-6
import { T, fmtMoney } from "./publicTheme";
import { fmtFull } from "../lib/money";
import { resolvePairing, cardChrome, THEME_DEFAULTS } from "../lib/portalTheme";
import { errorMessage } from "../lib/domainError";
// BUILD-95 §5B — the ONE widget renderer, shared with the portal.
import { PageRenderer } from "../components/PortalWidgets";
// BUILD-102 (Steward Give) Part 2 — the three-step form, rendered ONLY for a
// giving page whose form somebody configured. An unconfigured page renders
// byte-for-byte what it always did (the BUILD-95 §5B rule), which is what makes
// this safe to ship to every org that already has giving pages.
import GiveSteps from "./GiveSteps";
import { thankYouText } from "../../../shared/formConfig.js";
// BUILD-102 Part 6 — which side of an A/B this visitor is on, decided before the
// page's own fetch so the server can serve the right variant in one round trip.
import { assignVariant, currentVariant } from "../lib/abVariant";
import { takePrefetched } from "../lib/givePrefetch";
import { maybeSignedIn } from "../lib/portalHint";
import { displayDate } from "../../../shared/displayDate";
// PARITY-2 Part 1: the share row and the membership page live in their own files
// so the membership page can use the row too.
import ShareRow from "./ShareRow";
import Picture from "../components/Picture";
import InlineText, { INLINE_CSS } from "../components/InlineText";
import PortalBanner, { PORTAL_HEADER_RATIO } from "../components/PortalBanner";
// GIVE-3 — the page's layout, trust panel, other ways to give and impact lines,
// said once and read by this page AND the editor's preview of it.
import { resolvePageTheme } from "../../../shared/pageTheme.js";
import { PageNotOpen } from "./OrgBrandHeader";   // FLOWS-13 item 2: "Not open yet" still says whose page it is
import { GiftConfirmation } from "./GiftConfirmation";
import JoinedWelcome from "./JoinedWelcome";   // MEMBERS-3 item 3: the membership, the card and Your page   // HONEST-9 item 1: the amount, the org and a reference
// DONOR-1: Evening, Morning, Editorial and Bold, fetched only by a page that wears one, so a Classic page loads not a byte more.
const MembershipsPage = lazy(() => import("./MembershipsPage"));   // FIX-68: only the memberships link downloads it
const LookPage = lazy(() => import("./looks/LookPage")), P2PLook = lazy(() => import("./looks/P2PLook"));   // DONOR-2: a fundraiser's page in its campaign's look
import { ProgressBar, ExampleNote } from "./giveParts";   // HONEST-3: the bar moved out; the demo's example line
import { layoutFor, storyParagraphs, impactFor as designImpact, trustLines, waysLines, READ_MORE_AFTER } from "../../../shared/givingPageDesign.js";
import AmountInput, { amountsOk, typedCents } from "../components/inputs/AmountInput";   // FIX-70 item 4: the one money box

// BUILD-60 — THE GIVING PAGE IS THE ORG'S PAGE.
// Every control, color, logo, type pairing, banner and name on this page comes
// from the org's own portal theme (org.theme, from the server's giveThemePayload
// — the SAME theme the donor portal already reads). Steward's mark, wordmark and
// brand emerald never appear: the org's logo (or a monogram in its
// own primary color) stands in for the old serif "S", and "Powered by Steward"
// is OFF unless the org opts in (theme.poweredBy). This is the one page where
// trust converts directly into money, so the white-label promise is absolute.

// Fallback ladders mirror the server (GIVE_ONETIME_DEFAULT / GIVE_MONTHLY_DEFAULT).
const ONETIME_FALLBACK = [25, 50, 100, 250, 500];
const MONTHLY_FALLBACK = [10, 25, 50, 100, 250];

// BUILD-61 Part 4 — the portal-session API base (first-party via the vercel.json
// /portal-api proxy in prod; direct in dev). ONLY used to read a SIGNED-IN
// donor's own existing arrangement — the anonymous give page never touches it,
// so it can never reveal that an email is a donor.
const PORTAL_BASE = import.meta.env.VITE_PORTAL_API
  || (import.meta.env.PROD ? "/portal-api" : (import.meta.env.VITE_API_URL || "http://localhost:3001") + "/portal");

// The pre-selected tier of the active ladder. The spec's "middle tier — $50
// one-time, $25 monthly" lands on the SECOND tier of the default 5-item
// ladders (index 1), so that is the low-friction default we honor, re-selected
// whenever the frequency (and therefore the ladder) changes. See BUILD-60 notes.
function defaultTierIndex(ladder) {
  return ladder.length > 1 ? 1 : 0;
}

// `en-US`, NAMED — EVENTS-2's rule. `toLocaleString(undefined, …)` flips the
// separator in half of Europe, and `$25.000` beside a dollar sign reads as
// twenty-five dollars on the one page where that matters most.
function fmtAmt(n) {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  const whole = v % 1 === 0;
  return new Intl.NumberFormat("en-US", {
    style: "currency", currency: "USD",
    minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2,
  }).format(v);
}

// ── GIVE-2 §5 — THE DISPLAY MATH IS THE ORG'S RATE NOW ────────────────────
// This was a hand-copied mirror of two constants in server.js, which is how it
// came to be wrong for every org not on Stripe's published card rate: an org on
// the nonprofit rate pays 2.2% and this page asked the donor to cover 2.9%.
//
// The arithmetic now comes from `shared/processingRates.js`, the same module the
// server grosses up with, and the RATE comes off the public payload
// (`org.feeRate`). Still display only: the server re-derives the charge from the
// base amount and the boolean, and never trusts a total a client computed.
// A payload without a rate falls back to the published default, which is what
// this function always used.
function grossUpWith(feeRate) {
  const rate = feeRate && Number.isFinite(Number(feeRate.pct)) ? feeRate : RATES.DEFAULT_RATES.card;
  return baseCents => RATES.grossUpCents(baseCents, rate);
}

// Resolve the org's theme into concrete colors/fonts. Called with org?.theme,
// which is null on the loading/error screens (before the org loads) — every
// value then falls back to the DESIGNED NEUTRAL default (THEME_DEFAULTS), never
// a Steward brand color.
function resolveTheme(theme) {
  const t = theme || {};
  const primary = t.primary || THEME_DEFAULTS.primary;
  const primaryFg = t.primaryFg || THEME_DEFAULTS.primaryFg;
  const pairing = resolvePairing(t.typePairing);
  return {
    primary,
    primaryFg,
    button: t.buttonColor || primary, // interactive controls (selected tiers, submit, CTAs)
    buttonFg: t.buttonFg || primaryFg,
    accent: t.accent || THEME_DEFAULTS.accent,
    accentFg: t.accentFg || THEME_DEFAULTS.accentFg,
    serif: pairing.serif,
    sans: pairing.sans,
    pageBg: t.backgroundTint || T.bg,
    cardStyle: t.cardStyle || "rounded",
    displayName: t.displayName || null,
    logo: t.logo || null,
    headerImage: t.headerImage || null,
    headerFocal: t.headerFocal || { x: 0.5, y: 0.5 },
    headerCrop: t.headerCrop || null,   // POLISH-3: the zoom she set in Design (BUILD-61's crop rect)
    footerText: t.footerText || null,
    poweredBy: t.poweredBy === true,
    // HONEST-2 item 5: a ladder saved out of order before the fix still shows ascending.
    onetimeAmounts: Array.isArray(t.onetimeAmounts) && t.onetimeAmounts.length ? [...t.onetimeAmounts].sort((a, b) => a - b) : ONETIME_FALLBACK,
    monthlyAmounts: Array.isArray(t.monthlyAmounts) && t.monthlyAmounts.length ? [...t.monthlyAmounts].sort((a, b) => a - b) : MONTHLY_FALLBACK,
  };
}

function withPageTheme(th, pageTheme) {
  if (!pageTheme) return th;
  const r = resolvePageTheme({ primary: th.primary, button: th.button }, pageTheme);
  const pairing = r.fonts ? resolvePairing(r.fonts) : null;
  return { ...th, button: r.accent, buttonFg: r.accentFg, pageTheme: r,
    ...(pairing ? { serif: pairing.serif, sans: pairing.sans } : {}),
    ...(r.sections === "dark" ? { pageBg: "#0F1A12" } : {}) };
}

const baseInp = {
  width: "100%", boxSizing: "border-box",
  background: T.bg, border: "1px solid " + T.bg3,
  borderRadius: 10, padding: "11px 14px",
  color: T.ink, fontSize: 14, outline: "none", fontFamily: "inherit",
};

// A "Start your own fundraiser" modal, shown only on a parent Giving Page
// (never the org-wide page, never an existing personal fundraiser page —
// peer_fundraisers always belong to exactly one giving_pages row). Zero
// account setup by design: on success the supporter is redirected straight
// to their new live page, and a "manage your fundraiser" link is emailed
// as the entire auth model for editing it later (see ManageFundraiser.jsx).
// PARITY-2 Part 2: `initialTeamId` is "Join a team": the modal opens with
// that team already picked (from a team's own page, or a row on the Teams
// board), and `joining` with no team picks the first one. A page that asks for
// approval answers `pending`, and the modal says so instead of sending the
// supporter to a page that is not public yet.
function StartFundraiserModal({ orgSlug, pageSlug, th, onClose, onCreated, initialTeamId = "", joining = false }) {
  const [form, setForm] = useState({ name: "", email: "", personalGoalAmount: "", story: "", imageUrl: "" });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [pendingNote, setPendingNote] = useState("");
  const inp = { ...baseInp };
  // BUILD-103 Part 1 — JOIN A TEAM, OR START ONE. One screen: the teams on
  // this campaign come back from a public read, and "on my own" is the first
  // option because most people are.
  const [teams, setTeams] = useState([]);
  const [teamChoice, setTeamChoice] = useState(initialTeamId || "");     // "" solo · id · "new"
  const [newTeam, setNewTeam] = useState({ name: "", goalAmount: "" });
  useEffect(() => {
    fetch(`${API}/org/${orgSlug}/giving-page/${pageSlug}/teams`)
      .then(r => r.ok ? r.json() : { teams: [] })
      .then(d => {
        const list = d.teams || [];
        setTeams(list);
        if (joining && !initialTeamId && list.length) setTeamChoice(c => c || list[0].id);
      })
      .catch(() => setTeams([]));
  }, [orgSlug, pageSlug, joining, initialTeamId]);

  async function submit(e) {
    e.preventDefault();
    if (!amountsOk(form.personalGoalAmount, teamChoice === "new" ? newTeam.goalAmount : "")) return; if (!form.name.trim() || !form.email.trim()) { setErr("Please enter your name and email."); return; }
    setSaving(true); setErr("");
    try {
      const body = { ...form };
      if (teamChoice === "new") { body.teamName = newTeam.name; body.teamGoalAmount = newTeam.goalAmount; }
      else if (teamChoice) body.teamId = teamChoice;
      const r = await fetch(`${API}/org/${orgSlug}/giving-page/${pageSlug}/fundraisers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Could not start your fundraiser.");
      if (d.pending) { setPendingNote((d.pendingSentence || "Your page is waiting for approval. The link to manage it is in your email.") + (d.demoNote ? " " + d.demoNote : "")); setSaving(false); return; }
      onCreated(d);
    } catch (e) {
      setErr(errorMessage(e));
      setSaving(false);
    }
  }

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(26,26,26,0.5)", zIndex: 500, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      {pendingNote ? (
        <div data-testid="fundraiser-pending" style={{ background: T.white, borderRadius: 18, padding: "26px 24px", width: 440, maxWidth: "calc(100vw - 32px)", boxShadow: "0 8px 40px rgba(0,0,0,0.18)" }}>
          <div style={{ fontSize: 18, fontWeight: 800, color: T.ink, fontFamily: th.serif, marginBottom: 8 }}>Thank you. Your page is waiting for approval</div>
          <div style={{ fontSize: 14, color: T.ink2, lineHeight: 1.6, marginBottom: 16 }}>{pendingNote}</div>
          <button type="button" onClick={onClose} style={{ background: th.button, border: "none", borderRadius: 10, padding: "10px 18px", color: th.buttonFg, fontSize: 14, fontWeight: 700, cursor: "pointer" }}>Close</button>
        </div>
      ) : (
      <form onSubmit={submit} style={{ background: T.white, borderRadius: 18, padding: "26px 24px", width: 440, maxWidth: "calc(100vw - 32px)", maxHeight: "calc(100vh - 32px)", overflowY: "auto", boxShadow: "0 8px 40px rgba(0,0,0,0.18)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
          <div style={{ fontSize: 18, fontWeight: 800, color: T.ink, fontFamily: th.serif }}>{joining || initialTeamId ? "Join a team" : "Start your own fundraiser"}</div>
          <button type="button" onClick={onClose} style={{ background: "none", border: "none", fontSize: 20, cursor: "pointer", color: T.ink3, lineHeight: 1 }}>×</button>
        </div>
        <div style={{ fontSize: 13, color: T.ink3, marginBottom: 18, lineHeight: 1.5 }}>
          Get your own personal page to share with friends and family. No account needed.
        </div>

        <div style={{ fontSize: 12, fontWeight: 600, color: T.ink3, marginBottom: 4 }}>Your name</div>
        <input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} style={{ ...inp, marginBottom: 12 }} required />

        <div style={{ fontSize: 12, fontWeight: 600, color: T.ink3, marginBottom: 4 }}>Your email</div>
        <div style={{ fontSize: 11, color: T.ink3, marginBottom: 4 }}>We'll send your "manage fundraiser" link here, keep it, there's no password.</div>
        <input type="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} style={{ ...inp, marginBottom: 12 }} required />

        <div style={{ fontSize: 12, fontWeight: 600, color: T.ink3, marginBottom: 4 }}>A team (optional)</div>
        <select value={teamChoice} onChange={e => setTeamChoice(e.target.value)} style={{ ...inp, marginBottom: teamChoice === "new" ? 8 : 12 }}>
          <option value="">On my own</option>
          {teams.map(t => <option key={t.id} value={t.id}>Join {t.name}</option>)}
          <option value="new">Start a new team…</option>
        </select>
        {teamChoice === "new" && <>
          <input value={newTeam.name} onChange={e => setNewTeam(t => ({ ...t, name: e.target.value }))} placeholder="Team name" style={{ ...inp, marginBottom: 8 }} />
          <AmountInput value={newTeam.goalAmount} onChange={e => setNewTeam(t => ({ ...t, goalAmount: e.target.value }))} placeholder="Team goal ($, optional)" style={{ ...inp, marginBottom: 12 }} />
        </>}

        <div style={{ fontSize: 12, fontWeight: 600, color: T.ink3, marginBottom: 4 }}>Personal goal ($, optional)</div>
        <AmountInput value={form.personalGoalAmount} onChange={e => setForm(f => ({ ...f, personalGoalAmount: e.target.value }))} placeholder="e.g. 500" style={{ ...inp, marginBottom: 12 }} />

        <div style={{ fontSize: 12, fontWeight: 600, color: T.ink3, marginBottom: 4 }}>Your story (optional)</div>
        <textarea value={form.story} onChange={e => setForm(f => ({ ...f, story: e.target.value }))} rows={3} placeholder="Tell people why this cause matters to you." style={{ ...inp, resize: "vertical", marginBottom: 12 }} />

        <div style={{ fontSize: 12, fontWeight: 600, color: T.ink3, marginBottom: 4 }}>Photo URL (optional)</div>
        <input value={form.imageUrl} onChange={e => setForm(f => ({ ...f, imageUrl: e.target.value }))} placeholder="https://…" style={{ ...inp, marginBottom: 6 }} />

        {err && <div style={{ background: T.terra100, border: "1px solid "+T.terra200, borderRadius: 10, padding: "10px 14px", fontSize: 13, color: T.terra700, marginTop: 10 }}>{err}</div>}

        <button type="submit" disabled={saving}
          style={{ width: "100%", marginTop: 14, background: saving ? T.bg3 : th.button, border: "none", borderRadius: 12, padding: "13px", color: saving ? T.ink3 : th.buttonFg, fontSize: 14, fontWeight: 800, cursor: saving ? "not-allowed" : "pointer" }}>
          {saving ? "Creating your page…" : "Create my fundraiser →"}
        </button>
      </form>
      )}
    </div>
  );
}


// BUILD-98 (switch) Part 4 — TICKETS. `/give/:orgSlug?event=<id>`. The page
// sends a LEVEL and a QUANTITY; the server prices them, so what is charged is
// the level's price and nothing the page computed. The deductible part is
// stated before she pays, because a receipt that surprises somebody afterwards
// is a receipt that gets a phone call.
function TicketsPage({ orgSlug, eventId, th, BASE, card }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [levelId, setLevelId] = useState("");
  const [qty, setQty] = useState(1);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    fetch(`${API}/org/${orgSlug}/event/${encodeURIComponent(eventId)}/public`)
      .then(r => r.ok ? r.json() : Promise.reject(new Error("This event is not open for tickets.")))
      .then(d => { setData(d); const first = (d.levels || []).find(l => l.remaining !== 0); if (first) setLevelId(first.id); })
      .catch(e => setErr(errorMessage(e, "This event is not open for tickets.")));
  }, [orgSlug, eventId]);
  if (err) return <div style={BASE}><div style={{ ...card, padding: 28, color: T.ink }}>{err}</div></div>;
  if (!data) return <div style={BASE}><div style={{ color: T.ink3, fontSize: 14 }}>Loading…</div></div>;
  const lvl = (data.levels || []).find(l => l.id === levelId);
  const total = lvl ? lvl.price * qty : 0, deductible = lvl ? lvl.deductible * qty : 0;
  const buy = async e => {
    e.preventDefault();
    if (!lvl || !firstName.trim() || !lastName.trim() || !email.trim()) { setErr(""); return; }
    setBusy(true);
    try {
      const r = await fetch(`${API}/donate/${orgSlug}`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventLevelId: lvl.id, quantity: qty, firstName, lastName, email, frequency: "once" }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Something went wrong.");
      window.location.href = j.url;
    } catch (e2) { setErr(errorMessage(e2, "Something went wrong. Please try again.")); setBusy(false); }
  };
  const inp = { width: "100%", boxSizing: "border-box", border: `1px solid ${T.bg3}`, borderRadius: 10, padding: "11px 12px", fontSize: 15, color: T.ink, background: T.pureWhite };
  return (
    <div style={BASE}>
      <form onSubmit={buy} style={{ ...card, width: "100%", maxWidth: 520, padding: 28, display: "flex", flexDirection: "column", gap: 14 }} data-testid="tickets-page">
        <div style={{ fontSize: 13, color: T.ink3 }}>{data.orgName}</div>
        <div style={{ fontSize: 26, color: T.ink, fontFamily: th.serif }}>{data.event.name}</div>
        <div style={{ fontSize: 14, color: T.ink3 }}>{displayDate(data.event.date)||data.event.date}{data.event.location ? ` · ${data.event.location}` : ""}</div>
        {data.event.description && <div style={{ fontSize: 15, color: T.ink, lineHeight: 1.6 }}>{data.event.description}</div>}
        {(data.levels || []).map(l => (
          <label key={l.id} style={{ display: "flex", gap: 10, alignItems: "center", border: `1px solid ${levelId === l.id ? th.primary : T.bg3}`, borderRadius: 10, padding: "10px 12px", cursor: l.remaining === 0 ? "not-allowed" : "pointer", opacity: l.remaining === 0 ? 0.5 : 1 }}>
            <input type="radio" name="level" checked={levelId === l.id} disabled={l.remaining === 0} onChange={() => setLevelId(l.id)} />
            <span style={{ flex: 1, fontSize: 15, color: T.ink }}>{l.name}</span>
            <span style={{ fontSize: 15, color: T.ink, fontWeight: 700 }}>{l.remaining === 0 ? "Sold out" : fmtMoney(l.price)}</span>
          </label>))}
        <label style={{ fontSize: 14, color: T.ink, display: "flex", gap: 8, alignItems: "center" }}>How many
          <input type="number" min={1} max={50} value={qty} onChange={e => setQty(Math.max(1, Math.min(50, Number(e.target.value) || 1)))} style={{ ...inp, width: 80 }} /></label>
        {lvl && <div style={{ fontSize: 14, color: T.ink, lineHeight: 1.6 }} data-testid="tickets-deductible">
          {fmtMoney(total)} in all. {lvl.deductible < lvl.price
            ? `${fmtMoney(total - deductible)} of that is the value of what you receive, so ${fmtMoney(deductible)} is tax-deductible.`
            : "All of it is tax-deductible."}
        </div>}
        <div style={{ display: "flex", gap: 10 }}>
          <input placeholder="First name" value={firstName} onChange={e => setFirstName(e.target.value)} style={inp} />
          <input placeholder="Last name" value={lastName} onChange={e => setLastName(e.target.value)} style={inp} />
        </div>
        <input placeholder="Email" type="email" value={email} onChange={e => setEmail(e.target.value)} style={inp} />
        <button type="submit" disabled={busy || !lvl} style={{ background: th.primary, color: th.onPrimary || T.pureWhite, border: "none", borderRadius: 10, padding: "13px", fontSize: 16, fontWeight: 700, cursor: busy ? "wait" : "pointer" }}>
          {busy ? "One moment…" : lvl ? `Buy ${qty === 1 ? "ticket" : qty + " tickets"}` : "Choose a ticket"}
        </button>
      </form>
    </div>
  );
}

// BUILD-101 Part 4 — MEMBERSHIP. `/give/:orgSlug?membership=<levelId>`. Like
// tickets: the page sends a LEVEL, the server prices it, and the deductible
// part is stated before she pays. A 12-month level may renew itself each
// year; that is her choice, said plainly, and cancelling is hers too.
function MembershipPage({ orgSlug, levelId, th, BASE, card }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [autoRenew, setAutoRenew] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    fetch(`${API}/org/${orgSlug}/membership/${encodeURIComponent(levelId)}/public`)
      .then(r => r.ok ? r.json() : Promise.reject(new Error("This membership is not available.")))
      .then(setData)
      .catch(e => setErr(errorMessage(e, "This membership is not available.")));
  }, [orgSlug, levelId]);
  if (err && !data) return <div style={BASE}><div style={{ ...card, padding: 28, color: T.ink }}>{err}</div></div>;
  if (!data) return <div style={BASE}><div style={{ color: T.ink3, fontSize: 14 }}>Loading…</div></div>;
  const l = data.level;
  const join = async e => {
    e.preventDefault();
    if (!firstName.trim() || !lastName.trim() || !email.trim()) return;
    setBusy(true); setErr("");
    try {
      const r = await fetch(`${API}/donate/${orgSlug}`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ membershipLevelId: l.id, firstName, lastName, email, frequency: autoRenew ? "annual" : "once" }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Something went wrong.");
      window.location.href = j.url;
    } catch (e2) { setErr(errorMessage(e2, "Something went wrong. Please try again.")); setBusy(false); }
  };
  const inp = { width: "100%", boxSizing: "border-box", border: `1px solid ${T.bg3}`, borderRadius: 10, padding: "11px 12px", fontSize: 15, color: T.ink, background: T.pureWhite };
  return (
    <div style={BASE}>
      <form onSubmit={join} style={{ ...card, width: "100%", maxWidth: 520, padding: 28, display: "flex", flexDirection: "column", gap: 14 }} data-testid="membership-page">
        <div style={{ fontSize: 13, color: T.ink3 }}>{data.orgName}</div>
        <div style={{ fontSize: 26, color: T.ink, fontFamily: th.serif }}>{l.name} membership</div>
        <div style={{ fontSize: 15, color: T.ink }}>{fmtMoney(l.price)} · {l.termLabel}{l.scope === "household" ? " · for your household" : ""}</div>
        {l.benefits.length > 0 && <ul style={{ margin: 0, paddingLeft: 20, fontSize: 15, color: T.ink, lineHeight: 1.6 }}>{l.benefits.map((b, i) => <li key={i}>{b}</li>)}</ul>}
        <div style={{ fontSize: 14, color: T.ink, lineHeight: 1.6 }} data-testid="membership-deductible">
          {l.fmv > 0 ? `${fmtMoney(l.fmv)} of that is the value of what you receive, so ${fmtMoney(l.deductible)} is tax-deductible.` : "All of it is tax-deductible."}
        </div>
        {l.autoRenew && <label style={{ fontSize: 14, color: T.ink, display: "flex", gap: 8, alignItems: "flex-start" }}>
          <input type="checkbox" checked={autoRenew} onChange={e => setAutoRenew(e.target.checked)} />
          <span>Renew automatically each year at {fmtMoney(l.price)}. You can cancel any time.</span></label>}
        <div style={{ display: "flex", gap: 10 }}>
          <input placeholder="First name" value={firstName} onChange={e => setFirstName(e.target.value)} style={inp} />
          <input placeholder="Last name" value={lastName} onChange={e => setLastName(e.target.value)} style={inp} />
        </div>
        <input placeholder="Email" type="email" value={email} onChange={e => setEmail(e.target.value)} style={inp} />
        {err && <div role="status" style={{ fontSize: 14, color: T.ink }}>{err}</div>}
        <button type="submit" disabled={busy} style={{ background: th.primary, color: th.onPrimary || T.pureWhite, border: "none", borderRadius: 10, padding: "13px", fontSize: 16, fontWeight: 700, cursor: busy ? "wait" : "pointer" }}>
          {busy ? "One moment…" : `Join for ${fmtMoney(l.price)}`}
        </button>
      </form>
    </div>
  );
}

// ── PARITY-1 E · SIGN IN, FOR A RETURNING DONOR ─────────────────────────────
// The portal's own magic link (POST /portal/:slug/request-link), asked for from
// the form. Shown only when this organisation's donor portal is switched on:
// with the portal off there is nothing to sign in to, and a link that leads
// nowhere is worse than no link. A donor already signed in sees their own name
// instead. The answer is the same sentence for every address, known or not.
// FIX-20 Part 7: `returnTo` is the page to come back to. The server accepts
// only the org's own membership page and ignores anything else.
function DonorSignIn({ orgSlug, enabled, signedInAs, th, returnTo = null }) {
  const [open, setOpen] = useState(false);
  const [addr, setAddr] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  if (signedInAs) {
    return (
      <div className="give-signed-in" style={{ fontSize: 13, color: T.ink2, marginBottom: 14 }}>
        Signed in as <strong>{signedInAs}</strong>
      </div>
    );
  }
  if (!enabled) return null;
  async function send(e) {
    if (e) e.preventDefault();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr.trim())) { setMsg("Please type the email you give with."); return; }
    setBusy(true); setMsg("");
    try {
      const r = await fetch(`${PORTAL_BASE}/${orgSlug}/request-link`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(returnTo ? { email: addr.trim(), returnTo } : { email: addr.trim() }),
      });
      const d = await r.json().catch(() => ({}));
      setMsg(r.ok ? (d.message || "If we have this address on file, a sign-in link is on its way.") : "That did not go through. Please try again in a minute.");
    } catch { setMsg("That did not go through. Please try again in a minute."); }
    setBusy(false);
  }
  return (
    <div className="give-signin" style={{ fontSize: 13, color: T.ink2, marginBottom: 14 }}>
      {!open ? (
        <span>Given before?{" "}
          <button type="button" className="give-signin-open" onClick={() => setOpen(true)}
            style={{ background: "none", border: "none", padding: 0, cursor: "pointer", color: th.primary,
                     fontSize: 13, fontWeight: 700, textDecoration: "underline", fontFamily: th.sans }}>
            Sign in
          </button>
        </span>
      ) : (
        <div>
          <label style={{ display: "block" }}>
            <span style={{ fontWeight: 600 }}>Your email</span>
            <span style={{ display: "flex", gap: 8, marginTop: 4 }}>
              <input className="give-signin-email" type="email" value={addr} onChange={ev => setAddr(ev.target.value)}
                onKeyDown={ev => { if (ev.key === "Enter") send(ev); }}
                style={{ ...baseInp, fontFamily: th.sans, flex: 1, marginBottom: 0 }} />
              <button type="button" className="give-signin-send" onClick={send} disabled={busy}
                style={{ border: "none", borderRadius: 8, padding: "0 14px", cursor: busy ? "default" : "pointer",
                         background: th.primary, color: th.primaryFg, fontWeight: 700, fontSize: 13, fontFamily: th.sans, opacity: busy ? 0.6 : 1 }}>
                {busy ? "Sending" : "Send link"}
              </button>
            </span>
          </label>
          <div style={{ fontSize: 12, color: T.ink3, marginTop: 6, lineHeight: 1.5 }}>
            {msg || "We email you a link that signs you in. No password."}
          </div>
        </div>
      )}
    </div>
  );
}

// ── PARITY-2 Part 2 · THE PEER-TO-PEER PAGE ─────────────────────────────────
// The progress bar every p2p page shares is giveParts.jsx's ProgressBar.

// The leaderboard: Individuals | Teams, the top ten from the page payload,
// and "See all" reads every active row from the one public board query, so
// the top ten and the full list cannot rank differently. A team row opens
// the team's page.
function P2PBoard({ orgSlug, pageSlug, individuals, teams, teamCount, individualCount, sentence, th, card, onJoin }) {
  const [tab, setTab] = useState("individuals");
  const [all, setAll] = useState({});
  const [busy, setBusy] = useState(false);
  const rows = all[tab] || (tab === "teams" ? teams : individuals) || [];
  const total = tab === "teams" ? teamCount : individualCount;
  const seeAll = () => {
    setBusy(true);
    fetch(`${API}/org/${orgSlug}/giving-page/${pageSlug}/leaderboard?kind=${tab}`)
      .then(r => (r.ok ? r.json() : { rows: [] }))
      .then(d => setAll(a => ({ ...a, [tab]: d.rows || [] })))
      .catch(() => {})
      .finally(() => setBusy(false));
  };
  const tabBtn = (key, label) => (
    <button type="button" role="tab" aria-selected={tab === key} data-testid={`p2p-tab-${key}`} onClick={() => setTab(key)}
      style={{ flex: 1, padding: "8px 0", border: "none", borderBottom: `2px solid ${tab === key ? th.primary : "transparent"}`,
               background: "none", color: tab === key ? T.ink : T.ink3, fontWeight: 700, fontSize: 13, cursor: "pointer", fontFamily: th.sans }}>
      {label}
    </button>
  );
  return (
    <div data-testid="p2p-board" style={{ ...card, padding: "14px 18px", marginTop: 14 }}>
      <div role="tablist" style={{ display: "flex", gap: 4, borderBottom: "1px solid " + T.bg3, marginBottom: 6 }}>
        {tabBtn("individuals", `Individuals (${individualCount})`)}
        {tabBtn("teams", `Teams (${teamCount})`)}
      </div>
      {!rows.length && (
        <div style={{ fontSize: 13, color: T.ink3, padding: "10px 0" }}>
          {tab === "teams" ? "No teams yet. Start one when you sign up." : "Nobody has started a page yet. Be the first."}
        </div>
      )}
      {rows.map((r, i) => {
        const href = tab === "teams" ? `/give/${orgSlug}/${pageSlug}?team=${encodeURIComponent(r.slug)}` : `/give/${orgSlug}/${pageSlug}/${r.slug}`;
        return (
          <div key={r.id} data-testid="p2p-board-row" style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", borderTop: i > 0 ? "1px solid " + T.bg3 : "none" }}>
            <div style={{ width: 24, fontSize: 12, fontWeight: 800, color: i < 3 ? th.accent : T.ink3, flexShrink: 0 }}>{i + 1}</div>
            <a href={href} style={{ flex: 1, minWidth: 0, textDecoration: "none" }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: T.ink, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.name}</div>
              {tab === "teams"
                ? <div style={{ fontSize: 11.5, color: T.ink3 }}>{r.members} {r.members === 1 ? "member" : "members"}{r.goalAmount ? ` · goal ${fmtMoney(r.goalAmount)}` : ""}</div>
                : r.teamName ? <div style={{ fontSize: 11.5, color: T.ink3 }}>{r.teamName}</div> : null}
            </a>
            <div style={{ fontSize: 13, fontWeight: 800, color: th.primary, flexShrink: 0 }}>{fmtMoney(r.raisedAmount)}</div>
            {tab === "teams" && onJoin && (
              <button type="button" onClick={() => onJoin(r.id)} data-testid="p2p-board-join"
                style={{ background: "none", border: "1px solid " + T.bg3, borderRadius: 8, padding: "4px 9px", fontSize: 12, fontWeight: 700, color: T.ink, cursor: "pointer", flexShrink: 0 }}>
                Join
              </button>
            )}
          </div>
        );
      })}
      {total > rows.length && (
        <button type="button" onClick={seeAll} disabled={busy} data-testid="p2p-see-all"
          style={{ marginTop: 8, background: "none", border: "none", padding: 0, color: th.primary, fontWeight: 700, fontSize: 13, cursor: "pointer", textDecoration: "underline", fontFamily: th.sans }}>
          {busy ? "Loading…" : `See all ${total}`}
        </button>
      )}
      {sentence && <div style={{ fontSize: 11.5, color: T.ink3, marginTop: 8, lineHeight: 1.5 }}>{sentence}</div>}
    </div>
  );
}

// Recent donors on a fundraiser's page: a first name only where the donor
// chose to show it publicly, otherwise Anonymous, and the amount. The server
// shapes every line through publicGiftLine; nothing else about anybody
// reaches this page.
function RecentDonors({ rows, sentence, card }) {
  if (!rows || !rows.length) return null;
  return (
    <div data-testid="p2p-recent-donors" style={{ ...card, padding: "14px 18px", marginTop: 14 }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: T.ink2, marginBottom: 8 }}>Recent donors</div>
      {rows.map((r, i) => (
        <div key={i} style={{ display: "flex", gap: 10, padding: "6px 0", borderTop: i > 0 ? "1px solid " + T.bg3 : "none", fontSize: 13 }}>
          <span style={{ flex: 1, color: T.ink, fontWeight: 600 }}>{r.who}</span>
          <span style={{ color: T.ink3 }}>{displayDate(r.date) || r.date}</span>
          <span style={{ color: T.ink, fontWeight: 700, minWidth: 56, textAlign: "right" }}>{r.amount}</span>
        </div>
      ))}
      {sentence && <div style={{ fontSize: 11.5, color: T.ink3, marginTop: 6, lineHeight: 1.5 }}>{sentence}</div>}
    </div>
  );
}

// A TEAM'S PAGE. `/give/:orgSlug/:pageSlug?team=<slug>`, a mode of the
// campaign page and not a path segment, so it can never collide with a
// fundraiser's own slug. Captain, members with what each has raised, the
// team's total against its goal, and "Join this team".
function TeamPage({ orgSlug, pageSlug, teamSlug, th, BASE, card, onJoin }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    fetch(`${API}/org/${orgSlug}/giving-page/${pageSlug}/team/${encodeURIComponent(teamSlug)}/public`)
      .then(r => (r.ok ? r.json() : Promise.reject(new Error("This team could not be found."))))
      .then(setData)
      .catch(e => setErr(errorMessage(e, "This team could not be found.")));
  }, [orgSlug, pageSlug, teamSlug]);
  if (err) return <div style={BASE}><div style={{ ...card, padding: 28, color: T.ink }}>{err} <a href={`/give/${orgSlug}/${pageSlug}`} style={{ color: th.primary }}>Back to the campaign</a></div></div>;
  if (!data) return <div style={BASE}><div style={{ color: T.ink3, fontSize: 14 }}>Loading…</div></div>;
  const t = data.team;
  return (
    <div style={BASE}>
      <div data-testid="p2p-team-page" style={{ width: "100%", maxWidth: 480, display: "flex", flexDirection: "column", gap: 14 }}>
        <a href={`/give/${orgSlug}/${pageSlug}`} style={{ fontSize: 12, fontWeight: 700, color: th.primary, textDecoration: "none" }}>← Part of {data.givingPage.title}</a>
        <div style={{ textAlign: "center" }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: T.ink3, marginBottom: 6 }}>A team fundraising for {data.orgName}</div>
          <h1 style={{ margin: 0, fontSize: 26, fontWeight: 800, color: T.ink, fontFamily: th.serif }}>{t.name}</h1>
          {t.captain && <div style={{ fontSize: 13, color: T.ink2, marginTop: 6 }}>Captain: <a href={`/give/${orgSlug}/${pageSlug}/${t.captain.slug}`} style={{ color: th.primary, fontWeight: 700 }}>{t.captain.name}</a></div>}
        </div>
        <div style={{ ...card, padding: "18px 22px" }}>
          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, marginBottom: 10 }}>
            <div style={{ fontSize: 20, fontWeight: 800, color: th.primary, fontFamily: th.serif }}>{fmtMoney(t.raisedAmount)}</div>
            {t.goalAmount > 0 && <div style={{ fontSize: 13, color: T.ink3 }}>of {fmtMoney(t.goalAmount)} team goal</div>}
          </div>
          <ProgressBar raised={t.raisedAmount} goal={t.goalAmount} th={th} />
          <div style={{ fontSize: 12, color: T.ink3, marginTop: 8, lineHeight: 1.55 }}>{t.sentence}</div>
        </div>
        <div style={{ ...card, padding: "14px 18px" }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: T.ink2, marginBottom: 8 }}>{t.members.length} {t.members.length === 1 ? "member" : "members"}</div>
          {t.members.map((m, i) => (
            <a key={m.slug} href={`/give/${orgSlug}/${pageSlug}/${m.slug}`} data-testid="p2p-team-member"
              style={{ display: "flex", gap: 10, padding: "8px 0", borderTop: i > 0 ? "1px solid " + T.bg3 : "none", textDecoration: "none" }}>
              <span style={{ flex: 1, fontSize: 13, fontWeight: 700, color: T.ink }}>{m.name}{m.isCaptain ? <span style={{ fontWeight: 600, color: T.ink3 }}> · captain</span> : null}</span>
              <span style={{ fontSize: 13, fontWeight: 800, color: th.primary }}>{fmtMoney(m.raisedAmount)}</span>
            </a>
          ))}
          {!t.members.length && <div style={{ fontSize: 13, color: T.ink3 }}>Nobody on this team has a page yet.</div>}
        </div>
        <button type="button" onClick={() => onJoin(t.id)} data-testid="p2p-join-this-team"
          style={{ background: th.button, color: th.buttonFg, border: "none", borderRadius: 10, padding: "13px 0", fontSize: 16, fontWeight: 700, cursor: "pointer", fontFamily: th.sans }}>
          Join this team
        </button>
        <div style={{ fontSize: 12.5, color: T.ink3, textAlign: "center", lineHeight: 1.5 }}>
          To give, open a member&rsquo;s page above, or <a href={`/give/${orgSlug}/${pageSlug}#give-form`} style={{ color: th.primary }}>give to the campaign</a>.
        </div>
      </div>
    </div>
  );
}

// GIVE-3 — the layout of a giving page. Container queries, not media queries,
// so the editor's 390px phone frame and its desktop pane draw exactly what a
// phone and a desktop browser draw: the markup is the same, and the width of
// the box it sits in decides the columns.
const G3_CSS = `
.g3-trust-stripe .give-stripe-line{display:none}
.g3{container-type:inline-size;width:100%;min-height:100vh;background:var(--g3-bg);color:var(--g3-ink);font-family:var(--g3-sans)}
.g3 *{box-sizing:border-box}
.g3 button,.g3 select{min-height:44px}
.g3-bar{display:flex;align-items:center;gap:12px;padding:12px 20px;background:var(--g3-white);border-bottom:1px solid var(--g3-hair)}
.g3-bar img{display:block;height:44px;width:auto;max-width:min(300px,62vw);object-fit:contain}
.g3-bar-name{font-family:var(--g3-serif);font-size:18px;font-weight:700}
.g3-wrap{max-width:1180px;margin:0 auto;padding:16px 16px 64px}
.g3-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:20px;grid-template-areas:"top" "side" "body"}
.g3-top{grid-area:top;min-width:0}.g3-side{grid-area:side;min-width:0}.g3-body{grid-area:body;min-width:0}
.g3-photo > [data-picture]{aspect-ratio:16 / 8 !important}
.g3-fill{width:100%;aspect-ratio:16 / 8;border-radius:16px;background:var(--g3-primary);display:flex;align-items:center;justify-content:center}
.g3-fill img{max-height:64px;max-width:60%;object-fit:contain}
.g3-addphoto{width:100%;aspect-ratio:16 / 8;border-radius:16px;border:1.5px dashed var(--g3-muted);display:flex;align-items:center;justify-content:center;color:var(--g3-muted);font-size:14px;font-weight:600}
.g3-story-empty{border:1.5px dashed var(--g3-muted);border-radius:12px;padding:16px 18px;min-height:64px;color:var(--g3-muted)}
.g3-h1{margin:18px 0 0;font-family:var(--g3-serif);font-size:30px;line-height:1.12;letter-spacing:-0.02em;font-weight:800}
.g3-org{font-size:13px;font-weight:700;color:var(--g3-muted);margin-top:14px}
.g3-story p{font-size:16px;line-height:1.7;margin:0 0 14px}
.g3-more{background:none;border:none;padding:0;font:inherit;font-size:15px;font-weight:700;color:var(--g3-button);cursor:pointer;text-decoration:underline}
.g3-impact{margin:18px 0 0;padding:0;list-style:none}
.g3-impact li{font-size:14px;line-height:1.55;padding:8px 0;border-top:1px solid var(--g3-hair)}
.g3-impact b{color:var(--g3-primary)}
.g3-formcard{border-radius:18px}
.g3-formcard form,.g3-formcard #give-form{max-width:none !important}
.g3-trust{margin-top:14px;padding:14px 16px;border-radius:14px;background:var(--g3-white);border:1px solid var(--g3-hair)}
.g3-trust-line{display:flex;gap:10px;align-items:flex-start;font-size:13px;line-height:1.5;padding:4px 0;color:var(--g3-ink2)}
.g3-trust-line::before{content:"";flex:0 0 8px;height:8px;margin-top:6px;border-radius:50%;background:var(--g3-primary)}
.g3-trust a{color:var(--g3-ink2)}
.g3-ways{margin-top:14px;padding:14px 16px}
.g3-label{font-size:13px;font-weight:700;color:var(--g3-muted);margin-bottom:8px}
.g3-ways p{font-size:13.5px;line-height:1.55;margin:0 0 8px}
.g3-band{height:140px;background:var(--g3-primary);display:flex;align-items:center;justify-content:center}
.g3-band img{max-height:72px;max-width:70%;object-fit:contain}
.g3-simple .g3-grid{max-width:560px;margin:0 auto;grid-template-areas:"top" "side"}
.g3-simple .g3-h1{text-align:center}
.g3-themed .g3-photo [data-picture],.g3-themed .g3-formcard,.g3-themed .g3-trust,.g3-themed .g3-fill{border-radius:var(--g3-radius) !important}
.g3-themed .g3-formcard button[type=submit],.g3-themed #give-form button[type=submit]{border-radius:var(--g3-btn-radius) !important}
.g3-btn-outline .g3-formcard button[type=submit]{background:transparent !important;color:var(--g3-button) !important;border:2px solid var(--g3-button) !important}
.g3-dark{color:#FFFFFF}
.g3-dark .g3-bar{background:#0F1A12;border-color:rgba(255,255,255,0.16)}
.g3-dark .g3-org,.g3-dark .g3-label{color:rgba(255,255,255,0.78)}
.g3-dark .g3-story,.g3-dark .g3-h1,.g3-dark .g3-bar-name{color:#FFFFFF}
.g3-dark .g3-trust{background:rgba(255,255,255,0.06);border-color:rgba(255,255,255,0.16)}
.g3-dark .g3-trust-line,.g3-dark .g3-trust a{color:rgba(255,255,255,0.88)}
@container (min-width: 860px){
  .g3-wrap{padding:32px 32px 96px}
  .g3-grid{grid-template-columns:minmax(0,1fr) 420px;gap:28px 56px;grid-template-rows:auto 1fr;grid-template-areas:"top side" "body side";align-items:start}
  .g3-side{position:sticky;top:20px}
  .g3-photo > [data-picture]{aspect-ratio:16 / 9 !important}
  .g3-h1{font-size:44px}
  .g3-simple .g3-grid{grid-template-columns:minmax(0,1fr);grid-template-areas:"top" "side"}
  .g3-campaign-goal{max-width:none}
}`;

export default function Donate({ preview = null }) {
  // GIVE-3 — the editor's preview renders THIS component from the draft's
  // payload (GET /giving-pages/:id/page/preview, the same builder as the public
  // read). `preview` = { payload, orgSlug, pageSlug, onPick }: it fetches
  // nothing, takes no gift, and a click on a part of the page names its field.
  const params = useParams();
  const orgSlug = preview ? preview.orgSlug : params.orgSlug;
  const pageSlug = preview ? preview.pageSlug : params.pageSlug;
  const fundraiserSlug = preview ? undefined : params.fundraiserSlug;
  // BUILD-98 (switch) Part 4 — ?event=<id> turns this page into its tickets.
  const ticketEventId = useMemo(() => new URLSearchParams(window.location.search).get("event"), []);
  // BUILD-101 Part 4 — ?membership=<levelId> turns this page into that level.
  const membershipLevelId = useMemo(() => new URLSearchParams(window.location.search).get("membership"), []);
  // PARITY-2 Part 2: ?team=<slug> turns a peer-to-peer campaign page into
  // that team's page (a mode, not a path segment: forms.md).
  const teamSlug = useMemo(() => new URLSearchParams(window.location.search).get("team"), []);
  // PARITY-2 Part 1: ?memberships turns the org page into its membership page.
  const membershipsMode = useMemo(() => new URLSearchParams(window.location.search).has("memberships"), []);
  const [org, setOrg] = useState(null);
  const [givingPage, setGivingPage] = useState(null);
  const [peerFundraiser, setPeerFundraiser] = useState(null);
  const [peerFundraisersSummary, setPeerFundraisersSummary] = useState(null);
  const [funds, setFunds] = useState([]);
  const [pageLoading, setPageLoading] = useState(true);
  const [pageError, setPageError] = useState("");
  const [pageNotOpen, setPageNotOpen] = useState(false);   // FUNDRAISING-2: a draft page, not a missing one
  const [notOpenBrand, setNotOpenBrand] = useState(null);   // FLOWS-13 item 2: the org's name and logo on a page not open yet
  const [donated, setDonated] = useState(false);
  const [giftSession, setGiftSession] = useState("");   // HONEST-9 item 1: the Checkout session Stripe sent back
  const [cardUpdated, setCardUpdated] = useState(false);
  const [joined, setJoined] = useState(false);   // SWEEP-6: back from a membership checkout
  const [showStartFundraiser, setShowStartFundraiser] = useState(false);
  // PARITY-2 Part 2: the peer-to-peer block of the page payload (null on a
  // page that is not peer-to-peer), and which team "Join a team" picked.
  const [p2p, setP2p] = useState(null);
  const [joinTeam, setJoinTeam] = useState({ joining: false, teamId: "" });
  // A donor's own choice about their first name on THIS page's list of recent
  // donors. Unticked by default, and the default IS the decision.
  const [showNamePublicly, setShowNamePublicly] = useState(false);
  const [justCreatedEmailSent, setJustCreatedEmailSent] = useState(null);
  const [justCreatedDemoNote, setJustCreatedDemoNote] = useState("");
  // ── GIVE-2 §4 — EXPRESS GIVING ───────────────────────────────────────────
  // A donor arriving on `?express=<token>` has already saved a card with THIS
  // organisation and asked for a one-tap link. The token is consumed by a POST
  // (a GET may never change state, and a mail client follows every link it is
  // given), which hands back a twenty-minute claim and the donor's own ladder.
  const [express, setExpress] = useState(null);      // null = not an express visit
  const [expressErr, setExpressErr] = useState("");
  const [expressAmt, setExpressAmt] = useState(null);
  const [expressCover, setExpressCover] = useFeeBox(express && express.coverFeesStartChecked);   // HOTFIX-FEE
  const [expressBusy, setExpressBusy] = useState(false);
  const [expressDone, setExpressDone] = useState("");
  // ── GIVE-2 §8 — the employers this organisation knows match, shown on the
  // page the gift just landed on. Public information (each company's own
  // published policy and its own form link): no donor, no gift, no amount.
  const [matchEmployers, setMatchEmployers] = useState(null);
  // GIVE-3 — the story shows its first paragraphs; "Read more" opens the rest.
  const [storyOpen, setStoryOpen] = useState(false);

  // BUILD-60 Part 2 — RECURRING IS THE HERO. Frequency comes first and Monthly
  // is pre-selected; the amount ladder is per-frequency; the second tier of the
  // active ladder is pre-selected; switching frequency re-selects the second
  // tier of the NEW ladder (never carries an amount across).
  const [frequency, setFrequency] = useState("monthly");
  const [reconnectToken, setReconnectToken] = useState(null);   // BUILD-77 Part 6 — stitches the new subscription to the imported donor
  const [preset, setPreset] = useState(null);   // the selected ladder amount (null until org loads)
  const [customAmt, setCustomAmt] = useState("");
  const [isCustom, setIsCustom] = useState(false);
  const [fundId, setFundId] = useState("");
  const [coverFees, setCoverFees] = useFeeBox(org?.coverFeesStartChecked);   // HOTFIX-FEE: the org's setting, unchecked by default
  // BUILD-103 — a donor's own choice about their first name reaching the
  // fundraiser. Unticked by default, and the default IS the decision.
  const [showNameToFundraiser, setShowNameToFundraiser] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitErr, setSubmitErr] = useState("");
  const [returning, setReturning] = useState(false); // signed-in donor prefill applied
  // PARITY-1 E — who the portal session says is here, for "Signed in as".
  const [signedInAs, setSignedInAs] = useState("");
  // FIX-20 Part 7: a membership sign-in link lands back on this page with its
  // token in the fragment (#signin=). Landing writes nothing: the token is
  // POSTed once, then the page asks again who is here.
  const [sessionTick, setSessionTick] = useState(0);
  const [signInNote, setSignInNote] = useState("");
  useEffect(() => {
    if (!membershipsMode) return;
    const m = /signin=([A-Za-z0-9_-]+)/.exec(window.location.hash || "");
    if (!m) return;
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    fetch(`${PORTAL_BASE}/${orgSlug}/verify`, { method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: m[1] }) })
      .then(r => { if (r.ok) setSessionTick(t => t + 1); else setSignInNote("That sign-in link has expired or was already used. Sign in again for a fresh one."); })
      .catch(() => setSignInNote("That sign-in link did not work. Sign in again for a fresh one."));
  }, [membershipsMode, orgSlug]);
  // EMAIL-1 — THE GIVE LINK IN AN EMAIL carries the person's name and email
  // in the URL FRAGMENT (#email=…&first_name=…&last_name=…), which no server,
  // access log or Referer ever sees. Read once, fill only the empty fields,
  // then take it off the address bar so it is not bookmarked or shared.
  useEffect(() => {
    const raw = (window.location.hash || "").replace(/^#/, "");
    if (!raw || /(^|&)signin=/.test(raw)) return;
    const f = new URLSearchParams(raw);
    const em = (f.get("email") || "").trim(), fn = (f.get("first_name") || "").trim(), ln = (f.get("last_name") || "").trim();
    if (!em && !fn && !ln) return;
    if (em && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) setEmail(v => v || em.slice(0, 254));
    if (fn) setFirstName(v => v || fn.slice(0, 100));
    if (ln) setLastName(v => v || ln.slice(0, 100));
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }, []);

  // PAGES-1: a giving page draws in its own theme over the brand (accent,
  // fonts, buttons, corners, light or dark sections; shared/pageTheme.js).
  const th = withPageTheme(resolveTheme(org?.theme), givingPage && givingPage.design && givingPage.design.theme);

  // BUILD-95 §5B — the built giving page. ONE renderer, shared with the portal:
  // a widget that drew differently on the two surfaces would eventually show
  // two different numbers for the same fund.
  const formPosition = givingPage?.formPosition === "bottom" ? "bottom" : "top";
  // FIX-15 Part 6 — A CAMPAIGN PAGE LEADS WITH THE NUMBER. Its title, its goal
  // bar and a give button sit together at the top, above the fold at 1440 and
  // at 390, and the story follows. The page's first hero widget IS its title,
  // so it is drawn in that top block and not a second time below.
  const isCampaignPage = !!givingPage?.campaignId;
  const [heroWidgets, restWidgets] = useMemo(() => {
    const w = Array.isArray(givingPage?.page) ? givingPage.page : [];
    if (!isCampaignPage) return [[], w];
    const i = w.findIndex(x => x && x.type === "hero");
    return i < 0 ? [[], w] : [[w[i]], w.filter((_, k) => k !== i)];
  }, [givingPage, isCampaignPage]);
  const builtHero = useMemo(() => {
    if (!heroWidgets.length) return null;
    return (
      <div className="pt-page" style={{ width: "100%", marginBottom: 14 }}>
        <PageRenderer page={{ widgets: heroWidgets }} ctx={{ me: null, theme: th, orgSlug: org?.org_slug || org?.slug }} />
      </div>
    );
  }, [heroWidgets, th, org]);
  const builtPage = useMemo(() => {
    if (!restWidgets.length) return null;
    return (
      <div className="pt-page" style={{ width: "100%", maxWidth: 480, marginBottom: 28 }}>
        <PageRenderer page={{ widgets: restWidgets }} ctx={{ me: null, theme: th, orgSlug: org?.org_slug || org?.slug }} />
      </div>
    );
  }, [restWidgets, th, org]);

  // BUILD-102 Part 2 — the form the server says this page offers. Declared HERE,
  // above every line that reads it: the TDZ class has cost this repo four builds,
  // and a `const` read above its declaration takes the whole screen to its error
  // boundary at runtime while every unit test passes.
  const giveSpec = givingPage?.form || null;
  // BUILD-102 Part 5 — the thank-you, from the ONE shared function so the editor's
  // preview and the screen a donor actually reaches cannot say different things.
  // SWEEP-6 / MONEY-3 item 4: a receipt is promised only when the org emails its own
  // (receipts on in Settings): a processor's payment email is not a receipt from the org.
  const receiptComing = receiptPromised(org);   // MONEY-3 item 4: one-time and monthly alike, only when receipts are on (giftStartWords.js)
  const thanks = thankYouText(giveSpec ? { thankYou: giveSpec.thankYou } : {}, { orgName: org?.name || "", receiptsEmailed: receiptComing });

  // BUILD-102 Part 5 — an optional redirect to the org's own page. THREE SECONDS
  // rather than instantly: a redirect that fires on load means the thank-you is
  // never read and the donor arrives somewhere unexplained. The link is shown too,
  // so a blocked or slow redirect is never a dead end.
  //
  // DECLARED HERE, above every early return, because a hook after one throws
  // "Rendered more hooks than during the previous render" on the loading→loaded
  // transition — the BUILD-30 defect, and the `rules-of-hooks` gate caught this
  // exact line before it could reach a browser.
  // GIVE-2 §8 — fetched only once a gift has landed, because it is only shown
  // then. A page a stranger opens from a flyer does not need it and should not
  // pay for it.
  useEffect(() => {
    if (!donated || matchEmployers !== null) return;
    fetch(`${API}/org/${orgSlug}/matching-employers`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => setMatchEmployers(d && Array.isArray(d.employers) ? d : { employers: [] }))
      .catch(() => setMatchEmployers({ employers: [] }));
  }, [donated, orgSlug, matchEmployers]);

  useEffect(() => {
    if (!donated || !thanks.redirectUrl) return;
    const t = setTimeout(() => { window.location.href = thanks.redirectUrl; }, 3000);
    return () => clearTimeout(t);
  }, [donated, thanks.redirectUrl]);

  const activeLadder = frequency === "monthly" ? th.monthlyAmounts : th.onetimeAmounts;

  const basePath = fundraiserSlug ? `/give/${orgSlug}/${pageSlug}/${fundraiserSlug}`
    : pageSlug ? `/give/${orgSlug}/${pageSlug}`
    : `/give/${orgSlug}`;

  // The page's payload, put into state. One function for a fetched page and a
  // preview, so the two cannot be read differently.
  function applyPayload(d, params) {
    setOrg(d.example ? { ...d.org, example: d.example } : d.org);   // HONEST-3 item 4: a demo's page is a whole example that takes no gift
    setFunds(d.funds || []);
    // Pre-select the second tier of the active (monthly) ladder now that
    // the org's ladders are known.
    const ladder = (d.org?.theme?.monthlyAmounts && d.org.theme.monthlyAmounts.length) ? d.org.theme.monthlyAmounts : MONTHLY_FALLBACK;
    setPreset(ladder[defaultTierIndex(ladder)]);
    if (d.givingPage) {
      setGivingPage(d.givingPage);
      if (d.givingPage.fundId) setFundId(d.givingPage.fundId);
    }
    // BUILD-55 — ?fund=<id> preselects a designation.
    const qFund = params.get("fund");
    if (qFund && !d.givingPage?.fundId && (d.funds || []).some(f => f.id === qFund)) setFundId(qFund);
    if (d.peerFundraiser) setPeerFundraiser(d.peerFundraiser);
    if (d.peerFundraisers) setPeerFundraisersSummary(d.peerFundraisers);
    setP2p(d.p2p || null);
  }
  useEffect(() => {
    if (!preview || !preview.payload) return;
    applyPayload(preview.payload, new URLSearchParams());
    setPageLoading(false);
  }, [preview && preview.payload]);   // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (preview) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("donated") === "true" || params.get("joined") === "1") {
      setDonated(true); setGiftSession(params.get("s") || "");
      setJoined(params.get("joined") === "1" ? { back: params.get("back") || "" } : false);   // MEMBERS-3: and where they came from
      window.history.replaceState({}, "", basePath);
    }
    if (params.get("card_updated") === "true") {
      setCardUpdated(true);
      window.history.replaceState({}, "", basePath);
    }
    // GIVE-2 §4 — the one-tap link. The token leaves the URL immediately: it is
    // single-use and already spent by the time this resolves, and a spent token
    // sitting in somebody's history or in a referrer header is nobody's friend.
    const ex = params.get("express");
    if (ex) {
      window.history.replaceState({}, "", basePath);
      fetch(`${API}/express/${orgSlug}/open`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: ex }),
      })
        .then(r => r.json().then(d => ({ ok: r.ok, d })))
        .then(({ ok, d }) => {
          if (!ok) { setExpressErr(d.message || "That link has expired. Ask for a fresh one."); setExpress(false); return; }
          setExpress(d);
          const i = Number.isInteger(d.defaultIndex) ? d.defaultIndex : 0;
          setExpressAmt((d.amountsCents || [])[i] ?? (d.amountsCents || [])[0] ?? null);
        })
        .catch(() => { setExpressErr("Steward could not reach the server. Please try the link again."); setExpress(false); });
    }
    if (params.get("fundraiser_created") === "true") {
      setJustCreatedEmailSent(params.get("email_sent") === "true");
      // FIX-7 Part 6.2 — the demonstration organisation mails nobody, and the
      // page says what would have arrived instead of showing a failed send.
      setJustCreatedDemoNote(params.get("demo_note") || "");
      window.history.replaceState({}, "", basePath);
    }
    // BUILD-77 Part 6 — the reconnect link: an imported sustainer arriving
    // from the reconnect email lands with their historical amount and
    // frequency prefilled, and the signed token rides the checkout so the
    // new subscription stitches to their EXISTING record (26 months of
    // history stays attached; lifetime value does not reset).
    const rq = params.get("reconnect");
    if (rq) {
      setReconnectToken(rq);
      const rAmt = parseFloat(params.get("amount"));
      const rFreq = params.get("frequency") === "annual" ? "annual" : "monthly";
      setFrequency(rFreq);
      if (rAmt > 0) { setIsCustom(true); setCustomAmt(String(rAmt)); setPreset(null); }
    }
    const url = fundraiserSlug
      ? `${API}/org/${orgSlug}/giving-page/${pageSlug}/fundraiser/${fundraiserSlug}/public`
      : pageSlug
        ? `${API}/org/${orgSlug}/giving-page/${pageSlug}/public`
        : `${API}/org/${orgSlug}/public${membershipsMode || membershipLevelId ? "?memberships=1" : ""}`;
    // BUILD-102 Part 6 — a visitor who already has a side keeps it, and the server
    // serves that variant in ONE round trip. Somebody arriving for the first time
    // fetches without a side, and only if a test is actually running do we assign
    // one and fetch again — so a form with no test never sets a cookie at all.
    const had = currentVariant();
    const withV = v => (v ? url + (url.includes("?") ? "&" : "?") + "v=" + v : url);
    // HARDEN-2: give.html asked for this exact URL while the script downloaded.
    const early = takePrefetched(withV(had));
    (early ? early.then(x => x.data) : fetch(withV(had)).then(r => r.json()))
      .then(async d => {
        if (!d.error && d.givingPage && d.givingPage.abRunning && !had) {
          const v = assignVariant(true);
          if (v === "b") {
            // Only B needs a second fetch: A is what the first one already returned.
            try {
              const again = await fetch(withV("b")).then(r => r.json());
              if (!again.error) d = again;
            } catch { /* keep A rather than showing nothing */ }
          }
        }
        if (d.error) { setPageError(d.error); setPageNotOpen(d.paused ? "paused" : !!d.notOpen); setNotOpenBrand(d.notOpen && d.brand ? d.brand : null); }
        else applyPayload(d, params);
        setPageLoading(false);
      })
      .catch(() => { setPageError("Could not load this donation page."); setPageLoading(false); });
  }, [orgSlug, pageSlug, fundraiserSlug]);

  // BUILD-61 Part 4 — a SIGNED-IN returning donor defaults to their existing
  // arrangement. Identity is established by the portal session (first-party
  // cookie via the /portal-api proxy); this is a donor reading THEIR OWN
  // history. Anonymous visitors get 401 here → no change, so the public page
  // is byte-identical whether or not the email behind it has ever given.
  // PARITY-1 E — asked on every giving page now, only so the form can say who is
  // signed in; the ARRANGEMENT is still applied on the org-wide page only, since
  // a built page has its own amounts. Not asked at all when the portal is off.
  useEffect(() => {
    if (preview || !org || !(org.portalSignIn || membershipsMode)) return;
    if (!maybeSignedIn()) return;   // FIX-57: no donor session, nothing to ask (and no 401)
    let cancelled = false;
    fetch(`${PORTAL_BASE}/${orgSlug}/give-default`, { credentials: "include", headers: { "Content-Type": "application/json" } })
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (cancelled || !d) return;
        if (d.signedInAs) setSignedInAs(String(d.signedInAs).slice(0, 120));
        if (pageSlug || !d.arrangement) return;
        const { frequency: f, amount } = d.arrangement;
        const ladder = f === "monthly" ? (org.theme?.monthlyAmounts || MONTHLY_FALLBACK) : (org.theme?.onetimeAmounts || ONETIME_FALLBACK);
        setFrequency(f);
        if (ladder.includes(amount)) { setPreset(amount); setIsCustom(false); setCustomAmt(""); }
        else { setIsCustom(true); setCustomAmt(String(amount)); setPreset(null); }
        setReturning(true);
      })
      .catch(() => { /* anonymous / no proxy — ignore */ });
    return () => { cancelled = true; };
  }, [org, orgSlug, pageSlug, membershipsMode, sessionTick]);

  // Frequency switch: re-select the second tier of the NEW ladder (never carry
  // the old amount across — a $250 one-time gift is a very different monthly ask).
  function switchFrequency(f) {
    const ladder = f === "monthly" ? th.monthlyAmounts : th.onetimeAmounts;
    setFrequency(f);
    setPreset(ladder[defaultTierIndex(ladder)]);
    setIsCustom(false);
    setCustomAmt("");
  }

  // GIVE-2 §5 — this org's own gross-up, from the rate the public payload
  // carried. Declared above every line that reads it (the TDZ rule).
  const grossUpCents = grossUpWith(org?.feeRate);
  const effectiveAmount = isCustom ? (typedCents(customAmt) || 0) / 100 : (preset || 0);
  const baseCents = Math.round(effectiveAmount * 100);
  const feeCents = baseCents >= 100 ? grossUpCents(baseCents) - baseCents : 0;
  // GIVE-EDIT-1 — a page may hide the fee-cover box; the org's switch still wins.
  const showCoverFees = org?.coverFeesEnabled && giveSpec?.showCoverFee !== false && baseCents >= 100;
  const chargedAmount = showCoverFees && coverFees ? (baseCents + feeCents) / 100 : effectiveAmount;

  const isRecurring = frequency !== "one-time";
  const perLabel = frequency === "monthly" ? "every month" : "every year";
  const annualTotal = frequency === "monthly" ? chargedAmount * 12 : chargedAmount;

  // BUILD-102 Part 2 — ONE POST for both forms. The step form hands over what the
  // donor chose; the existing form hands over its own state. Neither computes a
  // total the server will trust: the server re-derives the charge, re-checks the
  // amount against the form's own list, and decides the designation itself.
  // PARITY-4 Part 2: one token per visit to this form, so the email step's
  // "started" row and the payment are the same row on the server.
  const startToken = useMemo(() => {
    try { const a = new Uint8Array(12); crypto.getRandomValues(a); return Array.from(a, x => x.toString(16).padStart(2, "0")).join(""); }
    catch { return String(Date.now()) + String(Math.random()).slice(2, 10); }
  }, []);
  const postDonation = async (payload) => {
    if (preview || org?.example) return org?.example ? setSubmitErr(org.example) : undefined;   // the editor's preview takes no gift; HONEST-3: nor the demo's example
    setSubmitting(true); setSubmitErr("");
    try {
      const r = await fetch(`${API}/donate/${orgSlug}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          startToken,
          reconnectToken: reconnectToken || undefined,
          givingPageId: givingPage?.id, peerFundraiserId: peerFundraiser?.id,
          showNameToFundraiser: !!(peerFundraiser && showNameToFundraiser),
        }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || "Something went wrong.");
      window.location.href = data.url;
    } catch (err) {
      setSubmitErr(errorMessage(err, "That did not go through. Please try again."));
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (preview || org?.example) return org?.example ? setSubmitErr(org.example) : undefined;   // the editor's preview takes no gift; HONEST-3: nor the demo's example
    if (!firstName.trim() || !lastName.trim() || !email.trim()) {
      setSubmitErr("Please fill in your name and email."); return;
    }
    if (isCustom && !amountsOk(customAmt)) return;
    if (effectiveAmount < 1) { setSubmitErr("Please enter a valid amount."); return; }
    setSubmitting(true); setSubmitErr("");
    try {
      const r = await fetch(`${API}/donate/${orgSlug}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: effectiveAmount, fundId, frequency, firstName, lastName, email, startToken,
          reconnectToken: reconnectToken || undefined,
          givingPageId: givingPage?.id, peerFundraiserId: peerFundraiser?.id,
          showNameToFundraiser: !!(peerFundraiser && showNameToFundraiser),
          showNamePublicly: !!(peerFundraiser && showNamePublicly),
          coverFees: showCoverFees && coverFees,
        }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || "Something went wrong.");
      window.location.href = data.url;
    } catch (e) {
      setSubmitErr(e.message);
      setSubmitting(false);
    }
  };

  const isEmbed = window.self !== window.top;

  const BASE = {
    minHeight: "100vh", background: th.pageBg,
    fontFamily: th.sans,
    display: "flex", flexDirection: "column", alignItems: "center",
    padding: isEmbed ? "20px 16px 40px" : "40px 16px 80px",
  };

  // One card chrome from the org's card-style key (rounded/square/soft-shadow).
  const card = { background: T.white, ...cardChrome(th.cardStyle, T.bg3), padding: "22px 24px" };
  const inp = { ...baseInp, fontFamily: th.sans };

  const monogram = (th.displayName || org?.name || "?").trim().charAt(0).toUpperCase();

  if (pageLoading) return (
    <div style={{ ...BASE, justifyContent: "center" }}>
      <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700;800&family=DM+Serif+Display:ital@0;1&display=swap" rel="stylesheet" />
      <div style={{ width: 32, height: 32, border: "3px solid " + T.bg3, borderTopColor: th.primary, borderRadius: "50%", animation: "sp 0.7s linear infinite" }} />
    </div>
  );

  if (pageError) return <PageNotOpen base={BASE} notOpen={pageNotOpen} brand={notOpenBrand} sentence={pageError} />;   // FLOWS-13: with its header

  // ── GIVE-2 §4 · THE ONE-TAP SCREEN ───────────────────────────────────────
  // It REPLACES the form rather than sitting beside it. A donor who followed a
  // one-tap link has already decided; a page that also shows them a three-step
  // form is a page that has not read its own link. There is no card field here
  // and there never will be: the card lives on the organisation's own Stripe
  // account and is charged by its id.
  if (express !== null && !donated) {
    const ex = express || {};
    const exBase = Math.round(Number(expressAmt) || 0);
    const exFee = exBase >= 100 ? grossUpCents(exBase) - exBase : 0;
    const exCharged = ex.coverFeesEnabled && expressCover ? exBase + exFee : exBase;
    const give = async () => {
      setExpressErr(""); setExpressBusy(true);
      try {
        const r = await fetch(`${API}/express/${orgSlug}/charge`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ session: ex.session, amount: exBase / 100, coverFees: !!(ex.coverFeesEnabled && expressCover) }),
        });
        const d = await r.json();
        if (!r.ok) { setExpressErr(d.message || "That did not go through."); return; }
        setExpressDone(d.message || "Thank you.");
      } catch { setExpressErr("Steward could not reach the server. Nothing has been charged."); }
      finally { setExpressBusy(false); }
    };
    return (
      <div style={{ ...BASE, justifyContent: "center", textAlign: "center" }}>
        <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700;800&family=DM+Serif+Display:ital@0;1&display=swap" rel="stylesheet" />
        <div className="express-card" style={{ ...card, width: "100%", maxWidth: 420, padding: "26px 24px", textAlign: "left" }}>
          {expressDone ? (
            <>
              <div style={{ fontSize: 24, fontWeight: 800, color: T.ink, fontFamily: th.serif, marginBottom: 8 }}>Thank you.</div>
              <div className="express-done" style={{ fontSize: 14, color: T.ink2, lineHeight: 1.6 }}>{expressDone}</div>
              {receiptComing ? <div style={{ fontSize: 13, color: T.ink3, lineHeight: 1.6, marginTop: 10 }}>
                A receipt is on its way to your email.
              </div> : null}
            </>
          ) : express === false ? (
            <>
              <div style={{ fontSize: 20, fontWeight: 800, color: T.ink, fontFamily: th.serif, marginBottom: 8 }}>
                That link has run out
              </div>
              <div className="express-expired" style={{ fontSize: 14, color: T.ink2, lineHeight: 1.6, marginBottom: 14 }}>
                {expressErr || "One-tap links work once, for fifteen minutes."}
              </div>
              <a href={basePath} style={{ display: "inline-block", background: th.primary, color: th.primaryFg,
                   textDecoration: "none", borderRadius: 8, padding: "11px 20px", fontSize: 14, fontWeight: 700 }}>
                Give the usual way
              </a>
            </>
          ) : (
            <>
              <div style={{ fontSize: 22, fontWeight: 800, color: T.ink, fontFamily: th.serif, marginBottom: 6 }}>
                {ex.firstName ? `Welcome back, ${ex.firstName}.` : "Welcome back."}
              </div>
              <div style={{ fontSize: 14, color: T.ink2, lineHeight: 1.6, marginBottom: 16 }}>
                One tap gives to {ex.orgName || org?.name || "this organization"} using
                {" "}{ex.card?.last4 ? `your ${ex.card.brand || "card"} ending ${ex.card.last4}` : "the card you saved"}.
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(96px, 1fr))", gap: 8, marginBottom: 8 }}>
                {(ex.amountsCents || []).map(c => (
                  <button key={c} type="button" className="express-amt" data-cents={c}
                    aria-pressed={expressAmt === c} onClick={() => setExpressAmt(c)}
                    style={{ padding: "12px 0", borderRadius: 8, cursor: "pointer", fontSize: 16, fontWeight: 700,
                             border: "1px solid " + (expressAmt === c ? th.primary : "rgba(0,0,0,0.14)"),
                             background: expressAmt === c ? th.primary : "transparent",
                             color: expressAmt === c ? th.primaryFg : T.ink }}>
                    {fmtAmt(c / 100)}
                  </button>
                ))}
              </div>
              {/* WHERE THESE AMOUNTS CAME FROM, in the server's words. */}
              {ex.amountsSentence ? (
                <div className="express-why" style={{ fontSize: 12, color: T.ink3, marginBottom: 12, lineHeight: 1.5 }}>
                  {ex.amountsSentence}
                </div>
              ) : null}
              {ex.coverFeesEnabled && exBase >= 100 ? (
                <label className="express-cover" style={{ display: "block", fontSize: 13, color: T.ink2, marginBottom: 14 }}>
                  <input type="checkbox" checked={expressCover} onChange={e => setExpressCover(e.target.checked)} />{" "}
                  Add {fmtAmt(exFee / 100)} to cover the card fee.
                  {ex.coverFeeRateSentence ? (
                    <span style={{ display: "block", fontSize: 12, color: T.ink3, marginTop: 3, marginLeft: 22 }}>
                      Card processing is {ex.coverFeeRateSentence}.
                    </span>
                  ) : null}
                </label>
              ) : null}
              {expressErr ? (
                <div className="express-err" style={{ fontSize: 13, color: T.gold, marginBottom: 10, lineHeight: 1.5 }}>{expressErr}</div>
              ) : null}
              <button type="button" className="express-give" onClick={give} disabled={expressBusy || !exBase}
                style={{ width: "100%", padding: "14px 0", borderRadius: 10, border: "none",
                         cursor: expressBusy ? "default" : "pointer", background: th.primary, color: th.primaryFg,
                         fontSize: 16, fontWeight: 700, fontFamily: th.sans, opacity: expressBusy ? 0.6 : 1 }}>
                {expressBusy ? "One moment…" : `Give ${fmtAmt(exCharged / 100)}`}
              </button>
              <a href={basePath} className="express-other" style={{ display: "block", marginTop: 12, fontSize: 13,
                   color: th.primary, textAlign: "center" }}>
                Use a different card or amount
              </a>
              <div style={{ fontSize: 12, color: T.ink3, marginTop: 14, lineHeight: 1.5 }}>
                {ex.definition}
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  if (donated) return (
    <div style={{ ...BASE, justifyContent: "center", textAlign: "center" }}>
      <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700;800&family=DM+Serif+Display:ital@0;1&display=swap" rel="stylesheet" />
      <div style={{ width: 64, height: 64, background: th.primary, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 24 }}>
        <span style={{ fontSize: 28, color: th.primaryFg }}>✓</span>
      </div>
      <div style={{ fontSize: 28, fontWeight: 800, color: T.ink, marginBottom: 10, fontFamily: th.serif }}>
        {joined ? "Welcome" : "Thank you!"}
      </div>
      {/* BUILD-102 Part 5 — THE ORG'S OWN WORDS WHEN THEY WROTE ANY. A form's
          thank-you message is the one place a donor hears the organisation rather
          than the software, so it replaces Steward's sentence rather than sitting
          under it. With nothing written, the fallback says the one thing a donor
          wants to know next: that a receipt is coming. */}
      {!joined && giftSession ? <GiftConfirmation api={API} orgSlug={orgSlug} sessionId={giftSession} color={T.ink} receiptComing={receiptComing} /> : null}
      {joined ? (
        <JoinedWelcome api={API} orgSlug={orgSlug} orgName={org.name} th={th} sessionId={giftSession} back={joined.back} receiptComing={receiptComing} />
      ) : thanks.fromTheOrg ? (
        <div className="thanks-own-words" style={{ fontSize: 16, color: T.ink2, maxWidth: 420, lineHeight: 1.6, whiteSpace: "pre-wrap" }}>
          {thanks.message}
        </div>
      ) : (
        <>
          <div style={{ fontSize: 16, color: T.ink2, marginBottom: 6, display: giftSession ? "none" : undefined }}>
            Your gift to <strong>{org.name}</strong> has been received.
          </div>
          <div className="thanks-fallback" style={{ fontSize: 14, color: T.ink3, maxWidth: 360, lineHeight: 1.6 }}>
            {thanksFallbackSentence({ receipts: receiptComing })}{/* HONEST-12 item 2: Stripe's receipt is named by GiftConfirmation, only when Stripe sends one */}
          </div>
        </>
      )}
      {thanks.redirectUrl ? (
        <div className="thanks-redirect" style={{ marginTop: 18, fontSize: 13, color: T.ink3 }}>
          Taking you back to <a href={thanks.redirectUrl} style={{ color: T.greenDk }}>{new URL(thanks.redirectUrl).hostname}</a> in a moment.
        </div>
      ) : null}
      <ShareRow url={`${window.location.origin}${basePath}${joined ? "?memberships" : ""}`} orgName={org.name} th={th} heading={joined ? "Ask a friend to join" : undefined} />
      {/* ── GIVE-2 §8 · DOES YOUR EMPLOYER MATCH? ─────────────────────────
          The employers THIS organisation knows match, each with the company's
          own form link. Typed by staff: no vendor, no lookup service, no
          guessing, and nothing shown at all until an org has typed one.
          A donor who works at one of these can double the gift they just made
          in about two minutes, which is the highest-return thing this page can
          possibly say to them. */}
      {matchEmployers && matchEmployers.employers.length ? (
        <div className="thanks-match" style={{ marginTop: 28, padding: "16px 22px", background: T.white,
             border: `1px solid ${T.bg2}`, borderRadius: 12, maxWidth: 400, textAlign: "left" }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: T.ink, marginBottom: 6 }}>
            {matchEmployers.heading || "Your gift could be worth twice as much"}
          </div>
          <div style={{ fontSize: 13, color: T.ink2, lineHeight: 1.6, marginBottom: 10 }}>
            These employers match their staff&rsquo;s gifts to {org.name}. If yours is one of them, their own form takes a couple of minutes.
          </div>
          <ul style={{ margin: 0, padding: 0, listStyle: "none" }}>
            {matchEmployers.employers.map(e => (
              <li key={e.name} style={{ fontSize: 13, color: T.ink2, lineHeight: 1.7 }}>
                {e.form_url ? (
                  <a href={e.form_url} target="_blank" rel="noopener noreferrer"
                     style={{ color: T.greenDk, fontWeight: 600 }}>{e.name}</a>
                ) : <strong style={{ color: T.ink }}>{e.name}</strong>}
                {e.ratio ? <span style={{ color: T.ink3 }}> &middot; matches {e.ratio}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {org.givingAccount && (
        <div style={{ marginTop: 28, padding: "16px 22px", background: T.white, border: `1px solid ${T.bg2}`, borderRadius: 12, maxWidth: 400 }}>
          <div style={{ fontSize: 13.5, color: T.ink2, lineHeight: 1.6 }}>
            Want your giving history, receipts, and recurring gifts in one place, for
            every organization you support?
          </div>
          <a href={`/giving#signup&from=${org.slug}`}
            style={{ display: "inline-block", marginTop: 10, background: th.accent, color: th.accentFg, textDecoration: "none", borderRadius: 8, padding: "9px 18px", fontSize: 13, fontWeight: 700 }}>
            Create your free giving account
          </a>
        </div>
      )}
    </div>
  );

  if (cardUpdated) return (
    <div style={{ ...BASE, justifyContent: "center", textAlign: "center" }}>
      <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700;800&family=DM+Serif+Display:ital@0;1&display=swap" rel="stylesheet" />
      <div style={{ width: 64, height: 64, background: th.primary, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 24 }}>
        <span style={{ fontSize: 28, color: th.primaryFg }}>✓</span>
      </div>
      <div style={{ fontSize: 28, fontWeight: 800, color: T.ink, marginBottom: 10, fontFamily: th.serif }}>
        Card updated, thank you!
      </div>
      <div style={{ fontSize: 14, color: T.ink3, maxWidth: 360, lineHeight: 1.6 }}>
        Your recurring gift to <strong>{org.name}</strong> will continue as scheduled. We're grateful for your ongoing support.
      </div>
    </div>
  );

  // A ladder button (per-frequency).
  const ladderBtn = (amt, selected, onClick) => (
    <button key={amt} type="button" onClick={onClick}
      style={{
        background: selected ? th.button : T.bg,
        border: `1.5px solid ${selected ? th.button : T.bg3}`,
        borderRadius: 10, padding: "12px 4px", minHeight: 44,
        color: selected ? th.buttonFg : T.ink2,
        fontSize: 15, fontWeight: 700, cursor: "pointer", transition: "all 0.12s",
      }}>
      ${amt.toLocaleString()}{frequency === "monthly" ? <span style={{ fontSize: 11, fontWeight: 600, opacity: 0.8 }}>/mo</span> : ""}
    </button>
  );

  // PARITY-2 Part 2: one sign-up modal for "Start a fundraiser", "Join a
  // team" and "Join this team", drawn on the campaign page and the team page.
  const openSignup = (teamId = "", joining = false) => { setJoinTeam({ joining, teamId }); setShowStartFundraiser(true); };
  const signupModal = showStartFundraiser && (
    <StartFundraiserModal
      orgSlug={orgSlug} pageSlug={pageSlug} th={th}
      initialTeamId={joinTeam.teamId} joining={joinTeam.joining}
      onClose={() => setShowStartFundraiser(false)}
      onCreated={d => { window.location.href = `${d.publicUrl}?fundraiser_created=true&email_sent=${d.emailSent}`
        + (d.demoNote ? `&demo_note=${encodeURIComponent(d.demoNote)}` : ""); }}
    />
  );
  if (teamSlug && pageSlug && !fundraiserSlug && p2p) return (
    <>{signupModal}<TeamPage orgSlug={orgSlug} pageSlug={pageSlug} teamSlug={teamSlug} th={th} BASE={BASE} card={card} onJoin={id => openSignup(id, true)} /></>
  );
  if (ticketEventId) return <TicketsPage orgSlug={orgSlug} eventId={ticketEventId} th={th} BASE={BASE} card={card} />;
  if (membershipLevelId) return <MembershipPage orgSlug={orgSlug} levelId={membershipLevelId} th={th} BASE={BASE} card={card} />;
  if (membershipsMode) return (
    <Suspense fallback={null}><MembershipsPage orgSlug={orgSlug} th={th} BASE={BASE} card={card} monogram={monogram}
      portalBase={PORTAL_BASE} sessionTick={sessionTick}
      signIn={<>
        <DonorSignIn orgSlug={orgSlug} enabled signedInAs={signedInAs} th={th} returnTo={`/give/${orgSlug}?memberships`} />
        {signInNote && !signedInAs && <div role="status" style={{ fontSize: 13, color: T.ink2, marginBottom: 14 }}>{signInNote}</div>}
      </>} /></Suspense>
  );

  // The form, drawn once and placed by whichever layout the page uses.
  const formNode = (
    <>
      {/* BUILD-95 §5B — THE BUILT PAGE, drawn by the SAME renderer as the
          portal. `builtPage` is null until she publishes one, and then this
          block is simply absent and the page reads exactly as it always did. */}
      {/* BUILD-102 Part 2 — A CONFIGURED FORM IS THREE STEPS. An unconfigured
          page falls through to the single form below, unchanged. `configured` is
          the whole switch, and it is false for every giving page that existed
          before this build. */}
      {giveSpec && giveSpec.configured ? (
        <div id="give-form" style={{ width: "100%", maxWidth: 480, order: formPosition === "top" ? 1 : 3,
                      display: "flex", justifyContent: "center", scrollMarginTop: 16 }}>
          <GiveSteps
            key={JSON.stringify(giveSpec.amount || {})}
            spec={giveSpec}
            impactFor={c => designImpact(givingPage?.design, c)}
            formId={givingPage?.id}
            theme={th}
            coverFeesEnabled={!!org?.coverFeesEnabled && giveSpec.showCoverFee !== false} coverFeesStartChecked={org?.coverFeesStartChecked}
            upsellThresholdCents={givingPage?.upsellThresholdCents}
            upsellMonthlyCents={givingPage?.upsellMonthlyCents}
            feeRateSentence={org?.feeRateSentence} receipts={receiptComing}
            showsRecentGifts={!!peerFundraiser || (Array.isArray(givingPage?.page) && givingPage.page.some(w => w && w.type === "recentgifts"))}
            grossUpCents={grossUpCents}
            submitting={submitting}
            submitErr={submitErr}
            onSubmit={postDonation}
            apiBase={preview ? null : API}   // FLOWS-9: the editor's preview counts no view and records no gift start (a typed email stayed as an abandoned start)
            orgSlug={orgSlug}
            startToken={startToken}
            signIn={<DonorSignIn orgSlug={orgSlug} enabled={!!org?.portalSignIn} signedInAs={signedInAs} th={th} />}
            styles={{
              card,
              inp,
              btn: { width: "100%", padding: "14px 0", borderRadius: 10, border: "none", cursor: "pointer",
                     background: th.primary, color: th.primaryFg, fontSize: 16, fontWeight: 700, fontFamily: th.sans },
              quiet: { background: "none", border: "none", padding: 0, cursor: "pointer",
                       color: th.primary, fontSize: 14, fontWeight: 600, textDecoration: "underline", fontFamily: th.sans },
            }}
          />
        </div>
      ) : null}

      <ExampleNote text={org?.example} />
      {/* Form. FIXED — it is not a widget and cannot be removed, because a
          giving page that stopped taking gifts says nothing on screen. She
          chooses only whether it leads the page or follows the story. */}
      <form id={giveSpec && giveSpec.configured ? undefined : "give-form"} onSubmit={handleSubmit} style={{ width: "100%", maxWidth: 480, scrollMarginTop: 16, display: giveSpec && giveSpec.configured ? "none" : "flex",
                                            flexDirection: "column", gap: 20,
                                            order: formPosition === "top" ? 1 : 3 }}>

        {/* Frequency — FIRST, above the amount. Monthly is pre-selected. */}
        <div style={card}>
          <DonorSignIn orgSlug={orgSlug} enabled={!!org?.portalSignIn} signedInAs={signedInAs} th={th} />
          <div style={{ fontSize: 13, fontWeight: 700, color: T.ink2, marginBottom: 12 }}>How often</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
            {[["monthly", "Monthly"], ["one-time", "One-time"], ["annual", "Annual"]].map(([v, l]) => (
              <button key={v} type="button" onClick={() => switchFrequency(v)}
                style={{
                  position: "relative",
                  background: frequency === v ? th.button : T.bg,
                  border: `1.5px solid ${frequency === v ? th.button : T.bg3}`,
                  borderRadius: 10, padding: "13px 8px",
                  color: frequency === v ? th.buttonFg : T.ink2,
                  fontSize: 14, fontWeight: 700, cursor: "pointer", transition: "all 0.12s",
                }}>
                {l}
              </button>
            ))}
          </div>
          {returning ? (
            <div style={{ marginTop: 10, fontSize: 12.5, color: T.ink2, lineHeight: 1.5 }}>
              Welcome back, we've set this to your current gift to {org.name}. Change anything you like.
            </div>
          ) : frequency === "monthly" && (
            <div style={{ marginTop: 10, fontSize: 12.5, color: T.ink2, lineHeight: 1.5 }}>
              Monthly giving is the steadiest way to support {org.name} and you can change or stop it anytime.
            </div>
          )}
        </div>

        {/* Amount — the per-frequency ladder, second tier pre-selected. */}
        <div style={card}>
          <div style={{ fontSize: 13, fontWeight: 700, color: T.ink2, marginBottom: 12 }}>
            {frequency === "monthly" ? "Monthly amount" : frequency === "annual" ? "Annual amount" : "Donation amount"}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: `repeat(${Math.min(activeLadder.length, 5)}, 1fr)`, gap: 8, marginBottom: 12 }}>
            {activeLadder.map(p => ladderBtn(p, !isCustom && preset === p, () => { setPreset(p); setIsCustom(false); setCustomAmt(""); }))}
          </div>
          <AmountInput placeholder={frequency === "monthly" ? "Custom monthly amount ($)" : "Custom amount ($)"}
            value={customAmt}
            onChange={e => { setCustomAmt(e.target.value); setIsCustom(true); }}
            onFocus={() => setIsCustom(true)}
            style={{ ...inp, border: `1.5px solid ${isCustom ? th.button : T.bg3}`, fontWeight: 700, fontSize: 16 }}
          />
          {/* GIVE-3 — the line the picked amount carries, when the page gave it one. */}
          {designImpact(givingPage?.design, Math.round(effectiveAmount * 100)) ? (
            <div data-testid="impact-line" style={{ marginTop: 10, fontSize: 14, fontWeight: 600, color: T.ink, lineHeight: 1.5 }}>
              {designImpact(givingPage?.design, Math.round(effectiveAmount * 100))}
            </div>
          ) : null}
        </div>

        {/* Donor-covers-fees — optional; it starts as the org set it, unchecked by default. */}
        {showCoverFees && (
          <label style={{ ...card, padding: "16px 20px", display: "flex", alignItems: "flex-start", gap: 12, cursor: "pointer" }}>
            <input type="checkbox" checked={coverFees} onChange={e => setCoverFees(e.target.checked)}
              style={{ marginTop: 3, width: 16, height: 16, accentColor: th.primary, cursor: "pointer", flexShrink: 0 }} />
            <span style={{ fontSize: 13, color: T.ink2, lineHeight: 1.55 }}>
              Add <strong>{fmtFull(feeCents / 100)}</strong> to help cover card-processing costs
              {isRecurring ? ` on each ${frequency === "monthly" ? "monthly" : "annual"} gift` : ""},
              so {org.name} receives your full {fmtFull(effectiveAmount)}.
            </span>
          </label>
        )}

        {/* BUILD-103 — WHETHER THE FUNDRAISER MAY SEE YOUR FIRST NAME. Off
            unless the donor ticks it. A gift through a friend's page is still
            a gift to the organisation, and the friend is not entitled to a
            list of who gave: the organisation has the record either way. */}
        {peerFundraiser && (
          <label style={{ ...card, padding: "16px 20px", display: "flex", alignItems: "flex-start", gap: 12, cursor: "pointer" }}>
            <input type="checkbox" checked={showNameToFundraiser} onChange={e => setShowNameToFundraiser(e.target.checked)}
              data-testid="show-name-to-fundraiser"
              style={{ marginTop: 3, width: 16, height: 16, accentColor: th.primary, cursor: "pointer", flexShrink: 0 }} />
            <span style={{ fontSize: 13, color: T.ink2, lineHeight: 1.55 }}>
              Let {peerFundraiser.name.split(" ")[0]} see my first name, so they can thank me.
              {" "}Leave it unticked and they see the gift without a name. {org.name} has the full record either way.
            </span>
          </label>
        )}
        {/* PARITY-2 Part 2: and whether the first name shows in this page's
            public list of recent donors. A different audience, a different
            answer, its own box, off unless ticked. */}
        {peerFundraiser && (
          <label style={{ ...card, padding: "16px 20px", display: "flex", alignItems: "flex-start", gap: 12, cursor: "pointer" }}>
            <input type="checkbox" checked={showNamePublicly} onChange={e => setShowNamePublicly(e.target.checked)}
              data-testid="show-name-publicly"
              style={{ marginTop: 3, width: 16, height: 16, accentColor: th.primary, cursor: "pointer", flexShrink: 0 }} />
            <span style={{ fontSize: 13, color: T.ink2, lineHeight: 1.55 }}>
              Show my first name in this page&rsquo;s list of recent donors. Leave it unticked and the list says Anonymous.
            </span>
          </label>
        )}

        {/* Fund selector — hidden when the page already designates a fund. */}
        {funds.length > 0 && !givingPage?.fundId && (
          <div style={card}>
            <div style={{ fontSize: 13, fontWeight: 700, color: T.ink2, marginBottom: 12 }}>Where your gift goes (optional)</div>
            <select value={fundId} onChange={e => setFundId(e.target.value)} style={{ ...inp, cursor: "pointer" }}>
              <option value="">Where it's needed most</option>
              {funds.map(f => (
                <option key={f.id} value={f.id}>{f.name}{f.restricted ? " (Restricted)" : ""}</option>
              ))}
            </select>
          </div>
        )}

        {/* Contact info */}
        <div style={card}>
          <div style={{ fontSize: 13, fontWeight: 700, color: T.ink2, marginBottom: 14 }}>About you</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10 }}>
            <input placeholder="First name" value={firstName} onChange={e => setFirstName(e.target.value)} style={inp} required />
            <input placeholder="Last name" value={lastName} onChange={e => setLastName(e.target.value)} style={inp} required />
          </div>
          <input type="email" placeholder="Email address" value={email} onChange={e => setEmail(e.target.value)} style={inp} required />
          <div className="give-email-kept" style={{ fontSize: 12, color: T.ink3, marginTop: 6, lineHeight: 1.5 }}>
            {emailStepSentence(th.displayName || org?.name, { receipts: receiptComing })}
          </div>
        </div>

        {submitErr && (
          <div style={{ background: T.terra100, border: "1px solid "+T.terra200, borderRadius: 10, padding: "10px 14px", fontSize: 13, color: T.terra700 }}>{submitErr}</div>
        )}

        {/* Submit — the button STATES the commitment in full. */}
        <button type="submit" disabled={submitting}
          style={{
            background: submitting ? T.bg3 : th.button,
            border: "none", borderRadius: 14, padding: "16px",
            color: submitting ? T.ink3 : th.buttonFg, fontSize: 16, fontWeight: 800,
            cursor: submitting ? "not-allowed" : "pointer",
            letterSpacing: "-0.01em", transition: "background 0.15s",
          }}>
          {submitting
            ? "Redirecting to Stripe…"
            : effectiveAmount > 0
              ? (isRecurring ? `Give ${fmtAmt(chargedAmount)} ${perLabel}` : `Give ${fmtAmt(chargedAmount)}`)
              : "Enter an amount"}
        </button>

        {/* The recurring disclosure — immediately adjacent to the button, in
            body text a donor actually reads. Nothing about the recurring
            nature is smaller, lighter, or lower-contrast than the amount. */}
        {isRecurring && effectiveAmount > 0 && (
          <div style={{ fontSize: 14, color: T.ink2, lineHeight: 1.6, textAlign: "center", marginTop: -6 }}>
            {frequency === "monthly"
              ? <><strong>{fmtAmt(chargedAmount)} every month until you cancel, {fmtAmt(annualTotal)} a year.</strong> Cancel anytime from your donor account.</>
              : <><strong>{fmtAmt(chargedAmount)} every year until you cancel.</strong> Cancel anytime from your donor account.</>}
          </div>
        )}

        <div style={{ textAlign: "center", fontSize: 11, color: T.ink3, lineHeight: 1.6 }}>
          {th.footerText ? <>{th.footerText}<br /></> : null}
          {/* POLISH-4: said once; where the trust panel says Stripe, this line does not */}
          {/* SAFE-2 item 1: only when Stripe can take the card (org.facts.stripe, server/give/pageLive.js) */}
          {org.facts && org.facts.stripe && <span className="give-stripe-line">Payments are processed securely by Stripe. {org.name} never stores your card details.</span>}
          {th.poweredBy && <><br />Powered by Steward</>}
        </div>
      </form>
    </>
  );

  // The goal bar, drawn once: at the top of a campaign page, or under the
  // story on any other giving page (FIX-15 Part 6).
  const goalBar = () => {
              // GIVE-EDIT-1 — the page's own switch: the goal and its bar off.
              if (givingPage && givingPage.showGoal === false) return null;
              // FIX-70 item 6: goal, raised and givers are the server's one answer
              // (shared/numbers/pageProgress.js), and a page with no goal has no
              // goal bar: a peer-to-peer page keeps its donor count and countdown.
              const pr = givingPage && givingPage.progress;
              const hasBar = !!pr && pr.goal > 0;
              if (!hasBar && !p2p) return null;
              const linked = !!givingPage.campaignId;
              return (
                <div data-testid={hasBar ? "goal-bar" : "page-givers"} style={{ ...card, padding: "18px 22px" }}>
                  {hasBar && <>
                  <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, marginBottom: 10 }}>
                    <div data-testid="goal-raised" style={{ fontSize: 20, fontWeight: 800, color: th.primary, fontFamily: th.serif }}>{fmtMoney(pr.raised)}</div>
                    <div data-testid="goal-of" style={{ fontSize: 13, color: T.ink3 }}>of {fmtMoney(pr.goal)} goal</div>
                  </div>
                    <div style={{ background: T.bg, borderRadius: 99, height: 10, overflow: "hidden" }}>
                      <div style={{ height: "100%", width: `${pr.pct || 0}%`, background: th.primary, borderRadius: 99, transition: "width 0.6s ease" }} />
                    </div>
                  </>}
                  {linked && givingPage.campaignName && (
                    <div style={{ fontSize: 12, color: T.ink3, marginTop: hasBar ? 8 : 0 }}>Gifts here count toward <strong style={{ color: T.ink2 }}>{givingPage.campaignName}</strong>.</div>
                  )}
                  {/* CAMPAIGN-2 — WHAT THE BAR COUNTS, in the server's words.
                      A thermometer is the number a stranger is most likely to
                      doubt, and the two things people assume it leaves out are
                      the two it names: a cheque somebody posted, and a gift
                      given through a supporter's own fundraising page. */}
                  {hasBar && givingPage.goalSentence && (
                    <div className="goal-sentence" style={{ fontSize: 12, color: T.ink3, marginTop: 6, lineHeight: 1.55 }}>
                      {givingPage.goalSentence}
                    </div>
                  )}
                  {/* PARITY-2 Part 2: the donor count and the countdown on a
                      peer-to-peer page, both computed once on the server. */}
                  {p2p && (
                    <div data-testid="p2p-thermo-extra" style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", marginTop: 10, fontSize: 13, color: T.ink2 }}>
                      <span data-testid="p2p-donor-count" title={p2p.donorCountSentence}><strong style={{ color: T.ink }}>{p2p.donorCountLine}</strong></span>
                      {p2p.countdown && <span data-testid="p2p-countdown"><strong style={{ color: T.ink }}>{p2p.countdown}</strong>{p2p.endDate ? ` Closes ${displayDate(p2p.endDate) || p2p.endDate}.` : ""}</span>}
                    </div>
                  )}
                  {p2p && <div style={{ fontSize: 11.5, color: T.ink3, marginTop: 4, lineHeight: 1.5 }}>{p2p.donorCountSentence}</div>}
                  {/* GIVE-3 — donors and days left on a campaign's bar, from the
                      campaign's own figures (numbers.campaignGiftTotals). */}
                  {!p2p && linked && (pr.givers > 0 || givingPage.campaignDaysLeft != null) && (
                    <div data-testid="goal-extra" style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", marginTop: 10, fontSize: 13, color: T.ink2 }}>
                      <span data-testid="goal-donors"><strong style={{ color: T.ink }}>{pr.givers.toLocaleString("en-US")}</strong> {pr.givers === 1 ? "donor" : "donors"}</span>
                      {/* FLOWS-18: the server's one rule (shared/numbers/endsOn.js): the end date reads "Last day", never "0 days left". */}
                      {givingPage.campaignDaysLeft != null && <span data-testid="goal-days" data-ends-state={givingPage.ends?.state || ""}>{givingPage.ends && givingPage.ends.state !== "open"
                        ? <strong style={{ color: T.ink }}>{givingPage.ends.words}</strong>
                        : <><strong style={{ color: T.ink }}>{givingPage.campaignDaysLeft}</strong> {givingPage.campaignDaysLeft === 1 ? "day" : "days"} left</>}</span>}
                    </div>
                  )}
                </div>
              );
  };
  // ── GIVE-3 · A GIVING PAGE THAT LOOKS LIKE THE ORG ──────────────────────
  // Desktop: the photo, the promise and the story on the left, the form in a
  // card that stays in view on the right, the trust panel under it. Phone: a
  // short photo and the headline, then the form, then the story. Three
  // layouts the org picks (shared/givingPageDesign.js). The editor's preview
  // renders exactly this, so what she sees is what a donor gets.
  // POLISH-3 · THE ORG'S OWN DONATION PAGE IS THIS PAGE TOO. /give/<org> drew
  // a narrow stand-in, and so did the editor's Donation form, so the header
  // image, the story, the trust panel and the layout never showed on it. It is
  // now GIVE-3's page in the Story layout (an org-wide page has no layout to
  // pick yet, so Story is the default), its story the org's mission.
  const orgWidePage = !givingPage && !peerFundraiser && !isEmbed && !pageSlug && org ? {
    title: `Give to ${org.name}`, story: org.mission || "", imageUrl: null, cover: null, page: null,
    showGoal: false, design: { layout: "story" },
  } : null;
  const g3Page = givingPage || orgWidePage;
  if (peerFundraiser && givingPage?.look?.tokens && givingPage.look.key !== "classic" && !isEmbed) return (<Suspense fallback={null}><P2PLook givingPage={givingPage} org={org} fundraiser={peerFundraiser} impactFor={c => designImpact(givingPage.design, c)} submitting={submitting} submitErr={submitErr || (org?.example || "")} onSubmit={postDonation} onShowNameToFundraiser={setShowNameToFundraiser} /></Suspense>);   // DONOR-2
  if (g3Page && !peerFundraiser && !isEmbed) {
    const givingPage = g3Page;   // the page being drawn: a giving page, or the org's own
    const design = givingPage.design || {};
    const layout = layoutFor(design, givingPage);
    const facts = org.facts || {};
    const trust = trustLines(facts, design);
    const ways = waysLines(facts, design);
    const built = Array.isArray(givingPage.page) ? givingPage.page.filter(Boolean) : [];
    const heroW = built.find(w => w.type === "hero") || null;
    const bodyWidgets = built.filter(w => w !== heroW);
    const headline = (heroW && String(heroW.heading || "").trim()) || givingPage.title;
    const hasRichtext = bodyWidgets.some(w => w.type === "richtext");
    const paras = hasRichtext ? [] : storyParagraphs(givingPage.story);
    const shownParas = storyOpen ? paras : paras.slice(0, READ_MORE_AFTER);
    const cover = givingPage.cover || givingPage.imageUrl || (heroW && heroW.image) || null;
    const impacts = Object.entries(design.impact || {}).map(([c, line]) => [Number(c), line]).sort((x, y) => x[0] - y[0]);
    const showGoalBar = givingPage.showGoal !== false && (givingPage.progress ? givingPage.progress.goal > 0 || !!p2p : false);   // FIX-70 item 6: no goal, no goal bar
    const pick = preview && preview.onPick ? (e) => {
      const el = e.target.closest && e.target.closest("[data-edit]");
      if (!el) return;
      // FLOWS-9 (W-1113-Fundraising-36): a box, a choice or a field in the
      // preview works as it does on the live page (Cover fees toggles and the
      // total moves). Only a click on plain page text is taken as "edit this".
      // Two things undid a click on a box: preventDefault cancelled the toggle,
      // and onPick's state update re-rendered the page in this capture phase,
      // before the click reached the box, so React put the box back unticked
      // and never called its onChange. A control's click is left to do its own
      // work first, and the editor opens its section after it.
      const field = el.getAttribute("data-edit");
      if (e.target.closest && e.target.closest("input, label, select, textarea, button")) { setTimeout(() => preview.onPick(field), 0); return; }
      e.preventDefault();
      preview.onPick(field);
    } : undefined;
    // DONOR-1 — one of the four looks; Classic (no look) falls through to the page below, byte for byte as it was.
    if (givingPage.look && givingPage.look.key !== "classic" && givingPage.look.tokens) return (<Suspense fallback={null}><LookPage givingPage={givingPage} org={org} look={givingPage.look}
      spec={giveSpec} impacts={impacts} impactFor={c => designImpact(design, c)} headline={headline} lede={String(givingPage.story || "").trim()} submitting={submitting} submitErr={submitErr || (org?.example || "")} onSubmit={postDonation} preview={preview} InlineText={InlineText} INLINE_CSS={INLINE_CSS} pick={pick} /></Suspense>);
    const ptv = th.pageTheme || null;
    const vars = {
      ...(ptv ? { "--g3-radius": ptv.radius + "px", "--g3-btn-radius": ptv.buttonRadius + "px" } : {}),
      "--g3-bg": th.pageBg, "--g3-white": T.white, "--g3-hair": T.bg3, "--g3-ink": T.ink, "--g3-ink2": T.ink2,
      "--g3-muted": T.ink3, "--g3-primary": th.primary, "--g3-button": th.button, "--g3-serif": th.serif, "--g3-sans": th.sans,
    };
    const brandLogo = th.logo ? <img src={th.logo} alt={th.displayName || org.name} onError={e => { e.target.style.display = "none"; }} /> : null;
    // POLISH-3: the header image from Design, at the focus and zoom she set,
    // as the portal draws it (PortalBanner, the same crop math), across the top.
    const headerBanner = th.headerImage ? (
      <div className="g3-header" data-testid="page-header-image" data-edit="header">
        <PortalBanner url={th.headerImage} focal={th.headerFocal} crop={th.headerCrop} bandColor={th.primary} ratio={PORTAL_HEADER_RATIO} scrim={false} priority alt="" />
      </div>
    ) : null;
    // EDITOR-1: in the editor the photo carries its tools (replace, focus),
    // and the headline and story are typed where they show.
    const tools = preview && preview.photoTools ? preview.photoTools(!!cover) : null;
    // PAGES-1: never an empty colored block. With no photo the page shows the
    // logo on the brand color only when there IS a logo; with neither, the
    // public page shows nothing here and the editor a dashed "Add a cover photo".
    const photo = cover ? (
      <div className="g3-photo" data-edit="photo" style={tools ? { position: "relative" } : undefined}><Picture value={cover} alt={givingPage.title} ratio="16 / 9" radius={16} width={1280} testid="page-cover" />{tools}</div>
    ) : brandLogo && !headerBanner ? (
      <div className="g3-fill" data-edit="photo" style={tools ? { position: "relative" } : undefined}>{brandLogo}{tools}</div>
    ) : tools ? (
      <div className="g3-addphoto" data-edit="photo" data-editor-only="" data-testid="add-cover-photo" style={{ position: "relative" }}><span>Add a cover photo</span>{tools}</div>
    ) : null;
    const onText = preview && preview.onText;
    return (
      <div className={"g3 g3-" + layout + (trust.some(l => l.key === "stripe") ? " g3-trust-stripe" : "") + (ptv ? " g3-themed g3-btn-" + ptv.button + (ptv.sections === "dark" ? " g3-dark" : "") : "")} data-testid="giving-page" data-layout={layout} style={vars} onClickCapture={pick}>
        <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700;800&family=DM+Serif+Display:ital@0;1&display=swap" rel="stylesheet" />
        <style>{G3_CSS}</style>
        {onText && <style data-editor-only="">{INLINE_CSS}</style>}
        {signupModal}
        {layout === "simple" && !headerBanner ? (
          <div className="g3-band" data-edit="photo">{brandLogo || <span className="g3-bar-name" style={{ color: th.primaryFg }}>{th.displayName || org.name}</span>}</div>
        ) : (
          <div className="g3-bar">{brandLogo}{!brandLogo && <span className="g3-bar-name">{th.displayName || org.name}</span>}</div>
        )}
        {headerBanner}
        <div className="g3-wrap">
          {layout === "campaign" && showGoalBar && (
            <div className="g3-campaign-goal" data-testid="campaign-top" data-edit="goal" style={{ marginBottom: 24 }}>{goalBar()}</div>
          )}
          <div className="g3-grid">
            <div className="g3-top">
              {layout !== "simple" && photo}
              <div className="g3-org">{org.name}</div>
              {onText
                ? <InlineText as="h1" className="g3-h1" field="headline" testid="inline-headline" value={headline} placeholder="Your headline" label="Headline" onChange={t => onText("headline", t)} />
                : <h1 className="g3-h1" data-edit="headline">{headline}</h1>}
            </div>
            <div className="g3-side">
              {preview && giveSpec && giveSpec.amount && giveSpec.amount.liveSentence && (
                <div data-testid="preview-live-amounts" style={{ fontSize: 12.5, lineHeight: 1.5, color: T.ink, background: T.white, border: "1px solid " + T.gold, borderLeft: "3px solid " + T.gold, borderRadius: 8, padding: "8px 12px", marginBottom: 10 }}>{giveSpec.amount.liveSentence}</div>
              )}
              <div className="g3-formcard" data-edit="amounts">{formNode}</div>
              {trust.length > 0 && (
                <div className="g3-trust" data-testid="trust-panel" data-edit="trust">
                  {trust.map(l => (
                    <div key={l.key} className="g3-trust-line" data-trust={l.key}>
                      {l.href ? <a href={l.href} target={l.href.startsWith("http") ? "_blank" : undefined} rel="noopener noreferrer">{l.text}</a> : <span>{l.text}</span>}
                    </div>
                  ))}
                </div>
              )}
              {ways.length > 0 && (
                <div className="g3-ways" data-testid="other-ways" data-edit="ways">
                  <div className="g3-label">Other ways to give</div>
                  {ways.map(w => <p key={w.key} data-way={w.key}>{w.text}</p>)}
                </div>
              )}
            </div>
            {layout !== "simple" && (
              <div className="g3-body">
                {/* PAGES-1: a blank story is a dashed "Add your story" box in the
                    editor and nothing at all on the public page. */}
                {onText && !hasRichtext && (
                  <InlineText as="div" className={"g3-story" + (String(givingPage.story || "").trim() ? "" : " g3-story-empty")} field="story" testid="inline-story" multiline value={givingPage.story || ""}
                    placeholder="Add your story: what this gift makes possible, in your own words." label="The story" onChange={t => onText("story", t)} />
                )}
                {!onText && paras.length > 0 && (
                  <div className="g3-story" data-edit="story">
                    {shownParas.map((t, i) => <p key={i}>{t}</p>)}
                    {paras.length > READ_MORE_AFTER && (
                      <button type="button" className="g3-more" data-testid="read-more" onClick={() => setStoryOpen(o => !o)}>
                        {storyOpen ? "Show less" : "Read more"}
                      </button>
                    )}
                  </div>
                )}
                {bodyWidgets.length > 0 && (
                  <div className="pt-page" data-edit="blocks" style={{ width: "100%", marginTop: paras.length ? 18 : 0 }}>
                    <PageRenderer page={{ widgets: bodyWidgets }} ctx={{ me: null, theme: th, orgSlug: org?.org_slug || org?.slug }} decorate={preview ? preview.decorate : undefined} />
                  </div>
                )}
                {preview && preview.afterBlocks}
                {impacts.length > 0 && (
                  <ul className="g3-impact" data-testid="impact-list" data-edit="amounts">
                    {impacts.map(([c, line]) => <li key={c}><b>{fmtAmt(c / 100)}</b> {line}</li>)}
                  </ul>
                )}
                {layout === "story" && showGoalBar && <div style={{ marginTop: 22 }} data-edit="goal">{goalBar()}</div>}
                {/* PARITY-2 Part 1's give hub, on the org's own page only. */}
                {orgWidePage && Array.isArray(org.ways) && org.ways.length > 0 && (
                  <div data-testid="ways-to-give" style={{ marginTop: 24 }}>
                    <div className="g3-label">More ways to give</div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                      {org.ways.map(w => (
                        <a key={w.kind + w.href} href={w.href} data-kind={w.kind} style={{ ...card, padding: "14px 18px", textDecoration: "none", display: "block" }}>
                          <div style={{ fontSize: 15, fontWeight: 700, color: th.primary }}>
                            {w.title}{w.date ? <span style={{ fontWeight: 500, color: T.ink3 }}> · {displayDate(w.date)}</span> : null}
                          </div>
                          <div style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5, marginTop: 3 }}>{w.sentence}</div>
                        </a>))}
                    </div>
                  </div>
                )}
                {p2p && (
                  <div data-testid="p2p-entries" style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 16, padding: "16px 20px", marginTop: 18 }}>
                    <div style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5, marginBottom: 10 }}>
                      Raise money with your own page and share it with the people you know{p2p.teamCount ? ", or join a team" : ""}.
                      {p2p.requiresApproval ? ` ${org.name} looks at each new page before it goes live.` : ""}
                    </div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button type="button" data-testid="p2p-start" onClick={() => openSignup("", false)}
                        style={{ background: th.button, border: "none", borderRadius: 10, padding: "10px 16px", color: th.buttonFg, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
                        Start a fundraiser
                      </button>
                      {p2p.teamCount > 0 && (
                        <button type="button" data-testid="p2p-join" onClick={() => openSignup("", true)}
                          style={{ background: T.white, border: "1px solid " + th.button, borderRadius: 10, padding: "10px 16px", color: T.ink, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
                          Join a team
                        </button>
                      )}
                    </div>
                  </div>
                )}
                {p2p && (
                  <P2PBoard orgSlug={orgSlug} pageSlug={pageSlug} th={th} card={card}
                    individuals={peerFundraisersSummary?.leaderboard || []} individualCount={peerFundraisersSummary?.count || 0}
                    teams={p2p.teams || []} teamCount={p2p.teamCount || 0} sentence={p2p.leaderboardSentence}
                    onJoin={id => openSignup(id, true)} />
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={BASE}>
      <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700;800&family=DM+Serif+Display:ital@0;1&display=swap" rel="stylesheet" />
      <style>{`@keyframes sp{to{transform:rotate(360deg)}}`}</style>

      {signupModal}

      {/* Header — hidden when embedded in an iframe. Three variants: a peer
          fundraiser's own personal page, a parent Giving Page, or the generic
          org-wide page — in that priority order. All carry the org's identity. */}
      {!isEmbed && (
        peerFundraiser ? (
          <div style={{ width: "100%", maxWidth: 480, marginBottom: 28 }}>
            {justCreatedEmailSent !== null && (
              justCreatedDemoNote ? (
                <div data-testid="fundraiser-demo-note" style={{ background: T.bg2, border: "1px solid " + T.bg3, borderRadius: 12, padding: "10px 14px", fontSize: 12, color: T.ink2, marginBottom: 14 }}>
                  Your fundraiser is live. {justCreatedDemoNote}
                </div>
              ) : justCreatedEmailSent ? (
                <div style={{ background: th.primary + "10", border: "1px solid " + th.primary + "30", borderRadius: 12, padding: "10px 14px", fontSize: 12, color: T.ink2, marginBottom: 14 }}>
                  Your fundraiser is live. Check your email for a link to manage it later: bookmark it, there is no password.
                </div>
              ) : (
                <div style={{ background: T.terra100, border: "1px solid "+T.terra200, borderRadius: 12, padding: "10px 14px", fontSize: 12, color: T.terra700, marginBottom: 14 }}>
                  Your fundraiser is live. We could not send your management email, so contact {org.name} directly if you need to update your page later.
                </div>
              )
            )}
            {givingPage && (
              <a href={`/give/${orgSlug}/${pageSlug}`} style={{ display: "inline-block", fontSize: 12, fontWeight: 700, color: th.primary, textDecoration: "none", marginBottom: 10 }}>
                ← Part of {givingPage.title}
              </a>
            )}
            {(peerFundraiser.cover || peerFundraiser.imageUrl) && (
              <div style={{ marginBottom: 20 }}><Picture value={peerFundraiser.cover || peerFundraiser.imageUrl} alt={peerFundraiser.name} ratio="16 / 9" radius={16} testid="page-cover" /></div>
            )}
            <div style={{ textAlign: "center", marginBottom: 18 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: T.ink3, marginBottom: 6 }}>Fundraising for {org.name}</div>
              <h1 style={{ margin: 0, fontSize: 26, fontWeight: 800, color: T.ink, fontFamily: th.serif, letterSpacing: "-0.02em" }}>
                {peerFundraiser.name}'s Fundraiser
              </h1>
              {/* PARITY-2 Part 2: the team badge opens the team's page. */}
              {peerFundraiser.team && (
                <a href={`/give/${orgSlug}/${pageSlug}?team=${encodeURIComponent(peerFundraiser.team.slug)}`} data-testid="p2p-team-badge"
                  style={{ display: "inline-block", marginTop: 8, padding: "4px 12px", borderRadius: 99, border: "1px solid " + T.bg3,
                           background: T.white, fontSize: 12, fontWeight: 700, color: T.ink, textDecoration: "none" }}>
                  Team: {peerFundraiser.team.name}
                </a>
              )}
              {peerFundraiser.story && (
                <p style={{ margin: "10px 0 0", fontSize: 14, color: T.ink2, lineHeight: 1.65, textAlign: "left" }}>{peerFundraiser.story}</p>
              )}
            </div>
            <div style={{ ...card, padding: "18px 22px" }}>
              <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, marginBottom: 10 }}>
                <div style={{ fontSize: 20, fontWeight: 800, color: th.primary, fontFamily: th.serif }}>{fmtMoney(peerFundraiser.raisedAmount)}</div>
                {peerFundraiser.personalGoalAmount > 0 && <div style={{ fontSize: 13, color: T.ink3 }}>of {fmtMoney(peerFundraiser.personalGoalAmount)} goal</div>}
              </div>
              <ProgressBar raised={peerFundraiser.raisedAmount} goal={peerFundraiser.personalGoalAmount} th={th} />
              {/* PARITY-2 Part 2: what the bar counts, how many people gave,
                  and how long is left, in the server's words. */}
              <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", marginTop: 10, fontSize: 13, color: T.ink2 }}>
                {peerFundraiser.donorCountLine && <strong data-testid="p2p-fundraiser-donors" style={{ color: T.ink }}>{peerFundraiser.donorCountLine}</strong>}
                {peerFundraiser.countdown && <span data-testid="p2p-countdown"><strong style={{ color: T.ink }}>{peerFundraiser.countdown}</strong></span>}
              </div>
              {peerFundraiser.raisedSentence && <div style={{ fontSize: 12, color: T.ink3, marginTop: 6, lineHeight: 1.55 }}>{peerFundraiser.raisedSentence}</div>}
              <a href="#give-form" data-testid="p2p-donate"
                onClick={e => { const f = document.getElementById("give-form"); if (f) { e.preventDefault(); f.scrollIntoView({ behavior: "smooth", block: "start" }); } }}
                style={{ display: "block", textAlign: "center", marginTop: 14, background: th.button, color: th.buttonFg, borderRadius: 10,
                         padding: "12px 0", fontSize: 15, fontWeight: 700, textDecoration: "none", fontFamily: th.sans }}>
                Donate
              </a>
            </div>
            <RecentDonors rows={peerFundraiser.recentDonors} sentence={peerFundraiser.recentDonorsSentence} card={card} />
            {peerFundraiser.share && (
              <div style={{ display: "flex", justifyContent: "center" }}>
                <ShareRow url={peerFundraiser.share.copy} orgName={org.name} th={th} p2pShare={peerFundraiser.share}
                  heading={`Share ${peerFundraiser.name.split(" ")[0]}'s page`} />
              </div>
            )}
          </div>
        ) : givingPage ? (
          <>
          {/* FIX-41, FIX-45: the cover leads the page in a fixed 16:9 box, built
              or not, unless the page already opens with a picture block of its
              own. Its own block at order 0, above the form (order 1 when the
              form leads) and the story (order 2): inside the story column it
              rendered BELOW the form, though the editor calls it the picture at
              the top. */}
          {(givingPage.cover || givingPage.imageUrl) && !(Array.isArray(givingPage.page) && givingPage.page[0] && givingPage.page[0].type === "hero" && givingPage.page[0].image) && (
            <div data-testid="page-cover-top" style={{ width: "100%", maxWidth: 480, marginBottom: 20, order: 0 }}>
              <Picture value={givingPage.cover || givingPage.imageUrl} alt={givingPage.title} ratio="16 / 9" radius={16} testid="page-cover" />
            </div>
          )}
          {isCampaignPage && (
            <div data-testid="campaign-top" style={{ width: "100%", maxWidth: 480, marginBottom: 20, order: 0 }}>
              {builtHero || (
                <div style={{ textAlign: "center", marginBottom: 14 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: T.ink3, marginBottom: 6 }}>{org.name}</div>
                  <h1 style={{ margin: 0, fontSize: 26, fontWeight: 800, color: T.ink, fontFamily: th.serif, letterSpacing: "-0.02em" }}>{givingPage.title}</h1>
                </div>
              )}
              {goalBar()}
              <a href="#give-form" data-testid="campaign-give"
                onClick={e => { const f = document.getElementById("give-form"); if (f) { e.preventDefault(); f.scrollIntoView({ behavior: "smooth", block: "start" }); } }}
                style={{ display: "block", textAlign: "center", marginTop: 12, background: th.button, color: th.buttonFg, borderRadius: 10,
                         padding: "13px 0", fontSize: 16, fontWeight: 700, textDecoration: "none", fontFamily: th.sans }}>
                Give now
              </a>
              {/* PARITY-2 Part 2: the two ways in, above the fold too, so
                  nobody has to scroll past the form to find them. */}
              {p2p && (
                <div data-testid="p2p-top-entries" style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <button type="button" onClick={() => openSignup("", false)}
                    style={{ flex: 1, background: T.white, border: "1px solid " + th.button, borderRadius: 10, padding: "11px 0", color: T.ink, fontSize: 14, fontWeight: 700, cursor: "pointer", fontFamily: th.sans }}>
                    Start a fundraiser
                  </button>
                  {p2p.teamCount > 0 && (
                    <button type="button" onClick={() => openSignup("", true)}
                      style={{ flex: 1, background: T.white, border: "1px solid " + th.button, borderRadius: 10, padding: "11px 0", color: T.ink, fontSize: 14, fontWeight: 700, cursor: "pointer", fontFamily: th.sans }}>
                      Join a team
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          <div style={{ width: "100%", maxWidth: 480, marginBottom: 28, order: 2 }}>
            {builtPage}
            {!builtPage && (
              <div style={{ textAlign: "center", marginBottom: 18 }}>
                {!isCampaignPage && <>
                <div style={{ fontSize: 12, fontWeight: 700, color: T.ink3, marginBottom: 6 }}>{org.name}</div>
                <h1 style={{ margin: 0, fontSize: 26, fontWeight: 800, color: T.ink, fontFamily: th.serif, letterSpacing: "-0.02em" }}>
                  {givingPage.title}
                </h1>
                </>}
                {givingPage.story && (
                  <p style={{ margin: "10px 0 0", fontSize: 14, color: T.ink2, lineHeight: 1.65, textAlign: "left" }}>{givingPage.story}</p>
                )}
              </div>
            )}
            {!isCampaignPage && goalBar()}

            {/* PARITY-2 Part 2: TWO WAYS IN, and only on a peer-to-peer page
                (the button used to show on every giving page, where the
                server then refused the sign-up). */}
            {p2p && (
              <div data-testid="p2p-entries" style={{ background: th.primary + "10", border: "1px solid " + th.primary + "30", borderRadius: 16, padding: "16px 20px", marginTop: 14 }}>
                <div style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5, marginBottom: 10 }}>
                  Raise money with your own page and share it with the people you know{p2p.teamCount ? ", or join a team" : ""}.
                  {p2p.requiresApproval ? ` ${org.name} looks at each new page before it goes live.` : ""}
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button type="button" data-testid="p2p-start" onClick={() => openSignup("", false)}
                    style={{ background: th.button, border: "none", borderRadius: 10, padding: "10px 16px", color: th.buttonFg, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
                    Start a fundraiser
                  </button>
                  {p2p.teamCount > 0 && (
                    <button type="button" data-testid="p2p-join" onClick={() => openSignup("", true)}
                      style={{ background: T.white, border: "1px solid " + th.button, borderRadius: 10, padding: "10px 16px", color: T.ink, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
                      Join a team
                    </button>
                  )}
                </div>
              </div>
            )}

            {p2p && (
              <P2PBoard orgSlug={orgSlug} pageSlug={pageSlug} th={th} card={card}
                individuals={peerFundraisersSummary?.leaderboard || []} individualCount={peerFundraisersSummary?.count || 0}
                teams={p2p.teams || []} teamCount={p2p.teamCount || 0} sentence={p2p.leaderboardSentence}
                onJoin={id => openSignup(id, true)} />
            )}
          </div>
          </>
        ) : (
          // Org-wide page identity. There is ALWAYS a designed identity band —
          // the org's banner (with its focal point), or, on day one when an org
          // has no logo and no photo (the most common state, and the one seen
          // least), a SOLID COLOR BAND carrying an intentional serif monogram.
          // Never an empty header, a grey box, a placeholder photo, or generated
          // art (standing rule) — the unthemed default must read as chosen.
          <div style={{ width: "100%", maxWidth: 480, marginBottom: 32 }}>
            {th.headerImage ? (
              // (a) real banner photo → image band, then a small identity chip.
              <>
                <img src={th.headerImage} alt={th.displayName || org.name}
                  style={{ width: "100%", height: "min(30vh, 220px)", objectFit: "cover", objectPosition: `${th.headerFocal.x * 100}% ${th.headerFocal.y * 100}%`, borderRadius: 16, marginBottom: 18, display: "block" }}
                  onError={e => { e.target.style.display = "none"; }}
                />
                <div style={{ textAlign: "center" }}>
                  {th.logo ? (
                    <img src={th.logo} alt={th.displayName || org.name}
                      style={{ maxHeight: 52, maxWidth: 220, objectFit: "contain", margin: "0 auto 14px", display: "block" }}
                      onError={e => { e.target.style.display = "none"; }} />
                  ) : (
                    <div style={{ width: 46, height: 46, background: th.primary, borderRadius: 13, display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 14px" }}>
                      <span style={{ fontFamily: th.serif, fontSize: 24, fontWeight: 700, color: th.primaryFg, lineHeight: 1 }}>{monogram}</span>
                    </div>
                  )}
                </div>
              </>
            ) : (
              // (b) the designed neutral: a solid identity band in the org's own
              // color carries a logo, or a large serif monogram in a soft ring.
              <div style={{ width: "100%", height: 156, borderRadius: 18, background: th.primary, display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 22, boxShadow: "inset 0 -40px 60px -40px rgba(0,0,0,0.28)" }}>
                {th.logo ? (
                  <img src={th.logo} alt={th.displayName || org.name}
                    style={{ maxHeight: 72, maxWidth: 260, objectFit: "contain", display: "block" }}
                    onError={e => { e.target.style.display = "none"; }} />
                ) : (
                  <div style={{ width: 84, height: 84, borderRadius: 22, border: `2px solid ${th.primaryFg}59`, display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <span style={{ fontFamily: th.serif, fontSize: 44, fontWeight: 700, color: th.primaryFg, lineHeight: 1 }}>{monogram}</span>
                  </div>
                )}
              </div>
            )}
            <div style={{ textAlign: "center" }}>
              <h1 style={{ margin: 0, fontSize: 27, fontWeight: 800, color: T.ink, fontFamily: th.serif, letterSpacing: "-0.02em", lineHeight: 1.15 }}>
                Give to {org.name}
              </h1>
              {org.mission && (
                <p style={{ margin: "10px auto 0", fontSize: 14.5, color: T.ink3, maxWidth: 400, lineHeight: 1.65 }}>{org.mission}</p>
              )}
            </div>
          </div>
        )
      )}

      {formNode}

      {/* PARITY-2 Part 1: THE GIVE HUB. The org's other open doors, from the
          one server list (waysToGive.js), on the org-wide page only: a campaign
          or a fundraiser's page is about that one thing. */}
      {!pageSlug && !isEmbed && Array.isArray(org.ways) && org.ways.length > 0 && (
        <div data-testid="ways-to-give" style={{ width: "100%", maxWidth: 480, marginTop: 28, order: 4 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: T.ink2, marginBottom: 10 }}>More ways to give</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {org.ways.map(w => (
              <a key={w.kind + w.href} href={w.href} data-kind={w.kind}
                style={{ ...card, padding: "14px 18px", textDecoration: "none", display: "block" }}>
                <div style={{ fontSize: 15, fontWeight: 700, color: th.primary }}>
                  {w.title}{w.date ? <span style={{ fontWeight: 500, color: T.ink3 }}> · {displayDate(w.date)}</span> : null}
                </div>
                <div style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5, marginTop: 3 }}>{w.sentence}</div>
              </a>))}
          </div>
        </div>
      )}
    </div>
  );
}
