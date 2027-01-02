import { useState, useEffect, useMemo, useRef } from "react";
import { fundsToOffer } from "../lib/fundsToOffer";   // FIX-170: funds put away are not offered
import { createPortal } from "react-dom";
import { MailTypeSwitches } from "./MailTypes";   // SEND-GATE-2: the same switch as Settings
import { currentRole } from "../lib/viewOnly";
import { apiFetch } from "../api";
import { useLive, useLiveRev } from "../lib/liveRead";   // FRESH-3
import { T, alpha, fmtFull, interactive, EmptyState, Modal } from "./shared";
import { askConfirm } from "./ConfirmDialog";
import { askSendPlan } from "./SendPlanDialog";   // SENDS-2: more than one person, the list first
import { censusById } from "../../../shared/numberCensus.js";
import { errorMessage } from "../lib/domainError";
import { urlParam, dropUrlParam } from "../lib/appUrls";
import { displayOrgDateShort } from "../lib/orgDay";
import { orgTodayCivil } from "../lib/orgToday";
import { DonorLink } from "./RecordLink";
import { Figure, FigureContext } from "./Figure";
import { countLabel, plural } from "../../../shared/countWords";
import { fundLabel } from "../../../shared/giftWords.js";   // FEEL-1: one name for "no fund"
import DateInput from "./inputs/LazyDateInput";   // POLISH-6: the one date box, loaded when first shown
import { cancelPlan, notified, pressPlan as press } from "../lib/cancelPlan";   // FIX-161: one confirm and one cancel
import AmountInput from "./inputs/AmountInput";   // FIX-70 item 4: the one money box
import { amountsOk } from "../lib/amountInput";


// BUILD-57 Part 1 — the recurring-giving surface a development office manages
// from. Two exports: RecurringView (the full Fundraising → Recurring page:
// movement summary, at-risk queue first, the roster, every staff action) and
// DashboardRecurring (the Home tab: EXCEPTIONS ONLY — counts and a path into
// this page, never a second copy of the roster).
//
// The pre-answered action rule (BUILD-57): anything that can MOVE MONEY
// (create / amount / frequency / card) is an INVITATION the donor completes;
// pause / resume / cancel / fund designation are staff-direct. Cancel is
// never blocked by read-only state — a donor asking to stop is honored.

const STATUS_META = {
  past_due: { label: "Past due", color: T.onBrass, bg: T.gold500, border: T.gold500 },
  pending: { label: "Pending donor action", color: T.onBrass, bg: T.gold500, border: T.gold500 },
  paused: { label: "Paused", color: T.ink, bg: T.white, border: T.ink3 },
  active: { label: "Active", color: T.onFill, bg: T.greenDk, border: T.greenDk },
  // NUMBERS-13 item 2: an offline plan 7+ days late is Past due (the same word and filter as a failed card); inside
  // the 7 days it is Waiting, and its sentence (the pill's title) says a person has that long to record the gift.
  waiting: { label: "Waiting on a gift", color: T.onBrass, bg: T.gold500, border: T.gold500 },
  canceled: { label: "Canceled", color: T.ink, bg: T.white, border: T.ink3 },
  // MONEY-3 item 1: the first card payment was declined, so the plan never started and nothing is in Stripe.
  declined: { label: "Card declined, never started", color: T.onBrass, bg: T.gold500, border: T.gold500 },
};

// FIX-2 finding 10 — the one formatter, never a Date in some timezone.
// SWEEP-6: a blank says what is true there ("No date"), never "Not set".
// POLISH-14 item 2: these are moments (next charge, started, failed), read on the org's day, the year only when it isn't this year.
const fmtDate = iso => (iso && displayOrgDateShort(iso, orgTodayCivil())) || "No date";
const per = interval => ({ year: "/yr", quarter: "/qtr", week: "/wk" })[interval] || "/mo";
const money = n => n == null ? "No amount" : fmtFull(n);

function StatusPill({ status }) {
  const m = STATUS_META[status] || STATUS_META.active;
  return (
    <span style={{ display: "inline-block", padding: "3px 10px", borderRadius: 999, fontSize: 11, fontWeight: 700, color: m.color, background: m.bg, border: `1px solid ${m.border}`, whiteSpace: "nowrap" }}>
      {m.label}
    </span>
  );
}

// ── The movement summary: MRR, the waterfall, 12-month retention ───────────
// Involuntary (card failure) and voluntary (stopped on purpose, whoever did it) churn render as
// SEPARATE rows always — one is a technical problem you can fix, the other a
// relationship problem you can't. Never collapse them.
function MovementSummary({ movement, listSentence }) {
  if (!movement) return null;
  const w = movement.waterfall || {};
  const row = (label, entry, sign, color) => {
    const amt = entry?.amount || 0;
    const count = entry?.count || 0;
    return (
      <div key={label} style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, padding: "3px 0" }}>
        <span style={{ fontSize: 12.5, color: T.ink2 }}>{label}{count ? <span style={{ color: T.ink3 }}> · {count}</span> : null}</span>
        <span style={{ fontSize: 13, fontWeight: 700, color: amt ? color : T.ink3, fontVariantNumeric: "tabular-nums" }}>
          {amt ? `${sign}${fmtFull(amt)}` : "None"}
        </span>
      </div>
    );
  };
  const net = w.net || 0;
  return (
    <div style={{ background: T.bgCard, border: `1px solid ${T.bg3}`, borderRadius: 12, padding: "20px 22px", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 180px), 1fr))", gap: 28 }} className="rec-movement">
      <div>
        {/* BUILD-97 Part 2 — the figure's own sentence, from the census. The
            line under it says how many sustainers it is made of, which is its
            COMPOSITION; it never said what the number means, and a yearly gift
            counted as a twelfth is exactly the sort of thing a director is
            asked about in a board meeting. */}
        <div style={{ fontSize: 10.5, fontWeight: 800, color: T.ink3 }}>
          Monthly recurring revenue
          <span tabIndex={0} data-testid="rec-def-mrr"
            title={censusById("recurring.mrr").sentence} aria-label={censusById("recurring.mrr").sentence}
            style={{ marginLeft: 5, fontSize: 9, fontWeight: 700, color: T.ink3, border: `1px solid ${T.bg3}`,
                     borderRadius: 99, width: 13, height: 13, display: "inline-flex", alignItems: "center",
                     justifyContent: "center", cursor: "help", verticalAlign: "middle" }}>?</span>
        </div>
        <div style={{ fontSize: 34, fontWeight: 800, fontFamily: "var(--font-serif)", color: T.ink, lineHeight: 1.15, margin: "6px 0 2px" }}>{fmtFull(movement.mrr)}</div>
        {/* MONEY-4: MRR includes the offline plans staff recorded, and says so. */}
        {movement.mrrWords && <div data-testid="rec-mrr-words" style={{ fontSize: 12, color: T.ink2, marginBottom: 2 }}>{movement.mrrWords}</div>}
        {/* HONEST-13 item 1: the rows below, and which of them this number counts (the roster's own sentence) */}
        {listSentence && <div data-testid="rec-list-words" style={{ fontSize: 12, color: T.ink2, marginBottom: 2 }}>{listSentence}</div>}
        {/* FIX-89 item 6: the canceled plans, the count Atlas and recurring.csv give */}
        {movement.headline?.stopped > 0 && <div data-testid="rec-stopped-words" style={{ fontSize: 12, color: T.ink2, marginBottom: 2 }}>{movement.headline.stoppedSentence}</div>}
        <div style={{ fontSize: 12, color: T.ink3 }}>
          {countLabel(movement.healthyCount + movement.atRiskCount + (movement.offlineCount || 0), "sustainer")}
          {movement.atRiskCount ? <span style={{ color: T.brassText, fontWeight: 700 }}> · {movement.atRiskCount} at risk</span> : null}
          {/* (2026-09-11) The card that has not failed yet. Its own colour and
              its own clause, because it is the half still worth acting on —
              folding it into "at risk" would bury the preventable money in the
              lost money. */}
          {movement.expiringCount
            ? <span style={{ color: T.brassText, fontWeight: 700 }}> · {countLabel(movement.expiringCount, "card")} expiring</span>
            : null}
        </div>
      </div>
      <div>
        <div style={{ fontSize: 10.5, fontWeight: 800, color: T.ink3, marginBottom: 4 }}>Change this month
          {/* HONEST-10 item 3: what it counts, from the server (recurring.js waterfallSentence). */}
          {w.definition && <span tabIndex={0} data-testid="rec-def-change" title={w.definition} aria-label={w.definition}
            style={{ marginLeft: 5, fontSize: 9, fontWeight: 700, color: T.ink3, border: `1px solid ${T.bg3}`,
                     borderRadius: 99, width: 13, height: 13, display: "inline-flex", alignItems: "center",
                     justifyContent: "center", cursor: "help", verticalAlign: "middle" }}>?</span>}
        </div>
        {row("New", w.new, "+", T.greenText)}
        {row("Upgraded", w.upgraded, "+", T.greenText)}
        {row("Resumed", w.resumed, "+", T.greenText)}
        {row("Downgraded", w.downgraded, "−", T.ink2)}
        {row("Paused", w.paused, "−", T.ink2)}
        {row("Lost to card failure", w.involuntaryChurn, "−", T.terraText)}
        {row("Canceled", w.voluntaryChurn, "−", T.ink2)}
        {w.inTrash?.sentence && <div data-testid="rec-change-trash" style={{ fontSize: 11.5, color: T.ink3, marginTop: 4 }}>{w.inTrash.sentence}</div>}
        <div style={{ display: "flex", justifyContent: "space-between", borderTop: `1px solid ${T.bg3}`, marginTop: 6, paddingTop: 6 }}>
          <span style={{ fontSize: 12.5, fontWeight: 800, color: T.ink }}>Net</span>
          <span style={{ fontSize: 13, fontWeight: 800, color: net >= 0 ? T.greenText : T.brassText, fontVariantNumeric: "tabular-nums" }}>
            {net >= 0 ? "+" : "−"}{fmtFull(Math.abs(net))}
          </span>
        </div>
      </div>
      <div>
        <div style={{ fontSize: 10.5, fontWeight: 800, color: T.ink3 }}>Sustainer retention · 12 months</div>
        <div style={{ fontSize: 28, fontWeight: 800, fontFamily: "var(--font-serif)", color: T.ink, lineHeight: 1.2, margin: "6px 0 2px" }}>
          {movement.retention12?.rate != null ? `${movement.retention12.rate}%` : "None yet"}
        </div>
        {movement.retention12?.rate != null ? (
          <div style={{ fontSize: 12, color: T.ink3 }}>{movement.retention12.retained} of {movement.retention12.cohortSize} still giving a year in</div>
        ) : (
          <div style={{ fontSize: 12, color: T.ink3 }}>No subscription is a year old yet.</div>
        )}
        {movement.benchmark && (
          <div style={{ fontSize: 11.5, color: T.ink3, marginTop: 8, lineHeight: 1.45 }}>
            Sector benchmark: {movement.benchmark.value}% at 12 months ({movement.benchmark.source}).
          </div>
        )}
      </div>
    </div>
  );
}

