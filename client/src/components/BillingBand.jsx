// PRICING-2 · WHAT BILLING SAYS ABOUT PRICE. The band, the record count and
// its sentence, monthly or annual, the price, the setup fee, and how far the
// org is from the next band, all from GET /billing/status (one price,
// shared/pricing.js priceFor). Over 10,000 records the price is "Your plan is
// set with Jonathan". A band change applies at the next renewal, never
// mid-cycle: the notice here says when, and asks nothing of her.
import { useEffect, useState } from "react";
import { apiFetch } from "../api";
import { T } from "./shared";
import { displayDate } from "../../../shared/displayDate";
import { SignedAgreement } from "./billing/SignedAgreement";   // ONBOARD-1
import { Figure } from "./Figure";   // FLOWS-10 item 14

const usd = n => "$" + Number(n).toLocaleString("en-US");
const day = d => d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : null;
const LABEL = { fontSize: 11, fontWeight: 700, color: T.ink3, marginBottom: 4 };
const VALUE = { fontSize: 14, fontWeight: 600, color: T.ink };
const NOTE = { fontSize: 13, color: T.ink, lineHeight: 1.55, background: T.bg, border: `1px solid ${T.hair}`, borderRadius: 10, padding: "12px 14px", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" };

export function BillingBand({ billing, isAdmin }) {
  // FLOWS-10 item 14: the line under Records, from GET /billing/records-gap (shared/numbers/recordsGap.js).
  const [gap, setGap] = useState(null);
  useEffect(() => { let live = true; apiFetch("/billing/records-gap").then(g => { if (live) setGap(g); }).catch(() => {}); return () => { live = false; }; }, [billing && billing.records]);
  if (!billing || billing.records == null) return null;
  const b = billing, per = b.interval === "yearly" ? "/year" : "/month";
  const cell = (label, value, sub, id) => (
    <div data-testid={id}>
      <div style={LABEL}>{label}</div>
      <div style={VALUE}>{value}</div>
      {sub && <div style={{ fontSize: 12, color: T.ink3, marginTop: 2, maxWidth: 300, lineHeight: 1.45 }}>{sub}</div>}
    </div>
  );
  // The price, and the one sentence that says where it comes from.
  const SOURCE = {
    band: "Your band's price.",
    rate: b.customPrice && b.customPrice.endsOn ? `The price agreed with Steward, until ${displayDate(b.customPrice.endsOn)}.` : "The price agreed with Steward.",
    free_until: b.freeUntil ? `Free through ${displayDate(b.freeUntil)}, as agreed with Steward.` : "Free, as agreed with Steward.",
    quote: "The price Steward quoted for your size.",
    earlier: "Your earlier plan, as Stripe bills it. It stays until Steward sets your terms.",
    order: b.orderNumber ? `The price in your signed order ${b.orderNumber}.` : "The price in your signed order.",
  };
  const priceValue = b.priceSource === "free_until" ? "Free"
    : b.priceWords ? b.priceWords
    : b.priceUsd != null ? `${usd(b.priceUsd)}${per}`
    : b.quoteLine ? b.quoteLine
    : b.priceSource === "earlier" ? "Nothing charged yet" : null;   // HONEST-7 item 2: the charge line below says what's ahead
  return (
    <div data-testid="billing-band" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <SignedAgreement isAdmin={isAdmin} />
      <div style={{ display: "flex", gap: 28, flexWrap: "wrap" }}>
        {/* ORDER-3: on a signed order or a quote there is no band line (planLine.band is null): her plan is the order's. */}
        {(!b.planLine || b.planLine.band) && cell("Band", b.planLine ? b.planLine.band : b.band ? b.band.label : "Not set", null, "billing-band-label")}
        {priceValue && cell("Price", priceValue, b.quoteLine && b.priceUsd == null ? null : SOURCE[b.priceSource], "billing-price")}
        {b.intervalLabel && b.priceSource !== "free_until" && b.priceUsd != null && cell("Billed", b.intervalLabel,
          b.interval === "yearly" ? (b.priceSource === "order" ? "Once a year, as your signed order says." : "Once a year: ten months' price for twelve.") : "Every month.", "billing-interval")}
        {cell("Records", Number(b.records).toLocaleString("en-US"), b.recordSentence, "billing-records")}
        {b.nextChargeAt && cell("Next charge", b.nextChargeDay || day(b.nextChargeAt), null, "billing-next-charge")}
        {b.setupFee && (b.setupFee.paid || b.setupFee.usd != null || b.setupFee.waived) && cell("Setup fee",
          b.setupFee.paid ? `${usd(b.setupFee.usd)} paid` : b.setupFee.waived ? "Waived" : `${usd(b.setupFee.usd)}, once`,
          b.setupFee.paid ? `Charged once, on ${day(b.setupFee.paidAt)}.` : b.setupFee.waived ? "Agreed with Steward." : "Charged once, when the plan starts.", "billing-setup")}
      </div>
      {/* HONEST-7 item 2: the first charge, before it happens; the band and its price as a rung of the ladder */}
      {b.chargeLine && <div data-testid="billing-charge-line" style={{ fontSize: 13, color: T.ink, fontWeight: 600, lineHeight: 1.5, maxWidth: 640 }}>{b.chargeLine}</div>}
      {b.bandLine && <div data-testid="billing-band-ladder" style={{ fontSize: 12.5, color: T.ink2, lineHeight: 1.5, maxWidth: 640 }}>Your records put you in the band {b.bandLine}.</div>}
      {b.nextBand && b.nextBand.sentence && (
        <div data-testid="billing-next-band" style={{ fontSize: 12.5, color: T.ink2, lineHeight: 1.5, maxWidth: 640 }}>{b.nextBand.sentence}</div>
      )}
      {/* FLOWS-10 item 14 (Area 5 Explore 5): Records and the Donors tab are two numbers; one line says
          why, and the people with imported giving and no gift row open (DEFINE-1) (shared/numbers/recordsGap.js). */}
      {gap && gap.measure && <div data-testid="billing-records-measure" style={{ fontSize: 12.5, color: T.ink2, lineHeight: 1.5, maxWidth: 640 }}>{gap.measure}</div>}
      {gap && gap.sentence && (
        <div data-testid="billing-records-gap" style={{ fontSize: 12.5, color: T.ink2, lineHeight: 1.5, maxWidth: 640 }}>
          {/* FLOWS-15 item 5: one sum, every part named ("Records 1,122, plus 66 …, minus 4 erased givers whose gifts remain, is the Donors tab's 1,184."). */}
          {gap.sentence}
          {gap.markedNoGift > 0 && gap.source && <>{" "}See who: <Figure value={gap.markedNoGift} kind="count" label="Imported giving, no gift row"
            definition="People whose giving came in as an imported history total, with no gift row. The Donors tab counts them, because they have given; Records does not." source={gap.source} variant="inline" />{" "}
            with imported giving and no gift row.</>}
        </div>
      )}
      {b.notice && (
        <div data-testid="billing-band-notice" style={{ ...NOTE, borderLeft: `3px solid ${T.gold}` }}>
          <span style={{ flex: 1, minWidth: 220 }}>
            Your records crossed into <strong>{b.notice.label}</strong>.{" "}
            {b.notice.monthlyUsd != null
              ? <>The new price, <strong>{usd(b.notice.monthlyUsd)}/month</strong>, starts at your next renewal{b.notice.effectiveAt ? <>, on {day(b.notice.effectiveAt)}</> : null}. Nothing changes before then.</>
              : <>Above 10,000 records your plan is set with Steward. Nothing changes until it is set.</>}
          </span>
        </div>
      )}
    </div>
  );
}
