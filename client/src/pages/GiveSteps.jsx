// client/src/pages/GiveSteps.jsx — BUILD-102 (Steward Give) Part 2.
// THE THREE-STEP DONATION FORM.
//
// ── WHY THIS IS A SEPARATE COMPONENT AND NOT AN EDIT TO Donate.jsx ─────────
// An unconfigured giving page must render BYTE-FOR-FOR-BYTE what it always did —
// the BUILD-95 §5B rule ("an unbuilt page is byte-for-byte what it always was"),
// which is what made that build safe to ship. BUILD-60 tuned the existing single
// form deliberately (recurring is the hero, the second tier pre-selected, the
// ladder per frequency), and retro-fitting three steps onto every giving page
// that already exists would change a screen nobody asked to change.
//
// So: a page whose form somebody CONFIGURED renders this. Every other page is
// untouched, and Donate.jsx decides on `spec.configured`.
//
// ── THE STEPS ──────────────────────────────────────────────────────────────
// Amount and frequency · about you · payment. Three short screens rather than
// one long one, because a donor who has chosen an amount is committed in a way
// somebody staring down a single wall of fields is not. Payment is Stripe
// Checkout on the ORG's connected account, which is also where the wallets come
// from: Apple Pay and Google Pay appear on Stripe's own page when the device
// supports them, and no card field ever exists here.
//
// ── THE RULES LIVE IN shared/formConfig.js ─────────────────────────────────
// The amounts, the frequencies, the designation and the upsell arithmetic all
// come from the spec and from `upsellFor`. This file decides nothing about money;
// it draws what the shared module says and posts what the donor chose. The SERVER
// re-checks every one of those rules (Part 2's donate-route block), so a tampered
// request cannot buy anything this screen would not have offered.

import { useOrder } from "../lib/leaveForPayment";   // FIX-322
import { useState, useMemo, useEffect, useRef } from "react";
import { emailStepSentence, emailNeededSentence } from "../../../shared/giftStartWords.js";
import { upsellFor, upsellSentence, utmFrom } from "../../../shared/formConfig.js";
// The PUBLIC page's own tokens (BUILD-60: this page is the org's, and the tokens
// are the audited public set). No raw hex here — the palette census RATCHETS DOWN
// and it caught eleven literals in the first cut of this file.
import { T } from "./publicTheme";
import AmountInput from "../components/inputs/AmountInput";   // FIX-70 item 4: the one money box
import { typedCents } from "../lib/amountInput";
import { useFeeBox } from "../lib/feeBox";
import { useLinkPicks } from "../lib/linkPicks";   // FIX-289: a "finish your gift" link opens at that gift
import { useFault, isEmail } from "../lib/formFault";   // FIX-298

// A refusal on this page is BRASS, never red. Nothing a donor typed is
// dangerous — it is just not what the form offers — and the standing design rule
// reserves red for a destructive confirm. Brass is the product's "look here", in
// the shade of it that can be read as words on white (FIX-298).
const ERR = T.brassText;
const MUTED = T.ink3;
const HAIRLINE = "rgba(0,0,0,0.14)";
const HAIRLINE_SOFT = "rgba(0,0,0,0.10)";
// FIX-46: the step line is for screen readers only. It carried a "sr-only"
// class that no stylesheet defines (and an embedded form has no host CSS to
// lean on), so it printed under the progress bar. Hidden inline, the usual way.
const SR_ONLY = { position: "absolute", width: 1, height: 1, padding: 0, margin: -1, overflow: "hidden",
  clip: "rect(0 0 0 0)", clipPath: "inset(50%)", whiteSpace: "nowrap", border: 0 };

// `en-US`, NAMED. It was `toLocaleString(undefined, …)`, which is the exact
// shape EVENTS-2 banned: a browser in half of Europe flips the separator and
// `$25.000` beside a dollar sign reads as twenty-five dollars. On a donation
// form that is the amount somebody thinks they are about to give.
const fmtCents = c => {
  const v = Math.round(Number(c) || 0);
  const whole = v % 100 === 0;
  return new Intl.NumberFormat("en-US", {
    style: "currency", currency: "USD",
    minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2,
  }).format(v / 100);
};

// The decline is remembered for the SESSION, per form — not forever, and not
// across forms. A donor who said no this morning and comes back in March to a
// different appeal is a different conversation; a donor who said no ninety
// seconds ago is being nagged.
const declineKey = formId => `steward_give_upsell_declined_${formId || "form"}`;
function alreadyDeclined(formId) {
  try { return window.sessionStorage.getItem(declineKey(formId)) === "1"; } catch { return false; }
}
function rememberDecline(formId) {
  try { window.sessionStorage.setItem(declineKey(formId), "1"); } catch { /* a private window is still allowed to give */ }
}