// ── Per-row actions: one labeled menu, never a strip of sibling buttons ────
function ActionsMenu({ sub, isReadOnly, onAction }) {
  const [open, setOpen] = useState(null);   // where the menu goes, or null when it is closed
  const ref = useRef(null), menu = useRef(null);
  // FIX-151: drawn over the page, not inside the table. The table scrolls sideways, which cut the menu off under its last
  // row, so a list of one plan showed no way to cancel it. It opens upward when there is no room below.
  const show = () => { const r = ref.current.getBoundingClientRect(), high = 14 + items.length * 36, under = r.bottom + 4 + high <= window.innerHeight;
    setOpen({ right: Math.max(8, document.documentElement.clientWidth - r.right), ...(under ? { top: r.bottom + 4 } : { bottom: window.innerHeight - r.top + 4 }) }); };
  useEffect(() => {
    if (!open) return;
    const away = e => { if (![ref, menu].some(x => x.current && x.current.contains(e.target))) setOpen(null); };
    // It follows its button while the page or the table moves, and goes when the button is out of sight.
    const move = () => { const r = ref.current && ref.current.getBoundingClientRect(); if (!r || r.bottom < 0 || r.top > window.innerHeight) setOpen(null); else show(); };
    const key = e => { if (e.key === "Escape") setOpen(null); };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", key);
    window.addEventListener("scroll", move, true); window.addEventListener("resize", move);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", move, true); window.removeEventListener("resize", move); };
  }, [!!open]);
  const items = [];
  const push = (key, label, opts = {}) => items.push({ key, label, ...opts });
  if (sub.trashLive) {
    // FIX-151: somebody in the Trash whose card can still be charged. Two ways to settle it, and nothing that writes to
    // them or proposes a change. Restoring is an admin's, as in the Trash; canceling is never blocked.
    const admin = currentRole() === "admin";
    if (sub.canRestore) push("restore", "Restore", admin ? { gated: true } : { off: "Only an admin can restore somebody from the Trash." });
    push("cancel", "Cancel the plan", { danger: true });
  } else if (sub.status !== "canceled" && !["incomplete", "incomplete_expired"].includes(sub.status)) {
    if (["active", "recovered"].includes(sub.status)) {
      push("propose", "Propose a change…", { gated: true });
      push("pause", "Pause", { gated: true });
    }
    if (["past_due", "recovering"].includes(sub.status)) {
      push("cardlink", "Send card-update link");
      push("propose_card", "Propose card update…", { gated: true });
    }
    if (sub.status === "paused") push("resume", "Resume", { gated: true });
    if (sub.pendingProposal && sub.pendingProposal.resendCount === 0) push("resend_proposal", "Resend proposal");
    push("fund", "Change fund designation…", { gated: true });
    push("cancel", "Cancel subscription", { danger: true });
  }
  if (!sub.trashLive) push("donor", "Open donor");
  return (
    <div ref={ref} style={{ position: "relative", display: "inline-block" }}>
      <button onClick={() => (open ? setOpen(null) : show())} aria-haspopup="menu" aria-expanded={!!open}
        style={{ background: T.bg, border: `1px solid ${T.bg3}`, borderRadius: 8, padding: "6px 12px", fontSize: 12, fontWeight: 700, color: T.ink2, cursor: "pointer", whiteSpace: "nowrap" }}>
        Actions ▾
      </button>
      {open && createPortal(
        <div ref={menu} role="menu" style={{ position: "fixed", ...open, zIndex: 250, background: T.bgCard, border: `1px solid ${T.bg3}`, borderRadius: 10, boxShadow: T.shadowMd, minWidth: 210, padding: 6 }}>
          {items.map(it => {
            const disabled = !!it.off || (it.gated && isReadOnly);
            return (
              <button key={it.key} role="menuitem" disabled={disabled}
                title={it.off ? it.off : disabled ? "Reactivate your subscription to make changes." : undefined}
                onClick={() => { setOpen(null); onAction(it.key, sub); }}
                style={{ display: "block", width: "100%", textAlign: "left", background: "transparent", border: "none", borderRadius: 7, padding: "8px 10px", fontSize: 12.5, fontWeight: 600, color: disabled ? T.ink3 : it.danger ? T.terraText : T.ink2, cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.55 : 1 }}
                onMouseEnter={e => { if (!disabled) e.currentTarget.style.background = it.danger ? T.terra100 : T.bg; }}
                onMouseLeave={e => { e.currentTarget.style.background = "transparent"; }}>
                {it.label}
              </button>
            );
          })}
        </div>, document.body
      )}
    </div>
  );
}

// BUILD-87 F.1 — this file's own portalled Modal is GONE; it was the first
// component to learn the BUILD-22 lesson (a `.fade-in` ancestor's retained
// transform makes it the containing block for position:fixed, dropping
// overlays below the fold on tall pages) and the shared shell in shared.jsx is
// that lesson applied once, for everybody. The call signature is unchanged.

const inputStyle = { width: "100%", boxSizing: "border-box", padding: "10px 12px", borderRadius: 8, border: `1px solid ${T.bg3}`, fontSize: 13.5, color: T.ink, background: T.white };
const labelStyle = { display: "block", fontSize: 11.5, fontWeight: 700, color: T.ink3, margin: "12px 0 5px" };
const primaryBtnStyle = { background: T.gold500, border: "none", borderRadius: 10, padding: "11px 20px", color: T.onBrass, fontSize: 13, fontWeight: 700, cursor: "pointer" };
const quietBtnStyle = { background: "transparent", border: "none", padding: "11px 8px", color: T.ink3, fontSize: 13, fontWeight: 600, cursor: "pointer" };

