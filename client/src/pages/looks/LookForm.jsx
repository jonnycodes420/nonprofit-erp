// client/src/pages/looks/LookForm.jsx · DONOR-1. THE GIVE FORM, AS THE FOUR LOOKS DRAW IT.
//
// One form for Evening, Morning, Editorial and Bold. It takes no gift itself:
// it hands Donate.jsx's `postDonation` the same fields the three-step form
// does (amount in dollars, frequency, fund, names, email, coverFees), and the
// server re-prices and re-checks everything, as it does for every form.
//
// EVERY LINE IS TRUE (shared/lookTruth.js pageTruth, computed on the server):
//   · the bar and "N neighbors have given" only from the page's real figures;
//   · the fee box only with fee coverage on, at the org's real card rate, and
//     the button total is amount + fee to the cent (lookTotalCents, the same
//     gross-up the server charges);
//   · "Your tax receipt comes by email" only when a receipt really would.
import { useState } from "react";
import { lookFeeCents, lookTotalCents } from "../../../../shared/lookTruth.js";
import AmountInput from "../../components/inputs/AmountInput";   // FIX-70 item 4: the one money box
import { amountsOk, typedCents } from "../../lib/amountInput";
import { useFeeBox } from "../../lib/feeBox";
import { useLinkPicks } from "../../lib/linkPicks";   // FIX-289: a "finish your gift" link opens at that gift
import { useFault, isEmail } from "../../lib/formFault";   // FIX-298
import { emailStepSentence, emailNeededSentence } from "../../../../shared/giftStartWords.js";   // MONEY-3 item 4: the one receipt promise