// PARITY-1 E — THE EXIT NUDGE IS SHOWN ONCE PER VISIT, per form. The same
// session discipline as the upsell above: a donor reminded once has been
// reminded, and a second reminder is nagging.
const nudgeKey = formId => `steward_give_exit_nudged_${formId || "form"}`;
function alreadyNudged(formId) {
  try { return window.sessionStorage.getItem(nudgeKey(formId)) === "1"; } catch { return false; }
}
function rememberNudge(formId) {
  try { window.sessionStorage.setItem(nudgeKey(formId), "1"); } catch { /* a private window still gets the form */ }
}

// ── BUILD-102 Part 6 — TWO BEACONS, AND NOTHING ELSE ───────────────────────
// A view when the form is opened and a start when the donor gets past choosing an
// amount. No identifier travels: the server's `form_events` table has nowhere to
// put one, and this sends nothing it could. The COMPLETION is counted from the
// gift in the webhook, because a page cannot be trusted to know whether money
// moved.
//
// `keepalive` so a start still lands if the donor navigates immediately, and every
// failure is swallowed: a blocked beacon must never cost somebody their gift.
function countFormEvent(apiBase, formId, kind, variant) {
  if (!formId) return;
  try {
    fetch(`${apiBase}/forms/${encodeURIComponent(formId)}/event`, {
      method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
      body: JSON.stringify({ kind, variant: variant || undefined }),
    }).catch(() => {});
  } catch { /* nothing here may ever cost a gift */ }
}