// ── The invitation modal: propose a change on an existing subscription, or a
// brand-new subscription (donor completes on Stripe either way). ───────────
function ProposeModal({ sub, funds, presetKind, onClose, onDone }) {
  const isNew = !sub;
  const [kind, setKind] = useState(presetKind || (isNew ? "create" : "amount"));
  const [amount, setAmount] = useState(sub && sub.amount != null ? String(sub.amount) : "25");
  const [interval, setInterval_] = useState(sub?.interval === "year" ? "year" : "month");
  const [fundId, setFundId] = useState("");
  const [donor, setDonor] = useState(null);
  const [search, setSearch] = useState("");
  const [results, setResults] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const debounceRef = useRef(null);

  useEffect(() => {
    if (!isNew || donor) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!search.trim()) { setResults([]); return; }
    debounceRef.current = setTimeout(() => {
      apiFetch(`/donors?search=${encodeURIComponent(search.trim())}&limit=8`)
        .then(r => setResults(r.donors || []))
        .catch(() => setResults([]));
    }, 220);
    return () => clearTimeout(debounceRef.current);
  }, [search, isNew, donor]);

  // FIX-290: may this person be asked? The server's own refusal, asked when they are picked and when a change is typed. A slow
  // or failed answer holds nobody up: Send asks again, and refuses there as before.
  const [refused, setRefused] = useState(null);
  const askOf = isNew ? donor?.id : sub.donorId, askFor = `${askOf || ""}|${kind}`;
  const proposed = kind === "amount" ? String(amount) : "", often = kind === "frequency" ? interval : "";
  const marksRev = useLiveRev("recurring.propose", ["person"]);   // a mark put on or taken off while the box is open
  useEffect(() => { setRefused(null); }, [askFor]);
  useEffect(() => {
    if (!askOf || kind === "card_update") return;
    let live = true;
    const t = setTimeout(() => {
      const q = new URLSearchParams({ donorId: askOf, kind, ...(sub ? { subId: sub.id } : {}), ...(proposed ? { amount: proposed } : {}), ...(often ? { interval: often } : {}) });
      apiFetch(`/recurring/proposals/check?${q}`).then(r => { if (live) setRefused(r.refused || null); }).catch(() => { if (live) setRefused(null); });
    }, isNew ? 0 : 300);
    return () => { live = false; clearTimeout(t); };
  }, [askOf, kind, proposed, often, isNew, sub, marksRev]);
  const refusedLine = refused && (
    <p data-testid="propose-marked" role="status" style={{ margin: "10px 0 0", fontSize: 12.5, lineHeight: 1.5, color: T.ink, background: T.white, border: `1px solid ${T.gold500}`, borderRadius: 8, padding: "8px 12px" }}>
      <b>{refused.lead}</b> {refused.rest}
    </p>
  );

  const submit = () => {
    if (!amountsOk(amount)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    setErr(null);
    const donorId = isNew ? donor?.id : sub.donorId;
    if (!donorId) { setErr("Pick a donor first."); return; }
    const body = { donorId, kind };
    if (!isNew) body.subId = sub.id;
    if (kind === "create" || kind === "amount") {
      const cents = Math.round(parseFloat(amount) * 100);
      if (!Number.isFinite(cents) || cents <= 0) { setErr("Enter a valid amount."); return; }
      body.amountCents = cents;
    }
    if (kind === "create" || kind === "frequency") body.interval = interval;
    if (kind === "create" && fundId) body.fundId = fundId;
    setBusy(true);
    apiFetch("/recurring/proposals", { method: "POST", body: JSON.stringify(body) })
      .then(r => { setBusy(false); onDone(r); })
      .catch(e => { setBusy(false); setErr(errorMessage(e, "Couldn't send the proposal.")); });
  };

  return (
    <Modal title={isNew ? "Propose a recurring gift" : "Propose a change"} onClose={onClose}>
      <p style={{ margin: "0 0 6px", fontSize: 12.5, color: T.ink3, lineHeight: 1.5 }}>
        The donor completes this from an email, nothing changes, and no money moves, until they do. The link expires in 14 days.
      </p>
      {isNew && (
        <>
          <label style={labelStyle}>Donor</label>
          {donor ? (
            <><div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontSize: 13.5, fontWeight: 700, color: T.ink }}>{donor.name}</span>
              <span style={{ fontSize: 12, color: T.ink3 }}>{donor.email || "no email on file"}</span>
              <button onClick={() => { setDonor(null); setSearch(""); }} style={{ ...quietBtnStyle, padding: "2px 6px", fontSize: 12 }}>Change</button>
            </div>{refusedLine}</>
          ) : (
            <>
              <input style={inputStyle} placeholder="Search donors by name or email…" value={search} onChange={e => setSearch(e.target.value)} autoFocus />
              {results.length > 0 && (
                <div style={{ border: `1px solid ${T.bg3}`, borderRadius: 8, marginTop: 4, overflow: "hidden" }}>
                  {results.map(d => (
                    <button key={d.id} onClick={() => setDonor(d)}
                      style={{ display: "block", width: "100%", textAlign: "left", background: T.bgCard, border: "none", borderBottom: `1px solid ${T.hair}`, padding: "8px 12px", fontSize: 13, color: T.ink2, cursor: "pointer" }}>
                      {d.name} <span style={{ color: T.ink3, fontSize: 12 }}>{d.email || "no email"}{d.do_not_solicit ? " · do not ask for money" : ""}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </>
      )}
      {!isNew && (
        <>
          <label style={labelStyle}>What to propose</label>
          <select style={inputStyle} value={kind} onChange={e => setKind(e.target.value)}>
            <option value="amount">Change the amount</option>
            <option value="frequency">Change the frequency</option>
            <option value="card_update">Update the card</option>
          </select>
        </>
      )}
      {(kind === "create" || kind === "amount") && (
        <>
          <label style={labelStyle}>{kind === "amount" ? `New amount (currently ${money(sub?.amount)}${sub ? per(sub.interval) : ""})` : "Amount"}</label>
          <AmountInput style={inputStyle} value={amount} onChange={e => setAmount(e.target.value)} />
        </>
      )}
      {(kind === "create" || kind === "frequency") && (
        <>
          <label style={labelStyle}>{kind === "frequency" ? `New frequency (currently ${sub?.interval === "year" ? "yearly" : "monthly"})` : "Frequency"}</label>
          <select style={inputStyle} value={interval} onChange={e => setInterval_(e.target.value)}>
            <option value="month">Monthly</option>
            <option value="year">Yearly</option>
          </select>
        </>
      )}
      {!isNew && refusedLine}
      {kind === "create" && funds.length > 0 && (
        <>
          <label style={labelStyle}>Fund designation (optional)</label>
          <select style={inputStyle} value={fundId} onChange={e => setFundId(e.target.value)}>
            <option value="">General, no designation</option>
            {fundsToOffer(funds, fundId).map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </>
      )}
      {kind === "card_update" && (
        <p style={{ margin: "12px 0 0", fontSize: 12.5, color: T.ink3, lineHeight: 1.5 }}>
          The donor updates their card securely on Stripe. Card details never touch Steward, or you.
        </p>
      )}
      {err && <p style={{ margin: "12px 0 0", fontSize: 12.5, color: T.terraText, background: T.terra100, border: `1px solid ${T.terra200}`, borderRadius: 8, padding: "8px 12px" }}>{err}</p>}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 20 }}>
        <button onClick={onClose} style={quietBtnStyle}>Cancel</button>
        <button onClick={submit} title={refused ? refused.lead : undefined} disabled={busy || !!refused} style={{ ...primaryBtnStyle, opacity: busy || refused ? 0.6 : 1 }}>{busy ? "Sending…" : "Send to donor"}</button>
      </div>
    </Modal>
  );
}

function PauseModal({ sub, onClose, onConfirm }) {
  const [resumeAt, setResumeAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const go = () => {
    setBusy(true); setErr(null);
    onConfirm(resumeAt || null).catch(e => { setBusy(false); setErr(errorMessage(e, "Couldn't pause.")); });
  };
  return (
    <Modal title={`Pause ${sub.donorName}'s gift`} onClose={onClose}>
      <p style={{ margin: 0, fontSize: 13, color: T.ink2, lineHeight: 1.55 }}>
        No charges will occur while paused. {sub.donorName} will be notified by email.
      </p>
      <label style={labelStyle}>Auto-resume date (optional)</label>
      <DateInput style={inputStyle} value={resumeAt} onChange={e => setResumeAt(e.target.value)} />
      {err && <p style={{ margin: "12px 0 0", fontSize: 12.5, color: T.terraText }}>{err}</p>}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 20 }}>
        <button onClick={onClose} style={quietBtnStyle}>Cancel</button>
        <button onClick={go} disabled={busy} style={{ ...primaryBtnStyle, opacity: busy ? 0.6 : 1 }}>{busy ? "Pausing…" : "Pause"}</button>
      </div>
    </Modal>
  );
}

function FundModal({ sub, funds, onClose, onConfirm }) {
  const [fundId, setFundId] = useState(sub.fundId || "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const go = () => {
    setBusy(true); setErr(null);
    onConfirm(fundId || null).catch(e => { setBusy(false); setErr(errorMessage(e, "Couldn't change the designation.")); });
  };
  return (
    <Modal title="Change fund designation" onClose={onClose}>
      <p style={{ margin: 0, fontSize: 13, color: T.ink2, lineHeight: 1.55 }}>
        Future charges on {sub.donorName}'s {money(sub.amount)}{per(sub.interval)} gift will be designated here. {sub.donorName} will be notified.
      </p>
      <label style={labelStyle}>Fund</label>
      <select style={inputStyle} value={fundId} onChange={e => setFundId(e.target.value)}>
        <option value="">General, no designation</option>
        {fundsToOffer(funds, fundId).map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
      </select>
      {err && <p style={{ margin: "12px 0 0", fontSize: 12.5, color: T.terraText }}>{err}</p>}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 20 }}>
        <button onClick={onClose} style={quietBtnStyle}>Cancel</button>
        <button onClick={go} disabled={busy} style={{ ...primaryBtnStyle, opacity: busy ? 0.6 : 1 }}>{busy ? "Saving…" : "Save designation"}</button>
      </div>
    </Modal>
  );
}

// ── The at-risk queue — failed and past-due cards, sorted first, visually
// distinct. This is the queue the "caught within the hour, recovered in your
// name" claim describes; it renders ABOVE the roster, always. ──────────────
function AtRiskQueue({ subs, isReadOnly, onAction }) {
  if (!subs.length) return null;
  return (
    <div style={{ background: T.gold100, border: `1px solid ${T.gold300}`, borderRadius: 12, padding: "16px 18px" }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 10 }}>
        <span style={{ fontSize: 12, fontWeight: 800, color: T.brassText }}>Needs recovery</span>
        <span style={{ fontSize: 12, color: T.terraText }}>{countLabel(subs.length, "failing card")} · {fmtFull(subs.reduce((s, x) => s + (x.interval === "year" ? (x.amount || 0) / 12 : (x.amount || 0)), 0))}/mo at risk</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {subs.map(s => (
          <div key={s.id} style={{ display: "flex", alignItems: "center", gap: 12, background: T.bgCard, borderRadius: 9, padding: "9px 12px", flexWrap: "wrap" }}>
            <button onClick={() => onAction("donor", s)}
              style={{ background: "transparent", border: "none", padding: 0, fontSize: 13.5, fontWeight: 700, color: T.ink, cursor: "pointer", textAlign: "left" }}>
              {s.donorName}
            </button>
            <span style={{ fontSize: 12.5, color: T.ink3 }}>{money(s.amount)}{per(s.interval)}</span>
            <span style={{ fontSize: 12, color: T.brassText }}>
              failed {s.lastFailedAt ? fmtDate(s.lastFailedAt) : "recently"}{s.failureCount > 1 ? ` · ${s.failureCount} attempts` : ""} · recovery step {Math.min((s.dunningStep ?? 0) + 1, 4)} of 4
            </span>
            <span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
              <button onClick={() => onAction("cardlink", s)}
                style={{ background: T.gold500, border: "none", borderRadius: 8, padding: "6px 12px", fontSize: 12, fontWeight: 700, color: T.onBrass, cursor: "pointer" }}>
                Send card-update link
              </button>
              <ActionsMenu sub={s} isReadOnly={isReadOnly} onAction={onAction} />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── The full page ──────────────────────────────────────────────────────────

// ── BUILD-77 Parts 5+6 — UNLINKED SUSTAINERS ────────────────────────────────
// The third recurring state: sustainer history from an import, no payment
// authorization here (card credentials do not move between processors —
// nobody can import a live authorization). This panel tells the true
// sentence ("N giving · N whose giving stopped · N not yet connected"),
// lists the stopped ones with their own story ("Gave $25 a month for 26
// months. Nothing since June." — never "lapsed", which implies they chose
// to leave), and sends the reconnect link that makes migration one email
// instead of a project. The recovery numbers come from REAL events
// (reconnect_sends rows stamped by the webhook), never an estimate — and
// per BUILD-73's rule the money is AT RISK until a charge actually settles.
export function UnlinkedSustainers({ isReadOnly, onNavigate }) {
  const [data, setData] = useState(null);
  const [sel, setSel] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");
  const load = () => apiFetch("/recurring/unlinked").then(setData).catch(() => {});
  useEffect(() => { load(); }, []);
  useLive("recurring.unlinked", ["gift", "person"], load);
  if (!data || (data.counts.unlinked === 0 && data.stats.sent === 0)) return null;
  const { counts, stats } = data;
  const stopped = data.list.filter(u => u.stopped);
  const giving = data.list.filter(u => !u.stopped);
  const toggle = id => setSel(p => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const sendable = data.list.filter(u => u.email && !u.reconnectedAt);
  const providerDunning = data.dunning && data.dunning.engine === "provider";
  const sendTargets = [...sel].filter(id => sendable.some(u => u.donorId === id));
  const send = async () => {
    if (!sendTargets.length || busy) return;
    setBusy(true);
    try {
      // SENDS-2: the send plan shows every name before anything goes.
      const r = await askSendPlan({ kind: "reconnect", ids: sendTargets });
      if (r) { setToast(r.message); setSel(new Set()); await load(); }
    } catch (e) { setToast(errorMessage(e, "Send failed.")); }
    setBusy(false);
  };
  const row = (u) => (
    <div key={u.donorId} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 10px", borderTop: `1px solid ${T.hair}` }}>
      {!isReadOnly && !providerDunning && u.email && !u.reconnectedAt && (
        <input type="checkbox" checked={sel.has(u.donorId)} onChange={() => toggle(u.donorId)} style={{ width: 15, height: 15, cursor: "pointer" }} />
      )}
      <div {...interactive(() => onNavigate("donors", { selectDonorId: u.donorId }), { label: `Open ${u.donorName}` })} style={{ flex: 1, minWidth: 0, borderRadius: 6, padding: "2px 4px", margin: "-2px -4px" }}>
        <DonorLink id={u.donorId} onOpen={() => onNavigate("donors", { selectDonorId: u.donorId })} style={{ fontSize: 13, fontWeight: 700, color: T.ink }}>{u.donorName}</DonorLink>
        <span style={{ fontSize: 12, color: T.ink3, marginLeft: 8 }}>{u.reason}</span>
      </div>
      {u.sentAt && !u.reconnectedAt && <span style={{ fontSize: 11, color: T.ink3, whiteSpace: "nowrap" }}>link sent</span>}
      {u.reconnectedAt && <span style={{ fontSize: 11, fontWeight: 700, color: T.greenText, whiteSpace: "nowrap" }}>reconnected ✓</span>}
      {!u.email && <span style={{ fontSize: 11, color: T.brassText, whiteSpace: "nowrap" }}>no email on file</span>}
    </div>
  );
  return (
    <div style={{ background: T.bgCard, border: `1px solid ${counts.stopped ? alpha(T.gold500, "66") : T.bg3}`, borderRadius: 12, padding: "14px 14px 6px" }}>
      {toast && <div style={{ fontSize: 12, color: T.greenText, padding: "0 10px 8px" }}>{toast}</div>}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "0 10px 8px", flexWrap: "wrap" }}>
        <div>
          {/* BUILD-83 Part 5.1 — THREE FACTS, NOT THREE BUCKETS. Giving and
              connected-to-a-payment-method-here are separate axes: this read
              "0 giving · 160 stopped · 600 not yet connected" for a file whose
              own sheet says 440 are giving and which Steward had detected. */}
          <div style={{ fontSize: 11, fontWeight: 800, color: T.ink3 }}>Sustainers from your file</div>
          <div style={{ fontSize: 13, color: T.ink2, marginTop: 3 }}>
            <strong style={{ color: T.ink }}>{(counts.fromFile != null ? counts.fromFile : counts.unlinked)}</strong> {plural(counts.fromFile != null ? counts.fromFile : counts.unlinked, "sustainer")} from your file · <strong style={{ color: T.ink }}>{counts.givingFromFile != null ? counts.givingFromFile : counts.activeLinked}</strong> giving · <strong style={{ color: counts.stopped ? (T.terraText) : T.ink }}>{counts.stopped}</strong> stopped · <strong style={{ color: T.ink }}>{counts.connectedFromFile || "none"}</strong>{counts.connectedFromFile ? " connected to a payment method here" : " connected to a payment method here yet"}
          </div>
          {stats.sent > 0 && (
            <div style={{ fontSize: 12, color: T.ink3, marginTop: 3 }}>
              Reconnect so far: {stats.sent} sent · {stats.reconnected} reconnected · {fmtFull(stats.monthlyBack)}/mo giving again
            </div>
          )}
        </div>
        {/* BUILD-96 Part 4 — for an org on a provider that runs its own
            dunning, the reconnect engine is VISIBLY off and the screen says
            whose job it is. Zeffy retries 4-5 times about four days apart with
            a card-update link each time; a Steward reconnect link would land
            in the same inbox, about the same card, from a second system. What
            Steward does and Zeffy does not is tell the ORGANISATION that a
            three-year sponsor was quietly cancelled — so the list below stays,
            and only the sending goes. */}
        {providerDunning && (
          <div data-testid="recurring-dunning-note"
            style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.55, maxWidth: "52ch" }}>
            {data.dunning.sentence}
          </div>
        )}
        {!isReadOnly && !providerDunning && sendable.length > 0 && (
          <button onClick={send} disabled={busy || sendTargets.length === 0}
            title={sendTargets.length === 0 ? "Select sustainers below (those with an email on file)" : undefined}
            style={{ background: sendTargets.length ? T.gold500 : T.bg2, border: "none", borderRadius: 9, padding: "9px 16px", color: sendTargets.length ? T.onBrass : T.ink3, fontSize: 12.5, fontWeight: 700, cursor: sendTargets.length && !busy ? "pointer" : "not-allowed" }}>
            {busy ? "Sending…" : `Send reconnect ${plural(sendTargets.length, "link")}${sendTargets.length ? ` (${sendTargets.length})` : ""}`}
          </button>
        )}
      </div>
      {stopped.map(row)}
      {giving.length > 0 && <div style={{ fontSize: 11, color: T.ink3, padding: "8px 10px 6px", borderTop: `1px solid ${T.hair}` }}>{countLabel(giving.length, "more imported sustainer")} still gave recently, reconnect them before their card would have renewed.</div>}
      {giving.map(row)}
    </div>
  );
}

// ── GIVE-2 §7 · FAILED-CARD RECOVERY, SHOWN ────────────────────────────────
// The recovery engine has been running since BUILD-63 and the only thing it
// showed for its work was a RATE — a percentage, with nothing behind it. A
// percentage is the one shape of number a fundraiser can neither act on nor
// check.
//
// Three figures for the year, each one OPENING the rows it counted. The money
// figure's rows are GIFTS — the same rows every other giving total counts — so
// it foots against Reports rather than standing beside it. Every definition is
// the server's, so the sentence on screen and the SQL behind it cannot drift.
function RecoveryPanel({ onNavigate }) {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(null);     // "failed" | "recovered" | "dollars" | null

  const liveRev = useLiveRev("recurring.recovery", ["gift"]);
  useEffect(() => {
    apiFetch("/recurring/recovery").then(setData).catch(() => setData(false));
  }, [liveRev]);

  if (data === false) return null;
  if (!data) return null;
  const { failed, recovered, dollars } = data;
  const au = data.autoUpdated || { count: 0, monthly: 0 };
  // Nothing to say is said with nothing: an org with no card gift on Stripe gets no panel. HONEST-4:
  // one that has card gifts always sees the bank line, at nought too, so the updater's work shows.
  if (!failed.count && !recovered.count && !dollars.cents && !au.count && !data.cardPlans) return null;

  const figure = (key, label, value, def) => (
    <button onClick={() => setOpen(o => (o === key ? null : key))}
      aria-expanded={open === key}
      className={`rec-fig rec-fig-${key}`}
      style={{ flex: "1 1 170px", textAlign: "left", background: "transparent",
               border: `1px solid ${open === key ? T.ink : T.bg3}`, borderRadius: 10,
               padding: "12px 14px", cursor: "pointer", font: "inherit" }}>
      <div style={{ fontSize: 10.5, fontWeight: 800, color: T.ink3 }}>{label}</div>
      <div style={{ fontSize: 22, fontFamily: "var(--font-serif)", fontWeight: 800, color: T.ink, fontVariantNumeric: "tabular-nums", marginTop: 2 }}>{value}</div>
      <div style={{ fontSize: 11.5, color: T.ink3, lineHeight: 1.5, marginTop: 4 }}>{def}</div>
    </button>
  );

  const row = (children, k) => (
    <div key={k} style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap",
                          padding: "6px 0", borderTop: `1px solid ${T.hair}`, fontSize: 13 }}>
      {children}
    </div>
  );
  const donor = (id, name) => (
    <DonorLink id={id} onOpen={() => onNavigate && onNavigate("donors", { selectDonorId: id })}
      style={{ background: "transparent", border: "none", padding: 0, fontSize: 13, fontWeight: 700, color: T.ink, cursor: "pointer" }}>
      {name}
    </DonorLink>
  );

  return (
    <div style={{ background: T.bgCard, border: `1px solid ${T.bg3}`, borderRadius: 12, padding: "14px 18px" }}>
      {/* PARITY-4 Part 1 · the cards that never failed, because the bank
          updated them. Both numbers open the same rows. */}
      {/* HONEST-4 item 4: shown every year, at nought too, so the updater's work is always on screen. */}
      {au && (
        <FigureContext.Provider value={{ openPerson: id => onNavigate && onNavigate("donors", { selectDonorId: id }) }}>
          <div data-testid="cards-auto-updated" style={{ fontSize: 14, color: T.ink, lineHeight: 1.6, marginBottom: 12 }}>
            Cards updated by the bank this year{": "}
            <Figure variant="inline" kind="count" value={au.count} label="Cards updated by the bank" definition={au.definition}
              source={{ key: "cards-auto-updated", params: { since: au.since, measure: "count" } }} />
            {au.count > 0 && <>, keeping{" "}
            <Figure variant="inline" kind="money" value={au.monthly} label="Monthly giving kept by card updates" definition={au.definition}
              source={{ key: "cards-auto-updated", params: { since: au.since } }} />
            {" "}a month of giving</>}.
          </div>
        </FigureContext.Provider>
      )}
      <div style={{ fontSize: 12, fontWeight: 800, color: T.ink3, marginBottom: 10 }}>
        Cards that failed in {data.year}
      </div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        {figure("failed", "Failed", String(failed.count), failed.definition)}
        {figure("recovered", "Came back", String(recovered.count), recovered.definition)}
        {figure("dollars", "Recovered", money(dollars.cents / 100), dollars.definition)}
      </div>

      {open === "failed" && (
        <div className="rec-rows" style={{ marginTop: 12 }}>
          {failed.rows.length === 0 ? <div style={{ fontSize: 13, color: T.ink3 }}>No rows.</div> : failed.rows.map(r => row(<>
            {donor(r.donorId, r.donorName)}
            <span style={{ color: T.ink3 }}>{money(r.amount)}{per(r.interval)} · first failed {fmtDate(r.firstFailedAt)}
              {r.failureCount > 1 ? ` · ${r.failureCount} attempts` : ""} · {STATUS_META[r.status]?.label || r.status}</span>
          </>, r.subscriptionId))}
        </div>
      )}
      {open === "recovered" && (
        <div className="rec-rows" style={{ marginTop: 12 }}>
          {recovered.rows.length === 0 ? <div style={{ fontSize: 13, color: T.ink3 }}>No rows.</div> : recovered.rows.map(r => row(<>
            {donor(r.donorId, r.donorName)}
            <span style={{ color: T.ink3 }}>{money(r.amount)}{per(r.interval)} · came back {fmtDate(r.recoveredAt)}</span>
          </>, r.subscriptionId))}
        </div>
      )}
      {open === "dollars" && (
        <div className="rec-rows" style={{ marginTop: 12 }}>
          {dollars.rows.length === 0 ? <div style={{ fontSize: 13, color: T.ink3 }}>No rows.</div> : <>
            {dollars.rows.map(g => row(<>
              {donor(g.donorId, g.donorName)}
              <span style={{ color: T.ink3 }}>{fmtDate(g.date)} · {money(g.grossCents / 100)} charged
                {g.coveredCents ? ` · ${money(g.coveredCents / 100)} of it covering the fee` : ""}
                {/* GIVE-2 §5 — "nothing was taken" and "nobody has told us yet"
                    are different facts and this is where they stop looking the
                    same. `feeKnown` is `gifts.processor_fee_source`. */}
                {g.feeKnown ? ` · ${money(g.feeCents / 100)} fee · ${money(g.netCents / 100)} received` : " · fee not yet read"}</span>
            </>, g.id))}
            {/* IT FOOTS. The figure above is the sum of these rows' charged
                amounts, printed here rather than assumed. */}
            <div style={{ display: "flex", gap: 10, padding: "8px 0 0", borderTop: `1px solid ${T.bg3}`,
                          marginTop: 4, fontSize: 12.5, color: T.ink2, fontWeight: 700 }}>
              <span>{dollars.rows.length} {dollars.rows.length === 1 ? "gift" : "gifts"}</span>
              <span style={{ marginLeft: "auto", fontVariantNumeric: "tabular-nums" }}>
                {money(dollars.rows.reduce((a, g) => a + g.grossCents, 0) / 100)}
              </span>
            </div>
          </>}
        </div>
      )}
    </div>
  );
}

export function RecurringView({ onNavigate, isReadOnly }) {
  const [roster, setRoster] = useState(null);
  const [movement, setMovement] = useState(null);
  const [funds, setFunds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(null); // {type, sub?}
  const [toast, setToast] = useState(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState({ key: "status", dir: 1 });
  const [planOnly, setPlanOnly] = useState(() => urlParam("finance", "plan"));   // FIX-302: a warning's link opens that one gift

  const load = () => Promise.all([
    apiFetch("/recurring/roster"), apiFetch("/recurring/movement"), apiFetch("/finance/funds").catch(() => []),
  ]).then(([r, m, f]) => {
    setRoster(r); setMovement(m); setFunds(Array.isArray(f) ? f : []); setLoading(false);
  }).catch(() => setLoading(false));
  useEffect(() => { load(); }, []);
  useLive("finance.recurring", ["gift", "person"], () => load());   // FRESH-3: a cancel, a payment or a new plan moves the roster
  // FIX-302: the roster sits under the summary, so a link to one gift brings it into view.
  useEffect(() => {
    if (!planOnly || loading) return;
    const show = () => document.querySelector('[data-testid="rec-one-plan"]')?.scrollIntoView({ block: "center" });
    const timers = [0, 700, 1800].map(ms => setTimeout(show, ms));   // what is above it loads after it does
    return () => timers.forEach(clearTimeout);
  }, [loading]);

  const say = (msg, ms = 4000) => { setToast(msg); setTimeout(() => setToast(now => (now === msg ? null : now)), ms); };

  // FIX-151: `canTell` on a row in the Trash is the server's word on whether Steward would email them about a change.
  const restore = sub => apiFetch(`/trash/people/restore-preview?ids=${encodeURIComponent(sub.donorId)}`, { cache: "no-store" })
    .then(p => askConfirm({ title: `Restore ${sub.donorName}?`, body: p.sentence, yes: "Restore", no: "Not now" }))
    .then(yes => yes && apiFetch("/trash/people/restore", { method: "POST", body: JSON.stringify({ ids: [sub.donorId] }) })
      .then(r => { say(r.sentence || "Restored."); load(); }))
    .catch(e => say(e?.body?.sentence || errorMessage(e, "Nobody was restored.")));

  const refused = (e, fallback) => { say(errorMessage(e, fallback), 9000); load(); };

  const doAction = (key, sub) => {
    if (key === "restore") { restore(sub); return; }
    if (key === "donor") { onNavigate("donors", { selectDonorId: sub.donorId }); return; }
    if (key === "propose") { setModal({ type: "propose", sub }); return; }
    if (key === "propose_card") { setModal({ type: "propose", sub, presetKind: "card_update" }); return; }
    if (key === "pause") { setModal({ type: "pause", sub }); return; }
    if (key === "fund") { setModal({ type: "fund", sub }); return; }
    if (key === "resume") {
      press(sub, "resume")
        .then(r => { say(`${sub.donorName}'s gift resumed. ${notified(r, sub.donorName)}`); load(); })
        .catch(e => refused(e, "Couldn't resume."));
      return;
    }
    if (key === "cancel") {
      cancelPlan({ ...sub, off: !!sub.trashLive, named: !sub.trashLive || sub.canRestore })   // FIX-151: an erased person is never named
        .then(said => { if (said) { say(said); load(); } }, e => refused(e, "Couldn't cancel."));
      return;
    }
    if (key === "cardlink") {
      apiFetch(`/recurring/${sub.donorId}/resend`, { method: "POST", body: JSON.stringify({}) })
        .then(() => say(`Card-update link sent to ${sub.donorName}.`))
        .catch(e => say(errorMessage(e, "Couldn't send the link.")));
      return;
    }
    if (key === "resend_proposal" && sub.pendingProposal) {
      apiFetch(`/recurring/proposals/${sub.pendingProposal.id}/resend`, { method: "POST", body: JSON.stringify({}) })
        .then(() => { say("Proposal resent. The email provider accepted it."); load(); })
        .catch(e => say(errorMessage(e, "Couldn't resend.")));
    }
  };

  const resendInvitation = inv => {
    apiFetch(`/recurring/proposals/${inv.id}/resend`, { method: "POST", body: JSON.stringify({}) })
      .then(() => { say("Invitation resent. The email provider accepted it."); load(); })
      .catch(e => say(errorMessage(e, "Couldn't resend.")));
  };

  const subs = roster?.subs || [];
  const invitations = roster?.invitations || [];
  const atRisk = subs.filter(s => s.displayStatus === "past_due" && s.source !== "offline" && !s.inTrash && !s.trashLive);   // a card to fix; an offline plan is a gift to record

  const filtered = useMemo(() => {
    let rows = planOnly ? subs.filter(s => s.id === planOnly) : subs;
    if (statusFilter !== "all") rows = rows.filter(s => s.displayStatus === statusFilter);
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      rows = rows.filter(s => (s.donorName || "").toLowerCase().includes(q) || (s.donorEmail || "").toLowerCase().includes(q));
    }
    const STATUS_ORDER = { past_due: 0, waiting: 1, pending: 1, paused: 2, active: 3, declined: 4, canceled: 5 };
    const cmp = {
      status: (a, b) => (STATUS_ORDER[a.displayStatus] ?? 9) - (STATUS_ORDER[b.displayStatus] ?? 9),
      donor: (a, b) => (a.donorName || "").localeCompare(b.donorName || ""),
      amount: (a, b) => (b.amount || 0) - (a.amount || 0),
      next: (a, b) => new Date(b.nextChargeAt || 0) - new Date(a.nextChargeAt || 0),
      started: (a, b) => new Date(b.startedAt || 0) - new Date(a.startedAt || 0),
      total: (a, b) => (b.chargedTotal || 0) - (a.chargedTotal || 0),
    }[sort.key] || (() => 0);
    return [...rows].sort((a, b) => sort.dir * cmp(a, b));
  }, [subs, statusFilter, search, sort, planOnly]);

  const header = (key, label, align = "left") => (
    <th style={{ textAlign: align, padding: "8px 10px", fontSize: 10.5, fontWeight: 800, color: T.ink3, whiteSpace: "nowrap" }}>
      <button onClick={() => setSort(s => ({ key, dir: s.key === key ? -s.dir : 1 }))}
        style={{ background: "transparent", border: "none", padding: 0, font: "inherit", color: "inherit", cursor: "pointer", letterSpacing: "inherit", textTransform: "inherit" }}>
        {label}{sort.key === key ? (sort.dir === 1 ? " ↓" : " ↑") : ""}
      </button>
    </th>
  );

  if (loading) return <div style={{ padding: 48, textAlign: "center", color: T.ink3, fontSize: 13 }}>Loading…</div>;

  const roTip = isReadOnly ? "Reactivate your subscription to make changes." : undefined;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* BUILD-77 Part 7 — the morning exceptions view moved here from the
          Home tab bar: who needs a person, at the top of the page you go to. */}
      <DashboardRecurring onNavigate={onNavigate} />
      <MailTypeSwitches keys={["card_failed", "card_expiring", "recurring_change", "recovered_thankyou"]} from="monthly_giving" />
      <UnlinkedSustainers isReadOnly={isReadOnly} onNavigate={onNavigate} />
      {toast && (
        <div role="status" style={{ position: "fixed", bottom: 24, right: 24, zIndex: 400, background: T.inkFill, color: T.inkInverse, borderRadius: 10, padding: "12px 18px", fontSize: 13, boxShadow: T.shadowLg }}>{toast}</div>
      )}

      <MovementSummary movement={movement} listSentence={roster?.listSentence} />
      {/* GIVE-2 §7 — what the recovery engine actually did this year, with the
          rows behind every figure. Renders nothing at all for an org whose
          cards have never failed. */}
      <RecoveryPanel onNavigate={onNavigate} />
      <AtRiskQueue subs={atRisk} isReadOnly={isReadOnly} onAction={doAction} />

      {invitations.length > 0 && (
        <div style={{ background: T.gold50, border: `1px solid ${T.gold300}`, borderRadius: 12, padding: "14px 18px" }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: T.brassText, marginBottom: 8 }}>Invitations awaiting the donor</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            {invitations.map(inv => (
              <div key={inv.id} style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 13, flexWrap: "wrap" }}>
                <DonorLink id={inv.donorId} onOpen={() => onNavigate("donors", { selectDonorId: inv.donorId })}
                  style={{ background: "transparent", border: "none", padding: 0, fontSize: 13, fontWeight: 700, color: T.ink, cursor: "pointer" }}>{inv.donorName}</DonorLink>
                <span style={{ color: T.ink3 }}>
                  {money(inv.proposedAmount)}{inv.proposedInterval === "year" ? "/yr" : "/mo"}{inv.fundName ? ` · ${inv.fundName}` : ""} · expires {fmtDate(inv.expiresAt)}
                </span>
                {inv.resendCount === 0 && (
                  <button onClick={() => resendInvitation(inv)} style={{ background: "transparent", border: `1px solid ${T.bg3}`, borderRadius: 7, padding: "3px 10px", fontSize: 11.5, fontWeight: 700, color: T.ink2, cursor: "pointer" }}>Resend</button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        {planOnly && <span data-testid="rec-one-plan" style={{ fontSize: 13, color: T.ink }}>Showing one gift. <button onClick={() => { dropUrlParam("finance", "plan"); setPlanOnly(null); }} style={{ background: "transparent", border: "none", padding: 0, color: T.greenText, fontWeight: 700, cursor: "pointer", font: "inherit" }}>Show all</button></span>}
        <input style={{ ...inputStyle, width: 240 }} placeholder="Search sustainers…" value={search} onChange={e => setSearch(e.target.value)} />
        <select style={{ ...inputStyle, width: "auto" }} value={statusFilter} onChange={e => setStatusFilter(e.target.value)} aria-label="Filter by status">
          <option value="all">All statuses</option>
          <option value="past_due">Past due</option>
          <option value="waiting">Waiting on a gift</option>
          <option value="active">Active</option>
          <option value="paused">Paused</option>
          <option value="pending">Pending donor action</option>
          <option value="declined">Card declined, never started</option>
          <option value="canceled">Canceled</option>
        </select>
        <span data-testid="rec-past-due-def" style={{ fontSize: 11.5, color: T.ink3, maxWidth: 360 }}>Past due: a card that failed, or an offline payment more than 7 days past its date. Waiting: an offline payment inside those 7 days, not yet recorded.</span>
        <span style={{ marginLeft: "auto" }}>
          <button onClick={() => setModal({ type: "propose", sub: null })} disabled={isReadOnly} title={roTip}
            style={{ ...primaryBtnStyle, opacity: isReadOnly ? 0.5 : 1, cursor: isReadOnly ? "not-allowed" : "pointer" }}>
            Propose a recurring gift
          </button>
        </span>
      </div>

      {subs.length === 0 && invitations.length === 0 ? (
        <EmptyState title="No recurring gifts yet."
          line="When a donor starts a recurring gift, or you propose one and they accept, every subscription lands here: who, how much, what it supports, and which cards need rescue." />
      ) : (
        <div style={{ background: T.bgCard, border: `1px solid ${T.bg3}`, borderRadius: 12, overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 780 }}>
            <thead>
              <tr style={{ borderBottom: `1px solid ${T.bg3}`, background: T.bg2 }}>
                {header("donor", "Donor")}
                {header("amount", "Amount", "right")}
                <th style={{ textAlign: "left", padding: "8px 10px", fontSize: 10.5, fontWeight: 800, color: T.ink3 }}>Fund</th>
                <th style={{ textAlign: "left", padding: "8px 10px", fontSize: 10.5, fontWeight: 800, color: T.ink3 }}>Source</th>
                {header("status", "Status")}
                {header("next", "Next payment")}
                {header("started", "Started")}
                {header("total", "Charged or paid", "right")}
                <th style={{ padding: "8px 10px" }}></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(s => (
                <tr key={s.id} style={{ borderBottom: `1px solid ${T.hair}`, background: s.displayStatus === "past_due" ? T.terra100 : "transparent" }}>
                  <td style={{ padding: "10px 10px" }}>
                    <button onClick={() => doAction("donor", s)}
                      style={{ background: "transparent", border: "none", padding: 0, fontSize: 13.5, fontWeight: 700, color: T.ink, cursor: "pointer", textAlign: "left" }}>
                      {s.donorName}
                    </button>
                    {/* FIX-151: and so does one that can still charge them. HONEST-8 item 5: a cancelled plan whose person is in the Trash stays in history, said so */}
                    {s.trashNote && <div data-testid="rec-trash-note" style={{ fontSize: 11.5, color: T.ink3, maxWidth: 260 }}>{s.trashNote}</div>}
                  </td>
                  <td style={{ padding: "10px 10px", textAlign: "right", fontSize: 13, fontWeight: 700, color: T.ink, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                    {money(s.amount)}<span style={{ color: T.ink3, fontWeight: 500 }}>{per(s.interval)}</span>
                  </td>
                  <td style={{ padding: "10px 10px", fontSize: 12.5, color: s.fundName ? T.ink2 : T.ink3 }}>{fundLabel(s.fundName)}</td>
                  <td data-testid="rec-source" style={{ padding: "10px 10px", fontSize: 12.5, color: T.ink2, whiteSpace: "nowrap" }}>{s.source === "offline" ? "Offline · recorded by staff" : "Card · Stripe"}
                    {/* HONEST-4 item 4: the card, and when and by whom (the bank or the donor) it was last updated */}
                    {s.cardLine && <div data-testid="rec-card-line" style={{ fontSize: 11.5, color: T.ink3, whiteSpace: "normal" }}>{s.cardLine.words}</div>}</td>
                  <td style={{ padding: "10px 10px" }} title={s.stateSentence || undefined}><StatusPill status={s.displayStatus} /></td>
                  <td data-testid="rec-next" style={{ padding: "10px 10px", fontSize: 12.5, color: T.ink3, whiteSpace: s.stands ? "normal" : "nowrap" }}>{s.stands ? s.stands : s.displayStatus === "canceled" ? (s.canceledOn ? `Canceled ${fmtDate(s.canceledOn)}` : "Stopped") : s.displayStatus === "paused" ? "Paused" : s.displayStatus === "declined" ? "No charge: never started" : fmtDate(s.nextChargeAt)}</td>
                  <td style={{ padding: "10px 10px", fontSize: 12.5, color: T.ink3, whiteSpace: "nowrap" }}>{fmtDate(s.startedAt)}</td>
                  <td style={{ padding: "10px 10px", textAlign: "right", fontSize: 12.5, color: T.ink2, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                    {s.chargedCount > 0 ? `${fmtFull(s.chargedTotal)} · ${s.chargedCount}` : "No gifts yet"}
                    {s.removedLine && <div data-testid="rec-removed-line" style={{ fontSize: 11.5, color: T.ink3, whiteSpace: "normal", maxWidth: 220, marginLeft: "auto" }}>{s.removedLine}</div>}
                  </td>
                  <td style={{ padding: "10px 10px", textAlign: "right" }}>
                    {s.source === "offline" ? null : <ActionsMenu sub={s} isReadOnly={isReadOnly} onAction={doAction} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modal?.type === "propose" && (
        <ProposeModal sub={modal.sub} funds={funds} presetKind={modal.presetKind}
          onClose={() => setModal(null)}
          onDone={r => { setModal(null); say(r && r.delivered === false
            ? "Proposal created, but the email did not go. Resend it from the roster; it shows as pending until the donor completes it."
            : "Proposal sent. It shows as pending until the donor completes it."); load(); }} />
      )}
      {modal?.type === "pause" && (
        <PauseModal sub={modal.sub} onClose={() => setModal(null)}
          onConfirm={resumeAt =>
            press(modal.sub, "pause", { resumeAt })
              .then(r => { setModal(null); say(`Paused. ${notified(r, modal.sub.donorName)}`); load(); }, e => { load(); throw e; })} />
      )}
      {modal?.type === "fund" && (
        <FundModal sub={modal.sub} funds={funds} onClose={() => setModal(null)}
          onConfirm={fundId =>
            apiFetch(`/recurring/subs/${modal.sub.id}/fund`, { method: "PUT", body: JSON.stringify({ fundId }) })
              .then(r => { setModal(null); say(`Designation updated. ${notified(r, modal.sub.donorName)}`); load(); })} />
      )}
    </div>
  );
}

// ── Home → Recurring: the EXCEPTIONS tab. Counts and short lists of what
// needs a human this morning, plus one path into the full page. Never the
// roster — if the same table renders twice, the design is wrong. ───────────
export function DashboardRecurring({ onNavigate }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const liveRev = useLiveRev("recurring.exceptions", ["gift"]);
  useEffect(() => {
    apiFetch("/recurring/exceptions").then(d => { setData(d); setLoading(false); }).catch(() => setLoading(false));
  }, [liveRev]);

  if (loading) return <div style={{ padding: 40, textAlign: "center", color: T.ink3, fontSize: 13 }}>Loading…</div>;
  if (!data) return null;
  const { counts } = data;
  // BUILD-83 Part 5.2 — "Nothing needs you" is FALSE while 160 monthly donors
  // have stopped. The banner and the tiles only knew Stripe; the org's own file
  // is the other half, and the banner can only say nothing when every tile is
  // zero — including the file's own stopped-giving tile.
  const stoppedFromFile = counts.stoppedFromFile || 0;
  // HONEST-8 item 3: an offline plan past due on its card (more than 7 days late) is something that needs you.
  const offlinePastDue = counts.offlinePastDue || 0;
  const nothing = !counts.failedCards && !counts.aboutToLapse && !counts.pendingProposals && !counts.anniversaries && !stoppedFromFile && !offlinePastDue;

  const donorRow = (item, detail, danger = false) => (
    <div key={(item.subId || item.id) + (item.date || "")} {...interactive(() => onNavigate("donors", { selectDonorId: item.donorId }), { label: `Open ${item.donorName}` })}
      style={{ display: "flex", alignItems: "baseline", gap: 10, padding: "7px 10px", borderRadius: 8 }}>
      <DonorLink id={item.donorId} onOpen={() => onNavigate("donors", { selectDonorId: item.donorId })} style={{ fontSize: 13, fontWeight: 700, color: T.ink }}>{item.donorName}</DonorLink>
      <span style={{ fontSize: 12, color: danger ? T.terraText : T.ink3 }}>{detail}</span>
    </div>
  );

  const section = (title, count, accent, rows) => (
    <div style={{ background: T.bgCard, border: `1px solid ${count ? accent : T.bg3}`, borderRadius: 12, padding: "14px 14px 10px", minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, padding: "0 10px 6px" }}>
        <span style={{ fontSize: 22, fontWeight: 800, fontFamily: "var(--font-serif)", color: count ? T.ink : T.ink3 }}>{count}</span>
        <span style={{ fontSize: 11, fontWeight: 800, color: T.ink3 }}>{title}</span>
      </div>
      {rows.length ? rows : <div style={{ padding: "0 10px 6px", fontSize: 12, color: T.ink3 }}>None right now.</div>}
    </div>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {nothing && (
        <div style={{ background: T.bgCard, border: `1px solid ${T.bg3}`, borderRadius: 12, padding: "18px 20px", fontSize: 13.5, color: T.ink2 }}>
          Nothing needs you, no failed cards, no offline payment past due, nothing about to lapse, no proposals waiting on a donor.
        </div>
      )}
      {!nothing && stoppedFromFile > 0 && (
        <div data-testid="rec-stopped-banner" style={{ background: T.gold100, border: `1px solid ${T.gold300}`, borderRadius: 12, padding: "14px 18px", fontSize: 13.5, color: T.ink, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
          <span><strong>{stoppedFromFile}</strong> monthly donors stopped. Send reconnect links.</span>
          <button onClick={() => onNavigate("fundraising", { frSection: "recurring" })}
            style={{ background: T.gold500, border: "none", borderRadius: 9, padding: "8px 14px", color: T.onBrass, fontSize: 12.5, fontWeight: 700, cursor: "pointer" }}>Open Recurring Giving →</button>
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))", gap: 12 }} className="dash-rec-grid">
        {section("Stopped giving (from your file)", stoppedFromFile, T.gold300,
          (data.stoppedFromFileList || []).map(s => donorRow(s, s.detail || "monthly giving stopped", true)))}
        {section("Cards just failed", counts.failedCards, T.terra200,
          data.failedCards.map(s => donorRow(s, `${money(s.amount)}${per(s.interval)} · failed ${s.lastFailedAt ? fmtDate(s.lastFailedAt) : "recently"}`, true)))}
        {section("Offline payments past due", offlinePastDue, T.gold300,
          (data.offlinePastDue || []).map(s => donorRow(s, s.detail || `${money(s.amount)}${per(s.interval)} · past due`)))}
        {section("About to lapse", counts.aboutToLapse, T.gold300,
          data.aboutToLapse.map(s => donorRow(s, `${money(s.amount)}${per(s.interval)} · recovery emails exhausted`, true)))}
        {section("Waiting on a donor", counts.pendingProposals, T.gold300,
          data.pendingProposals.map(p => donorRow(p, `${p.kind === "create" ? "new gift invitation" : p.kind === "card_update" ? "card update" : "proposed change"} · expires ${fmtDate(p.expiresAt)}`)))}
        {section("Sustainer anniversaries", counts.anniversaries, T.gold300,
          data.anniversaries.map(a => donorRow(a, `${countLabel(a.years, "year")} on ${fmtDate(a.date)} · ${money(a.amount)}${per(a.interval)} worth a note`)))}
      </div>
      <div>
        <button onClick={() => onNavigate("fundraising", { frSection: "recurring" })}
          style={{ background: T.gold500, border: "none", borderRadius: 10, padding: "11px 20px", color: T.onBrass, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
          Open Recurring Giving
        </button>
      </div>
    </div>
  );
}