const DEFAULT_AMOUNTS = [2500, 5000, 10000];
const money = c => {
  const d = (Number.isInteger(c) ? c : 0) / 100;   // integer cents in, dollars to print
  return "$" + (Number.isInteger(d) ? d.toLocaleString("en-US") : d.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
};
const FREQ_WORD = { once: "One time", monthly: "Monthly", annual: "Yearly" };
const FREQ_TAIL = { once: "", monthly: " monthly", annual: " yearly" };

export default function LookForm({ look, spec, impactFor, fundName, heading, words, submitting, submitErr, onSubmit, preview, onText, InlineText, title = true }) {
  const truth = look.truth || {};
  const receipts = truth.receipts === true;   // a receipt is promised only when one would really be emailed
  const orgName = (look.mark && look.mark.name) || "";
  const amount = (spec && spec.amount) || {};
  const ladder = (Array.isArray(amount.amountsCents) && amount.amountsCents.length ? amount.amountsCents : DEFAULT_AMOUNTS).slice(0, 5);
  const freqs = Array.isArray(amount.frequencies) && amount.frequencies.length ? amount.frequencies : ["once"];
  const allowOther = amount.allowOther !== false;
  const designation = (spec && spec.designation) || { mode: "none" };
  const choices = designation.mode === "choice" && Array.isArray(designation.options) ? designation.options : [];

  const link = useLinkPicks({ frequencies: freqs, amountsCents: ladder, allowOther, fundIds: choices.map(o => o.fundId) }, !!preview);
  const [freq, setFreq] = useState(link.frequency || (freqs.includes(amount.defaultFrequency) ? amount.defaultFrequency : freqs[0]));
  const [picked, setPicked] = useState(link.cents || ladder[Math.min(1, ladder.length - 1)]);
  const [other, setOther] = useState(link.typed || null);   // a string while "Other" is open
  const [opened, setOpened] = useState(false);   // the donor pressed Other: only then does the cursor go to its box
  const [cover, setCover] = useFeeBox(truth.fee && truth.fee.startChecked);   // HOTFIX-FEE: the org's setting, never "the box is offered"
  const [fundId, setFundId] = useState(link.fundId || "");
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [email, setEmail] = useState("");
  const fault = useFault(submitErr);

  const cents = other != null ? (typedCents(other) || 0) : picked;   // MONEY-1: the one amount reader
  const fee = lookFeeCents(cents, truth);
  const total = lookTotalCents(cents, truth, cover && !!truth.fee);

  const submit = e => {
    e.preventDefault();
    if (!amountsOk(other)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    fault.say("");
    if (!(cents >= 100)) { fault.say("Choose an amount of at least $1.", "amount"); return; }
    if (!first.trim() || !last.trim()) { fault.say("Please give your name.", first.trim() ? "last" : "first"); return; }
    if (!isEmail(email)) { fault.say(emailNeededSentence({ receipts }), "email"); return; }
    if (choices.length && !fundId) { fault.say("Choose where your gift goes.", "fund"); return; }
    onSubmit({
      amount: cents / 100,
      frequency: freq === "once" ? "once" : freq,
      fundId: fundId || "",
      firstName: first.trim(), lastName: last.trim(), email: email.trim(),
      coverFees: !!truth.fee && cover,
    });
  };

  const formTitle = words.formTitle || "";
  const editTitle = preview && onText && InlineText;
  return (
    <form id="give-form" className="lk-form" data-testid="look-form" onSubmit={submit} noValidate>
      <div className="lk-eyebrow">{fundName ? `Give to ${fundName}` : heading}</div>
      {title && (editTitle && formTitle   // FIX-69 item 3: empty, the optional line draws nothing (written from The ask's settings)
        ? <InlineText as="h2" field="look.formTitle" testid="inline-look-formTitle" value={formTitle} placeholder="A line above the form (optional)" onChange={t => onText("look.formTitle", t)} />
        : formTitle ? <h2>{formTitle}</h2> : null)}
      {(truth.bar || truth.donorsLine) && (
        <div data-testid="look-progress">
          {truth.bar && <>
            <div className="lk-raised">{money(Math.round(truth.bar.raised * 100))} <span>raised of {money(Math.round(truth.bar.goal * 100))}</span></div>
            <div className="lk-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={truth.bar.pct} aria-label="Raised toward the goal"><b style={{ width: truth.bar.pct + "%" }} /></div>
          </>}
          {truth.donorsLine && <div className="lk-meta" data-testid="look-donors-line">{truth.donorsLine}</div>}
        </div>
      )}
      {freqs.length > 1 && (
        <div className="lk-toggle" role="group" aria-label="How often">
          {freqs.map(f => <button key={f} type="button" aria-pressed={freq === f} onClick={() => setFreq(f)}>{FREQ_WORD[f] || f}</button>)}
        </div>
      )}
      <div className="lk-amts" role="group" aria-label="Amount" data-edit="amounts">
        {ladder.map(c => {
          const line = impactFor ? impactFor(c) : "";
          return (
            <button key={c} type="button" className="lk-amt" aria-pressed={other == null && picked === c} onClick={() => { setOther(null); setPicked(c); }}>
              {money(c)}{line ? <small>{line}</small> : null}
            </button>
          );
        })}
        {allowOther && (
          <button type="button" className="lk-amt" aria-pressed={other != null} onClick={() => { setOpened(true); setOther(other == null ? "" : other); }}>Other<small>any amount</small></button>
        )}
      </div>
      {other != null && (
        <AmountInput className="lk-other" autoFocus={opened} {...fault.box("amount", "inputRef")} aria-label="Your amount in dollars" placeholder="Amount in dollars"
          value={other} onChange={e => setOther(e.target.value)} />
      )}
      {choices.length > 0 && (
        <label className="lk-field">Where your gift goes
          <select {...fault.box("fund")} value={fundId} onChange={e => setFundId(e.target.value)}>
            <option value="">Choose…</option>
            {choices.map(o => <option key={o.fundId} value={o.fundId}>{o.fundName}</option>)}
          </select>
        </label>
      )}
      {truth.fee && cents >= 100 && (
        <label className="lk-check" data-testid="look-fee">
          <input type="checkbox" checked={cover} onChange={e => setCover(e.target.checked)} />
          <span>Add {money(fee)} so the card fee doesn't come out of your gift.</span>
        </label>
      )}
      <div className="lk-row2">
        <label className="lk-field">First name<input autoComplete="given-name" {...fault.box("first")} value={first} onChange={e => setFirst(e.target.value)} /></label>
        <label className="lk-field">Last name<input autoComplete="family-name" {...fault.box("last")} value={last} onChange={e => setLast(e.target.value)} /></label>
      </div>
      <label className="lk-field">Email<input type="email" autoComplete="email" {...fault.box("email")} value={email} onChange={e => setEmail(e.target.value)} /></label>
      <div className="lk-fine lk-email-kept" data-testid="look-email-kept">{emailStepSentence(orgName, { receipts })}</div>
      {(fault.words || submitErr) && <div className="lk-err" {...fault.alert}>{fault.words || submitErr}</div>}
      <button type="submit" className="lk-btn lk-block" data-testid="look-give" disabled={submitting} data-total-cents={total}>
        {submitting ? "One moment…" : cents >= 100 ? `Give ${money(total)}${FREQ_TAIL[freq] || ""}` : "Give"}
      </button>
      {truth.fullGiftLine && <div className="lk-fine" data-testid="look-full-gift">{truth.fullGiftLine}</div>}
      <div className="lk-fine" data-testid="look-receipt-line">{truth.receiptLine || "Secure checkout."}</div>
    </form>
  );
}