export default function GiveSteps({
  spec, formId, theme: th, coverFeesEnabled, coverFeesStartChecked, upsellThresholdCents,
  // MONEY-3 item 4: a receipt is promised only when the org's receipts are on (Donate.jsx, receiptPromised).
  receipts = false,
  // GIVE-2 §6 — the monthly amount the org suggests (null = a third of the gift).
  upsellMonthlyCents,
  // GIVE-2 §5 — the org's own processing rate, in the org's own words, so the
  // sentence beside the box is this organisation's number.
  feeRateSentence,
  // CAMPAIGN-2 — whether this page shows a recent-gifts list. The choice is
  // only offered where it means something: asking a donor whether to show their
  // name on a page that lists nobody is a question with no consequence.
  showsRecentGifts,
  onSubmit, submitting, submitErr, payHref = "", grossUpCents, styles, apiBase,
  // PARITY-4 Part 2: the email step says the gift was started, once per token.
  orgSlug, startToken,
  // PARITY-1 E — the "Sign in" line for a returning donor, drawn by the page
  // (it knows whether this org's portal is on). Null on an embedded form.
  signIn,
  // GIVE-3 — the one line an amount can carry ("$50 buys a week of art
  // supplies"), from the page's design; shown under the amounts when picked.
  impactFor = null,
}) {
  const { card, inp, btn, quiet } = styles;
  const [step, setStep] = useState(0);
  // GIVE-EDIT-1 — a form may open on annual too, when it offers it.
  const link = useLinkPicks({ ...spec.amount, fundIds: spec.designation.mode === "choice" ? spec.designation.options.map(o => o.fundId) : [] }, !apiBase);
  const [frequency, setFrequency] = useState(link.frequency || (["monthly", "annual"].includes(spec.amount.defaultFrequency) ? spec.amount.defaultFrequency : "once"));
  const [amountCents, setAmountCents] = useState(link.cents || (spec.amount.amountsCents[1] ?? spec.amount.amountsCents[0] ?? null));
  const [isCustom, setIsCustom] = useState(!!link.typed || !spec.amount.amountsCents.length);
  const [customAmt, setCustomAmt] = useState(link.typed || "");
  const [fundId, setFundId] = useState(link.fundId || "");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [coverFees, setCoverFees] = useFeeBox(coverFeesStartChecked);   // HOTFIX-FEE: the org's setting, unchecked by default
  // GIVE-2 §4 — "remember me", for a one-time gift. Opt-in, never pre-ticked:
  // a saved card nobody asked to save is the worst thing a donation form can do.
  const [rememberMe, setRememberMe] = useState(false);
  // CAMPAIGN-2 — off unless they tick it, and the default IS the decision: a
  // gift to an organisation is not a public act unless the person giving it
  // says so.
  const [showNamePublicly, setShowNamePublicly] = useState(false);
  const [tributeType, setTributeType] = useState("");
  const [tributeName, setTributeName] = useState("");
  const [notifyName, setNotifyName] = useState("");
  const [notifyEmail, setNotifyEmail] = useState("");
  const [employer, setEmployer] = useState("");
  const [answers, setAnswers] = useState({});
  const fault = useFault(submitErr);
  // FIX-298: a step's own button goes away when it is pressed, so the cursor moves with it: to the first name box, or to the step's WORDS.
  // Never to a control that acts: a second Enter on Continue answered "Yes, make it monthly" for a donor who had not seen it.
  //
  const bodyRef = useRef(null), moved = useRef(false), otherOpened = useRef(false);
  const go = n => { moved.current = true; setStep(n); };
  // THE UPSELL IS ASKED ONCE. `asked` is what makes that true within a render
  // tree; the session flag is what makes it true across a reload.
  const [upsellAsked, setUpsellAsked] = useState(() => alreadyDeclined(formId));
  const [upsellOpen, setUpsellOpen] = useState(false);
  // One view per mount, and one start per form — a donor who goes Back and
  // forward again has not started twice.
  const startedRef = useRef(false);
  // PARITY-1 E — whether the donor has actually CHOSEN an amount (tapped one,
  // typed one, or moved on). A pre-selected button is the form's suggestion,
  // not the donor's choice, and the nudge only speaks to a choice.
  const choseRef = useRef(false);
  const [nudgeOpen, setNudgeOpen] = useState(false);
  const rootRef = useRef(null);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    const el = bodyRef.current && (bodyRef.current.querySelector(step === 1 ? "input" : "[data-step-words]") || bodyRef.current);
    if (el) el.focus();
  }, [step, upsellOpen]);

  useEffect(() => {
    if (!apiBase || !formId) return;
    countFormEvent(apiBase, formId, "view", spec.variant);
  }, [apiBase, formId, spec.variant]);

  const chosenCents = isCustom ? (typedCents(customAmt) || 0) : (amountCents || 0);
  const feeCents = chosenCents >= 100 && typeof grossUpCents === "function" ? grossUpCents(chosenCents) - chosenCents : 0;
  const showCoverFees = coverFeesEnabled && chosenCents >= 100;
  const chargedCents = showCoverFees && coverFees ? chosenCents + feeCents : chosenCents;
  // FIX-322: held in a frame, the button is a link to the checkout already made, until anything about the gift changes.
  const order = useOrder(chargedCents, frequency, fundId, firstName, lastName, email, rememberMe, showNamePublicly, tributeType, tributeName, notifyName, notifyEmail, employer, answers), payLink = order.same ? payHref : "";

  // PARITY-1 E — THE EXIT NUDGE. Off unless the organisation switched it on
  // (form_config.exitNudge). Desktop only: the pointer leaving through the top
  // of the window is a real signal there, and on a phone there is no honest
  // equivalent, so a phone never sees it.
  useEffect(() => {
    if (!spec.exitNudge || submitting) return;
    let fine = false;
    try { fine = window.matchMedia && window.matchMedia("(pointer: fine)").matches; } catch { fine = false; }
    if (!fine) return;
    function onOut(e) {
      if (e.relatedTarget || e.clientY > 0) return;
      if (!choseRef.current || chosenCents < 100 || alreadyNudged(formId)) return;
      rememberNudge(formId);
      setNudgeOpen(true);
    }
    document.addEventListener("mouseout", onOut);
    return () => document.removeEventListener("mouseout", onOut);
  }, [spec.exitNudge, submitting, chosenCents, formId]);

  function finishFromNudge() {
    setNudgeOpen(false);
    try { rootRef.current && rootRef.current.scrollIntoView({ behavior: "smooth", block: "start" }); } catch { /* still open */ }
  }

  const upsell = useMemo(
    () => upsellFor(chosenCents, {
      thresholdCents: upsellThresholdCents,
      suggestMonthlyCents: upsellMonthlyCents,
      offerMonthly: spec.amount.frequencies.includes("monthly"),
      frequency,
    }),
    // A useCallback/useMemo that gains a closed-over value needs it in its deps
    // or it goes stale — the BUILD-95 gotcha, which cost that build a form that
    // kept the first threshold it ever saw.
    [chosenCents, upsellThresholdCents, upsellMonthlyCents, spec.amount.frequencies, frequency]
  );

  // Switching frequency never carries the amount across (BUILD-60's rule, kept):
  // a $250 one-time gift is a very different monthly ask.
  function switchFrequency(f) {
    if (f === frequency) return;
    setFrequency(f);
    setIsCustom(!spec.amount.amountsCents.length);
    setCustomAmt("");
    setAmountCents(spec.amount.amountsCents[1] ?? spec.amount.amountsCents[0] ?? null);
  }

  function goFromAmount() {
    fault.say("");
    if (chosenCents < 100) { fault.say("Choose an amount of at least $1.", "amount"); return; }
    if (!spec.amount.allowOther && !spec.amount.amountsCents.includes(chosenCents)) {
      fault.say("Choose one of the amounts above."); return;
    }
    if (spec.designation.mode === "choice" && !fundId) {
      fault.say("Choose where your gift should go.", "fund"); return;
    }
    // A START is the moment the donor commits to an amount and moves on, counted
    // ONCE per form: going Back and forward again is not a second start.
    choseRef.current = true;
    if (!startedRef.current) {
      startedRef.current = true;
      if (apiBase) countFormEvent(apiBase, formId, "start", spec.variant);
    }
    // ASK ONCE, HERE — between choosing an amount and typing a name, which is
    // the only moment the question is not an interruption.
    if (upsell.offer && !upsellAsked) { moved.current = true; setUpsellOpen(true); return; }
    go(1);
  }

  function acceptUpsell() {
    setUpsellAsked(true); setUpsellOpen(false);
    setFrequency("monthly");
    setIsCustom(false);
    setAmountCents(upsell.monthlyCents);
    go(1);
  }
  function declineUpsell() {
    setUpsellAsked(true); setUpsellOpen(false);
    rememberDecline(formId);
    go(1);
  }

  function goFromDetails() {
    fault.say("");
    if (!firstName.trim() || !lastName.trim()) { fault.say("Please give your name.", firstName.trim() ? "last" : "first"); return; }
    if (!isEmail(email)) { fault.say(emailNeededSentence({ receipts }), "email"); return; }
    for (const q of spec.details.questions) {
      if (q.required && !String(answers[q.key] ?? "").trim()) { fault.say(q.label, "q_" + q.key); return; }
    }
    // PARITY-4 Part 2: the fine print below says this email is kept from here.
    // Fire and forget: the payment step never waits on it.
    if (apiBase && orgSlug && startToken) {
      fetch(`${apiBase}/give/${orgSlug}/started`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ startToken, email: email.trim(), firstName, lastName, amount: chosenCents / 100,
          frequency: frequency === "once" ? "once" : frequency, givingPageId: formId || undefined, fundId: fundId || undefined }) }).catch(() => {});
    }
    go(2);
  }

  function submit() {
    fault.say("");
    // BUILD-102 Part 5 — the UTM tags off THIS page's own URL, read through the
    // one shared cleaner so the page and the server agree on what may be kept.
    // The server re-reads and re-cleans them; this is a carrier, not a decision.
    let utm = {};
    try { utm = utmFrom(Object.fromEntries(new URLSearchParams(window.location.search))); } catch { utm = {}; }
    order.press();
    onSubmit({
      utm,
      variant: spec.variant === "b" ? "b" : undefined,
      amount: chosenCents / 100,
      frequency: frequency === "once" ? "once" : frequency,
      fundId: fundId || "",
      firstName, lastName, email, startToken,
      coverFees: showCoverFees && coverFees,
      // GIVE-2 §4 — the server ignores it for a monthly gift, a ticket and a
      // membership, so this is a request rather than a decision.
      rememberMe: frequency === "once" && rememberMe,
      // CAMPAIGN-2 — the donor's own answer, never defaulted on and never sent
      // from a page that did not ask.
      showNamePublicly: !!showsRecentGifts && showNamePublicly,
      tributeType: tributeType || undefined,
      tributeName: tributeName || undefined,
      notifyName: notifyName || undefined,
      notifyEmail: notifyEmail || undefined,
      employer: employer || undefined,
      answers,
    });
  }

  const stepLabel = spec.steps.map(s => s.label);
  const on = th.primary, onFg = th.primaryFg;

  return (
    <div className="give-steps" ref={rootRef} style={{ ...card, width: "100%", maxWidth: 480 }}>
      {nudgeOpen ? (
        <div className="give-exit-nudge" role="dialog" aria-label="Before you go"
          style={{ position: "relative", border: "1px solid " + on, borderRadius: 10, padding: "14px 40px 14px 16px", marginBottom: 16 }}>
          <button type="button" className="give-exit-nudge-close" aria-label="Close" onClick={() => setNudgeOpen(false)}
            style={{ position: "absolute", top: 8, right: 10, background: "none", border: "none", cursor: "pointer",
                     fontSize: 18, lineHeight: 1, color: MUTED, padding: 4 }}>&times;</button>
          <div style={{ fontFamily: th.serif, fontSize: 18, lineHeight: 1.3, marginBottom: 10 }}>
            Your {fmtCents(chosenCents)}{frequency === "monthly" ? " monthly" : frequency === "annual" ? " yearly" : ""} gift will make an impact.
          </div>
          <button type="button" className="give-exit-nudge-finish" onClick={finishFromNudge} style={btn}>Finish my gift</button>
        </div>
      ) : null}
      {/* THE PROGRESS IS THREE WORDS, NOT A PERCENTAGE. A donor does not need a
          number; they need to know how much is left. */}
      <div style={{ display: "flex", gap: 6, marginBottom: 18 }} aria-hidden="true">
        {stepLabel.map((l, i) => (
          <div key={l} style={{ flex: 1 }}>
            <div style={{ height: 3, borderRadius: 2, background: i <= step ? on : HAIRLINE_SOFT }} />
            <div style={{ fontSize: 11, marginTop: 6, color: i === step ? on : MUTED, fontWeight: i === step ? 700 : 500 }}>{l}</div>
          </div>
        ))}
      </div>
      <div className="sr-only" data-testid="give-step-status" style={SR_ONLY} role="status" aria-live="polite">{`Step ${step + 1} of 3: ${stepLabel[step]}`}</div>

      {spec.headline && step === 0 ? (
        <div style={{ fontFamily: th.serif, fontSize: 22, lineHeight: 1.25, marginBottom: 14 }}>{spec.headline}</div>
      ) : null}

      <div ref={bodyRef} tabIndex={-1} role="group" aria-label={stepLabel[step]}>
      {/* ── STEP 1 · THE GIFT ───────────────────────────────────────────── */}
      {step === 0 && !upsellOpen ? (
        <>
          {signIn || null}
          {spec.amount.frequencies.length > 1 ? (
            <div role="group" aria-label="How often" style={{ display: "flex", gap: 8, marginBottom: 14 }}>
              {spec.amount.frequencies.map(f => (
                <button key={f} type="button" className="give-freq" data-freq={f}
                  aria-pressed={frequency === f}
                  onClick={() => switchFrequency(f)}
                  style={{ flex: 1, padding: "10px 0", borderRadius: 8, cursor: "pointer",
                           border: "1px solid " + (frequency === f ? on : HAIRLINE),
                           background: frequency === f ? on : "transparent",
                           color: frequency === f ? onFg : "inherit", fontWeight: 600, fontSize: 14 }}>
                  {f === "monthly" ? "Monthly" : f === "annual" ? "Annual" : "One time"}
                </button>
              ))}
            </div>
          ) : null}

          {spec.amount.amountsCents.length ? (
            <div role="group" aria-label="Amount" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(96px, 1fr))", gap: 8, marginBottom: 10 }}>
              {spec.amount.amountsCents.map(c => (
                <button key={c} type="button" className="give-amt" data-cents={c}
                  aria-pressed={!isCustom && amountCents === c}
                  onClick={() => { choseRef.current = true; setIsCustom(false); setAmountCents(c); }}
                  style={{ padding: "12px 0", borderRadius: 8, cursor: "pointer", fontSize: 16, fontWeight: 700,
                           border: "1px solid " + (!isCustom && amountCents === c ? on : HAIRLINE),
                           background: !isCustom && amountCents === c ? on : "transparent",
                           color: !isCustom && amountCents === c ? onFg : "inherit" }}>
                  {fmtCents(c)}
                </button>
              ))}
            </div>
          ) : null}

          {impactFor && !isCustom && impactFor(amountCents) ? (
            <div className="give-impact" data-testid="impact-line" style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.5, marginTop: -2, marginBottom: 10 }}>
              {impactFor(amountCents)}
            </div>
          ) : null}

          {/* GIVE-2 §3 — WHERE THESE AMOUNTS CAME FROM. A form that quietly
              knows your last gift and does not say so is a form that feels
              like it has been reading your post. The sentence is the server's
              (`shared/smartAmounts.js`), never written here. */}
          {spec.amount.amountsSentence ? (
            <div className="give-amt-why" style={{ fontSize: 12, color: MUTED, marginTop: -4, marginBottom: 10, lineHeight: 1.5 }}>
              {spec.amount.amountsSentence}
            </div>
          ) : null}

          {spec.amount.allowOther ? (
            <div style={{ marginBottom: 12 }}>
              <button type="button" className="give-other" onClick={() => { otherOpened.current = true; setIsCustom(true); }}
                style={{ ...quiet, display: isCustom ? "none" : "inline-block" }}>Another amount</button>
              {isCustom ? (
                <label style={{ display: "block" }}>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>Your amount</span>
                  <AmountInput className="give-custom" autoFocus={otherOpened.current} {...fault.box("amount", "inputRef")} value={customAmt}
                    onChange={e => { choseRef.current = true; setCustomAmt(e.target.value); }}
                    placeholder="0.00" style={{ ...inp, marginTop: 4 }} />
                </label>
              ) : null}
            </div>
          ) : null}

          {spec.designation.mode === "choice" ? (
            <label style={{ display: "block", marginBottom: 12 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>Where should it go?</span>
              <select className="give-fund" {...fault.box("fund")} value={fundId} onChange={e => setFundId(e.target.value)} style={{ ...inp, marginTop: 4 }}>
                <option value="">Choose…</option>
                {spec.designation.options.map(o => <option key={o.fundId} value={o.fundId}>{o.fundName}</option>)}
              </select>
            </label>
          ) : null}
          {spec.designation.mode === "fixed" && spec.designation.fundName ? (
            <div className="give-fixed-fund" style={{ fontSize: 13, color: MUTED, marginBottom: 12 }}>
              Your gift goes to {spec.designation.fundName}.
            </div>
          ) : null}

          {/* PARITY-1 E — THE DEDICATION SITS WITH THE GIFT. Whether a gift is in
              someone's honour is part of deciding the gift, so it is asked here,
              beside the amount, rather than among the name and email. The server's
              acceptance rules are unchanged. */}
          {spec.details.tribute ? (
            <div className="give-tribute" style={{ marginBottom: 10 }}>
              <label style={{ display: "block" }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>Is this gift in someone's honor?</span>
                <select className="give-tribute-type" value={tributeType} onChange={e => setTributeType(e.target.value)} style={{ ...inp, marginTop: 4 }}>
                  <option value="">No</option>
                  <option value="honor">In honor of</option>
                  <option value="memory">In memory of</option>
                </select>
              </label>
              {tributeType ? (
                <>
                  <label style={{ display: "block", marginTop: 8 }}>
                    <span style={{ fontSize: 13, fontWeight: 600 }}>Their name</span>
                    <input className="give-tribute-name" value={tributeName} onChange={e => setTributeName(e.target.value)} style={{ ...inp, marginTop: 4 }} />
                  </label>
                  {/* OPTIONAL, and it stays optional: a donor may dedicate a gift
                      without telling a family about it, and Steward never sends
                      this — it writes a draft somebody at the org reads first. */}
                  <label style={{ display: "block", marginTop: 8 }}>
                    <span style={{ fontSize: 13, fontWeight: 600 }}>Should we let someone know? (optional)</span>
                    <input className="give-notify-name" aria-label="The name of the person to tell (optional)" value={notifyName} placeholder="Their name"
                      onChange={e => setNotifyName(e.target.value)} style={{ ...inp, marginTop: 4 }} />
                  </label>
                  {notifyName ? (
                    <label style={{ display: "block", marginTop: 8 }}>
                      <span style={{ fontSize: 13, fontWeight: 600 }}>Their email</span>
                      <input className="give-notify-email" type="email" value={notifyEmail}
                        onChange={e => setNotifyEmail(e.target.value)} style={{ ...inp, marginTop: 4 }} />
                      <span style={{ fontSize: 12, color: MUTED }}>Someone at the organization writes to them; this is never sent automatically.</span>
                    </label>
                  ) : null}
                </>
              ) : null}
            </div>
          ) : null}

          {fault.words ? <div className="give-err" {...fault.alert} style={{ fontSize: 13, color: ERR, marginBottom: 10 }}>{fault.words}</div> : null}
          <button type="button" className="give-next" onClick={goFromAmount} style={btn}>Continue</button>
        </>
      ) : null}

      {/* ── THE UPSELL, ASKED ONCE ──────────────────────────────────────── */}
      {upsellOpen ? (
        <div className="give-upsell">
          <div data-step-words="" tabIndex={-1} style={{ fontFamily: th.serif, fontSize: 21, lineHeight: 1.3, marginBottom: 8 }}>
            Could this be {fmtCents(upsell.monthlyCents)} a month instead?
          </div>
          <div style={{ fontSize: 14, color: MUTED, marginBottom: 16 }}>
            {upsellSentence(upsell, fmtCents)}
          </div>
          <button type="button" className="give-upsell-yes" onClick={acceptUpsell} style={btn}>
            Yes, make it {fmtCents(upsell.monthlyCents)} monthly
          </button>
          <button type="button" className="give-upsell-no" onClick={declineUpsell}
            style={{ ...quiet, display: "block", marginTop: 12 }}>
            No, give {fmtCents(chosenCents)} once
          </button>
        </div>
      ) : null}

      {/* ── STEP 2 · ABOUT YOU ─────────────────────────────────────────── */}
      {step === 1 ? (
        <>
          <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
            <label style={{ flex: 1 }}><span style={{ fontSize: 13, fontWeight: 600 }}>First name</span>
              <input className="give-first" autoComplete="given-name" {...fault.box("first")} value={firstName} onChange={e => setFirstName(e.target.value)} style={{ ...inp, marginTop: 4 }} /></label>
            <label style={{ flex: 1 }}><span style={{ fontSize: 13, fontWeight: 600 }}>Last name</span>
              <input className="give-last" autoComplete="family-name" {...fault.box("last")} value={lastName} onChange={e => setLastName(e.target.value)} style={{ ...inp, marginTop: 4 }} /></label>
          </div>
          <label style={{ display: "block", marginBottom: 10 }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>Email</span>
            <input className="give-email" type="email" autoComplete="email" {...fault.box("email")} value={email} onChange={e => setEmail(e.target.value)} style={{ ...inp, marginTop: 4 }} />
            <span className="give-email-kept" style={{ fontSize: 12, color: MUTED }}>{emailStepSentence(spec.orgName, { receipts })}</span>
          </label>

          {spec.details.employerMatch ? (
            <label className="give-employer-wrap" style={{ display: "block", marginBottom: 10 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>Where do you work?</span>
              <input className="give-employer" value={employer} onChange={e => setEmployer(e.target.value)} style={{ ...inp, marginTop: 4 }} />
              <span style={{ fontSize: 12, color: MUTED }}>Many employers match their staff's giving.</span>
            </label>
          ) : null}

          {spec.details.questions.map(q => (
            <label key={q.key} className="give-question" data-key={q.key} style={{ display: "block", marginBottom: 10 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>{q.label}</span>
              {q.type === "choice" ? (
                <select {...fault.box("q_" + q.key)} value={answers[q.key] || ""} onChange={e => setAnswers(a => ({ ...a, [q.key]: e.target.value }))} style={{ ...inp, marginTop: 4 }}>
                  <option value="">Choose…</option>
                  {q.options.map(o => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : q.type === "yesno" ? (
                <span style={{ display: "block", marginTop: 4 }}>
                  <input type="checkbox" {...fault.box("q_" + q.key)} checked={answers[q.key] === true}
                    onChange={e => setAnswers(a => ({ ...a, [q.key]: e.target.checked }))} /> Yes
                </span>
              ) : (
                <input {...fault.box("q_" + q.key)} value={answers[q.key] || ""} onChange={e => setAnswers(a => ({ ...a, [q.key]: e.target.value }))} style={{ ...inp, marginTop: 4 }} />
              )}
            </label>
          ))}

          {fault.words ? <div className="give-err" {...fault.alert} style={{ fontSize: 13, color: ERR, marginBottom: 10 }}>{fault.words}</div> : null}
          <button type="button" className="give-next" onClick={goFromDetails} style={btn}>Continue</button>
          <button type="button" className="give-back" onClick={() => { go(0); fault.say(""); }} style={{ ...quiet, display: "block", marginTop: 10 }}>Back</button>
        </>
      ) : null}

      {/* ── STEP 3 · PAYMENT ───────────────────────────────────────────── */}
      {step === 2 ? (
        <>
          <div className="give-summary" data-step-words="" tabIndex={-1} style={{ fontSize: 15, marginBottom: 6 }}>
            <strong>{fmtCents(chargedCents)}</strong>{frequency === "monthly" ? " every month" : frequency === "annual" ? " every year" : ""}
            {spec.designation.mode === "fixed" && spec.designation.fundName ? ` to ${spec.designation.fundName}` : ""}
            {spec.designation.mode === "choice" && fundId
              ? ` to ${(spec.designation.options.find(o => o.fundId === fundId) || {}).fundName || ""}` : ""}
          </div>
          {frequency === "monthly" ? (
            <div style={{ fontSize: 13, color: MUTED, marginBottom: 12 }}>
              {fmtCents(chargedCents * 12)} over a year. You can change or stop it any time.
            </div>
          ) : frequency === "annual" ? (
            <div style={{ fontSize: 13, color: MUTED, marginBottom: 12 }}>
              Once a year, on this date. You can change or stop it any time.
            </div>
          ) : null}

          {showCoverFees ? (
            <label className="give-cover" style={{ display: "block", fontSize: 13, marginBottom: 12 }}>
              <input type="checkbox" checked={coverFees} onChange={e => setCoverFees(e.target.checked)} />{" "}
              Add {fmtCents(feeCents)} to cover the card fee, so all of {fmtCents(chosenCents)} reaches us.
              {/* GIVE-2 §5 — THE RATE IS NAMED. A checkbox that adds money to
                  somebody's charge says what the money is for. It is the CARD
                  rate because the payment method is chosen on Stripe's page
                  after the amount is set, so this is the dearer of the two: a
                  donor who then pays by bank transfer has covered more than the
                  processor takes, never less. */}
              {feeRateSentence ? (
                <span className="give-cover-rate" style={{ display: "block", fontSize: 12, color: MUTED, marginTop: 3, marginLeft: 22 }}>
                  Card processing is {feeRateSentence}.
                </span>
              ) : null}
            </label>
          ) : null}

          {/* CAMPAIGN-2 — THE DONOR'S OWN CHOICE ABOUT THEIR NAME. Only their
              FIRST name, only on this page, only if they tick it. The sentence
              says exactly what appears, because "show my name" without saying
              where is a question nobody can answer. */}
          {showsRecentGifts ? (
            <label className="give-showname" style={{ display: "block", fontSize: 13, marginBottom: 12 }}>
              <input type="checkbox" checked={showNamePublicly} onChange={e => setShowNamePublicly(e.target.checked)} />{" "}
              Show my first name in this page&rsquo;s list of recent gifts.
              <span style={{ display: "block", fontSize: 12, color: MUTED, marginTop: 3, marginLeft: 22 }}>
                Just the first name. Leave it unticked and the list says Anonymous.
              </span>
            </label>
          ) : null}

          {/* GIVE-2 §4 — REMEMBER ME. One-time gifts only: a monthly gift
              already keeps its own method, and a ticket is a purchase rather
              than a reason to keep somebody's card. Never pre-ticked, and the
              sentence says exactly what is kept and where. */}
          {frequency === "once" ? (
            <label className="give-remember" style={{ display: "block", fontSize: 13, marginBottom: 12 }}>
              <input type="checkbox" checked={rememberMe} onChange={e => setRememberMe(e.target.checked)} />{" "}
              Remember my card so I can give again in one tap.
              <span style={{ display: "block", fontSize: 12, color: MUTED, marginTop: 3, marginLeft: 22 }}>
                It is kept with {spec.orgName || "this organization"}&rsquo;s own payment provider, not with Steward, and we email you a link when you want to use it.
              </span>
            </label>
          ) : null}

          {/* NO CARD FIELD LIVES HERE, EVER. Payment happens on Stripe's own
              page on the org's connected account, which is also where the
              wallets and the bank option come from.
              GIVE-2 §2 — the form no longer pins Checkout to cards, so what a
              donor is actually offered is whatever the organisation's own Stripe
              account accepts. This sentence is hedged because that is the truth:
              naming a method that the account has not switched on would be a
              claim about somebody else's settings. */}
          <div style={{ fontSize: 13, color: MUTED, marginBottom: 12 }}>
            You will finish on Stripe&rsquo;s secure page. Card, Apple Pay, Google Pay, a US bank account and PayPal appear there wherever this organization and your device support them.
          </div>
          {fault.words || submitErr ? <div className="give-err" {...fault.alert} style={{ fontSize: 13, color: ERR, marginBottom: 10 }}>{fault.words || submitErr}</div> : null}
          {payLink ? <a className="give-pay" data-testid="pay-continue" href={payLink} target="_top" rel="noopener" style={{ ...btn, display: "block", boxSizing: "border-box", textAlign: "center", textDecoration: "none" }}>Continue to payment</a> :   /* FIX-322 */
          <button type="button" className="give-pay" onClick={submit} disabled={submitting} style={{ ...btn, opacity: submitting ? 0.6 : 1 }}>
            {submitting ? "Taking you to Stripe…" : `Give ${fmtCents(chargedCents)}${frequency === "monthly" ? " a month" : frequency === "annual" ? " a year" : ""}`}
          </button>}
          <button type="button" className="give-back" onClick={() => { go(1); fault.say(""); }} style={{ ...quiet, display: "block", marginTop: 10 }}>Back</button>
        </>
      ) : null}

      </div>
      <div className="give-trust" style={{ fontSize: 12, color: MUTED, marginTop: 16, lineHeight: 1.5 }}>
        {spec.trustLine}
      </div>
    </div>
  );
}
