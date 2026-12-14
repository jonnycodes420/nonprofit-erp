// HONEST-9 item 1 (fleet: "The confirmation page shows no amount and no reference number"). The thank-you after Stripe
// Checkout reads its gift (server/give/confirmation.js): the amount, the org's name and a reference the donor can quote.
// Before the webhook lands it says the gift is going through, and asks again every two seconds for half a minute.
import { useEffect, useState } from "react";
import { STRIPE_RECEIPT_SENTENCE } from "../../../shared/giftStartWords.js";

export function GiftConfirmation({ api, orgSlug, sessionId, color, receiptComing = false }) {
  const [c, setC] = useState(null);
  useEffect(() => {
    if (!sessionId) return undefined;
    let live = true, tries = 0, timer = null;
    const read = () => fetch(`${api}/give/${encodeURIComponent(orgSlug)}/confirmation?s=${encodeURIComponent(sessionId)}`, { cache: "no-store" })
      .then(r => (r.ok ? r.json() : null)).then(x => {
        if (!live) return;
        if (x) setC(x);
        if ((!x || !x.landed) && ++tries < 15) timer = setTimeout(read, 2000);
      }).catch(() => { if (live && ++tries < 15) timer = setTimeout(read, 2000); });
    read();
    return () => { live = false; clearTimeout(timer); };
  }, [api, orgSlug, sessionId]);
  if (!c) return null;
  return (
    <div data-testid="gift-confirmation" style={{ fontSize: 15, color, maxWidth: 440, lineHeight: 1.6, marginBottom: 10 }}>
      <div data-testid="gift-confirmation-amount">{c.sentence}</div>
      {c.reference && <div data-testid="gift-confirmation-ref" style={{ fontSize: 13.5, marginTop: 4 }}>
        {c.referenceKind === "receipt" ? "Receipt number" : "Your reference"}: <strong>{c.reference}</strong>. Quote it if you ever need to ask {c.orgName} about this gift.</div>}
      {/* HONEST-12 item 2: only when Stripe itself will send one (a live one-time payment with a receipt address, asked of Stripe) */}
      {c.stripeReceipt && !receiptComing && <div data-testid="gift-confirmation-stripe-receipt" style={{ fontSize: 13.5, marginTop: 4 }}>{STRIPE_RECEIPT_SENTENCE}</div>}
    </div>
  );
}
