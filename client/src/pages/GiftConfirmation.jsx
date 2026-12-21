// HONEST-9 item 1 (fleet: "The confirmation page shows no amount and no reference number"). The thank-you after Stripe
// Checkout reads its gift (server/give/confirmation.js): the amount, the org's name and a reference the donor can quote.
// Before the webhook lands it says the gift is going through, and asks again every two seconds for half a minute.
//
// FIX-74 item 6: THE ONE PART EVERY THANK-YOU DRAWS. Every look's thank-you, and a monthly gift's, shows the same facts
// from here, in the order shared/giftStartWords.js giftFactRows says: the amount, the fund, the receipt number, and for
// a monthly gift the next charge. A gift the page cannot find says so in the server's own sentence instead of nothing.
import { useEffect, useState } from "react";
import { STRIPE_RECEIPT_SENTENCE, giftFactRows } from "../../../shared/giftStartWords.js";

export function GiftConfirmation({ api, orgSlug, sessionId, color, receiptComing = false }) {
  const [c, setC] = useState(null);
  useEffect(() => {
    if (!sessionId) return undefined;
    let live = true, tries = 0, timer = null;
    const read = () => fetch(`${api}/give/${encodeURIComponent(orgSlug)}/confirmation?s=${encodeURIComponent(sessionId)}`, { cache: "no-store" })
      .then(r => (r.ok ? r.json() : r.status === 404 ? r.json().then(b => ({ missing: true, sentence: b && b.sentence }), () => null) : null)).then(x => {
        if (!live) return;
        if (x) setC(x);
        if ((!x || (!x.landed && !x.missing)) && ++tries < 15) timer = setTimeout(read, 2000);
      }).catch(() => { if (live && ++tries < 15) timer = setTimeout(read, 2000); });
    read();
    return () => { live = false; clearTimeout(timer); };
  }, [api, orgSlug, sessionId]);
  if (!c) return null;
  if (c.missing) return c.sentence ? <div data-testid="gift-confirmation-missing" style={{ fontSize: 15, color, maxWidth: 440, lineHeight: 1.6, marginBottom: 10 }}>{c.sentence}</div> : null;
  const rows = giftFactRows(c);
  return (
    <div data-testid="gift-confirmation" style={{ fontSize: 15, color, maxWidth: 440, lineHeight: 1.6, marginBottom: 10 }}>
      <div data-testid="gift-confirmation-amount">{c.sentence}</div>
      {rows.length > 0 && (
        <dl data-testid="gift-facts" style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 16px", margin: "12px auto 4px", textAlign: "left", fontSize: 14, maxWidth: 360 }}>
          {rows.map(r => [
            <dt key={r.key + "-l"} style={{ opacity: 0.75 }}>{r.label}</dt>,
            <dd key={r.key + "-v"} data-fact={r.key} data-testid={r.key === "receipt" ? "gift-confirmation-ref" : undefined} style={{ margin: 0, fontWeight: 700 }}>{r.value}</dd>,
          ])}
        </dl>
      )}
      {c.reference && <div style={{ fontSize: 13, marginTop: 4, opacity: 0.8 }}>Quote it if you ever need to ask {c.orgName} about this gift.</div>}
      {/* HONEST-12 item 2: only when Stripe itself will send one (a live one-time payment with a receipt address, asked of Stripe) */}
      {c.stripeReceipt && !receiptComing && <div data-testid="gift-confirmation-stripe-receipt" style={{ fontSize: 13.5, marginTop: 4 }}>{STRIPE_RECEIPT_SENTENCE}</div>}
    </div>
  );
}
